import {
  clampStr,
  createDocumentWithId,
  listCollectionPage,
  makeId,
  serverTimestamp,
  stripUndefined,
  updateDocumentFields,
  writeAuditLog,
} from './firestoreService';
import type {
  ContactChannelEntry,
  CrmClient,
  CrmCompany,
  CrmContact,
  CrmDeal,
  CrmLead,
  Currency,
  LeadCompanySize,
  LeadType,
} from '../types/crm';
import { getPrimaryChannelValue, sanitizeChannelEntries } from '../components/crm/ContactChannelEditor';

function mergeUniqueIds(existing: string[] | undefined, nextId: string | undefined, maxLen = 50): string[] {
  const set = new Set<string>((existing || []).filter((x) => typeof x === 'string' && x.trim()));
  if (nextId && nextId.trim()) set.add(nextId.trim());
  return Array.from(set).slice(0, maxLen);
}

function mergeChannels(
  existing: ContactChannelEntry[] | undefined,
  incoming: ContactChannelEntry[],
  defaultLabel: string,
): ContactChannelEntry[] {
  const seen = new Set<string>();
  const combined: ContactChannelEntry[] = [];
  for (const row of [...incoming, ...(existing || [])]) {
    const val = (row?.value || '').trim();
    if (!val) continue;
    const key = val.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    combined.push({
      label: clampStr((row.label || defaultLabel).trim() || defaultLabel, 40),
      value: clampStr(val, 200),
      primary: Boolean(row.primary),
    });
    if (combined.length >= 10) break;
  }
  return sanitizeChannelEntries(combined, defaultLabel);
}

export interface UpsertLeadProfilesInput {
  leadId: string;
  leadType: LeadType;
  name: string;
  email: string;
  phone?: string;
  emails: ContactChannelEntry[];
  phones: ContactChannelEntry[];
  jobTitle?: string;
  companyName?: string;
  websiteUrl?: string;
  industry?: string;
  companySize?: LeadCompanySize | '';
  country?: string;
  city?: string;
  notes?: string;
  tags?: string[];
  existingCompanyId?: string;
  existingContactId?: string;
  ownerUid: string;
}

/**
 * Automatically creates or updates linked Person Profile (`crm_contacts`)
 * and Company Profile (`crm_companies`) whenever a Lead is added or edited.
 */
export async function upsertProfilesForLead(
  input: UpsertLeadProfilesInput,
): Promise<{ contactId: string; companyId: string }> {
  const cleanEmails = sanitizeChannelEntries(
    input.emails.length > 0 ? input.emails : [{ label: 'Work', value: input.email, primary: true }],
    'Work',
  );
  const cleanPhones = sanitizeChannelEntries(
    input.phones.length > 0
      ? input.phones
      : input.phone
        ? [{ label: 'Mobile', value: input.phone, primary: true }]
        : [],
    'Mobile',
  );
  const primaryEmail = getPrimaryChannelValue(cleanEmails, input.email);
  const primaryPhone = getPrimaryChannelValue(cleanPhones, input.phone || '');
  const cleanCompanyName = clampStr((input.companyName || '').trim(), 140);

  const [companiesSnap, contactsSnap] = await Promise.all([
    listCollectionPage<CrmCompany>('crm_companies', [], 150).catch(() => ({ items: [] as CrmCompany[] })),
    listCollectionPage<CrmContact>('crm_contacts', [], 150).catch(() => ({ items: [] as CrmContact[] })),
  ]);

  let resolvedCompanyId = '';

  // 1. Resolve or create Company Profile when Business Lead OR Company Name is provided
  if (input.existingCompanyId || cleanCompanyName) {
    const existingCompany = input.existingCompanyId
      ? companiesSnap.items.find((c) => c.id === input.existingCompanyId)
      : companiesSnap.items.find((c) => c.name.trim().toLowerCase() === cleanCompanyName.toLowerCase());

    if (existingCompany) {
      resolvedCompanyId = existingCompany.id;
      const mergedEmails = mergeChannels(existingCompany.emails, cleanEmails, 'Work');
      const mergedPhones = mergeChannels(existingCompany.phones, cleanPhones, 'Work');
      await updateDocumentFields(
        'crm_companies',
        existingCompany.id,
        stripUndefined({
          name: cleanCompanyName || existingCompany.name,
          website: input.websiteUrl ? clampStr(input.websiteUrl, 300) : existingCompany.website,
          industry: input.industry ? clampStr(input.industry, 100) : existingCompany.industry,
          companySize: input.companySize || existingCompany.companySize,
          country: input.country ? clampStr(input.country, 80) : existingCompany.country,
          city: input.city ? clampStr(input.city, 80) : existingCompany.city,
          email: existingCompany.email || primaryEmail,
          phone: existingCompany.phone || (primaryPhone ? clampStr(primaryPhone, 40) : undefined),
          emails: mergedEmails,
          phones: mergedPhones,
          leadIds: mergeUniqueIds(existingCompany.leadIds, input.leadId, 50),
          tags: input.tags && input.tags.length > 0 ? input.tags.slice(0, 15) : existingCompany.tags,
          updatedAt: serverTimestamp(),
        }),
      );
    } else if (cleanCompanyName) {
      resolvedCompanyId = makeId('comp');
      await createDocumentWithId(
        'crm_companies',
        resolvedCompanyId,
        stripUndefined({
          id: resolvedCompanyId,
          name: cleanCompanyName,
          website: input.websiteUrl ? clampStr(input.websiteUrl, 300) : undefined,
          industry: input.industry ? clampStr(input.industry, 100) : undefined,
          companySize: input.companySize || undefined,
          country: input.country ? clampStr(input.country, 80) : undefined,
          city: input.city ? clampStr(input.city, 80) : undefined,
          email: primaryEmail,
          phone: primaryPhone ? clampStr(primaryPhone, 40) : undefined,
          emails: cleanEmails,
          phones: cleanPhones,
          leadIds: [input.leadId],
          tags: input.tags?.slice(0, 15),
          notes: input.notes ? clampStr(input.notes, 2000) : undefined,
          ownerUid: input.ownerUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
      );
    }
  }

  // 2. Resolve or create Person Profile in crm_contacts
  const existingContact = input.existingContactId
    ? contactsSnap.items.find((c) => c.id === input.existingContactId)
    : contactsSnap.items.find(
        (c) => c.email.trim().toLowerCase() === primaryEmail.trim().toLowerCase(),
      );

  let resolvedContactId = '';
  const profileType = input.leadType === 'business' || resolvedCompanyId ? 'business_contact' : 'person';

  if (existingContact) {
    resolvedContactId = existingContact.id;
    await updateDocumentFields(
      'crm_contacts',
      existingContact.id,
      stripUndefined({
        companyId: resolvedCompanyId || existingContact.companyId || '',
        companyName: cleanCompanyName || existingContact.companyName || undefined,
        profileType,
        name: clampStr(input.name, 120),
        jobTitle: input.jobTitle ? clampStr(input.jobTitle, 100) : existingContact.jobTitle,
        role: input.jobTitle ? clampStr(input.jobTitle, 80) : existingContact.role,
        email: clampStr(primaryEmail, 200),
        phone: primaryPhone ? clampStr(primaryPhone, 40) : existingContact.phone,
        emails: mergeChannels(existingContact.emails, cleanEmails, 'Work'),
        phones: mergeChannels(existingContact.phones, cleanPhones, 'Mobile'),
        country: input.country ? clampStr(input.country, 80) : existingContact.country,
        city: input.city ? clampStr(input.city, 80) : existingContact.city,
        leadIds: mergeUniqueIds(existingContact.leadIds, input.leadId, 50),
        tags: input.tags && input.tags.length > 0 ? input.tags.slice(0, 15) : existingContact.tags,
        notes: input.notes ? clampStr(input.notes, 2000) : existingContact.notes,
        updatedAt: serverTimestamp(),
      }),
    );
  } else {
    resolvedContactId = makeId('con');
    await createDocumentWithId(
      'crm_contacts',
      resolvedContactId,
      stripUndefined({
        id: resolvedContactId,
        companyId: resolvedCompanyId || '',
        companyName: cleanCompanyName || undefined,
        profileType,
        name: clampStr(input.name, 120),
        jobTitle: input.jobTitle ? clampStr(input.jobTitle, 100) : undefined,
        role: input.jobTitle ? clampStr(input.jobTitle, 80) : undefined,
        email: clampStr(primaryEmail, 200),
        phone: primaryPhone ? clampStr(primaryPhone, 40) : undefined,
        emails: cleanEmails,
        phones: cleanPhones,
        country: input.country ? clampStr(input.country, 80) : undefined,
        city: input.city ? clampStr(input.city, 80) : undefined,
        leadIds: [input.leadId],
        tags: input.tags?.slice(0, 15),
        notes: input.notes ? clampStr(input.notes, 2000) : undefined,
        ownerUid: input.ownerUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }),
    );
  }

  return { contactId: resolvedContactId, companyId: resolvedCompanyId };
}

/**
 * Converts a Lead (and links its Person & Company Profiles) into a Client Account.
 * Marks Lead 'Converted', sets convertedClientId, syncs linked Deals to 'Won' (if open),
 * links clientId on Person & Company profiles, and returns the new clientId.
 */
export async function convertLeadToClientProfile(params: {
  lead: CrmLead;
  ownerUid: string;
  actorName: string;
  currency?: Currency;
}): Promise<string> {
  const { lead, ownerUid, actorName, currency = 'USD' } = params;

  if (lead.convertedClientId) {
    return lead.convertedClientId;
  }

  const emails = sanitizeChannelEntries(
    lead.emails && lead.emails.length > 0
      ? lead.emails
      : [{ label: 'Work', value: lead.email, primary: true }],
    'Work',
  );
  const phones = sanitizeChannelEntries(
    lead.phones && lead.phones.length > 0
      ? lead.phones
      : lead.phone
        ? [{ label: 'Mobile', value: lead.phone, primary: true }]
        : [],
    'Mobile',
  );

  // Ensure Person & Company profiles exist before creating the Client record
  const ensured = await upsertProfilesForLead({
    leadId: lead.id,
    leadType: lead.leadType || (lead.companyName?.trim() ? 'business' : 'person'),
    name: lead.name,
    email: lead.email,
    phone: lead.phone,
    emails,
    phones,
    jobTitle: lead.jobTitle,
    companyName: lead.companyName,
    websiteUrl: lead.websiteUrl,
    industry: lead.industry,
    companySize: lead.companySize,
    country: lead.country,
    city: lead.city,
    notes: lead.notes,
    tags: lead.tags,
    existingCompanyId: lead.companyId,
    existingContactId: lead.contactId,
    ownerUid,
  });

  const newClientId = makeId('cli');
  const displayClientName =
    lead.leadType === 'business' && lead.companyName?.trim()
      ? lead.companyName.trim()
      : lead.companyName?.trim() || lead.name.trim();

  const clientPayload: Omit<CrmClient, 'createdAt' | 'updatedAt'> & {
    createdAt: unknown;
    updatedAt: unknown;
  } = {
    id: newClientId,
    name: clampStr(displayClientName, 140),
    companyId: ensured.companyId || undefined,
    primaryContactId: ensured.contactId || undefined,
    primaryEmail: clampStr(getPrimaryChannelValue(emails, lead.email), 200),
    primaryPhone: clampStr(getPrimaryChannelValue(phones, lead.phone || ''), 40) || undefined,
    emails,
    phones,
    websiteUrl: lead.websiteUrl ? clampStr(lead.websiteUrl, 300) : undefined,
    industry: lead.industry ? clampStr(lead.industry, 100) : undefined,
    companySize: lead.companySize || undefined,
    country: clampStr(lead.country || 'United States', 80),
    city: lead.city ? clampStr(lead.city, 80) : undefined,
    sourceLeadId: lead.id,
    accountTier: lead.estMonthlyBudgetUsd >= 5000 ? 'VIP' : 'Standard',
    healthStatus: 'Healthy',
    accountManagerUid: ownerUid,
    tags: lead.tags?.slice(0, 15),
    internalAdminNotes: lead.painPoints
      ? clampStr(`Lead pain points: ${lead.painPoints}${lead.notes ? `\n\nNotes: ${lead.notes}` : ''}`, 3000)
      : lead.notes
        ? clampStr(lead.notes, 3000)
        : undefined,
    currency,
    status: 'Onboarding',
    totalRetainerUsd: Math.max(0, Number(lead.estMonthlyBudgetUsd) || 0),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  await createDocumentWithId('crm_clients', newClientId, stripUndefined(clientPayload));

  // Sync Lead -> Converted + link Contact/Company -> clientId
  const updates: Promise<unknown>[] = [
    updateDocumentFields('crm_leads', lead.id, {
      status: 'Converted',
      contactId: ensured.contactId,
      companyId: ensured.companyId || '',
      convertedClientId: newClientId,
      convertedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }),
  ];

  if (ensured.contactId) {
    updates.push(
      updateDocumentFields('crm_contacts', ensured.contactId, {
        clientId: newClientId,
        updatedAt: serverTimestamp(),
      }).catch(() => undefined),
    );
  }
  if (ensured.companyId) {
    updates.push(
      updateDocumentFields('crm_companies', ensured.companyId, {
        clientId: newClientId,
        updatedAt: serverTimestamp(),
      }).catch(() => undefined),
    );
  }

  // Mark any open deals linked to this lead as Won
  try {
    const dealsSnap = await listCollectionPage<CrmDeal>('crm_deals', [], 80);
    for (const d of dealsSnap.items) {
      if (d.leadId === lead.id && d.stage !== 'Won' && d.stage !== 'Lost') {
        updates.push(
          updateDocumentFields('crm_deals', d.id, {
            stage: 'Won',
            probability: 100,
          }).catch(() => undefined),
        );
      }
    }
  } catch {
    // Non-blocking
  }

  await Promise.all(updates);

  await writeAuditLog({
    action: 'CONVERT_LEAD_TO_CLIENT',
    entityType: 'crm_clients',
    entityId: newClientId,
    summary: `${actorName} converted lead ${lead.name} (${lead.email}) into client "${displayClientName}".`,
  });

  return newClientId;
}
