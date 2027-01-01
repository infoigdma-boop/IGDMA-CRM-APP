import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  ArrowRightCircle,
  Building2,
  Calendar,
  Columns3,
  ExternalLink,
  Flame,
  Kanban,
  Mail,
  Phone,
  Plus,
  Snowflake,
  Table2,
  Target,
  Trash2,
  TrendingUp,
  User,
  UserCheck,
  Users,
} from 'lucide-react';
import type { DocumentData, QueryDocumentSnapshot } from 'firebase/firestore';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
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
} from '../services/firestoreService';
import { notifyActivity } from '../services/notificationService';
import { convertLeadToClientProfile, upsertProfilesForLead } from '../services/profileService';
import { openSafeExternalUrl } from '../utils/androidBridge';
import { updateHashQuery, useUrlQueryState } from '../utils/urlQuery';
import { DataTable, type ColumnDef } from '../components/ui/DataTable';
import { KpiCard } from '../components/ui/KpiCard';
import { Modal } from '../components/ui/Modal';
import { StatusBadge } from '../components/ui/StatusBadge';
import { useToast } from '../components/ui/Toast';
import { LeadDetailDrawer } from '../components/leads/LeadDetailDrawer';
import {
  buildInitialChannels,
  ContactChannelEditor,
  getPrimaryChannelValue,
  sanitizeChannelEntries,
} from '../components/crm/ContactChannelEditor';
import { ProfilesDirectory } from '../components/crm/ProfilesDirectory';
import {
  computeLeadScore,
  isSalesOrManagerRole,
  LEAD_AUTHORITIES,
  LEAD_COMPANY_SIZES,
  LEAD_SERVICE_INTERESTS,
  LEAD_SOURCES,
  LEAD_STATUSES,
  LEAD_TIMELINES,
  type AppTab,
  type ContactChannelEntry,
  type CrmCompany,
  type CrmLead,
  type LeadAuthority,
  type LeadCompanySize,
  type LeadServiceInterest,
  type LeadStatus,
  type LeadTimeline,
  type LeadType,
} from '../types/crm';

export type LeadsSubPage = 'all' | 'pipeline' | 'people' | 'companies';

interface LeadsPageProps {
  searchQuery: string;
  initialSubPage?: LeadsSubPage;
  onSubPageChange?: (sub: LeadsSubPage) => void;
  onNavigate?: (
    tab: AppTab,
    subPage?: string,
    queryParams?: Record<string, string | null | undefined>,
  ) => void;
}

type ScoreTierFilter = 'All' | 'Hot' | 'Warm' | 'Cold';

interface LeadFormState {
  leadType: LeadType;
  name: string;
  jobTitle: string;
  useCase: string;
  tags: string;
  country: string;
  city: string;
  emails: ContactChannelEntry[];
  phones: ContactChannelEntry[];
  companyId: string;
  companyName: string;
  websiteUrl: string;
  industry: string;
  companySize: LeadCompanySize | '';
  source: string;
  serviceInterest: LeadServiceInterest | '';
  estMonthlyBudgetUsd: string;
  budgetConfirmed: boolean;
  authorityLevel: LeadAuthority | '';
  timelineUrgency: LeadTimeline | '';
  estTraffic: string;
  utmSource: string;
  utmMedium: string;
  utmCampaign: string;
  landingPage: string;
  painPoints: string;
  followUpDate: string;
  status: LeadStatus;
  disqualifiedReason: string;
  notes: string;
  scoreOverride: boolean;
  manualScore: string;
}

const createEmptyForm = (): LeadFormState => ({
  leadType: 'business',
  name: '',
  jobTitle: '',
  useCase: '',
  tags: '',
  country: '',
  city: '',
  emails: [{ label: 'Work', value: '', primary: true }],
  phones: [{ label: 'Mobile', value: '', primary: true }],
  companyId: '',
  companyName: '',
  websiteUrl: '',
  industry: '',
  companySize: '',
  source: 'Inbound Web',
  serviceInterest: '',
  estMonthlyBudgetUsd: '2500',
  budgetConfirmed: false,
  authorityLevel: '',
  timelineUrgency: '',
  estTraffic: '',
  utmSource: '',
  utmMedium: '',
  utmCampaign: '',
  landingPage: '',
  painPoints: '',
  followUpDate: '',
  status: 'New',
  disqualifiedReason: '',
  notes: '',
  scoreOverride: false,
  manualScore: '50',
});

export const LeadsPage: React.FC<LeadsPageProps> = ({
  searchQuery,
  initialSubPage = 'all',
  onSubPageChange,
  onNavigate,
}) => {
  const { profile } = useAuth();
  const { formatMoney, formatDate } = useTheme();
  const { showToast } = useToast();

  const [subPage, setSubPage] = useState<LeadsSubPage>(initialSubPage);
  useEffect(() => {
    setSubPage(initialSubPage);
  }, [initialSubPage]);

  const selectSubPage = (next: LeadsSubPage) => {
    setSubPage(next);
    onSubPageChange?.(next);
  };

  const [leads, setLeads] = useState<CrmLead[]>([]);
  const [companies, setCompanies] = useState<CrmCompany[]>([]);
  const [cursor, setCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);

  // URL-synced Filters & Active Selections
  const [statusFilter, setStatusFilter] = useUrlQueryState('lstatus', 'All');
  const [sourceFilter, setSourceFilter] = useUrlQueryState('lsource', 'All');
  const [tierFilter, setTierFilter] = useUrlQueryState('ltier', 'All');
  const [typeFilter, setTypeFilter] = useUrlQueryState('ltype', 'All');
  const [viewMode, setViewMode] = useUrlQueryState('lview', 'table');
  const [selectedLeadId, setSelectedLeadId] = useUrlQueryState('lead', '');
  const [urlModal, setUrlModal] = useUrlQueryState('lmodal', '');

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<CrmLead | null>(null);
  const [form, setForm] = useState<LeadFormState>(createEmptyForm);
  const [saving, setSaving] = useState(false);
  const [convertingId, setConvertingId] = useState<string | null>(null);

  const canWrite = profile ? isSalesOrManagerRole(profile.role) : false;

  const loadPage = useCallback(
    async (append = false, last?: QueryDocumentSnapshot<DocumentData> | null) => {
      if (append) setLoadingMore(true);
      else setLoading(true);
      try {
        const [res, compRes] = await Promise.all([
          listCollectionPage<CrmLead>('crm_leads', [], 60, append ? last : null),
          append
            ? Promise.resolve(null)
            : listCollectionPage<CrmCompany>('crm_companies', [], 150).catch(() => ({
                items: [] as CrmCompany[],
              })),
        ]);
        setLeads((prev) => {
          const next = append ? [...prev, ...res.items] : res.items;
          return [...next].sort((a, b) => computeLeadScore(b).score - computeLeadScore(a).score);
        });
        if (compRes) setCompanies(compRes.items);
        setCursor(res.lastDoc);
        setHasMore(res.hasMore);
      } catch (err) {
        showToast('Could not load leads', 'error', err instanceof Error ? err.message : undefined);
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [showToast],
  );

  useEffect(() => {
    void loadPage(false);
  }, [loadPage]);

  useEffect(() => {
    if (urlModal === 'new' && canWrite && !modalOpen && !editing) {
      setEditing(null);
      setForm(createEmptyForm());
      setModalOpen(true);
    }
  }, [urlModal, canWrite, modalOpen, editing]);

  const selectedLead = useMemo(
    () => leads.find((l) => l.id === selectedLeadId) || null,
    [leads, selectedLeadId],
  );

  const companyById = useMemo(() => {
    const map = new Map<string, CrmCompany>();
    companies.forEach((c) => map.set(c.id, c));
    return map;
  }, [companies]);

  const formScorePreview = useMemo(
    () =>
      computeLeadScore({
        source: form.source,
        estMonthlyBudgetUsd: Math.max(0, Number(form.estMonthlyBudgetUsd) || 0),
        budgetConfirmed: form.budgetConfirmed,
        authorityLevel: form.authorityLevel || undefined,
        serviceInterest: form.serviceInterest || undefined,
        timelineUrgency: form.timelineUrgency || undefined,
        estTraffic: form.estTraffic.trim() ? Math.max(0, Number(form.estTraffic) || 0) : undefined,
        utmSource: form.utmSource,
        utmCampaign: form.utmCampaign,
        websiteUrl: form.websiteUrl,
        painPoints: form.painPoints,
        scoreOverride: form.scoreOverride,
        leadScore: form.scoreOverride ? Math.max(0, Math.min(100, Number(form.manualScore) || 0)) : undefined,
      }),
    [form],
  );

  const openCreate = () => {
    setEditing(null);
    setForm(createEmptyForm());
    setModalOpen(true);
    setUrlModal('new');
  };

  const openEdit = (lead: CrmLead) => {
    setEditing(lead);
    const computed = computeLeadScore(lead);
    setForm({
      leadType: lead.leadType || (lead.companyName?.trim() ? 'business' : 'person'),
      name: lead.name,
      jobTitle: lead.jobTitle || '',
      useCase: lead.useCase || '',
      tags: (lead.tags || []).join(', '),
      country: lead.country || '',
      city: lead.city || '',
      emails: buildInitialChannels(lead.emails, lead.email, 'Work'),
      phones: buildInitialChannels(lead.phones, lead.phone, 'Mobile'),
      companyId: lead.companyId || '',
      companyName: lead.companyName || '',
      websiteUrl: lead.websiteUrl || '',
      industry: lead.industry || '',
      companySize: lead.companySize || '',
      source: lead.source || 'Inbound Web',
      serviceInterest: lead.serviceInterest || '',
      estMonthlyBudgetUsd: String(lead.estMonthlyBudgetUsd ?? 0),
      budgetConfirmed: Boolean(lead.budgetConfirmed),
      authorityLevel: lead.authorityLevel || '',
      timelineUrgency: lead.timelineUrgency || '',
      estTraffic: lead.estTraffic !== undefined ? String(lead.estTraffic) : '',
      utmSource: lead.utmSource || '',
      utmMedium: lead.utmMedium || '',
      utmCampaign: lead.utmCampaign || '',
      landingPage: lead.landingPage || '',
      painPoints: lead.painPoints || '',
      followUpDate: lead.followUpDate || '',
      status: lead.status,
      disqualifiedReason: lead.disqualifiedReason || '',
      notes: lead.notes || '',
      scoreOverride: Boolean(lead.scoreOverride),
      manualScore: String(lead.leadScore ?? computed.score),
    });
    setModalOpen(true);
    setUrlModal('');
  };

  const closeModal = () => {
    setModalOpen(false);
    if (urlModal) setUrlModal('');
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !canWrite) return;

    const cleanEmails = sanitizeChannelEntries(form.emails, 'Work');
    const primaryEmail = getPrimaryChannelValue(cleanEmails);
    const cleanPhones = sanitizeChannelEntries(form.phones, 'Mobile');
    const primaryPhone = getPrimaryChannelValue(cleanPhones);

    if (!form.name.trim() || !primaryEmail) {
      showToast('Name and primary email are required', 'error');
      return;
    }
    if (form.leadType === 'business' && !form.companyName.trim() && !form.companyId) {
      showToast('Company name is required for a Business Lead', 'error');
      return;
    }

    const selectedComp = form.companyId ? companyById.get(form.companyId) : undefined;
    const resolvedCompanyName = (selectedComp?.name || form.companyName).trim();

    setSaving(true);
    try {
      const leadId = editing ? editing.id : makeId('lead');
      const budget = Math.max(0, Number(form.estMonthlyBudgetUsd) || 0);
      const traffic = form.estTraffic.trim() ? Math.max(0, Number(form.estTraffic) || 0) : undefined;
      const tags = form.tags
        .split(',')
        .map((t) => clampStr(t.trim(), 40))
        .filter(Boolean)
        .slice(0, 15);

      // Automatically create/update Person Profile & Company Profile
      const linked = await upsertProfilesForLead({
        leadId,
        leadType: form.leadType,
        name: form.name.trim(),
        email: primaryEmail,
        phone: primaryPhone || undefined,
        emails: cleanEmails,
        phones: cleanPhones,
        jobTitle: form.jobTitle.trim() || undefined,
        companyName: resolvedCompanyName || undefined,
        websiteUrl: form.websiteUrl.trim() || undefined,
        industry: form.industry.trim() || undefined,
        companySize: form.companySize || undefined,
        country: form.country.trim() || undefined,
        city: form.city.trim() || undefined,
        notes: form.notes.trim() || undefined,
        tags,
        existingCompanyId: form.companyId || editing?.companyId,
        existingContactId: editing?.contactId,
        ownerUid: profile.uid,
      });

      const commonPayload = stripUndefined({
        leadType: form.leadType,
        name: clampStr(form.name.trim(), 120),
        companyName: clampStr(resolvedCompanyName, 140),
        email: clampStr(primaryEmail, 200),
        phone: primaryPhone ? clampStr(primaryPhone, 40) : editing ? '' : undefined,
        emails: cleanEmails,
        phones: cleanPhones,
        contactId: linked.contactId || undefined,
        companyId: linked.companyId || undefined,
        country: form.country.trim() ? clampStr(form.country.trim(), 80) : editing ? '' : undefined,
        city: form.city.trim() ? clampStr(form.city.trim(), 80) : editing ? '' : undefined,
        useCase: form.useCase.trim() ? clampStr(form.useCase.trim(), 160) : editing ? '' : undefined,
        tags: tags.length > 0 ? tags : undefined,
        source: clampStr(form.source, 80),
        estMonthlyBudgetUsd: budget,
        estTraffic: traffic,
        status: form.status,
        notes: form.notes.trim() ? clampStr(form.notes.trim(), 2000) : editing ? '' : undefined,
        jobTitle: form.jobTitle.trim() ? clampStr(form.jobTitle.trim(), 100) : editing ? '' : undefined,
        websiteUrl: form.websiteUrl.trim() ? clampStr(form.websiteUrl.trim(), 240) : editing ? '' : undefined,
        industry: form.industry.trim() ? clampStr(form.industry.trim(), 80) : editing ? '' : undefined,
        companySize: form.companySize || undefined,
        serviceInterest: form.serviceInterest || undefined,
        painPoints: form.painPoints.trim() ? clampStr(form.painPoints.trim(), 1200) : editing ? '' : undefined,
        budgetConfirmed: form.budgetConfirmed,
        authorityLevel: form.authorityLevel || undefined,
        timelineUrgency: form.timelineUrgency || undefined,
        utmSource: form.utmSource.trim() ? clampStr(form.utmSource.trim(), 80) : editing ? '' : undefined,
        utmMedium: form.utmMedium.trim() ? clampStr(form.utmMedium.trim(), 80) : editing ? '' : undefined,
        utmCampaign: form.utmCampaign.trim() ? clampStr(form.utmCampaign.trim(), 120) : editing ? '' : undefined,
        landingPage: form.landingPage.trim() ? clampStr(form.landingPage.trim(), 240) : editing ? '' : undefined,
        leadScore: formScorePreview.score,
        scoreOverride: form.scoreOverride,
        followUpDate: form.followUpDate.trim() ? clampStr(form.followUpDate.trim(), 32) : editing ? '' : undefined,
        disqualifiedReason:
          form.status === 'Disqualified' && form.disqualifiedReason.trim()
            ? clampStr(form.disqualifiedReason.trim(), 240)
            : editing
              ? ''
              : undefined,
        updatedAt: serverTimestamp(),
      });

      if (editing) {
        await updateDocumentFields('crm_leads', editing.id, commonPayload);
        await writeAuditLog({
          action: 'UPDATE_LEAD',
          entityType: 'crm_leads',
          entityId: editing.id,
          summary: `Updated ${form.leadType} lead ${form.name} (score ${formScorePreview.score})`,
        });
        showToast('Lead & linked profiles updated', 'success');
      } else {
        await createDocumentWithId('crm_leads', leadId, {
          id: leadId,
          ...commonPayload,
          ownerUid: profile.uid,
          createdAt: serverTimestamp(),
        });
        await writeAuditLog({
          action: 'CREATE_LEAD',
          entityType: 'crm_leads',
          entityId: leadId,
          summary: `Created ${form.leadType} lead ${form.name} + linked profiles`,
        });
        void notifyActivity({
          eventType: 'project_created',
          category: 'team',
          title: `New ${formScorePreview.tier} ${form.leadType} lead: ${clampStr(resolvedCompanyName || form.name, 90)}`,
          body: `${profile.displayName} captured ${form.name} (${primaryEmail}, $${budget.toLocaleString()}/mo · Score ${formScorePreview.score}/100).`,
          linkTab: 'leads',
          actorUid: profile.uid,
          actorName: profile.displayName,
          notifyAgencyLeadership: true,
          amountLabel: `$${budget.toLocaleString()}/mo`,
        });
        showToast(
          'Lead & profiles created',
          'success',
          linked.companyId
            ? 'Person Profile & Company Profile automatically synced.'
            : 'Person Profile automatically synced.',
        );
      }

      closeModal();
      await loadPage(false);
    } catch (err) {
      showToast('Failed to save lead', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleQuickSave = async (leadId: string, patch: Record<string, unknown>) => {
    if (!canWrite) return;
    try {
      await updateDocumentFields('crm_leads', leadId, stripUndefined({
        ...patch,
        updatedAt: serverTimestamp(),
      }));
      await writeAuditLog({
        action: 'UPDATE_LEAD_QUALIFICATION',
        entityType: 'crm_leads',
        entityId: leadId,
        summary: `Updated qualification for lead ${leadId}`,
      });
      showToast('Qualification saved', 'success');
      await loadPage(false);
    } catch (err) {
      showToast('Could not save qualification', 'error', err instanceof Error ? err.message : undefined);
    }
  };

  const handleStageChange = async (lead: CrmLead, nextStatus: LeadStatus) => {
    if (!canWrite || lead.status === nextStatus) return;
    try {
      await updateDocumentFields('crm_leads', lead.id, {
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
      setLeads((prev) => prev.map((l) => (l.id === lead.id ? { ...l, status: nextStatus } : l)));
      showToast(`Moved to ${nextStatus}`, 'success');
    } catch (err) {
      showToast('Stage update failed', 'error', err instanceof Error ? err.message : undefined);
    }
  };

  const convertToDeal = async (lead: CrmLead) => {
    if (!profile || !canWrite) return;
    try {
      let companyId = lead.companyId || '';
      if (!companyId && lead.companyName?.trim()) {
        const ensured = await upsertProfilesForLead({
          leadId: lead.id,
          leadType: lead.leadType || 'business',
          name: lead.name,
          email: lead.email,
          phone: lead.phone,
          emails: buildInitialChannels(lead.emails, lead.email, 'Work'),
          phones: buildInitialChannels(lead.phones, lead.phone, 'Mobile'),
          companyName: lead.companyName,
          websiteUrl: lead.websiteUrl,
          industry: lead.industry,
          companySize: lead.companySize,
          ownerUid: profile.uid,
        });
        companyId = ensured.companyId;
      }

      const dealId = makeId('deal');
      const scoreMeta = computeLeadScore(lead);
      await createDocumentWithId(
        'crm_deals',
        dealId,
        stripUndefined({
          id: dealId,
          title: clampStr(
            `${lead.companyName || lead.name} ${lead.serviceInterest ? `${lead.serviceInterest} Retainer` : 'Growth Retainer'}`,
            160,
          ),
          companyId: companyId || undefined,
          contactId: lead.contactId || undefined,
          leadId: lead.id,
          valueUsd: Math.max(0, lead.estMonthlyBudgetUsd || 0),
          currency: 'USD',
          stage: lead.status === 'Qualified' ? 'Meeting' : 'New',
          probability: scoreMeta.score >= 70 ? 60 : 40,
          expectedCloseDate: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
          ownerUid: profile.uid,
          createdAt: serverTimestamp(),
        }),
      );
      await updateDocumentFields('crm_leads', lead.id, {
        status: 'Converted',
        updatedAt: serverTimestamp(),
      });
      await writeAuditLog({
        action: 'CONVERT_LEAD',
        entityType: 'crm_leads',
        entityId: lead.id,
        summary: `Converted lead ${lead.companyName || lead.name} into deal ${dealId}`,
      });
      void notifyActivity({
        eventType: 'project_created',
        category: 'finance',
        priority: 'important',
        title: `Lead moved to Deal: ${clampStr(lead.companyName || lead.name, 90)}`,
        body: `${profile.displayName} created pipeline deal for ${lead.name}.`,
        linkTab: 'deals',
        actorUid: profile.uid,
        actorName: profile.displayName,
        notifyAgencyLeadership: true,
      });
      showToast('Converted to deal', 'success', `${lead.companyName || lead.name} added to pipeline.`);
      setSelectedLeadId('');
      await loadPage(false);
    } catch (err) {
      showToast('Conversion failed', 'error', err instanceof Error ? err.message : undefined);
    }
  };

  const handleConvertToClient = async (lead: CrmLead) => {
    if (!profile || !canWrite) return;
    setConvertingId(lead.id);
    try {
      const newClientId = await convertLeadToClientProfile({
        lead,
        ownerUid: profile.uid,
        actorName: profile.displayName || profile.email,
      });

      void notifyActivity({
        eventType: 'project_created',
        category: 'team',
        priority: 'important',
        title: `New client converted: ${clampStr(lead.companyName || lead.name, 90)}`,
        body: `${profile.displayName} converted lead ${lead.name} into an active Client Profile.`,
        linkTab: 'clients',
        actorUid: profile.uid,
        actorName: profile.displayName,
        notifyAgencyLeadership: true,
      });

      showToast('Lead converted to Client Profile', 'success');
      setSelectedLeadId('');
      await loadPage(false);
      onNavigate?.('clients', 'all', { client: newClientId, ptab: 'overview' });
    } catch (err) {
      showToast('Client conversion failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setConvertingId(null);
    }
  };

  const handleConvertProfileToClient = async (opts: {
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
  }) => {
    if (!profile || !canWrite) return;
    try {
      if (opts.sourceLeadId) {
        const matchedLead = leads.find((l) => l.id === opts.sourceLeadId);
        if (matchedLead) {
          await handleConvertToClient(matchedLead);
          return;
        }
      }
      const newClientId = makeId('cli');
      await createDocumentWithId(
        'crm_clients',
        newClientId,
        stripUndefined({
          id: newClientId,
          name: clampStr(opts.name, 140),
          companyId: opts.companyId,
          primaryContactId: opts.contactId,
          primaryEmail: clampStr(opts.email, 200),
          primaryPhone: opts.phone ? clampStr(opts.phone, 40) : undefined,
          emails: opts.emails,
          phones: opts.phones,
          websiteUrl: opts.websiteUrl ? clampStr(opts.websiteUrl, 300) : undefined,
          industry: opts.industry ? clampStr(opts.industry, 100) : undefined,
          companySize: opts.companySize,
          city: opts.city ? clampStr(opts.city, 80) : undefined,
          country: clampStr(opts.country || 'United States', 80),
          accountTier: 'Standard',
          healthStatus: 'Healthy',
          accountManagerUid: profile.uid,
          currency: 'USD',
          status: 'Onboarding',
          totalRetainerUsd: 0,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
      );
      if (opts.contactId) {
        await updateDocumentFields('crm_contacts', opts.contactId, {
          clientId: newClientId,
          updatedAt: serverTimestamp(),
        }).catch(() => undefined);
      }
      if (opts.companyId) {
        await updateDocumentFields('crm_companies', opts.companyId, {
          clientId: newClientId,
          updatedAt: serverTimestamp(),
        }).catch(() => undefined);
      }
      await writeAuditLog({
        action: 'CREATE_CLIENT_FROM_PROFILE',
        entityType: 'crm_clients',
        entityId: newClientId,
        summary: `Converted profile "${opts.name}" into Client Profile.`,
      });
      showToast('Client Profile created', 'success');
      onNavigate?.('clients', 'all', { client: newClientId, ptab: 'overview' });
    } catch (err) {
      showToast('Conversion failed', 'error', err instanceof Error ? err.message : undefined);
    }
  };

  const handleDelete = async (lead: CrmLead) => {
    if (!canWrite) return;
    try {
      await deleteDocumentById('crm_leads', lead.id);
      await writeAuditLog({
        action: 'DELETE_LEAD',
        entityType: 'crm_leads',
        entityId: lead.id,
        summary: `Deleted lead ${lead.name}`,
      });
      showToast('Lead removed', 'success');
      if (selectedLeadId === lead.id) setSelectedLeadId('');
      await loadPage(false);
    } catch (err) {
      showToast('Delete failed', 'error', err instanceof Error ? err.message : undefined);
    }
  };

  const kpiStats = useMemo(() => {
    const active = leads.filter((l) => l.status !== 'Disqualified');
    const totalBudgetUsd = active.reduce((s, l) => s + (Number(l.estMonthlyBudgetUsd) || 0), 0);
    const qualifiedCount = leads.filter(
      (l) => l.status === 'Qualified' || l.status === 'Converted',
    ).length;
    const qualifiedRate = leads.length > 0 ? Math.round((qualifiedCount / leads.length) * 100) : 0;

    let scoreSum = 0;
    let hotCount = 0;
    let bantReadyCount = 0;
    const todayStr = new Date().toISOString().slice(0, 10);
    let dueSoonCount = 0;

    for (const l of leads) {
      const m = computeLeadScore(l);
      scoreSum += m.score;
      if (m.tier === 'Hot' && l.status !== 'Converted' && l.status !== 'Disqualified') hotCount += 1;
      if (m.bantCount >= 3) bantReadyCount += 1;
      if (
        l.followUpDate &&
        l.followUpDate <= todayStr &&
        l.status !== 'Converted' &&
        l.status !== 'Disqualified'
      ) {
        dueSoonCount += 1;
      }
    }

    const avgScore = leads.length > 0 ? Math.round(scoreSum / leads.length) : 0;
    return {
      totalBudgetUsd,
      activeCount: active.length,
      qualifiedCount,
      qualifiedRate,
      avgScore,
      bantReadyCount,
      hotCount,
      dueSoonCount,
    };
  }, [leads]);

  const uniqueSources = useMemo(() => {
    const set = new Set<string>(LEAD_SOURCES);
    for (const l of leads) {
      if (l.source) set.add(l.source);
    }
    return Array.from(set);
  }, [leads]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return leads.filter((l) => {
      if (statusFilter !== 'All' && l.status !== statusFilter) return false;
      if (sourceFilter !== 'All' && l.source !== sourceFilter) return false;
      const inferredType: LeadType = l.leadType || (l.companyName?.trim() ? 'business' : 'person');
      if (typeFilter !== 'All' && inferredType !== typeFilter) return false;
      const meta = computeLeadScore(l);
      if (tierFilter !== 'All' && meta.tier !== tierFilter) return false;
      if (q) {
        const extraEmails = (l.emails || []).map((e) => e.value.toLowerCase()).join(' ');
        const extraPhones = (l.phones || []).map((p) => p.value.toLowerCase()).join(' ');
        return (
          l.name.toLowerCase().includes(q) ||
          (l.companyName || '').toLowerCase().includes(q) ||
          l.email.toLowerCase().includes(q) ||
          (l.phone || '').toLowerCase().includes(q) ||
          extraEmails.includes(q) ||
          extraPhones.includes(q) ||
          l.source.toLowerCase().includes(q) ||
          (l.useCase || '').toLowerCase().includes(q) ||
          (l.utmCampaign || '').toLowerCase().includes(q) ||
          (l.serviceInterest || '').toLowerCase().includes(q) ||
          (l.painPoints || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [leads, statusFilter, sourceFilter, typeFilter, tierFilter, searchQuery]);

  const columns: ColumnDef<CrmLead>[] = [
    {
      key: 'name',
      header: 'Lead & Profile',
      render: (row) => {
        const lType = row.leadType || (row.companyName?.trim() ? 'business' : 'person');
        const emailCount = Math.max(1, (row.emails || []).filter((e) => e.value).length);
        const phoneCount = (row.phones || []).filter((p) => p.value).length || (row.phone ? 1 : 0);
        return (
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 min-w-0">
              <span
                title={lType === 'business' ? 'Business Lead' : 'Person Lead'}
                className="text-slate-400 shrink-0"
              >
                {lType === 'business' ? (
                  <Building2 className="w-3.5 h-3.5 text-indigo-500" />
                ) : (
                  <User className="w-3.5 h-3.5 text-blue-500" />
                )}
              </span>
              <p className="font-semibold text-slate-900 dark:text-slate-100 truncate">{row.name}</p>
              {row.jobTitle && (
                <span className="text-[11px] text-slate-400 truncate hidden xl:inline">
                  · {row.jobTitle}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
              {row.companyName ? `${row.companyName} · ` : 'Personal · '}
              {row.email}
              {emailCount > 1 ? ` (+${emailCount - 1})` : ''}
              {phoneCount > 0 ? ` · ${phoneCount} tel` : ''}
            </p>
          </div>
        );
      },
    },
    {
      key: 'attribution',
      header: 'Use Case & Attribution',
      render: (row) => (
        <div className="min-w-0 space-y-0.5">
          <p className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate">
            {row.useCase || row.serviceInterest || row.source}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate font-mono">
            {row.utmCampaign || row.utmSource || row.source}
          </p>
        </div>
      ),
    },
    {
      key: 'score',
      header: 'Score & BANT',
      render: (row) => {
        const meta = computeLeadScore(row);
        const tone =
          meta.tier === 'Hot'
            ? 'text-rose-700 dark:text-rose-400'
            : meta.tier === 'Warm'
              ? 'text-amber-700 dark:text-amber-400'
              : 'text-slate-500 dark:text-slate-400';
        return (
          <div className="space-y-0.5">
            <p className={`text-xs font-semibold font-mono tabular-nums inline-flex items-center gap-1 ${tone}`}>
              {meta.tier === 'Hot' ? (
                <Flame className="w-3.5 h-3.5 shrink-0" />
              ) : meta.tier === 'Warm' ? (
                <TrendingUp className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <Snowflake className="w-3.5 h-3.5 shrink-0" />
              )}
              {meta.tier} · {meta.score}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              BANT {meta.bantCount}/4{row.timelineUrgency ? ` · ${row.timelineUrgency}` : ''}
            </p>
          </div>
        );
      },
    },
    {
      key: 'budget',
      header: 'Est. Monthly',
      align: 'right',
      render: (row) => (
        <div className="text-right">
          <span className="font-mono tabular-nums text-xs font-semibold text-slate-900 dark:text-slate-100">
            {formatMoney(row.estMonthlyBudgetUsd, 'USD')}
          </span>
          <p className="text-[10px] text-slate-400">{row.budgetConfirmed ? 'Confirmed' : 'Estimated'}</p>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (row) => <StatusBadge status={row.status} />,
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (row) =>
        canWrite ? (
          <div className="flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
            {row.websiteUrl && (
              <button
                type="button"
                onClick={() =>
                  openSafeExternalUrl(
                    /^https?:\/\//i.test(row.websiteUrl!) ? row.websiteUrl! : `https://${row.websiteUrl}`,
                  )
                }
                title="Open Website"
                className="p-2 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <ExternalLink className="w-3.5 h-3.5" />
              </button>
            )}
            {row.convertedClientId ? (
              <button
                type="button"
                onClick={() => onNavigate?.('clients', 'all', { client: row.convertedClientId!, ptab: 'overview' })}
                title="Open Client Profile"
                className="px-2.5 py-1 rounded-lg text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 whitespace-nowrap"
              >
                Client Profile
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={convertingId === row.id}
                  onClick={() => void handleConvertToClient(row)}
                  title="Convert Lead to Client Profile"
                  className="px-2.5 py-1 rounded-lg text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 inline-flex items-center gap-1 whitespace-nowrap disabled:opacity-50"
                >
                  <UserCheck className="w-3.5 h-3.5" />
                  <span>{convertingId === row.id ? '...' : 'To Client'}</span>
                </button>
                {row.status !== 'Converted' && (
                  <button
                    type="button"
                    onClick={() => void convertToDeal(row)}
                    title="Convert to Deal"
                    className="p-2 rounded-lg text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/40"
                  >
                    <ArrowRightCircle className="w-4 h-4" />
                  </button>
                )}
              </>
            )}
            <button
              type="button"
              onClick={() => void handleDelete(row)}
              title="Delete Lead"
              className="p-2 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        ) : null,
    },
  ];

  const showingBoard = subPage === 'pipeline' || viewMode === 'board';

  return (
    <div className="space-y-4">
      {/* Sub-Page Directory Bar (999px Full-Round Pill Switcher) */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1.5 p-1.5 bg-slate-200/70 dark:bg-slate-800/80 rounded-full overflow-x-auto max-w-full">
          {(
            [
              { id: 'all', label: `All Leads (${leads.length})`, icon: Table2 },
              { id: 'pipeline', label: 'Lead Pipeline', icon: Kanban },
              { id: 'people', label: 'Person Profiles', icon: Users },
              { id: 'companies', label: `Company Profiles (${companies.length})`, icon: Building2 },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = subPage === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => selectSubPage(item.id)}
                className={`px-4 py-2 min-h-[36px] text-xs font-semibold rounded-full whitespace-nowrap inline-flex items-center gap-1.5 transition-colors ${
                  active
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        {(subPage === 'all' || subPage === 'pipeline') && canWrite && (
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center justify-center gap-1.5 px-4 h-9 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold whitespace-nowrap shrink-0 self-start sm:self-auto"
          >
            <Plus className="w-4 h-4" />
            Add Lead
          </button>
        )}
      </div>

      {subPage === 'people' || subPage === 'companies' ? (
        <ProfilesDirectory
          mode={subPage}
          searchQuery={searchQuery}
          canWrite={canWrite}
          onOpenClient={(clientId) =>
            onNavigate?.('clients', 'all', { client: clientId, ptab: 'overview' })
          }
          onConvertPersonOrCompanyToClient={handleConvertProfileToClient}
          onSwitchMode={(next) => selectSubPage(next)}
        />
      ) : (
        <>
          {/* 1. Marketer KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4">
            <KpiCard
              label="Monthly Pipeline"
              value={loading ? '—' : formatMoney(kpiStats.totalBudgetUsd, 'USD')}
              helper={`${kpiStats.activeCount} active prospects`}
              icon={<TrendingUp className="w-4 h-4" />}
            />
            <KpiCard
              label="Qualified Rate"
              value={loading ? '—' : `${kpiStats.qualifiedRate}%`}
              helper={`${kpiStats.qualifiedCount} qualified / converted`}
              icon={<Target className="w-4 h-4" />}
            />
            <KpiCard
              label="Avg Lead Score"
              value={loading ? '—' : `${kpiStats.avgScore}/100`}
              helper={`${kpiStats.bantReadyCount} BANT ready (3+/4)`}
              icon={<TrendingUp className="w-4 h-4" />}
            />
            <KpiCard
              label="Hot Leads Ready"
              value={loading ? '—' : kpiStats.hotCount}
              helper={
                kpiStats.dueSoonCount > 0
                  ? `${kpiStats.dueSoonCount} follow-up due`
                  : 'Score 70+ priority'
              }
              icon={<Flame className="w-4 h-4" />}
            />
          </div>

          {/* 2. Stage Pill Strip + Type/Channel/Tier Filters + View Switch */}
          <div className="flex flex-col gap-3">
            <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
              <div className="flex items-center gap-1.5 p-1.5 bg-slate-200/60 dark:bg-slate-800/70 rounded-full overflow-x-auto max-w-full">
                {(['All', ...LEAD_STATUSES] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setStatusFilter(s)}
                    className={`px-4 py-2 min-h-[36px] text-xs font-semibold rounded-full whitespace-nowrap transition-colors ${
                      statusFilter === s
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {s}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                {/* Person vs Business Filter Pills */}
                <div className="inline-flex items-center p-1 rounded-full bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700">
                  {(
                    [
                      { id: 'All', label: 'All Types' },
                      { id: 'person', label: 'Person' },
                      { id: 'business', label: 'Business' },
                    ] as const
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setTypeFilter(t.id)}
                      className={`px-3.5 py-1.5 text-xs font-semibold rounded-full whitespace-nowrap transition-colors ${
                        typeFilter === t.id
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-2xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>

                <select
                  aria-label="Filter by source"
                  value={sourceFilter}
                  onChange={(e) => setSourceFilter(e.target.value)}
                  className="h-9 px-3 text-xs rounded-full border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 w-full sm:w-auto min-w-0 max-w-full sm:max-w-[200px] truncate"
                >
                  <option value="All">All Sources</option>
                  {uniqueSources.map((src) => (
                    <option key={src} value={src}>
                      {src}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Filter by lead temperature"
                  value={tierFilter}
                  onChange={(e) => setTierFilter(e.target.value as ScoreTierFilter)}
                  className="h-9 px-3 text-xs rounded-full border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 w-full sm:w-auto min-w-0 max-w-full truncate"
                >
                  <option value="All">All Scores</option>
                  <option value="Hot">Hot (70+)</option>
                  <option value="Warm">Warm (40–69)</option>
                  <option value="Cold">Cold (&lt;40)</option>
                </select>

                {subPage === 'all' && (
                  <div className="inline-flex items-center p-1 rounded-full border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900">
                    <button
                      type="button"
                      onClick={() => setViewMode('table')}
                      aria-label="Table view"
                      className={`px-3.5 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                        viewMode === 'table'
                          ? 'bg-slate-900 dark:bg-blue-600 text-white'
                          : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      <Table2 className="w-3.5 h-3.5" />
                      <span>Table</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewMode('board')}
                      aria-label="Pipeline board view"
                      className={`px-3.5 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                        viewMode === 'board'
                          ? 'bg-slate-900 dark:bg-blue-600 text-white'
                          : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      <Columns3 className="w-3.5 h-3.5" />
                      <span>Board</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* 3. Main Content: High-Density Table OR Upgraded Pipeline Board */}
          {!showingBoard ? (
            <DataTable
              columns={columns}
              data={filtered}
              loading={loading}
              hasMore={hasMore}
              loadingMore={loadingMore}
              onLoadMore={() => void loadPage(true, cursor)}
              onRowClick={(lead) => setSelectedLeadId(lead.id, { push: true })}
              emptyTitle="No matching leads"
              emptyDescription="Capture a Person Lead or Business Lead with multi-channel contacts to automatically build profiles."
              emptyActionLabel={canWrite ? 'Add First Lead' : undefined}
              onEmptyAction={canWrite ? openCreate : undefined}
            />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-3 xl:grid-cols-5 gap-3.5 items-start">
              {LEAD_STATUSES.map((stage, stageIndex) => {
                const stageLeads = filtered.filter((l) => l.status === stage);
                const stageTotal = stageLeads.reduce(
                  (s, l) => s + (Number(l.estMonthlyBudgetUsd) || 0),
                  0,
                );
                const nextStage =
                  stageIndex < LEAD_STATUSES.length - 2 ? LEAD_STATUSES[stageIndex + 1] : null;
                return (
                  <section
                    key={stage}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 overflow-hidden flex flex-col"
                  >
                    <div className="px-3.5 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <StatusBadge status={stage} />
                          <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                            ({stageLeads.length})
                          </span>
                        </div>
                        <p className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 mt-0.5">
                          {formatMoney(stageTotal, 'USD')}/mo
                        </p>
                      </div>
                    </div>

                    <div className="p-2.5 space-y-2.5 min-h-[160px]">
                      {stageLeads.map((lead) => {
                        const meta = computeLeadScore(lead);
                        const lType =
                          lead.leadType || (lead.companyName?.trim() ? 'business' : 'person');
                        const tone =
                          meta.tier === 'Hot'
                            ? 'text-rose-700 dark:text-rose-400'
                            : meta.tier === 'Warm'
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-slate-500 dark:text-slate-400';

                        return (
                          <div
                            key={lead.id}
                            onClick={() => setSelectedLeadId(lead.id, { push: true })}
                            className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 space-y-2 cursor-pointer hover:border-blue-400 dark:hover:border-blue-600 transition-colors"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="flex items-center gap-1">
                                  {lType === 'business' ? (
                                    <Building2 className="w-3 h-3 text-indigo-500 shrink-0" />
                                  ) : (
                                    <User className="w-3 h-3 text-blue-500 shrink-0" />
                                  )}
                                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                                    {lead.companyName || lead.name}
                                  </p>
                                </div>
                                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                  {lead.companyName ? lead.name : lType === 'person' ? 'Person Lead' : ''}
                                  {lead.jobTitle ? ` · ${lead.jobTitle}` : ''}
                                </p>
                              </div>
                              <span className={`font-mono text-[11px] font-bold tabular-nums shrink-0 ${tone}`}>
                                {meta.tier} {meta.score}
                              </span>
                            </div>

                            <div className="flex items-center justify-between gap-2 text-[11px]">
                              <span className="font-mono tabular-nums font-semibold text-slate-800 dark:text-slate-200">
                                {formatMoney(lead.estMonthlyBudgetUsd, 'USD')}/mo
                              </span>
                              <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                                BANT {meta.bantCount}/4
                              </span>
                            </div>

                            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                              {lead.useCase || lead.serviceInterest || lead.source}
                            </p>

                            <div className="flex items-center justify-between text-[10px] text-slate-400">
                              <span className="inline-flex items-center gap-1 truncate">
                                <Mail className="w-3 h-3" />
                                {(lead.emails || []).length || 1}
                                {(lead.phones || []).some((p) => p.value) || lead.phone ? (
                                  <>
                                    <span className="mx-0.5">·</span>
                                    <Phone className="w-3 h-3" />
                                    {(lead.phones || []).filter((p) => p.value).length || 1}
                                  </>
                                ) : null}
                              </span>
                              {lead.followUpDate && (
                                <span className="font-mono tabular-nums inline-flex items-center gap-1">
                                  <Calendar className="w-3 h-3" />
                                  {lead.followUpDate}
                                </span>
                              )}
                            </div>

                            {canWrite && (
                              <div
                                className="pt-1.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-1.5"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <select
                                  aria-label={`Move ${lead.companyName || lead.name} stage`}
                                  value={lead.status}
                                  onChange={(e) =>
                                    void handleStageChange(lead, e.target.value as LeadStatus)
                                  }
                                  className="h-7 px-1.5 text-[11px] rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200"
                                >
                                  {LEAD_STATUSES.map((s) => (
                                    <option key={s} value={s}>
                                      {s}
                                    </option>
                                  ))}
                                </select>
                                <div className="flex items-center gap-1.5">
                                  {nextStage && (
                                    <button
                                      type="button"
                                      onClick={() => void handleStageChange(lead, nextStage)}
                                      title={`Advance to ${nextStage}`}
                                      className="p-1 rounded text-slate-500 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/30"
                                    >
                                      <ArrowRight className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                  {lead.convertedClientId ? (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onNavigate?.('clients', 'all', {
                                          client: lead.convertedClientId!,
                                          ptab: 'overview',
                                        })
                                      }
                                      className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 hover:underline whitespace-nowrap"
                                    >
                                      Client
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      disabled={convertingId === lead.id}
                                      onClick={() => void handleConvertToClient(lead)}
                                      className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 hover:underline whitespace-nowrap disabled:opacity-50"
                                    >
                                      {convertingId === lead.id ? '...' : 'To Client'}
                                    </button>
                                  )}
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}

                      {stageLeads.length === 0 && (
                        <p className="py-6 text-center text-[11px] text-slate-400">
                          No leads in {stage}
                        </p>
                      )}
                    </div>
                  </section>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* Slide-Over Detail & Qualification Drawer */}
      <LeadDetailDrawer
        lead={selectedLead}
        canWrite={canWrite}
        onClose={() => setSelectedLeadId('')}
        onEditFull={(lead) => {
          setSelectedLeadId('');
          openEdit(lead);
        }}
        onQuickSave={handleQuickSave}
        onConvertToDeal={convertToDeal}
        onConvertToClient={handleConvertToClient}
        onOpenPersonProfile={(contactId) => {
          setSelectedLeadId('');
          selectSubPage('people');
          updateHashQuery({ person: contactId }, { push: true });
        }}
        onOpenCompanyProfile={(companyId) => {
          setSelectedLeadId('');
          selectSubPage('companies');
          updateHashQuery({ company: companyId }, { push: true });
        }}
        onOpenClientProfile={(clientId) => {
          setSelectedLeadId('');
          onNavigate?.('clients', 'all', { client: clientId, ptab: 'overview' });
        }}
        onDelete={handleDelete}
      />

      {/* Structured Lead Add / Edit Modal (Person vs Business + Multi-Contact + Auto Profiles) */}
      <Modal
        open={modalOpen}
        onClose={closeModal}
        title={editing ? `Edit Lead · ${editing.name}` : 'New Lead & Auto Profile'}
        description="Adding a lead automatically creates/updates its linked Person Profile & Company Profile."
        size="lg"
        footer={
          <div className="w-full flex items-center justify-between gap-3 flex-wrap">
            <div className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
              Live Score:{' '}
              <span className="font-bold text-slate-900 dark:text-slate-100">
                {formScorePreview.score}/100 ({formScorePreview.tier})
              </span>{' '}
              · BANT {formScorePreview.bantCount}/4
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={closeModal}
                className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="submit"
                form="lead-form"
                disabled={saving}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-60"
              >
                {saving ? 'Saving...' : editing ? 'Save Changes' : 'Create Lead & Profile'}
              </button>
            </div>
          </div>
        }
      >
        <form id="lead-form" onSubmit={(e) => void handleSave(e)} className="space-y-5">
          {/* Lead Classification: Person Lead vs Business Lead */}
          <div className="space-y-1.5">
            <span className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Lead Classification
            </span>
            <div className="flex items-center gap-1.5 p-1 bg-slate-100 dark:bg-slate-800 rounded-full">
              <button
                type="button"
                onClick={() => setForm((f) => ({ ...f, leadType: 'person' }))}
                className={`flex-1 py-2 text-xs font-semibold rounded-full inline-flex items-center justify-center gap-1.5 transition-colors ${
                  form.leadType === 'person'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <User className="w-3.5 h-3.5" />
                <span>Person Lead</span>
              </button>
              <button
                type="button"
                onClick={() => setForm((f) => ({ ...f, leadType: 'business' }))}
                className={`flex-1 py-2 text-xs font-semibold rounded-full inline-flex items-center justify-center gap-1.5 transition-colors ${
                  form.leadType === 'business'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <Building2 className="w-3.5 h-3.5" />
                <span>Business Lead</span>
              </button>
            </div>
          </div>

          {/* Section 1: Person Identity & Use Case */}
          <fieldset className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
            <legend className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              1. Person Identity &amp; Use Case
            </legend>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Full Name *
                </label>
                <input
                  required
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="e.g. Sarah Jenkins"
                  className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Job Title / Role
                </label>
                <input
                  value={form.jobTitle}
                  onChange={(e) => setForm({ ...form, jobTitle: e.target.value })}
                  placeholder={form.leadType === 'person' ? 'Freelancer / Creator / Investor' : 'Head of Growth, Founder'}
                  className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Real Use Case
                </label>
                <input
                  value={form.useCase}
                  onChange={(e) => setForm({ ...form, useCase: e.target.value })}
                  placeholder="e.g. Scale Shopify ROAS, Local SEO Audit"
                  className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Tags (comma separated)
                </label>
                <input
                  value={form.tags}
                  onChange={(e) => setForm({ ...form, tags: e.target.value })}
                  placeholder="e.g. saas, urgent, q2-launch"
                  className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  City
                </label>
                <input
                  value={form.city}
                  onChange={(e) => setForm({ ...form, city: e.target.value })}
                  placeholder="New York"
                  className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Country
                </label>
                <input
                  value={form.country}
                  onChange={(e) => setForm({ ...form, country: e.target.value })}
                  placeholder="United States"
                  className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
            </div>
          </fieldset>

          {/* Section 2: Multi-Channel Contact (2+ Emails & Mobiles) */}
          <fieldset className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
            <legend className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              2. Contact Channels (Add 2+ Emails &amp; Mobiles)
            </legend>
            <div className="space-y-3.5">
              <ContactChannelEditor
                kind="email"
                title="Email Addresses *"
                entries={form.emails}
                onChange={(emails) => setForm((f) => ({ ...f, emails }))}
                requiredFirst
              />
              <ContactChannelEditor
                kind="phone"
                title="Mobile &amp; Phone Numbers"
                entries={form.phones}
                onChange={(phones) => setForm((f) => ({ ...f, phones }))}
              />
            </div>
          </fieldset>

          {/* Section 3: Company Section */}
          <fieldset className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
            <legend className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              3. Company Section{' '}
              {form.leadType === 'person' ? '(Optional for Person Lead)' : '(Creates / Links Company Profile)'}
            </legend>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Link Existing Company Profile
                </label>
                <select
                  value={form.companyId}
                  onChange={(e) => {
                    const id = e.target.value;
                    const comp = id ? companyById.get(id) : undefined;
                    setForm((f) => ({
                      ...f,
                      companyId: id,
                      companyName: comp ? comp.name : f.companyName,
                      websiteUrl: comp?.website || f.websiteUrl,
                      industry: comp?.industry || f.industry,
                      companySize: comp?.companySize || f.companySize,
                    }));
                  }}
                  className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                >
                  <option value="">
                    {form.leadType === 'person' ? 'None / Create new below' : 'Create new Company Profile'}
                  </option>
                  {companies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Company / Brand Name {form.leadType === 'business' ? '*' : ''}
                </label>
                <input
                  required={form.leadType === 'business' && !form.companyId}
                  value={form.companyName}
                  onChange={(e) =>
                    setForm({ ...form, companyId: '', companyName: e.target.value })
                  }
                  placeholder={form.leadType === 'person' ? 'Optional organization' : 'Acme Growth Labs'}
                  className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Website URL
                </label>
                <input
                  value={form.websiteUrl}
                  onChange={(e) => setForm({ ...form, websiteUrl: e.target.value })}
                  placeholder="https://example.com"
                  className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Industry
                </label>
                <input
                  value={form.industry}
                  onChange={(e) => setForm({ ...form, industry: e.target.value })}
                  placeholder="e.g. SaaS, eCommerce, Healthcare"
                  className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Company Size
                </label>
                <select
                  value={form.companySize}
                  onChange={(e) =>
                    setForm({ ...form, companySize: e.target.value as LeadCompanySize | '' })
                  }
                  className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                >
                  <option value="">Select size</option>
                  {LEAD_COMPANY_SIZES.map((sz) => (
                    <option key={sz} value={sz}>
                      {sz} employees
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </fieldset>

          {/* Section 4: BANT Qualification */}
          <fieldset className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
            <legend className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              4. BANT Qualification
            </legend>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Est. Monthly Budget (USD)
                </label>
                <input
                  type="number"
                  min="0"
                  value={form.estMonthlyBudgetUsd}
                  onChange={(e) => setForm({ ...form, estMonthlyBudgetUsd: e.target.value })}
                  className="w-full h-9 px-3 text-sm font-mono tabular-nums rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
              <div className="flex items-end">
                <label className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 flex items-center justify-between gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
                  <span>Budget Approved / Confirmed</span>
                  <input
                    type="checkbox"
                    checked={form.budgetConfirmed}
                    onChange={(e) => setForm({ ...form, budgetConfirmed: e.target.checked })}
                    className="rounded border-slate-300 dark:border-slate-600"
                  />
                </label>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Authority Level
                </label>
                <select
                  value={form.authorityLevel}
                  onChange={(e) => setForm({ ...form, authorityLevel: e.target.value as LeadAuthority | '' })}
                  className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                >
                  <option value="">Select buying authority</option>
                  {LEAD_AUTHORITIES.map((a) => (
                    <option key={a} value={a}>
                      {a}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Timeline Urgency
                </label>
                <select
                  value={form.timelineUrgency}
                  onChange={(e) => setForm({ ...form, timelineUrgency: e.target.value as LeadTimeline | '' })}
                  className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                >
                  <option value="">Select timeline</option>
                  {LEAD_TIMELINES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Primary Service Interest
                </label>
                <select
                  value={form.serviceInterest}
                  onChange={(e) =>
                    setForm({ ...form, serviceInterest: e.target.value as LeadServiceInterest | '' })
                  }
                  className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                >
                  <option value="">Select service</option>
                  {LEAD_SERVICE_INTERESTS.map((svc) => (
                    <option key={svc} value={svc}>
                      {svc}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Lead Status
                </label>
                <select
                  value={form.status}
                  onChange={(e) => setForm({ ...form, status: e.target.value as LeadStatus })}
                  className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                >
                  {LEAD_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </fieldset>

          {/* Section 5: Attribution & UTM */}
          <fieldset className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
            <legend className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              5. Attribution &amp; UTM Tracking
            </legend>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Lead Source
                </label>
                <select
                  value={form.source}
                  onChange={(e) => setForm({ ...form, source: e.target.value })}
                  className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                >
                  {LEAD_SOURCES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Est. Monthly Traffic
                </label>
                <input
                  type="number"
                  min="0"
                  value={form.estTraffic}
                  onChange={(e) => setForm({ ...form, estTraffic: e.target.value })}
                  placeholder="Optional"
                  className="w-full h-9 px-3 text-sm font-mono tabular-nums rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  utm_source
                </label>
                <input
                  value={form.utmSource}
                  onChange={(e) => setForm({ ...form, utmSource: e.target.value })}
                  placeholder="google, linkedin, newsletter"
                  className="w-full h-9 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  utm_medium
                </label>
                <input
                  value={form.utmMedium}
                  onChange={(e) => setForm({ ...form, utmMedium: e.target.value })}
                  placeholder="cpc, paid_social, organic"
                  className="w-full h-9 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  utm_campaign
                </label>
                <input
                  value={form.utmCampaign}
                  onChange={(e) => setForm({ ...form, utmCampaign: e.target.value })}
                  placeholder="q4_saas_audit_promo"
                  className="w-full h-9 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Landing Page Path
                </label>
                <input
                  value={form.landingPage}
                  onChange={(e) => setForm({ ...form, landingPage: e.target.value })}
                  placeholder="/seo-audit-offer"
                  className="w-full h-9 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
            </div>
          </fieldset>

          {/* Section 6: Pain Points, Follow-Up & Notes */}
          <fieldset className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
            <legend className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              6. Pain Points, Follow-Up &amp; Notes
            </legend>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Marketing Pain Points &amp; Goals
              </label>
              <textarea
                rows={2}
                value={form.painPoints}
                onChange={(e) => setForm({ ...form, painPoints: e.target.value })}
                placeholder="Rising blended CAC, weak landing page conversion, need scalable SEO content engine..."
                className="w-full p-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Next Follow-Up Date
                </label>
                <input
                  type="date"
                  value={form.followUpDate}
                  onChange={(e) => setForm({ ...form, followUpDate: e.target.value })}
                  className="w-full h-9 px-3 text-sm font-mono tabular-nums rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>

              {form.status === 'Disqualified' ? (
                <div>
                  <label className="block text-xs font-medium text-rose-700 dark:text-rose-400 mb-1">
                    Disqualification Reason
                  </label>
                  <input
                    value={form.disqualifiedReason}
                    onChange={(e) => setForm({ ...form, disqualifiedReason: e.target.value })}
                    placeholder="Budget too low, wrong ICP..."
                    className="w-full h-9 px-3 text-sm rounded-lg border border-rose-300 dark:border-rose-800 bg-white dark:bg-slate-800"
                  />
                </div>
              ) : (
                <div className="flex items-end gap-2">
                  <label className="flex-1 h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 flex items-center justify-between gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
                    <span>Manual Score Override</span>
                    <input
                      type="checkbox"
                      checked={form.scoreOverride}
                      onChange={(e) => setForm({ ...form, scoreOverride: e.target.checked })}
                      className="rounded border-slate-300 dark:border-slate-600"
                    />
                  </label>
                  {form.scoreOverride && (
                    <input
                      type="number"
                      min="0"
                      max="100"
                      value={form.manualScore}
                      onChange={(e) => setForm({ ...form, manualScore: e.target.value })}
                      className="w-16 h-9 px-2 text-sm font-mono tabular-nums text-center rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                  )}
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Internal Notes
              </label>
              <textarea
                rows={2}
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                className="w-full p-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
            </div>
          </fieldset>
        </form>
      </Modal>
    </div>
  );
};
