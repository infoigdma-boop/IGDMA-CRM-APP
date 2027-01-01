import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Building2,
  ExternalLink,
  Globe,
  Mail,
  MapPin,
  Pencil,
  Phone,
  Plus,
  Trash2,
  User,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../ui/Toast';
import { DataTable, type ColumnDef } from '../ui/DataTable';
import { Modal } from '../ui/Modal';
import {
  clampStr,
  createDocumentWithId,
  deleteDocumentById,
  listCollectionPage,
  makeId,
  serverTimestamp,
  stripUndefined,
  updateDocumentFields,
  writeAuditLog,
} from '../../services/firestoreService';
import { openSafeExternalUrl } from '../../utils/androidBridge';
import { useUrlQueryState } from '../../utils/urlQuery';
import {
  buildInitialChannels,
  ContactChannelEditor,
  getPrimaryChannelValue,
  sanitizeChannelEntries,
} from './ContactChannelEditor';
import {
  LEAD_COMPANY_SIZES,
  type ContactChannelEntry,
  type CrmClient,
  type CrmCompany,
  type CrmContact,
  type CrmLead,
  type LeadCompanySize,
} from '../../types/crm';

interface ProfilesDirectoryProps {
  mode: 'people' | 'companies';
  searchQuery: string;
  canWrite: boolean;
  onOpenClient?: (clientId: string) => void;
  onConvertPersonOrCompanyToClient?: (opts: {
    name: string;
    email: string;
    phone?: string;
    emails: ContactChannelEntry[];
    phones: ContactChannelEntry[];
    companyId?: string;
    contactId?: string;
    websiteUrl?: string;
    industry?: string;
    companySize?: LeadCompanySize;
    country?: string;
    city?: string;
    sourceLeadId?: string;
  }) => Promise<void>;
  onSwitchMode?: (next: 'people' | 'companies') => void;
}

export const ProfilesDirectory: React.FC<ProfilesDirectoryProps> = ({
  mode,
  searchQuery,
  canWrite,
  onOpenClient,
  onConvertPersonOrCompanyToClient,
  onSwitchMode,
}) => {
  const { profile } = useAuth();
  const { showToast } = useToast();

  const [contacts, setContacts] = useState<CrmContact[]>([]);
  const [companies, setCompanies] = useState<CrmCompany[]>([]);
  const [leads, setLeads] = useState<CrmLead[]>([]);
  const [clients, setClients] = useState<CrmClient[]>([]);
  const [loading, setLoading] = useState(true);

  // URL-synced filters & selected profile IDs
  const [personScope, setPersonScope] = useUrlQueryState('ptype', 'All');
  const [companyScope, setCompanyScope] = useUrlQueryState('cscope', 'All');
  const [companySizeFilter, setCompanySizeFilter] = useUrlQueryState('csize', 'All');
  const [selectedPersonId, setSelectedPersonId] = useUrlQueryState('person', '');
  const [selectedCompanyId, setSelectedCompanyId] = useUrlQueryState('company', '');

  // Person Modal state
  const [personModalOpen, setPersonModalOpen] = useState(false);
  const [editingPerson, setEditingPerson] = useState<CrmContact | null>(null);
  const [personForm, setPersonForm] = useState({
    profileType: 'person' as 'person' | 'business_contact',
    name: '',
    jobTitle: '',
    companyId: '',
    companyName: '',
    emails: [{ label: 'Work', value: '', primary: true }] as ContactChannelEntry[],
    phones: [{ label: 'Mobile', value: '', primary: true }] as ContactChannelEntry[],
    linkedinUrl: '',
    country: '',
    city: '',
    tags: '',
    notes: '',
  });
  const [savingPerson, setSavingPerson] = useState(false);

  // Company Modal state
  const [companyModalOpen, setCompanyModalOpen] = useState(false);
  const [editingCompany, setEditingCompany] = useState<CrmCompany | null>(null);
  const [companyForm, setCompanyForm] = useState({
    name: '',
    website: '',
    industry: '',
    companySize: '' as LeadCompanySize | '',
    emails: [{ label: 'Work', value: '', primary: true }] as ContactChannelEntry[],
    phones: [{ label: 'Work', value: '', primary: true }] as ContactChannelEntry[],
    country: '',
    city: '',
    address: '',
    linkedinUrl: '',
    tags: '',
    notes: '',
  });
  const [savingCompany, setSavingCompany] = useState(false);

  const loadProfiles = useCallback(async () => {
    setLoading(true);
    try {
      const [cRes, coRes, lRes, clRes] = await Promise.all([
        listCollectionPage<CrmContact>('crm_contacts', [], 150),
        listCollectionPage<CrmCompany>('crm_companies', [], 150),
        listCollectionPage<CrmLead>('crm_leads', [], 120).catch(() => ({ items: [] as CrmLead[] })),
        listCollectionPage<CrmClient>('crm_clients', [], 120).catch(() => ({ items: [] as CrmClient[] })),
      ]);
      setContacts(cRes.items);
      setCompanies(coRes.items);
      setLeads(lRes.items);
      setClients(clRes.items);
    } catch (err) {
      showToast('Failed to load profiles', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    void loadProfiles();
  }, [loadProfiles]);

  const companyById = useMemo(() => {
    const map = new Map<string, CrmCompany>();
    companies.forEach((c) => map.set(c.id, c));
    return map;
  }, [companies]);

  const clientById = useMemo(() => {
    const map = new Map<string, CrmClient>();
    clients.forEach((c) => map.set(c.id, c));
    return map;
  }, [clients]);

  const selectedPerson = useMemo(
    () => contacts.find((c) => c.id === selectedPersonId) || null,
    [contacts, selectedPersonId],
  );

  const selectedCompany = useMemo(
    () => companies.find((c) => c.id === selectedCompanyId) || null,
    [companies, selectedCompanyId],
  );

  const filteredPeople = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return contacts.filter((p) => {
      const comp = p.companyId ? companyById.get(p.companyId) : undefined;
      const isBusiness = p.profileType === 'business_contact' || Boolean(p.companyId || p.companyName);
      const isClient = Boolean(p.clientId || comp?.clientId);

      if (personScope === 'Person' && isBusiness) return false;
      if (personScope === 'Business' && !isBusiness) return false;
      if (personScope === 'Clients' && !isClient) return false;
      if (personScope === 'Prospects' && isClient) return false;

      if (!q) return true;
      const extraEmails = (p.emails || []).map((e) => e.value.toLowerCase()).join(' ');
      const extraPhones = (p.phones || []).map((ph) => ph.value.toLowerCase()).join(' ');
      return (
        p.name.toLowerCase().includes(q) ||
        p.email.toLowerCase().includes(q) ||
        (p.phone || '').toLowerCase().includes(q) ||
        (p.jobTitle || '').toLowerCase().includes(q) ||
        (p.companyName || comp?.name || '').toLowerCase().includes(q) ||
        extraEmails.includes(q) ||
        extraPhones.includes(q)
      );
    });
  }, [contacts, companyById, personScope, searchQuery]);

  const filteredCompanies = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return companies.filter((c) => {
      const isClient = Boolean(c.clientId);
      if (companyScope === 'Clients' && !isClient) return false;
      if (companyScope === 'Prospects' && isClient) return false;
      if (companySizeFilter !== 'All' && c.companySize !== companySizeFilter) return false;
      if (!q) return true;
      const extraEmails = (c.emails || []).map((e) => e.value.toLowerCase()).join(' ');
      const extraPhones = (c.phones || []).map((ph) => ph.value.toLowerCase()).join(' ');
      return (
        c.name.toLowerCase().includes(q) ||
        (c.industry || '').toLowerCase().includes(q) ||
        (c.website || '').toLowerCase().includes(q) ||
        (c.country || '').toLowerCase().includes(q) ||
        (c.email || '').toLowerCase().includes(q) ||
        extraEmails.includes(q) ||
        extraPhones.includes(q)
      );
    });
  }, [companies, companyScope, companySizeFilter, searchQuery]);

  const openCreatePerson = (presetCompanyId = '') => {
    setEditingPerson(null);
    const comp = presetCompanyId ? companyById.get(presetCompanyId) : undefined;
    setPersonForm({
      profileType: presetCompanyId ? 'business_contact' : 'person',
      name: '',
      jobTitle: '',
      companyId: presetCompanyId,
      companyName: comp?.name || '',
      emails: [{ label: 'Work', value: '', primary: true }],
      phones: [{ label: 'Mobile', value: '', primary: true }],
      linkedinUrl: '',
      country: comp?.country || '',
      city: comp?.city || '',
      tags: '',
      notes: '',
    });
    setPersonModalOpen(true);
  };

  const openEditPerson = (p: CrmContact) => {
    setEditingPerson(p);
    const comp = p.companyId ? companyById.get(p.companyId) : undefined;
    setPersonForm({
      profileType: p.profileType || (p.companyId || p.companyName ? 'business_contact' : 'person'),
      name: p.name,
      jobTitle: p.jobTitle || p.role || '',
      companyId: p.companyId || '',
      companyName: p.companyName || comp?.name || '',
      emails: buildInitialChannels(p.emails, p.email, 'Work'),
      phones: buildInitialChannels(p.phones, p.phone || p.whatsapp, 'Mobile'),
      linkedinUrl: p.linkedinUrl || '',
      country: p.country || '',
      city: p.city || '',
      tags: (p.tags || []).join(', '),
      notes: p.notes || '',
    });
    setPersonModalOpen(true);
  };

  const savePerson = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !canWrite) return;
    const cleanEmails = sanitizeChannelEntries(personForm.emails, 'Work');
    const primaryEmail = getPrimaryChannelValue(cleanEmails);
    if (!personForm.name.trim() || !primaryEmail) {
      showToast('Name and primary email are required', 'error');
      return;
    }

    setSavingPerson(true);
    try {
      const cleanPhones = sanitizeChannelEntries(personForm.phones, 'Mobile');
      const primaryPhone = getPrimaryChannelValue(cleanPhones);
      let resolvedCompanyId = personForm.companyId.trim();
      let resolvedCompanyName = personForm.companyName.trim();

      if (resolvedCompanyId && companyById.has(resolvedCompanyId)) {
        resolvedCompanyName = companyById.get(resolvedCompanyId)!.name;
      } else if (personForm.profileType === 'business_contact' && resolvedCompanyName) {
        const match = companies.find(
          (c) => c.name.trim().toLowerCase() === resolvedCompanyName.toLowerCase(),
        );
        if (match) {
          resolvedCompanyId = match.id;
        } else {
          resolvedCompanyId = makeId('comp');
          await createDocumentWithId(
            'crm_companies',
            resolvedCompanyId,
            stripUndefined({
              id: resolvedCompanyId,
              name: clampStr(resolvedCompanyName, 140),
              country: personForm.country.trim() ? clampStr(personForm.country.trim(), 80) : undefined,
              city: personForm.city.trim() ? clampStr(personForm.city.trim(), 80) : undefined,
              ownerUid: profile.uid,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            }),
          );
        }
      }

      const tags = personForm.tags
        .split(',')
        .map((t) => clampStr(t.trim(), 40))
        .filter(Boolean)
        .slice(0, 15);

      const payload = stripUndefined({
        companyId: resolvedCompanyId || '',
        companyName: resolvedCompanyName ? clampStr(resolvedCompanyName, 140) : undefined,
        profileType: personForm.profileType,
        name: clampStr(personForm.name.trim(), 120),
        jobTitle: personForm.jobTitle.trim() ? clampStr(personForm.jobTitle.trim(), 100) : undefined,
        role: personForm.jobTitle.trim() ? clampStr(personForm.jobTitle.trim(), 80) : undefined,
        email: clampStr(primaryEmail, 200),
        phone: primaryPhone ? clampStr(primaryPhone, 40) : undefined,
        emails: cleanEmails,
        phones: cleanPhones,
        linkedinUrl: personForm.linkedinUrl.trim()
          ? clampStr(personForm.linkedinUrl.trim(), 300)
          : undefined,
        country: personForm.country.trim() ? clampStr(personForm.country.trim(), 80) : undefined,
        city: personForm.city.trim() ? clampStr(personForm.city.trim(), 80) : undefined,
        tags: tags.length > 0 ? tags : undefined,
        notes: personForm.notes.trim() ? clampStr(personForm.notes.trim(), 2000) : undefined,
        updatedAt: serverTimestamp(),
      });

      let savedId = editingPerson?.id || '';
      if (editingPerson) {
        await updateDocumentFields('crm_contacts', editingPerson.id, payload);
        showToast('Person profile updated', 'success');
      } else {
        savedId = makeId('con');
        await createDocumentWithId('crm_contacts', savedId, {
          id: savedId,
          ...payload,
          ownerUid: profile.uid,
          createdAt: serverTimestamp(),
        });
        await writeAuditLog({
          action: 'CREATE_PERSON_PROFILE',
          entityType: 'crm_contacts',
          entityId: savedId,
          summary: `Created person profile "${payload.name}" (${payload.email}).`,
        });
        showToast('Person profile created', 'success');
      }

      setPersonModalOpen(false);
      await loadProfiles();
      if (savedId) setSelectedPersonId(savedId);
    } catch (err) {
      showToast('Failed to save person profile', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingPerson(false);
    }
  };

  const openCreateCompany = () => {
    setEditingCompany(null);
    setCompanyForm({
      name: '',
      website: '',
      industry: '',
      companySize: '',
      emails: [{ label: 'Work', value: '', primary: true }],
      phones: [{ label: 'Work', value: '', primary: true }],
      country: '',
      city: '',
      address: '',
      linkedinUrl: '',
      tags: '',
      notes: '',
    });
    setCompanyModalOpen(true);
  };

  const openEditCompany = (c: CrmCompany) => {
    setEditingCompany(c);
    setCompanyForm({
      name: c.name,
      website: c.website || '',
      industry: c.industry || '',
      companySize: c.companySize || '',
      emails: buildInitialChannels(c.emails, c.email, 'Work'),
      phones: buildInitialChannels(c.phones, c.phone, 'Work'),
      country: c.country || '',
      city: c.city || '',
      address: c.address || '',
      linkedinUrl: c.linkedinUrl || '',
      tags: (c.tags || []).join(', '),
      notes: c.notes || '',
    });
    setCompanyModalOpen(true);
  };

  const saveCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !canWrite) return;
    if (!companyForm.name.trim()) {
      showToast('Company name is required', 'error');
      return;
    }

    setSavingCompany(true);
    try {
      const cleanEmails = sanitizeChannelEntries(companyForm.emails, 'Work');
      const cleanPhones = sanitizeChannelEntries(companyForm.phones, 'Work');
      const primaryEmail = getPrimaryChannelValue(cleanEmails);
      const primaryPhone = getPrimaryChannelValue(cleanPhones);
      const tags = companyForm.tags
        .split(',')
        .map((t) => clampStr(t.trim(), 40))
        .filter(Boolean)
        .slice(0, 15);

      const payload = stripUndefined({
        name: clampStr(companyForm.name.trim(), 140),
        website: companyForm.website.trim() ? clampStr(companyForm.website.trim(), 300) : undefined,
        industry: companyForm.industry.trim() ? clampStr(companyForm.industry.trim(), 100) : undefined,
        companySize: companyForm.companySize || undefined,
        country: companyForm.country.trim() ? clampStr(companyForm.country.trim(), 80) : undefined,
        city: companyForm.city.trim() ? clampStr(companyForm.city.trim(), 80) : undefined,
        address: companyForm.address.trim() ? clampStr(companyForm.address.trim(), 300) : undefined,
        email: primaryEmail ? clampStr(primaryEmail, 200) : undefined,
        phone: primaryPhone ? clampStr(primaryPhone, 40) : undefined,
        emails: cleanEmails.length > 0 ? cleanEmails : undefined,
        phones: cleanPhones.length > 0 ? cleanPhones : undefined,
        linkedinUrl: companyForm.linkedinUrl.trim()
          ? clampStr(companyForm.linkedinUrl.trim(), 300)
          : undefined,
        tags: tags.length > 0 ? tags : undefined,
        notes: companyForm.notes.trim() ? clampStr(companyForm.notes.trim(), 2000) : undefined,
        updatedAt: serverTimestamp(),
      });

      let savedId = editingCompany?.id || '';
      if (editingCompany) {
        await updateDocumentFields('crm_companies', editingCompany.id, payload);
        showToast('Company profile updated', 'success');
      } else {
        savedId = makeId('comp');
        await createDocumentWithId('crm_companies', savedId, {
          id: savedId,
          ...payload,
          ownerUid: profile.uid,
          createdAt: serverTimestamp(),
        });
        await writeAuditLog({
          action: 'CREATE_COMPANY_PROFILE',
          entityType: 'crm_companies',
          entityId: savedId,
          summary: `Created company profile "${payload.name}".`,
        });
        showToast('Company profile created', 'success');
      }

      setCompanyModalOpen(false);
      await loadProfiles();
      if (savedId) setSelectedCompanyId(savedId);
    } catch (err) {
      showToast('Failed to save company profile', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingCompany(false);
    }
  };

  const handleDeletePerson = async (p: CrmContact) => {
    if (!canWrite) return;
    try {
      await deleteDocumentById('crm_contacts', p.id);
      setContacts((prev) => prev.filter((item) => item.id !== p.id));
      if (selectedPersonId === p.id) setSelectedPersonId('');
      showToast('Person profile removed', 'info');
    } catch (err) {
      showToast('Delete failed', 'error', err instanceof Error ? err.message : undefined);
    }
  };

  const handleDeleteCompany = async (c: CrmCompany) => {
    if (!canWrite) return;
    try {
      await deleteDocumentById('crm_companies', c.id);
      setCompanies((prev) => prev.filter((item) => item.id !== c.id));
      if (selectedCompanyId === c.id) setSelectedCompanyId('');
      showToast('Company profile removed', 'info');
    } catch (err) {
      showToast('Delete failed', 'error', err instanceof Error ? err.message : undefined);
    }
  };

  const peopleColumns: ColumnDef<CrmContact>[] = [
    {
      key: 'name',
      header: 'Person',
      render: (p) => {
        const comp = p.companyId ? companyById.get(p.companyId) : undefined;
        const isBiz = p.profileType === 'business_contact' || Boolean(p.companyId || p.companyName);
        return (
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                {p.name}
              </span>
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                {isBiz ? 'Business Contact' : 'Person'}
              </span>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
              {p.jobTitle || p.role || 'Individual'}
              {(p.companyName || comp?.name) ? ` · ${p.companyName || comp?.name}` : ''}
            </p>
          </div>
        );
      },
    },
    {
      key: 'channels',
      header: 'Emails & Mobiles',
      render: (p) => {
        const emailCount = Math.max(1, (p.emails || []).length);
        const phoneList = (p.phones || []).filter((ph) => ph.value?.trim());
        const primaryPhone = p.phone || phoneList[0]?.value || p.whatsapp || '—';
        return (
          <div className="text-xs space-y-0.5">
            <div className="text-slate-700 dark:text-slate-200 truncate">
              {p.email}
              {emailCount > 1 && (
                <span className="ml-1.5 text-[11px] font-mono text-blue-600 dark:text-blue-400">
                  +{emailCount - 1}
                </span>
              )}
            </div>
            <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
              {primaryPhone}
              {phoneList.length > 1 && (
                <span className="ml-1.5 text-blue-600 dark:text-blue-400">
                  +{phoneList.length - 1}
                </span>
              )}
            </div>
          </div>
        );
      },
    },
    {
      key: 'location',
      header: 'Location',
      render: (p) => (
        <span className="text-xs text-slate-500 dark:text-slate-400">
          {[p.city, p.country].filter(Boolean).join(', ') || '—'}
        </span>
      ),
    },
    {
      key: 'link',
      header: 'Workspace Link',
      render: (p) => {
        const clientId = p.clientId || (p.companyId ? companyById.get(p.companyId)?.clientId : undefined);
        const client = clientId ? clientById.get(clientId) : undefined;
        return client ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenClient?.(client.id);
            }}
            className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-600 dark:text-emerald-400 hover:underline"
          >
            <UserCheck className="w-3.5 h-3.5" />
            <span>{client.name}</span>
          </button>
        ) : (
          <span className="text-xs text-slate-500 dark:text-slate-400">
            {(p.leadIds || []).length > 0 ? `${p.leadIds!.length} Lead(s)` : 'Standalone'}
          </span>
        );
      },
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (p) =>
        canWrite ? (
          <div className="inline-flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => openEditPerson(p)}
              aria-label="Edit person profile"
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Pencil className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => void handleDeletePerson(p)}
              aria-label="Delete person profile"
              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : null,
    },
  ];

  const companyColumns: ColumnDef<CrmCompany>[] = [
    {
      key: 'name',
      header: 'Company Profile',
      render: (c) => (
        <div className="min-w-0">
          <p className="font-semibold text-slate-900 dark:text-slate-100 truncate">{c.name}</p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
            {[c.industry, c.companySize ? `${c.companySize} staff` : '', c.website]
              .filter(Boolean)
              .join(' · ') || 'No domain/industry set'}
          </p>
        </div>
      ),
    },
    {
      key: 'people',
      header: 'People',
      align: 'right',
      render: (c) => {
        const count = contacts.filter((p) => p.companyId === c.id).length;
        return (
          <span className="font-mono text-xs font-semibold text-slate-700 dark:text-slate-200">
            {count}
          </span>
        );
      },
    },
    {
      key: 'contact',
      header: 'Primary Contact Info',
      render: (c) => (
        <div className="text-xs text-slate-600 dark:text-slate-300 space-y-0.5">
          <div className="truncate">{c.email || c.emails?.[0]?.value || '—'}</div>
          <div className="text-[11px] font-mono text-slate-400">
            {c.phone || c.phones?.[0]?.value || '—'}
          </div>
        </div>
      ),
    },
    {
      key: 'client',
      header: 'Status',
      render: (c) => {
        const client = c.clientId ? clientById.get(c.clientId) : undefined;
        return client ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenClient?.(client.id);
            }}
            className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-600 dark:text-emerald-400 hover:underline"
          >
            <UserCheck className="w-3.5 h-3.5" />
            <span>Client: {client.name}</span>
          </button>
        ) : (
          <span className="text-xs text-slate-500 dark:text-slate-400">
            {(c.leadIds || []).length > 0 ? `Prospect (${c.leadIds!.length} lead)` : 'Prospect'}
          </span>
        );
      },
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (c) =>
        canWrite ? (
          <div className="inline-flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => openEditCompany(c)}
              aria-label="Edit company profile"
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Pencil className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => void handleDeleteCompany(c)}
              aria-label="Delete company profile"
              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : null,
    },
  ];

  const selectedPersonCompany =
    selectedPerson?.companyId ? companyById.get(selectedPerson.companyId) : undefined;
  const selectedPersonClientId =
    selectedPerson?.clientId || selectedPersonCompany?.clientId;
  const selectedPersonLeads = selectedPerson
    ? leads.filter(
        (l) =>
          l.contactId === selectedPerson.id ||
          (selectedPerson.leadIds || []).includes(l.id) ||
          l.email.toLowerCase() === selectedPerson.email.toLowerCase(),
      )
    : [];

  const selectedCompanyPeople = selectedCompany
    ? contacts.filter((p) => p.companyId === selectedCompany.id)
    : [];
  const selectedCompanyLeads = selectedCompany
    ? leads.filter(
        (l) =>
          l.companyId === selectedCompany.id ||
          (selectedCompany.leadIds || []).includes(l.id),
      )
    : [];

  return (
    <div className="space-y-4">
      {/* Filter Bar & CTA */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        {mode === 'people' ? (
          <div className="flex items-center gap-1.5 p-1.5 bg-slate-200/60 dark:bg-slate-800/70 rounded-full overflow-x-auto max-w-full">
            {(['All', 'Person', 'Business', 'Clients', 'Prospects'] as const).map((scope) => (
              <button
                key={scope}
                type="button"
                onClick={() => setPersonScope(scope)}
                className={`px-4 py-2 min-h-[36px] text-xs font-semibold rounded-full whitespace-nowrap transition-colors ${
                  personScope === scope
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {scope === 'All'
                  ? `All People (${contacts.length})`
                  : scope === 'Person'
                    ? 'Personal'
                    : scope}
              </button>
            ))}
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5 p-1.5 bg-slate-200/60 dark:bg-slate-800/70 rounded-full overflow-x-auto max-w-full">
              {(['All', 'Clients', 'Prospects'] as const).map((scope) => (
                <button
                  key={scope}
                  type="button"
                  onClick={() => setCompanyScope(scope)}
                  className={`px-4 py-2 min-h-[36px] text-xs font-semibold rounded-full whitespace-nowrap transition-colors ${
                    companyScope === scope
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {scope === 'All' ? `All Companies (${companies.length})` : scope}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/60 rounded-full overflow-x-auto">
              {(['All', ...LEAD_COMPANY_SIZES] as const).map((sz) => (
                <button
                  key={sz}
                  type="button"
                  onClick={() => setCompanySizeFilter(sz)}
                  className={`px-3.5 py-1.5 text-xs font-semibold rounded-full whitespace-nowrap transition-colors ${
                    companySizeFilter === sz
                      ? 'bg-slate-900 dark:bg-blue-600 text-white shadow-2xs'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {sz === 'All' ? 'All Sizes' : sz}
                </button>
              ))}
            </div>
          </div>
        )}

        {canWrite && (
          <button
            type="button"
            onClick={() => (mode === 'people' ? openCreatePerson() : openCreateCompany())}
            className="inline-flex items-center justify-center gap-1.5 px-4 h-9 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{mode === 'people' ? 'New Person Profile' : 'New Company Profile'}</span>
          </button>
        )}
      </div>

      {/* Table */}
      {mode === 'people' ? (
        <DataTable
          data={filteredPeople}
          columns={peopleColumns}
          loading={loading}
          onRowClick={(p) => setSelectedPersonId(p.id, { push: true })}
          emptyTitle="No person profiles found"
          emptyDescription="Adding a Lead automatically creates a linked Person Profile here."
        />
      ) : (
        <DataTable
          data={filteredCompanies}
          columns={companyColumns}
          loading={loading}
          onRowClick={(c) => setSelectedCompanyId(c.id, { push: true })}
          emptyTitle="No company profiles found"
          emptyDescription="Adding a Business Lead automatically creates a linked Company Profile here."
        />
      )}

      {/* Person Profile Detail Drawer */}
      {selectedPerson && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-[1px] flex justify-end"
          onClick={() => setSelectedPersonId('')}
        >
          <div
            className="w-full max-w-xl h-full bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-blue-600 dark:text-blue-400">
                  {selectedPerson.profileType === 'business_contact' || selectedPersonCompany
                    ? 'Business Contact Profile'
                    : 'Person Profile'}
                </p>
                <h3 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100 truncate mt-0.5">
                  {selectedPerson.name}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {[selectedPerson.jobTitle || selectedPerson.role, selectedPerson.companyName || selectedPersonCompany?.name]
                    .filter(Boolean)
                    .join(' · ') || selectedPerson.email}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedPersonId('')}
                className="p-1.5 rounded-full text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-5">
              {/* Contact Channels */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2.5">
                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                    <Mail className="w-3.5 h-3.5 text-slate-400" />
                    Emails
                  </p>
                  {buildInitialChannels(selectedPerson.emails, selectedPerson.email, 'Work').map((em, i) => (
                    <div key={i} className="flex items-center justify-between gap-2 text-xs">
                      <span className="text-slate-400 shrink-0">{em.label}</span>
                      <a
                        href={`mailto:${em.value}`}
                        className="text-blue-600 dark:text-blue-400 hover:underline truncate"
                      >
                        {em.value}
                      </a>
                    </div>
                  ))}
                </div>

                <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2.5">
                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                    <Phone className="w-3.5 h-3.5 text-slate-400" />
                    Mobiles &amp; Direct
                  </p>
                  {buildInitialChannels(
                    selectedPerson.phones,
                    selectedPerson.phone || selectedPerson.whatsapp,
                    'Mobile',
                  )
                    .filter((ph) => ph.value)
                    .map((ph, i) => (
                      <div key={i} className="flex items-center justify-between gap-2 text-xs">
                        <span className="text-slate-400 shrink-0">{ph.label}</span>
                        <a
                          href={`tel:${ph.value}`}
                          className="font-mono text-slate-800 dark:text-slate-200 hover:underline truncate"
                        >
                          {ph.value}
                        </a>
                      </div>
                    ))}
                  {!selectedPerson.phone &&
                    !(selectedPerson.phones || []).some((p) => p.value?.trim()) && (
                      <p className="text-xs text-slate-400">No phone numbers saved yet.</p>
                    )}
                </div>
              </div>

              {/* Company Link */}
              {selectedPersonCompany && (
                <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[11px] font-medium text-slate-400">Linked Company Profile</p>
                    <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {selectedPersonCompany.name}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {[selectedPersonCompany.industry, selectedPersonCompany.country]
                        .filter(Boolean)
                        .join(' · ') || 'Organization'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedPersonId('');
                      onSwitchMode?.('companies');
                      setSelectedCompanyId(selectedPersonCompany.id, { push: true });
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 shrink-0"
                  >
                    <span>Open Company</span>
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {/* Linked Leads */}
              <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2">
                <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Linked Leads ({selectedPersonLeads.length})
                </p>
                {selectedPersonLeads.length === 0 ? (
                  <p className="text-xs text-slate-400">No leads associated with this profile.</p>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {selectedPersonLeads.map((ld) => (
                      <div key={ld.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                        <div>
                          <span className="font-semibold text-slate-800 dark:text-slate-200">
                            {ld.serviceInterest || ld.source}
                          </span>
                          <span className="text-slate-400 ml-2">
                            {ld.status} · Score {ld.leadScore ?? 0}
                          </span>
                        </div>
                        <span className="font-mono text-slate-600 dark:text-slate-300">
                          ${Number(ld.estMonthlyBudgetUsd || 0).toLocaleString()}/mo
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {selectedPerson.notes && (
                <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4">
                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 mb-1">
                    Profile Notes
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-300 whitespace-pre-wrap leading-relaxed">
                    {selectedPerson.notes}
                  </p>
                </div>
              )}
            </div>

            <div className="px-6 py-4 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70 dark:bg-slate-950/60">
              <div className="flex items-center gap-2">
                {canWrite && (
                  <button
                    type="button"
                    onClick={() => openEditPerson(selectedPerson)}
                    className="inline-flex items-center gap-1.5 px-3.5 h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    Edit Profile
                  </button>
                )}
              </div>

              {selectedPersonClientId ? (
                <button
                  type="button"
                  onClick={() => onOpenClient?.(selectedPersonClientId)}
                  className="inline-flex items-center gap-1.5 px-4 h-9 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
                >
                  <UserCheck className="w-3.5 h-3.5" />
                  <span>Open Client Profile</span>
                </button>
              ) : (
                canWrite &&
                onConvertPersonOrCompanyToClient && (
                  <button
                    type="button"
                    onClick={() =>
                      void onConvertPersonOrCompanyToClient({
                        name: selectedPersonCompany?.name || selectedPerson.name,
                        email: selectedPerson.email,
                        phone: selectedPerson.phone,
                        emails: buildInitialChannels(
                          selectedPerson.emails,
                          selectedPerson.email,
                          'Work',
                        ),
                        phones: buildInitialChannels(
                          selectedPerson.phones,
                          selectedPerson.phone || selectedPerson.whatsapp,
                          'Mobile',
                        ).filter((p) => p.value),
                        companyId: selectedPerson.companyId || undefined,
                        contactId: selectedPerson.id,
                        websiteUrl: selectedPersonCompany?.website,
                        industry: selectedPersonCompany?.industry,
                        companySize: selectedPersonCompany?.companySize,
                        country: selectedPerson.country || selectedPersonCompany?.country,
                        city: selectedPerson.city || selectedPersonCompany?.city,
                        sourceLeadId: selectedPerson.leadIds?.[0],
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-4 h-9 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
                  >
                    <UserCheck className="w-3.5 h-3.5" />
                    <span>Convert to Client Profile</span>
                  </button>
                )
              )}
            </div>
          </div>
        </div>
      )}

      {/* Company Profile Detail Drawer */}
      {selectedCompany && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-[1px] flex justify-end"
          onClick={() => setSelectedCompanyId('')}
        >
          <div
            className="w-full max-w-xl h-full bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-blue-600 dark:text-blue-400">
                  Company Profile
                </p>
                <h3 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100 truncate mt-0.5">
                  {selectedCompany.name}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {[
                    selectedCompany.industry,
                    selectedCompany.companySize ? `${selectedCompany.companySize} employees` : '',
                    [selectedCompany.city, selectedCompany.country].filter(Boolean).join(', '),
                  ]
                    .filter(Boolean)
                    .join(' · ') || 'Organization directory record'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedCompanyId('')}
                className="p-1.5 rounded-full text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-5">
              {/* Organization Meta */}
              <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2.5 text-xs">
                {selectedCompany.website && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-400 flex items-center gap-1.5">
                      <Globe className="w-3.5 h-3.5" /> Website
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        void openSafeExternalUrl(
                          /^https?:\/\//i.test(selectedCompany.website!)
                            ? selectedCompany.website!
                            : `https://${selectedCompany.website!}`,
                        )
                      }
                      className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline font-medium"
                    >
                      <span>{selectedCompany.website}</span>
                      <ExternalLink className="w-3 h-3" />
                    </button>
                  </div>
                )}
                {selectedCompany.address && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-400 flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5" /> Address
                    </span>
                    <span className="text-slate-700 dark:text-slate-200 text-right">
                      {selectedCompany.address}
                    </span>
                  </div>
                )}
                {buildInitialChannels(selectedCompany.emails, selectedCompany.email, 'Work')
                  .filter((e) => e.value)
                  .map((em, i) => (
                    <div key={`ce-${i}`} className="flex items-center justify-between gap-2">
                      <span className="text-slate-400">Email ({em.label})</span>
                      <a
                        href={`mailto:${em.value}`}
                        className="text-blue-600 dark:text-blue-400 hover:underline"
                      >
                        {em.value}
                      </a>
                    </div>
                  ))}
                {buildInitialChannels(selectedCompany.phones, selectedCompany.phone, 'Work')
                  .filter((p) => p.value)
                  .map((ph, i) => (
                    <div key={`cp-${i}`} className="flex items-center justify-between gap-2">
                      <span className="text-slate-400">Phone ({ph.label})</span>
                      <span className="font-mono text-slate-700 dark:text-slate-200">
                        {ph.value}
                      </span>
                    </div>
                  ))}
              </div>

              {/* Linked People in Company */}
              <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5 text-slate-400" />
                    <span>Stakeholders &amp; People ({selectedCompanyPeople.length})</span>
                  </p>
                  {canWrite && (
                    <button
                      type="button"
                      onClick={() => openCreatePerson(selectedCompany.id)}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      <Plus className="w-3 h-3" />
                      <span>Add Person</span>
                    </button>
                  )}
                </div>

                {selectedCompanyPeople.length === 0 ? (
                  <p className="text-xs text-slate-400">No people linked to this company yet.</p>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {selectedCompanyPeople.map((person) => (
                      <div
                        key={person.id}
                        className="py-2 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                            {person.name}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {[person.jobTitle || person.role, person.email].filter(Boolean).join(' · ')}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedCompanyId('');
                            onSwitchMode?.('people');
                            setSelectedPersonId(person.id, { push: true });
                          }}
                          className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline shrink-0"
                        >
                          View Person
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {selectedCompanyLeads.length > 0 && (
                <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2">
                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Associated Leads ({selectedCompanyLeads.length})
                  </p>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {selectedCompanyLeads.map((ld) => (
                      <div key={ld.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                        <div>
                          <span className="font-semibold text-slate-800 dark:text-slate-200">
                            {ld.name}
                          </span>
                          <span className="text-slate-400 ml-2">{ld.status}</span>
                        </div>
                        <span className="font-mono text-slate-600 dark:text-slate-300">
                          ${Number(ld.estMonthlyBudgetUsd || 0).toLocaleString()}/mo
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {selectedCompany.notes && (
                <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4">
                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 mb-1">
                    Company Notes
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-300 whitespace-pre-wrap leading-relaxed">
                    {selectedCompany.notes}
                  </p>
                </div>
              )}
            </div>

            <div className="px-6 py-4 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70 dark:bg-slate-950/60">
              {canWrite && (
                <button
                  type="button"
                  onClick={() => openEditCompany(selectedCompany)}
                  className="inline-flex items-center gap-1.5 px-3.5 h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  Edit Company
                </button>
              )}

              {selectedCompany.clientId ? (
                <button
                  type="button"
                  onClick={() => onOpenClient?.(selectedCompany.clientId!)}
                  className="inline-flex items-center gap-1.5 px-4 h-9 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
                >
                  <UserCheck className="w-3.5 h-3.5" />
                  <span>Open Client Profile</span>
                </button>
              ) : (
                canWrite &&
                onConvertPersonOrCompanyToClient && (
                  <button
                    type="button"
                    onClick={() => {
                      const primaryPerson = selectedCompanyPeople[0];
                      const companyEmails = buildInitialChannels(
                        selectedCompany.emails,
                        selectedCompany.email || primaryPerson?.email,
                        'Work',
                      ).filter((e) => e.value);
                      const companyPhones = buildInitialChannels(
                        selectedCompany.phones,
                        selectedCompany.phone || primaryPerson?.phone,
                        'Work',
                      ).filter((p) => p.value);
                      void onConvertPersonOrCompanyToClient({
                        name: selectedCompany.name,
                        email:
                          getPrimaryChannelValue(companyEmails) ||
                          primaryPerson?.email ||
                          `hello@${selectedCompany.name.toLowerCase().replace(/[^a-z0-9]/g, '') || 'company'}.com`,
                        phone: getPrimaryChannelValue(companyPhones),
                        emails: companyEmails,
                        phones: companyPhones,
                        companyId: selectedCompany.id,
                        contactId: primaryPerson?.id,
                        websiteUrl: selectedCompany.website,
                        industry: selectedCompany.industry,
                        companySize: selectedCompany.companySize,
                        country: selectedCompany.country,
                        city: selectedCompany.city,
                        sourceLeadId: selectedCompany.leadIds?.[0],
                      });
                    }}
                    className="inline-flex items-center gap-1.5 px-4 h-9 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
                  >
                    <UserCheck className="w-3.5 h-3.5" />
                    <span>Convert to Client Profile</span>
                  </button>
                )
              )}
            </div>
          </div>
        </div>
      )}

      {/* Person Profile Create / Edit Modal */}
      <Modal
        open={personModalOpen}
        onClose={() => setPersonModalOpen(false)}
        title={editingPerson ? 'Edit Person Profile' : 'New Person Profile'}
        size="lg"
      >
        <form onSubmit={(e) => void savePerson(e)} className="space-y-4">
          <div className="flex items-center gap-1.5 p-1 bg-slate-100 dark:bg-slate-800 rounded-full">
            <button
              type="button"
              onClick={() => setPersonForm((f) => ({ ...f, profileType: 'person' }))}
              className={`flex-1 py-2 text-xs font-semibold rounded-full inline-flex items-center justify-center gap-1.5 transition-colors ${
                personForm.profileType === 'person'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <User className="w-3.5 h-3.5" />
              <span>Person Profile</span>
            </button>
            <button
              type="button"
              onClick={() => setPersonForm((f) => ({ ...f, profileType: 'business_contact' }))}
              className={`flex-1 py-2 text-xs font-semibold rounded-full inline-flex items-center justify-center gap-1.5 transition-colors ${
                personForm.profileType === 'business_contact'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <Building2 className="w-3.5 h-3.5" />
              <span>Business Contact</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                Full Name *
              </label>
              <input
                type="text"
                required
                value={personForm.name}
                onChange={(e) => setPersonForm((f) => ({ ...f, name: e.target.value }))}
                className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                Role / Job Title
              </label>
              <input
                type="text"
                value={personForm.jobTitle}
                onChange={(e) => setPersonForm((f) => ({ ...f, jobTitle: e.target.value }))}
                placeholder="Founder, Marketing Head..."
                className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                Link Existing Company
              </label>
              <select
                value={personForm.companyId}
                onChange={(e) => {
                  const id = e.target.value;
                  const c = companyById.get(id);
                  setPersonForm((f) => ({
                    ...f,
                    companyId: id,
                    companyName: c ? c.name : f.companyName,
                    profileType: id ? 'business_contact' : f.profileType,
                  }));
                }}
                className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="">Standalone Person (No Company)</option>
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                Or Create Company Name
              </label>
              <input
                type="text"
                value={personForm.companyName}
                onChange={(e) =>
                  setPersonForm((f) => ({
                    ...f,
                    companyId: '',
                    companyName: e.target.value,
                  }))
                }
                placeholder="Acme Ventures"
                className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
          </div>

          <ContactChannelEditor
            kind="email"
            title="Email Addresses *"
            entries={personForm.emails}
            onChange={(emails) => setPersonForm((f) => ({ ...f, emails }))}
            requiredFirst
          />

          <ContactChannelEditor
            kind="phone"
            title="Mobile & Phone Numbers"
            entries={personForm.phones}
            onChange={(phones) => setPersonForm((f) => ({ ...f, phones }))}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                City
              </label>
              <input
                type="text"
                value={personForm.city}
                onChange={(e) => setPersonForm((f) => ({ ...f, city: e.target.value }))}
                className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                Country
              </label>
              <input
                type="text"
                value={personForm.country}
                onChange={(e) => setPersonForm((f) => ({ ...f, country: e.target.value }))}
                className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
              Notes
            </label>
            <textarea
              rows={2}
              value={personForm.notes}
              onChange={(e) => setPersonForm((f) => ({ ...f, notes: e.target.value }))}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setPersonModalOpen(false)}
              className="px-4 h-9 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingPerson}
              className="px-4 h-9 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold disabled:opacity-60"
            >
              {savingPerson ? 'Saving...' : editingPerson ? 'Save Person Profile' : 'Create Person Profile'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Company Profile Create / Edit Modal */}
      <Modal
        open={companyModalOpen}
        onClose={() => setCompanyModalOpen(false)}
        title={editingCompany ? 'Edit Company Profile' : 'New Company Profile'}
        size="lg"
      >
        <form onSubmit={(e) => void saveCompany(e)} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                Company Name *
              </label>
              <input
                type="text"
                required
                value={companyForm.name}
                onChange={(e) => setCompanyForm((f) => ({ ...f, name: e.target.value }))}
                className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                Website
              </label>
              <input
                type="text"
                value={companyForm.website}
                onChange={(e) => setCompanyForm((f) => ({ ...f, website: e.target.value }))}
                placeholder="https://company.com"
                className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                Industry
              </label>
              <input
                type="text"
                value={companyForm.industry}
                onChange={(e) => setCompanyForm((f) => ({ ...f, industry: e.target.value }))}
                placeholder="SaaS, E-Commerce..."
                className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                Team Size
              </label>
              <select
                value={companyForm.companySize}
                onChange={(e) =>
                  setCompanyForm((f) => ({
                    ...f,
                    companySize: e.target.value as LeadCompanySize | '',
                  }))
                }
                className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="">Select</option>
                {LEAD_COMPANY_SIZES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                Country
              </label>
              <input
                type="text"
                value={companyForm.country}
                onChange={(e) => setCompanyForm((f) => ({ ...f, country: e.target.value }))}
                placeholder="United States"
                className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
          </div>

          <ContactChannelEditor
            kind="email"
            title="Company Emails"
            entries={companyForm.emails}
            onChange={(emails) => setCompanyForm((f) => ({ ...f, emails }))}
          />

          <ContactChannelEditor
            kind="phone"
            title="Company Phone Numbers"
            entries={companyForm.phones}
            onChange={(phones) => setCompanyForm((f) => ({ ...f, phones }))}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                City
              </label>
              <input
                type="text"
                value={companyForm.city}
                onChange={(e) => setCompanyForm((f) => ({ ...f, city: e.target.value }))}
                className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                Street Address
              </label>
              <input
                type="text"
                value={companyForm.address}
                onChange={(e) => setCompanyForm((f) => ({ ...f, address: e.target.value }))}
                className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
              Notes
            </label>
            <textarea
              rows={2}
              value={companyForm.notes}
              onChange={(e) => setCompanyForm((f) => ({ ...f, notes: e.target.value }))}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setCompanyModalOpen(false)}
              className="px-4 h-9 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingCompany}
              className="px-4 h-9 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold disabled:opacity-60"
            >
              {savingCompany
                ? 'Saving...'
                : editingCompany
                  ? 'Save Company Profile'
                  : 'Create Company Profile'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
