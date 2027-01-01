import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Building2,
  CheckSquare,
  Eye,
  MessageSquarePlus,
  Pencil,
  Plus,
  Square,
  Trash2,
  Users,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useSiteConfig } from '../context/SiteConfigContext';
import {
  clampStr,
  createDocumentWithId,
  deleteDocumentById,
  listCollectionPage,
  makeId,
  serverTimestamp,
  stripUndefined,
  updateDocumentFields,
  where,
  writeAuditLog,
} from '../services/firestoreService';
import { createChatRoom } from '../services/ichatService';
import { submitApprovalRequest } from '../services/approvalService';
import { notifyActivity, sendUserInvitationEmail } from '../services/notificationService';
import { upsertProfilesForLead } from '../services/profileService';
import { getEffectiveClientIds } from '../utils/clientScope';
import { updateHashQuery, useUrlQueryState } from '../utils/urlQuery';
import { ClientDetailDrawer } from '../components/clients/ClientDetailDrawer';
import { ProfileEditorPanel } from '../components/profile/ProfileEditorPanel';
import {
  buildInitialChannels,
  ContactChannelEditor,
  getPrimaryChannelValue,
  sanitizeChannelEntries,
} from '../components/crm/ContactChannelEditor';
import { ProfilesDirectory } from '../components/crm/ProfilesDirectory';
import { DataTable, type ColumnDef } from '../components/ui/DataTable';
import { KpiCard } from '../components/ui/KpiCard';
import { Modal } from '../components/ui/Modal';
import { StatusBadge } from '../components/ui/StatusBadge';
import { useToast } from '../components/ui/Toast';
import {
  ALL_CURRENCIES,
  canViewFinanceRole,
  isOwnerOrAdminRole,
  isSalesOrManagerRole,
  isStaffRole,
  LEAD_COMPANY_SIZES,
  type AppTab,
  type ClientAccountTier,
  type ClientHealthStatus,
  type ClientStatus,
  type ContactChannelEntry,
  type CrmApprovalRequest,
  type CrmAuditLog,
  type CrmClient,
  type CrmCompany,
  type CrmContact,
  type CrmInvoice,
  type CrmLead,
  type CrmOnboarding,
  type CrmOrder,
  type CrmPayment,
  type CrmProject,
  type CrmStaffPublic,
  type CrmTask,
  type CrmUser,
  type Currency,
  type LeadCompanySize,
} from '../types/crm';

export type ClientsSubPage = 'all' | 'people' | 'companies';

interface ClientsPageProps {
  searchQuery: string;
  initialSubPage?: ClientsSubPage;
  onSubPageChange?: (sub: ClientsSubPage) => void;
  initialClientId?: string | null;
  onConsumeInitialClient?: () => void;
  onOpenUser?: (uid: string) => void;
  onNavigate?: (
    tab: AppTab,
    subPage?: string,
    queryParams?: Record<string, string | null | undefined>,
  ) => void;
}

const CLIENT_STATUSES: ClientStatus[] = ['Onboarding', 'Active', 'Paused', 'Churned'];
const ACCOUNT_TIERS: ClientAccountTier[] = ['Standard', 'Growth', 'VIP', 'Enterprise'];
const HEALTH_STATUSES: ClientHealthStatus[] = ['Healthy', 'Watch', 'At Risk'];

interface ClientFormState {
  name: string;
  contactName: string;
  contactJobTitle: string;
  companyId: string;
  emails: ContactChannelEntry[];
  phones: ContactChannelEntry[];
  websiteUrl: string;
  industry: string;
  companySize: LeadCompanySize | '';
  country: string;
  city: string;
  billingAddress: string;
  currency: Currency;
  status: ClientStatus;
  totalRetainerUsd: string;
  accountTier: ClientAccountTier;
  healthStatus: ClientHealthStatus;
  accountManagerUid: string;
  renewalDate: string;
  tags: string;
  internalAdminNotes: string;
  createRoom: boolean;
  sendWelcomeInvite: boolean;
}

const createEmptyClientForm = (defaultUid = ''): ClientFormState => ({
  name: '',
  contactName: '',
  contactJobTitle: '',
  companyId: '',
  emails: [{ label: 'Work', value: '', primary: true }],
  phones: [{ label: 'Mobile', value: '', primary: true }],
  websiteUrl: '',
  industry: '',
  companySize: '',
  country: 'United States',
  city: '',
  billingAddress: '',
  currency: 'USD',
  status: 'Onboarding',
  totalRetainerUsd: '2500',
  accountTier: 'Standard',
  healthStatus: 'Healthy',
  accountManagerUid: defaultUid,
  renewalDate: '',
  tags: '',
  internalAdminNotes: '',
  createRoom: true,
  sendWelcomeInvite: true,
});

export const ClientsPage: React.FC<ClientsPageProps> = ({
  searchQuery,
  initialSubPage = 'all',
  onSubPageChange,
  initialClientId,
  onConsumeInitialClient,
  onOpenUser,
  onNavigate,
}) => {
  const { profile } = useAuth();
  const { formatMoney } = useTheme();
  const { hasCapability } = useSiteConfig();
  const { showToast } = useToast();

  const [subPage, setSubPage] = useState<ClientsSubPage>(initialSubPage);
  useEffect(() => {
    setSubPage(initialSubPage);
  }, [initialSubPage]);

  const selectSubPage = (next: ClientsSubPage) => {
    setSubPage(next);
    onSubPageChange?.(next);
  };

  const [clients, setClients] = useState<CrmClient[]>([]);
  const [companies, setCompanies] = useState<CrmCompany[]>([]);
  const [contacts, setContacts] = useState<CrmContact[]>([]);
  const [leads, setLeads] = useState<CrmLead[]>([]);
  const [projects, setProjects] = useState<CrmProject[]>([]);
  const [tasks, setTasks] = useState<CrmTask[]>([]);
  const [orders, setOrders] = useState<CrmOrder[]>([]);
  const [invoices, setInvoices] = useState<CrmInvoice[]>([]);
  const [payments, setPayments] = useState<CrmPayment[]>([]);
  const [users, setUsers] = useState<CrmUser[]>([]);
  const [staffPublic, setStaffPublic] = useState<CrmStaffPublic[]>([]);
  const [approvals, setApprovals] = useState<CrmApprovalRequest[]>([]);
  const [auditLogs, setAuditLogs] = useState<CrmAuditLog[]>([]);

  const [loading, setLoading] = useState(true);

  // URL-synced filters & selected client drawer
  const [statusFilter, setStatusFilter] = useUrlQueryState('cstatus', 'All');
  const [tierFilter, setTierFilter] = useUrlQueryState('ctier', 'All');
  const [healthFilter, setHealthFilter] = useUrlQueryState('chealth', 'All');
  const [selectedClientId, setSelectedClientId] = useUrlQueryState('client', '');

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<CrmClient | null>(null);
  const [form, setForm] = useState<ClientFormState>(() => createEmptyClientForm(profile?.uid || ''));
  const [savingClient, setSavingClient] = useState(false);

  const [onboardingClient, setOnboardingClient] = useState<CrmClient | null>(null);
  const [checklist, setChecklist] = useState<CrmOnboarding[]>([]);
  const [newStep, setNewStep] = useState('');

  const isStaff = profile ? isStaffRole(profile.role) : false;
  const isOwnerOrAdmin = profile ? isOwnerOrAdminRole(profile.role) : false;
  const canViewFinance = profile ? canViewFinanceRole(profile.role) : false;
  const canWrite = profile
    ? isSalesOrManagerRole(profile.role) && hasCapability('manage_clients', profile.role)
    : false;

  const staffUsers = useMemo(() => users.filter((u) => isStaffRole(u.role)), [users]);

  const loadClients = useCallback(async () => {
    if (!profile) return;
    setLoading(true);
    try {
      const staff = isStaffRole(profile.role);
      const ownerOrAdmin = isOwnerOrAdminRole(profile.role);
      const financeVisible = canViewFinanceRole(profile.role);

      if (staff) {
        const jobs: Promise<unknown>[] = [
          listCollectionPage<CrmClient>('crm_clients', [], 120).then((r) => setClients(r.items)),
          listCollectionPage<CrmCompany>('crm_companies', [], 150)
            .then((r) => setCompanies(r.items))
            .catch(() => setCompanies([])),
          listCollectionPage<CrmContact>('crm_contacts', [], 150)
            .then((r) => setContacts(r.items))
            .catch(() => setContacts([])),
          listCollectionPage<CrmLead>('crm_leads', [], 120)
            .then((r) => setLeads(r.items))
            .catch(() => setLeads([])),
          listCollectionPage<CrmProject>('crm_projects', [], 150).then((r) => setProjects(r.items)),
          listCollectionPage<CrmTask>('crm_tasks', [], 250).then((r) => setTasks(r.items)),
          listCollectionPage<CrmOrder>('crm_orders', [], 150)
            .then((r) => setOrders(r.items))
            .catch(() => setOrders([])),
          listCollectionPage<CrmUser>('crm_users', [], 150).then((r) => setUsers(r.items)),
        ];
        if (financeVisible) {
          jobs.push(
            listCollectionPage<CrmInvoice>('crm_invoices', [], 150).then((r) => setInvoices(r.items)),
            listCollectionPage<CrmPayment>('crm_payments', [], 150).then((r) => setPayments(r.items)),
          );
        } else {
          setInvoices([]);
          setPayments([]);
        }
        if (ownerOrAdmin) {
          jobs.push(
            listCollectionPage<CrmApprovalRequest>(
              'crm_approvals',
              [where('status', '==', 'Pending')],
              100,
            ).then((r) => setApprovals(r.items)),
            listCollectionPage<CrmAuditLog>('crm_audit_log', [], 150)
              .then((r) => setAuditLogs(r.items))
              .catch(() => setAuditLogs([])),
          );
        } else {
          setApprovals([]);
          setAuditLogs([]);
        }
        await Promise.all(jobs);
      } else {
        const sliceIds = getEffectiveClientIds(profile);
        if (sliceIds.length > 0) {
          await Promise.all([
            listCollectionPage<CrmClient>('crm_clients', [where('id', 'in', sliceIds)], 25).then((r) =>
              setClients(r.items),
            ),
            listCollectionPage<CrmProject>('crm_projects', [where('clientId', 'in', sliceIds)], 50).then((r) =>
              setProjects(r.items),
            ),
            listCollectionPage<CrmTask>('crm_tasks', [where('clientId', 'in', sliceIds)], 100).then((r) =>
              setTasks(r.items),
            ),
            listCollectionPage<CrmOrder>('crm_orders', [where('clientId', 'in', sliceIds)], 50)
              .then((r) => setOrders(r.items))
              .catch(() => setOrders([])),
            listCollectionPage<CrmInvoice>('crm_invoices', [where('clientId', 'in', sliceIds)], 50).then((r) =>
              setInvoices(r.items),
            ),
            listCollectionPage<CrmPayment>('crm_payments', [where('clientId', 'in', sliceIds)], 50).then((r) =>
              setPayments(r.items),
            ),
            listCollectionPage<CrmStaffPublic>('crm_staff_public', [], 50)
              .then((r) => setStaffPublic(r.items))
              .catch(() => setStaffPublic([])),
          ]);
          setCompanies([]);
          setContacts([]);
          setLeads([]);
          setUsers([profile]);
          setApprovals([]);
          setAuditLogs([]);
        } else {
          setClients([]);
          setCompanies([]);
          setContacts([]);
          setLeads([]);
          setProjects([]);
          setTasks([]);
          setOrders([]);
          setInvoices([]);
          setPayments([]);
          setStaffPublic([]);
          setUsers([profile]);
          setApprovals([]);
          setAuditLogs([]);
        }
      }
    } catch (err) {
      showToast('Failed to load clients', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [profile, showToast]);

  useEffect(() => {
    void loadClients();
  }, [loadClients]);

  useEffect(() => {
    if (!initialClientId || loading || !isStaff || clients.length === 0) return;
    if (clients.some((c) => c.id === initialClientId)) {
      setSelectedClientId(initialClientId);
      onConsumeInitialClient?.();
    }
  }, [initialClientId, loading, isStaff, clients, setSelectedClientId, onConsumeInitialClient]);

  const openClientProfileDrawer = (clientId: string) => {
    setSubPage('all');
    setSelectedClientId(clientId, { push: true });
  };

  const closeClientProfileDrawer = () => {
    setSelectedClientId('');
    updateHashQuery({ client: null, ptab: null });
  };

  const openCreateModal = () => {
    setEditing(null);
    setForm(createEmptyClientForm(profile?.uid || ''));
    setModalOpen(true);
  };

  const openEditModal = (row: CrmClient) => {
    setEditing(row);
    const linkedComp = row.companyId ? companies.find((c) => c.id === row.companyId) : undefined;
    const primaryCon = row.primaryContactId
      ? contacts.find((p) => p.id === row.primaryContactId)
      : undefined;
    setForm({
      name: row.name,
      contactName: primaryCon?.name || '',
      contactJobTitle: primaryCon?.jobTitle || primaryCon?.role || '',
      companyId: row.companyId || '',
      emails: buildInitialChannels(row.emails, row.primaryEmail, 'Work'),
      phones: buildInitialChannels(row.phones, row.primaryPhone, 'Mobile'),
      websiteUrl: row.websiteUrl || linkedComp?.website || '',
      industry: row.industry || linkedComp?.industry || '',
      companySize: row.companySize || linkedComp?.companySize || '',
      country: row.country,
      city: row.city || linkedComp?.city || '',
      billingAddress: row.billingAddress || linkedComp?.address || '',
      currency: row.currency,
      status: row.status,
      totalRetainerUsd: String(row.totalRetainerUsd),
      accountTier: row.accountTier || 'Standard',
      healthStatus: row.healthStatus || 'Healthy',
      accountManagerUid: row.accountManagerUid || '',
      renewalDate: row.renewalDate || '',
      tags: (row.tags || []).join(', '),
      internalAdminNotes: row.internalAdminNotes || '',
      createRoom: false,
      sendWelcomeInvite: false,
    });
    setModalOpen(true);
  };

  const openOnboarding = async (client: CrmClient) => {
    setOnboardingClient(client);
    try {
      const res = await listCollectionPage<CrmOnboarding>(
        'crm_onboarding',
        [where('clientId', '==', client.id)],
        50,
      );
      setChecklist(res.items);
    } catch {
      setChecklist([]);
    }
  };

  const toggleStep = async (step: CrmOnboarding) => {
    try {
      const nextCompleted = !step.completed;
      await updateDocumentFields('crm_onboarding', step.id, {
        completed: nextCompleted,
        updatedAt: serverTimestamp(),
      });
      const updatedList = checklist.map((s) =>
        s.id === step.id ? { ...s, completed: nextCompleted } : s,
      );
      setChecklist(updatedList);
      if (
        profile &&
        onboardingClient &&
        nextCompleted &&
        updatedList.length > 0 &&
        updatedList.every((s) => s.completed)
      ) {
        void notifyActivity({
          eventType: 'project_created',
          category: 'team',
          priority: 'important',
          title: `Onboarding completed: ${onboardingClient.name}`,
          body: `All ${updatedList.length} onboarding milestones for ${onboardingClient.name} are now complete.`,
          linkTab: 'clients',
          actorUid: profile.uid,
          actorName: profile.displayName,
          notifyAgencyLeadership: true,
          recipientEmails: onboardingClient.primaryEmail ? [onboardingClient.primaryEmail] : undefined,
          clientName: onboardingClient.name,
        });
      }
    } catch (err) {
      showToast('Update failed', 'error', err instanceof Error ? err.message : undefined);
    }
  };

  const addOnboardingStep = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onboardingClient || !newStep.trim() || !profile) return;
    const id = makeId('onb');
    try {
      await createDocumentWithId('crm_onboarding', id, {
        id,
        clientId: onboardingClient.id,
        title: clampStr(newStep, 200),
        completed: false,
        ownerUid: profile.uid,
        updatedAt: serverTimestamp(),
      });
      setNewStep('');
      await openOnboarding(onboardingClient);
    } catch (err) {
      showToast('Could not add step', 'error', err instanceof Error ? err.message : undefined);
    }
  };

  const handleStatusChange = async (client: CrmClient, nextStatus: ClientStatus) => {
    if (!profile || !canWrite || client.status === nextStatus) return;
    try {
      const isMajorStatus = !isOwnerOrAdmin && (nextStatus === 'Paused' || nextStatus === 'Churned');
      if (isMajorStatus) {
        await submitApprovalRequest({
          type: 'client_major_change',
          action: 'update',
          entityType: 'crm_clients',
          entityId: client.id,
          clientId: client.id,
          title: `Client status ${nextStatus}: ${client.name}`,
          summary: `${profile.displayName} requested changing "${client.name}" from ${client.status} to ${nextStatus}.`,
          previousValues: { status: client.status, totalRetainerUsd: client.totalRetainerUsd },
          proposedValues: { status: nextStatus, totalRetainerUsd: client.totalRetainerUsd },
          requester: profile,
          clientName: client.name,
        });
        showToast('Status change submitted for Owner/Admin approval', 'info');
        return;
      }

      await updateDocumentFields('crm_clients', client.id, { status: nextStatus });
      await writeAuditLog({
        action: 'UPDATE_CLIENT_STATUS',
        entityType: 'crm_clients',
        entityId: client.id,
        summary: `Changed client "${client.name}" status from ${client.status} to ${nextStatus}.`,
      });
      void notifyActivity({
        eventType: 'project_created',
        category: 'team',
        priority: nextStatus === 'Churned' ? 'urgent' : 'normal',
        title: `Client status: ${client.name} → ${nextStatus}`,
        body: `${profile.displayName} changed "${client.name}" status from ${client.status} to ${nextStatus}.`,
        linkTab: 'clients',
        actorUid: profile.uid,
        actorName: profile.displayName,
        notifyAgencyLeadership: true,
        recipientEmails: client.primaryEmail ? [client.primaryEmail] : undefined,
        clientName: client.name,
      });
      showToast(`${client.name} marked ${nextStatus}`, 'success');
      await loadClients();
    } catch (err) {
      showToast('Status update failed', 'error', err instanceof Error ? err.message : undefined);
    }
  };

  const handleOpenChatRoom = async (client: CrmClient) => {
    if (!profile) return;
    try {
      await createChatRoom({
        name: `${client.name} (Client)`,
        type: 'client',
        clientId: client.id,
        memberUids: [profile.uid],
        createdBy: profile.uid,
      });
      showToast('Client room ready in iChat', 'success');
    } catch (err) {
      showToast('Could not open chat room', 'error', err instanceof Error ? err.message : undefined);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !canWrite) return;

    const cleanEmails = sanitizeChannelEntries(form.emails, 'Work');
    const primaryEmail = getPrimaryChannelValue(cleanEmails);
    const cleanPhones = sanitizeChannelEntries(form.phones, 'Mobile');
    const primaryPhone = getPrimaryChannelValue(cleanPhones);

    if (!form.name.trim() || !primaryEmail) {
      showToast('Client name and primary email are required', 'error');
      return;
    }

    setSavingClient(true);
    try {
      const nextRetainer = Math.max(0, Number(form.totalRetainerUsd) || 0);
      const tags = form.tags
        .split(',')
        .map((t) => clampStr(t.trim(), 40))
        .filter(Boolean)
        .slice(0, 15);

      if (editing) {
        const nextPayload = stripUndefined({
          name: clampStr(form.name.trim(), 140),
          primaryEmail: clampStr(primaryEmail, 200),
          primaryPhone: primaryPhone ? clampStr(primaryPhone, 40) : '',
          emails: cleanEmails,
          phones: cleanPhones,
          websiteUrl: form.websiteUrl.trim() ? clampStr(form.websiteUrl, 300) : '',
          industry: form.industry.trim() ? clampStr(form.industry, 100) : '',
          companySize: form.companySize || undefined,
          country: clampStr(form.country.trim(), 80),
          city: form.city.trim() ? clampStr(form.city, 80) : '',
          billingAddress: form.billingAddress.trim() ? clampStr(form.billingAddress, 300) : '',
          currency: form.currency,
          status: form.status,
          totalRetainerUsd: nextRetainer,
          accountTier: form.accountTier,
          healthStatus: form.healthStatus,
          accountManagerUid: form.accountManagerUid || '',
          renewalDate: form.renewalDate.trim() ? clampStr(form.renewalDate, 32) : '',
          tags,
          internalAdminNotes: form.internalAdminNotes.trim()
            ? clampStr(form.internalAdminNotes, 3000)
            : '',
          updatedAt: serverTimestamp(),
        });
        const isMajorChange =
          !isOwnerOrAdmin &&
          (nextRetainer !== editing.totalRetainerUsd ||
            ((form.status === 'Paused' || form.status === 'Churned') &&
              form.status !== editing.status));

        if (isMajorChange) {
          await submitApprovalRequest({
            type: 'client_major_change',
            action: 'update',
            entityType: 'crm_clients',
            entityId: editing.id,
            clientId: editing.id,
            title: `Client update: ${editing.name}`,
            summary: `${profile.displayName} proposed major changes for "${editing.name}" (retainer $${editing.totalRetainerUsd.toLocaleString()} → $${nextRetainer.toLocaleString()}, status ${editing.status} → ${form.status}).`,
            previousValues: {
              status: editing.status,
              totalRetainerUsd: editing.totalRetainerUsd,
            },
            proposedValues: {
              name: nextPayload.name,
              status: nextPayload.status,
              totalRetainerUsd: nextPayload.totalRetainerUsd,
            },
            requester: profile,
            clientName: editing.name,
          });
          showToast(
            'Submitted for Owner/Admin approval',
            'info',
            'Retainer changes and Paused/Churned statuses require Owner/Admin sign-off.',
          );
        } else {
          await updateDocumentFields('crm_clients', editing.id, nextPayload);
          await writeAuditLog({
            action: 'UPDATE_CLIENT',
            entityType: 'crm_clients',
            entityId: editing.id,
            summary: `Updated client ${form.name}`,
          });
          showToast('Client profile updated', 'success');
        }
        setModalOpen(false);
        await loadClients();
      } else {
        const id = makeId('cli');

        // Auto-create / link Company Profile & Person Profile directly when creating Client
        const linked = await upsertProfilesForLead({
          leadId: id,
          leadType: 'business',
          name: form.contactName.trim() || form.name.trim(),
          email: primaryEmail,
          phone: primaryPhone || undefined,
          emails: cleanEmails,
          phones: cleanPhones,
          jobTitle: form.contactJobTitle.trim() || 'Primary Client Contact',
          companyName: form.name.trim(),
          websiteUrl: form.websiteUrl.trim() || undefined,
          industry: form.industry.trim() || undefined,
          companySize: form.companySize || undefined,
          country: form.country.trim() || undefined,
          city: form.city.trim() || undefined,
          tags,
          existingCompanyId: form.companyId || undefined,
          ownerUid: profile.uid,
        });

        await createDocumentWithId(
          'crm_clients',
          id,
          stripUndefined({
            id,
            name: clampStr(form.name.trim(), 140),
            companyId: linked.companyId || undefined,
            primaryContactId: linked.contactId || undefined,
            primaryEmail: clampStr(primaryEmail, 200),
            primaryPhone: primaryPhone ? clampStr(primaryPhone, 40) : undefined,
            emails: cleanEmails,
            phones: cleanPhones,
            websiteUrl: form.websiteUrl.trim() ? clampStr(form.websiteUrl, 300) : undefined,
            industry: form.industry.trim() ? clampStr(form.industry, 100) : undefined,
            companySize: form.companySize || undefined,
            country: clampStr(form.country.trim(), 80),
            city: form.city.trim() ? clampStr(form.city, 80) : undefined,
            billingAddress: form.billingAddress.trim()
              ? clampStr(form.billingAddress, 300)
              : undefined,
            accountTier: form.accountTier,
            healthStatus: form.healthStatus,
            accountManagerUid: form.accountManagerUid || undefined,
            renewalDate: form.renewalDate.trim() ? clampStr(form.renewalDate, 32) : undefined,
            tags: tags.length > 0 ? tags : undefined,
            internalAdminNotes: form.internalAdminNotes.trim()
              ? clampStr(form.internalAdminNotes, 3000)
              : undefined,
            currency: form.currency,
            status: form.status,
            totalRetainerUsd: nextRetainer,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }),
        );

        // Stamp clientId back onto created Contact & Company
        if (linked.contactId) {
          await updateDocumentFields('crm_contacts', linked.contactId, {
            clientId: id,
            updatedAt: serverTimestamp(),
          }).catch(() => undefined);
        }
        if (linked.companyId) {
          await updateDocumentFields('crm_companies', linked.companyId, {
            clientId: id,
            updatedAt: serverTimestamp(),
          }).catch(() => undefined);
        }

        const defaults = [
          'Sign MSA / Service Agreement',
          'Grant GA4, GTM & Ad Account Access',
          'Complete Brand & Goals Intake Form',
        ];
        for (const title of defaults) {
          const onbId = makeId('onb');
          await createDocumentWithId('crm_onboarding', onbId, {
            id: onbId,
            clientId: id,
            title,
            completed: false,
            ownerUid: profile.uid,
            updatedAt: serverTimestamp(),
          });
        }
        if (form.createRoom) {
          await createChatRoom({
            name: `${form.name} (Client)`,
            type: 'client',
            clientId: id,
            memberUids: [profile.uid],
            createdBy: profile.uid,
          });
        }
        await writeAuditLog({
          action: 'CREATE_CLIENT',
          entityType: 'crm_clients',
          entityId: id,
          summary: `Directly created client "${form.name}" (${form.accountTier}) + linked profiles.`,
        });

        let welcomeNote = form.createRoom ? 'Private client iChat room created.' : '';
        const emailLower = primaryEmail.trim().toLowerCase();
        if (isOwnerOrAdmin && form.sendWelcomeInvite && emailLower.includes('@')) {
          await createDocumentWithId('email_roles', emailLower, {
            email: emailLower,
            role: 'Client',
            clientIds: [id],
            assignedBy: profile.uid,
            updatedAt: serverTimestamp(),
          });
          const mailRes = await sendUserInvitationEmail({
            email: emailLower,
            role: 'Client',
            recipientName: form.name,
            clientNames: [form.name],
            inviterName: profile.displayName || profile.email,
          });
          if (mailRes.ok && !mailRes.skipped) {
            welcomeNote = `Welcome & login email sent to ${emailLower}.`;
          } else if (mailRes.skipped) {
            welcomeNote = `Client login pre-linked (SMTP not configured).`;
          }
        }

        void notifyActivity({
          eventType: 'user_invited',
          category: 'team',
          priority: 'important',
          title: `New client workspace: ${clampStr(form.name, 90)}`,
          body: `${profile.displayName} onboarded client "${form.name}" (${form.currency} · ${form.status}).`,
          linkTab: 'clients',
          actorUid: profile.uid,
          actorName: profile.displayName,
          notifyAgencyLeadership: true,
          clientName: form.name,
        });
        showToast('Client Profile created & opened', 'success', welcomeNote || undefined);
        setModalOpen(false);
        await loadClients();
        // Open new Client Profile drawer immediately
        updateHashQuery({ client: id, ptab: 'overview' }, { push: true });
      }
    } catch (err) {
      showToast('Save failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingClient(false);
    }
  };

  const clientStats = useMemo(() => {
    const map = new Map<
      string,
      {
        totalProjects: number;
        activeProjects: number;
        openTasks: number;
        reviewTasks: number;
        paidTotal: number;
        balanceDue: number;
        pendingApprovalCount: number;
      }
    >();

    for (const c of clients) {
      const cProjects = projects.filter((p) => p.clientId === c.id);
      const cTasks = tasks.filter((t) => t.clientId === c.id);
      const cInvoices = invoices.filter((i) => i.clientId === c.id);
      const cPayments = payments.filter((p) => p.clientId === c.id);
      const cApprovals = approvals.filter((a) => a.clientId === c.id && a.status === 'Pending');

      map.set(c.id, {
        totalProjects: cProjects.length,
        activeProjects: cProjects.filter((p) => p.status !== 'Completed' && p.status !== 'On Hold').length,
        openTasks: cTasks.filter((t) => t.status !== 'Done').length,
        reviewTasks: cTasks.filter((t) => t.status === 'Client Review').length,
        paidTotal: cPayments.reduce((s, p) => s + (Number(p.amount) || 0), 0),
        balanceDue: cInvoices
          .filter((i) => i.status === 'Sent' || i.status === 'Overdue')
          .reduce((s, i) => s + (Number(i.total) || 0), 0),
        pendingApprovalCount: cApprovals.length,
      });
    }
    return map;
  }, [clients, projects, tasks, invoices, payments, approvals]);

  const portfolioSummary = useMemo(() => {
    const activeAccounts = clients.filter((c) => c.status === 'Active').length;
    const onboardingAccounts = clients.filter((c) => c.status === 'Onboarding').length;
    const pausedOrChurned = clients.filter((c) => c.status === 'Paused' || c.status === 'Churned').length;
    const activeMrr = clients
      .filter((c) => c.status === 'Active' || c.status === 'Onboarding')
      .reduce((sum, c) => sum + (Number(c.totalRetainerUsd) || 0), 0);
    const totalCollected = payments.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
    return { activeAccounts, onboardingAccounts, pausedOrChurned, activeMrr, totalCollected };
  }, [clients, payments]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return clients.filter((c) => {
      if (statusFilter !== 'All' && c.status !== statusFilter) return false;
      if (tierFilter !== 'All' && (c.accountTier || 'Standard') !== tierFilter) return false;
      if (healthFilter !== 'All' && (c.healthStatus || 'Healthy') !== healthFilter) return false;
      if (!q) return true;
      const extraEmails = (c.emails || []).map((e) => e.value.toLowerCase()).join(' ');
      const extraPhones = (c.phones || []).map((p) => p.value.toLowerCase()).join(' ');
      return (
        c.name.toLowerCase().includes(q) ||
        c.primaryEmail.toLowerCase().includes(q) ||
        (c.primaryPhone || '').toLowerCase().includes(q) ||
        extraEmails.includes(q) ||
        extraPhones.includes(q) ||
        c.country.toLowerCase().includes(q) ||
        (c.industry || '').toLowerCase().includes(q)
      );
    });
  }, [clients, statusFilter, tierFilter, healthFilter, searchQuery]);

  const selectedClient = useMemo(
    () =>
      isStaff
        ? clients.find((c) => c.id === selectedClientId) || null
        : clients.find((c) => c.id === selectedClientId) || clients[0] || null,
    [clients, selectedClientId, isStaff],
  );

  const selectedClientData = useMemo(() => {
    if (!selectedClient) {
      return {
        company: null as CrmCompany | null,
        contacts: [] as CrmContact[],
        sourceLead: null as CrmLead | null,
        projects: [] as CrmProject[],
        tasks: [] as CrmTask[],
        orders: [] as CrmOrder[],
        invoices: [] as CrmInvoice[],
        payments: [] as CrmPayment[],
        linkedUsers: [] as CrmUser[],
        approvals: [] as CrmApprovalRequest[],
        activityLogs: [] as CrmAuditLog[],
      };
    }
    const emailLower = selectedClient.primaryEmail.toLowerCase();
    const company = selectedClient.companyId
      ? companies.find((co) => co.id === selectedClient.companyId) || null
      : null;
    const clientContacts = contacts.filter(
      (cn) =>
        cn.clientId === selectedClient.id ||
        (selectedClient.companyId && cn.companyId === selectedClient.companyId) ||
        cn.id === selectedClient.primaryContactId,
    );
    const sourceLead = selectedClient.sourceLeadId
      ? leads.find((l) => l.id === selectedClient.sourceLeadId) || null
      : null;

    const clientProjects = projects.filter((p) => p.clientId === selectedClient.id);
    const clientOrders = orders
      .filter((o) => o.clientId === selectedClient.id)
      .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
    const clientUsers = users.filter(
      (u) =>
        (Array.isArray(u.clientIds) && u.clientIds.includes(selectedClient.id)) ||
        u.email.toLowerCase() === emailLower,
    );
    const userUids = new Set(clientUsers.map((u) => u.uid));
    const userEmails = new Set(clientUsers.map((u) => u.email.toLowerCase()));
    const entityIds = new Set<string>([
      selectedClient.id,
      ...clientProjects.map((p) => p.id),
      ...clientOrders.map((o) => o.id),
    ]);
    const activityLogs = auditLogs
      .filter(
        (l) =>
          entityIds.has(l.entityId) ||
          userUids.has(l.actorUid) ||
          userEmails.has(l.actorEmail.toLowerCase()),
      )
      .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));

    return {
      company,
      contacts: clientContacts,
      sourceLead,
      projects: clientProjects,
      tasks: tasks.filter((t) => t.clientId === selectedClient.id),
      orders: clientOrders,
      invoices: invoices.filter((i) => i.clientId === selectedClient.id),
      payments: payments.filter((p) => p.clientId === selectedClient.id),
      linkedUsers: clientUsers,
      approvals: approvals.filter((a) => a.clientId === selectedClient.id),
      activityLogs,
    };
  }, [
    selectedClient,
    companies,
    contacts,
    leads,
    projects,
    tasks,
    orders,
    invoices,
    payments,
    users,
    approvals,
    auditLogs,
  ]);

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
          sourceLeadId: opts.sourceLeadId,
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
      showToast('Client Profile created', 'success');
      await loadClients();
      openClientProfileDrawer(newClientId);
    } catch (err) {
      showToast('Conversion failed', 'error', err instanceof Error ? err.message : undefined);
    }
  };

  const columns: ColumnDef<CrmClient>[] = [
    {
      key: 'name',
      header: 'Client Account',
      render: (r) => {
        const stats = clientStats.get(r.id);
        return (
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <p className="font-semibold text-slate-900 dark:text-slate-100">{r.name}</p>
              {r.accountTier && r.accountTier !== 'Standard' && (
                <span className="text-[11px] font-semibold text-indigo-600 dark:text-indigo-400">
                  {r.accountTier}
                </span>
              )}
              {r.healthStatus && r.healthStatus !== 'Healthy' && (
                <span
                  className={`text-[11px] font-semibold ${
                    r.healthStatus === 'At Risk'
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-amber-600 dark:text-amber-400'
                  }`}
                >
                  · {r.healthStatus}
                </span>
              )}
              {stats && stats.pendingApprovalCount > 0 && (
                <span className="text-[11px] font-medium text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/50 px-2 py-0.5 rounded-md border border-amber-200 dark:border-amber-800">
                  {stats.pendingApprovalCount} approval pending
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 flex-wrap text-xs">
              <span className="inline-flex items-center gap-1 font-mono text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/50 px-2 py-0.5 rounded-md border border-blue-200 dark:border-blue-800">
                {r.primaryEmail || 'No email specified'}
              </span>
              {r.primaryPhone && <span className="font-mono text-slate-500">{r.primaryPhone}</span>}
              <span className="text-slate-400">·</span>
              <span className="text-slate-500 dark:text-slate-400">
                {[r.city, r.country].filter(Boolean).join(', ')}
              </span>
            </div>
          </div>
        );
      },
    },
    {
      key: 'retainer',
      header: 'Monthly Retainer',
      align: 'right',
      render: (r) => (
        <span className="font-mono tabular-nums text-xs font-medium text-slate-900 dark:text-slate-100">
          {formatMoney(r.totalRetainerUsd, r.currency)}
        </span>
      ),
    },
    {
      key: 'delivery',
      header: 'Projects & Tasks',
      render: (r) => {
        const stats = clientStats.get(r.id);
        if (!stats) return <span className="text-xs text-slate-400">—</span>;
        return (
          <div className="text-xs tabular-nums">
            <p className="text-slate-800 dark:text-slate-200 font-medium">
              {stats.activeProjects} active / {stats.totalProjects} projects
            </p>
            <p className="text-[11px] text-slate-500">
              {stats.openTasks} open tasks
              {stats.reviewTasks > 0 ? ` · ${stats.reviewTasks} in review` : ''}
            </p>
          </div>
        );
      },
    },
    canViewFinance
      ? {
          key: 'billing',
          header: 'Paid / Balance',
          align: 'right',
          render: (r) => {
            const stats = clientStats.get(r.id);
            return (
              <div className="font-mono tabular-nums text-xs">
                <p className="text-emerald-700 dark:text-emerald-400 font-medium">
                  {formatMoney(stats?.paidTotal || 0, r.currency)}
                </p>
                <p className="text-[11px] text-slate-500">
                  Due: {formatMoney(stats?.balanceDue || 0, r.currency)}
                </p>
              </div>
            );
          },
        }
      : {
          key: 'currency',
          header: 'Currency',
          render: (r) => <span className="font-mono text-xs">{r.currency}</span>,
        },
    {
      key: 'status',
      header: 'Status',
      render: (r) =>
        canWrite ? (
          <div onClick={(e) => e.stopPropagation()}>
            <select
              value={r.status}
              aria-label={`Change status for ${r.name}`}
              onChange={(e) => void handleStatusChange(r, e.target.value as ClientStatus)}
              className="h-8 px-2 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200"
            >
              {CLIENT_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <StatusBadge status={r.status} />
        ),
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (r) => (
        <div className="flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
          {isStaff && (
            <button
              type="button"
              onClick={() => openClientProfileDrawer(r.id)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md text-accent hover:bg-accent-soft whitespace-nowrap"
            >
              <Eye className="w-3.5 h-3.5" />
              Profile
            </button>
          )}
          <button
            type="button"
            onClick={() => void openOnboarding(r)}
            className="px-2 py-1.5 text-xs font-medium rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            Onboarding
          </button>
          {canWrite && (
            <button
              type="button"
              onClick={() => openEditModal(r)}
              title="Edit Client Account"
              className="p-2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
            >
              <Pencil className="w-3.5 h-3.5" />
            </button>
          )}
          {canWrite && (
            <button
              type="button"
              onClick={() => void handleOpenChatRoom(r)}
              title="Create Client iChat Room"
              className="p-2 text-slate-400 hover:text-blue-600"
            >
              <MessageSquarePlus className="w-4 h-4" />
            </button>
          )}
          {canWrite && (
            <button
              type="button"
              onClick={() => {
                if (!profile) return;
                if (isOwnerOrAdmin) {
                  void deleteDocumentById('crm_clients', r.id).then(() => loadClients());
                } else {
                  void submitApprovalRequest({
                    type: 'delete_request',
                    action: 'delete',
                    entityType: 'crm_clients',
                    entityId: r.id,
                    clientId: r.id,
                    title: `Delete client: ${r.name}`,
                    summary: `${profile.displayName} requested permanent deletion of client "${r.name}".`,
                    previousValues: {
                      name: r.name,
                      totalRetainerUsd: r.totalRetainerUsd,
                      status: r.status,
                    },
                    requester: profile,
                    clientName: r.name,
                  }).then(() => showToast('Deletion submitted for Owner/Admin approval', 'info'));
                }
              }}
              title={isOwnerOrAdmin ? 'Delete Client' : 'Request Client Deletion'}
              className="p-2 text-slate-400 hover:text-rose-600"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
        </div>
      ),
    },
  ];

  if (!isStaff) {
    return (
      <div className="space-y-4">
        {clients.length > 1 && (
          <div className="inline-flex items-center gap-1.5 p-1 bg-slate-200/70 dark:bg-slate-800/80 rounded-full overflow-x-auto max-w-full no-scrollbar">
            {clients.map((c) => {
              const active = selectedClient?.id === c.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setSelectedClientId(c.id)}
                  className={`px-4 py-1.5 min-h-[36px] text-xs font-semibold rounded-full whitespace-nowrap transition-colors ${
                    active
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {c.name}
                </button>
              );
            })}
          </div>
        )}

        {loading ? (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4 animate-pulse">
            <div className="h-6 w-56 rounded-lg bg-slate-200 dark:bg-slate-800" />
            <div className="h-4 w-80 max-w-full rounded bg-slate-100 dark:bg-slate-800/70" />
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 pt-2">
              {[0, 1, 2, 3].map((idx) => (
                <div key={idx} className="h-16 rounded-xl bg-slate-100 dark:bg-slate-800/60" />
              ))}
            </div>
          </div>
        ) : profile && selectedClient ? (
          <ClientDetailDrawer
            open
            inlineMode
            client={selectedClient}
            company={selectedClientData.company}
            contacts={selectedClientData.contacts}
            sourceLead={selectedClientData.sourceLead}
            staffUsers={staffUsers}
            staffPublicProfiles={staffPublic}
            projects={selectedClientData.projects}
            tasks={selectedClientData.tasks}
            orders={selectedClientData.orders}
            invoices={selectedClientData.invoices}
            payments={selectedClientData.payments}
            linkedUsers={selectedClientData.linkedUsers}
            approvals={selectedClientData.approvals}
            activityLogs={selectedClientData.activityLogs}
            canEditClient={false}
            canViewFinance={canViewFinance}
            isOwnerOrAdmin={false}
            isStaff={false}
            currentUser={profile}
            profileEditorNode={<ProfileEditorPanel hideClientWorkspaceCard />}
            onClose={() => {}}
            onEditClientModal={() => {}}
            onStatusChange={async () => {}}
            onOpenChat={async () => {}}
            onRefreshAll={loadClients}
          />
        ) : (
          <div className="space-y-5">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-2">
              <div className="flex items-center gap-2 text-slate-900 dark:text-slate-100">
                <Building2 className="w-5 h-5 text-blue-600 dark:text-blue-400" />
                <h2 className="font-display text-base font-bold">Client Account Profile</h2>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Your agency account profile has not been linked yet. Once your account manager links your workspace, your retainer summary, projects, orders, billing, shared files, and onboarding checklist will appear here. You can update your personal and company details below in the meantime.
              </p>
            </div>
            <ProfileEditorPanel hideClientWorkspaceCard />
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Sub-Page Directory Bar for Staff (999px Pill Switcher) */}
      {isStaff && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="inline-flex items-center gap-1.5 p-1.5 bg-slate-200/70 dark:bg-slate-800/80 rounded-full overflow-x-auto max-w-full">
            <button
              type="button"
              onClick={() => selectSubPage('all')}
              className={`px-4 py-2 min-h-[36px] text-xs font-semibold rounded-full whitespace-nowrap transition-colors ${
                subPage === 'all'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              Client Directory ({clients.length})
            </button>
            <button
              type="button"
              onClick={() => selectSubPage('people')}
              className={`px-4 py-2 min-h-[36px] text-xs font-semibold rounded-full whitespace-nowrap inline-flex items-center gap-1.5 transition-colors ${
                subPage === 'people'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              Person Profiles ({contacts.length})
            </button>
            <button
              type="button"
              onClick={() => selectSubPage('companies')}
              className={`px-4 py-2 min-h-[36px] text-xs font-semibold rounded-full whitespace-nowrap inline-flex items-center gap-1.5 transition-colors ${
                subPage === 'companies'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <Building2 className="w-3.5 h-3.5" />
              Company Profiles ({companies.length})
            </button>
          </div>

          {subPage === 'all' && canWrite && (
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold whitespace-nowrap shrink-0 self-start sm:self-auto"
            >
              <Plus className="w-4 h-4" />
              Add Client
            </button>
          )}
        </div>
      )}

      {isStaff && (subPage === 'people' || subPage === 'companies') ? (
        <ProfilesDirectory
          mode={subPage}
          searchQuery={searchQuery}
          canWrite={canWrite}
          onOpenClient={(cid) => openClientProfileDrawer(cid)}
          onConvertPersonOrCompanyToClient={handleConvertProfileToClient}
          onSwitchMode={(next) => selectSubPage(next)}
        />
      ) : (
        <>
          {/* Executive Client Portfolio KPI Strip */}
          {isStaff && (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4">
              <KpiCard
                label="Total Client Accounts"
                value={loading ? '—' : clients.length}
                helper={`${portfolioSummary.activeAccounts} Active · ${portfolioSummary.onboardingAccounts} Onboarding`}
              />
              <KpiCard
                label="Active Retainer MRR"
                value={loading ? '—' : formatMoney(portfolioSummary.activeMrr, 'USD')}
                helper="Active & Onboarding retainers"
              />
              <KpiCard
                label={canViewFinance ? 'Collected Client Revenue' : 'Client Projects'}
                value={
                  loading
                    ? '—'
                    : canViewFinance
                      ? formatMoney(portfolioSummary.totalCollected, 'USD')
                      : projects.length
                }
                helper={
                  canViewFinance
                    ? `${projects.length} projects across roster`
                    : `${tasks.filter((t) => t.status !== 'Done').length} open tasks`
                }
              />
              <KpiCard
                label="Paused / Churned & Approvals"
                value={loading ? '—' : portfolioSummary.pausedOrChurned}
                helper={
                  isOwnerOrAdmin
                    ? `${approvals.length} pending client approvals`
                    : 'Click any client row for Admin Profile'
                }
              />
            </div>
          )}

          {/* Filter Bar & Actions (999px Full-Round Pill Bar) */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="inline-flex items-center gap-1.5 p-1.5 rounded-full bg-slate-100 dark:bg-slate-800/80 overflow-x-auto max-w-full">
              {(['All', ...CLIENT_STATUSES] as const).map((st) => {
                const count =
                  st === 'All' ? clients.length : clients.filter((c) => c.status === st).length;
                return (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    className={`px-4 py-2 min-h-[36px] rounded-full text-xs font-semibold whitespace-nowrap transition-colors ${
                      statusFilter === st
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    {st} <span className="font-mono opacity-75">({count})</span>
                  </button>
                );
              })}
            </div>

            {isStaff && (
              <div className="grid grid-cols-2 sm:flex sm:items-center gap-2 w-full sm:w-auto min-w-0">
                <select
                  aria-label="Filter by account tier"
                  value={tierFilter}
                  onChange={(e) => setTierFilter(e.target.value)}
                  className="h-9 px-3.5 text-xs font-medium rounded-full border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 w-full sm:w-auto min-w-0 max-w-full truncate"
                >
                  <option value="All">All Tiers</option>
                  {ACCOUNT_TIERS.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Filter by health status"
                  value={healthFilter}
                  onChange={(e) => setHealthFilter(e.target.value)}
                  className="h-9 px-3.5 text-xs font-medium rounded-full border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 w-full sm:w-auto min-w-0 max-w-full truncate"
                >
                  <option value="All">All Health</option>
                  {HEALTH_STATUSES.map((h) => (
                    <option key={h} value={h}>
                      {h}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <DataTable
            columns={columns}
            data={filtered}
            loading={loading}
            onRowClick={isStaff ? (row) => openClientProfileDrawer(row.id) : undefined}
            emptyTitle="No clients match"
            emptyDescription="Add a new client directly or convert an existing Lead into a full Client Profile."
            emptyActionLabel={canWrite ? 'Add Client' : undefined}
            onEmptyAction={canWrite ? openCreateModal : undefined}
          />
        </>
      )}

      {profile && isStaff && (
        <ClientDetailDrawer
          open={Boolean(selectedClient)}
          client={selectedClient}
          company={selectedClientData.company}
          contacts={selectedClientData.contacts}
          sourceLead={selectedClientData.sourceLead}
          staffUsers={staffUsers}
          projects={selectedClientData.projects}
          tasks={selectedClientData.tasks}
          orders={selectedClientData.orders}
          invoices={selectedClientData.invoices}
          payments={selectedClientData.payments}
          linkedUsers={selectedClientData.linkedUsers}
          approvals={selectedClientData.approvals}
          activityLogs={selectedClientData.activityLogs}
          canEditClient={canWrite}
          canViewFinance={canViewFinance}
          isOwnerOrAdmin={isOwnerOrAdmin}
          isStaff={isStaff}
          currentUser={profile}
          onClose={closeClientProfileDrawer}
          onEditClientModal={openEditModal}
          onStatusChange={handleStatusChange}
          onOpenChat={handleOpenChatRoom}
          onRefreshAll={loadClients}
          onOpenUser={(uid) => {
            closeClientProfileDrawer();
            onOpenUser?.(uid);
          }}
          onOpenLead={(leadId) => {
            closeClientProfileDrawer();
            onNavigate?.('leads', 'all', { lead: leadId });
          }}
        />
      )}

      {/* Direct Add / Edit Client Modal -> Opens Client Profile on Save */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? `Edit Client · ${editing.name}` : 'New Client Account & Profile'}
        description={
          editing
            ? 'Update client governance, multi-channel contacts, and company metadata.'
            : 'Creates linked Company & Person profiles and opens the new Client Profile immediately.'
        }
        size="lg"
        footer={
          <>
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="px-4 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="client-form"
              disabled={savingClient}
              className="px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-60"
            >
              {savingClient
                ? 'Saving...'
                : editing
                  ? 'Save Client Changes'
                  : 'Create & Open Client Profile'}
            </button>
          </>
        }
      >
        <form id="client-form" onSubmit={(e) => void handleSave(e)} className="space-y-5">
          {/* Section 1: Account & Company */}
          <fieldset className="space-y-3">
            <legend className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              1. Client &amp; Organization Identity
            </legend>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Client / Brand Name *
                </label>
                <input
                  required
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="Acme Ventures"
                  className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
              {!editing && companies.length > 0 && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Link Existing Company Profile
                  </label>
                  <select
                    value={form.companyId}
                    onChange={(e) => {
                      const comp = companies.find((c) => c.id === e.target.value);
                      setForm((f) => ({
                        ...f,
                        companyId: e.target.value,
                        name: comp ? comp.name : f.name,
                        websiteUrl: comp?.website || f.websiteUrl,
                        industry: comp?.industry || f.industry,
                        companySize: comp?.companySize || f.companySize,
                        country: comp?.country || f.country,
                        city: comp?.city || f.city,
                      }));
                    }}
                    className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  >
                    <option value="">Create new Company Profile</option>
                    {companies.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {!editing && (
                <>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Primary Contact Person Name
                    </label>
                    <input
                      value={form.contactName}
                      onChange={(e) => setForm({ ...form, contactName: e.target.value })}
                      placeholder="Jane Doe (Decision Maker)"
                      className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Contact Role / Job Title
                    </label>
                    <input
                      value={form.contactJobTitle}
                      onChange={(e) => setForm({ ...form, contactJobTitle: e.target.value })}
                      placeholder="Founder, VP Marketing"
                      className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                    />
                  </div>
                </>
              )}
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Website URL
                </label>
                <input
                  value={form.websiteUrl}
                  onChange={(e) => setForm({ ...form, websiteUrl: e.target.value })}
                  placeholder="https://company.com"
                  className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Industry
                  </label>
                  <input
                    value={form.industry}
                    onChange={(e) => setForm({ ...form, industry: e.target.value })}
                    placeholder="SaaS, Retail..."
                    className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Team Size
                  </label>
                  <select
                    value={form.companySize}
                    onChange={(e) =>
                      setForm({ ...form, companySize: e.target.value as LeadCompanySize | '' })
                    }
                    className="w-full h-9 px-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  >
                    <option value="">Size</option>
                    {LEAD_COMPANY_SIZES.map((sz) => (
                      <option key={sz} value={sz}>
                        {sz}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
          </fieldset>

          {/* Section 2: Multi-Channel Contact */}
          <fieldset className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
            <legend className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              2. Contact Channels (Add 2+ Emails &amp; Mobiles)
            </legend>
            <div className="space-y-3.5">
              <ContactChannelEditor
                kind="email"
                title="Client Emails *"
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

          {/* Section 3: Location, Billing & Admin Governance */}
          <fieldset className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
            <legend className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              3. Commercial &amp; Admin Governance
            </legend>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Country *
                </label>
                <input
                  required
                  value={form.country}
                  onChange={(e) => setForm({ ...form, country: e.target.value })}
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
                  className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Billing Address
                </label>
                <input
                  value={form.billingAddress}
                  onChange={(e) => setForm({ ...form, billingAddress: e.target.value })}
                  placeholder="Street, Suite, Postal Code"
                  className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Currency
                </label>
                <select
                  value={form.currency}
                  onChange={(e) => setForm({ ...form, currency: e.target.value as Currency })}
                  className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                >
                  {ALL_CURRENCIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Status
                </label>
                <select
                  value={form.status}
                  onChange={(e) => setForm({ ...form, status: e.target.value as ClientStatus })}
                  className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                >
                  {CLIENT_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Monthly Retainer (USD)
                </label>
                <input
                  type="number"
                  min="0"
                  value={form.totalRetainerUsd}
                  onChange={(e) => setForm({ ...form, totalRetainerUsd: e.target.value })}
                  className="w-full h-9 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Account Tier
                </label>
                <select
                  value={form.accountTier}
                  onChange={(e) =>
                    setForm({ ...form, accountTier: e.target.value as ClientAccountTier })
                  }
                  className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                >
                  {ACCOUNT_TIERS.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Health Status
                </label>
                <select
                  value={form.healthStatus}
                  onChange={(e) =>
                    setForm({ ...form, healthStatus: e.target.value as ClientHealthStatus })
                  }
                  className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                >
                  {HEALTH_STATUSES.map((h) => (
                    <option key={h} value={h}>
                      {h}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Account Manager
                </label>
                <select
                  value={form.accountManagerUid}
                  onChange={(e) => setForm({ ...form, accountManagerUid: e.target.value })}
                  className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                >
                  <option value="">Unassigned</option>
                  {staffUsers.map((u) => (
                    <option key={u.uid} value={u.uid}>
                      {u.displayName} ({u.role})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Renewal Date
                </label>
                <input
                  type="date"
                  value={form.renewalDate}
                  onChange={(e) => setForm({ ...form, renewalDate: e.target.value })}
                  className="w-full h-9 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Tags
                </label>
                <input
                  value={form.tags}
                  onChange={(e) => setForm({ ...form, tags: e.target.value })}
                  placeholder="retainer, vip, q2"
                  className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Internal Admin Notes
                </label>
                <textarea
                  rows={2}
                  value={form.internalAdminNotes}
                  onChange={(e) => setForm({ ...form, internalAdminNotes: e.target.value })}
                  placeholder="Commercial terms, onboarding nuances, KPI targets..."
                  className="w-full p-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
            </div>
          </fieldset>

          {!editing && (
            <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.createRoom}
                  onChange={(e) => setForm({ ...form, createRoom: e.target.checked })}
                  className="rounded border-slate-300"
                />
                Automatically create a private iChat client room
              </label>
              {isOwnerOrAdmin && (
                <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.sendWelcomeInvite}
                    onChange={(e) => setForm({ ...form, sendWelcomeInvite: e.target.checked })}
                    className="rounded border-slate-300"
                  />
                  Pre-link Client email &amp; send Welcome Email
                </label>
              )}
            </div>
          )}
        </form>
      </Modal>

      <Modal
        open={Boolean(onboardingClient)}
        onClose={() => setOnboardingClient(null)}
        title={`Onboarding · ${onboardingClient?.name || ''}`}
      >
        <div className="space-y-2.5">
          {checklist.map((step) => (
            <button
              key={step.id}
              type="button"
              onClick={() => void toggleStep(step)}
              className="w-full flex items-center gap-3 p-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50 text-left transition-colors"
            >
              {step.completed ? (
                <CheckSquare className="w-4 h-4 text-emerald-600 shrink-0" />
              ) : (
                <Square className="w-4 h-4 text-slate-400 shrink-0" />
              )}
              <span
                className={`text-sm ${
                  step.completed ? 'line-through text-slate-400' : 'text-slate-800 dark:text-slate-200'
                }`}
              >
                {step.title}
              </span>
            </button>
          ))}
          {checklist.length === 0 && (
            <p className="text-xs text-slate-500 text-center py-4">No onboarding steps yet.</p>
          )}
          {canWrite && (
            <form
              onSubmit={(e) => void addOnboardingStep(e)}
              className="flex gap-2 pt-3 border-t border-slate-200 dark:border-slate-800"
            >
              <input
                value={newStep}
                onChange={(e) => setNewStep(e.target.value)}
                placeholder="Add checklist item..."
                className="flex-1 h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
              <button
                type="submit"
                className="px-3.5 h-9 rounded-lg bg-blue-600 text-white text-xs font-medium"
              >
                Add
              </button>
            </form>
          )}
        </div>
      </Modal>
    </div>
  );
};
