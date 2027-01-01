import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Building2,
  CheckCircle2,
  CheckSquare,
  ExternalLink,
  FolderPlus,
  Globe,
  Mail,
  MessageSquarePlus,
  Pencil,
  Phone,
  Plus,
  ShieldCheck,
  Square,
  User,
  UserCheck,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { useTheme } from '../../context/ThemeContext';
import {
  clampStr,
  createDocumentWithId,
  listCollectionPage,
  makeId,
  serverTimestamp,
  stripUndefined,
  updateDocumentFields,
  where,
  writeAuditLog,
} from '../../services/firestoreService';
import { approveRequest, rejectRequest, submitApprovalRequest } from '../../services/approvalService';
import { openSafeExternalUrl } from '../../utils/androidBridge';
import { useUrlQueryState } from '../../utils/urlQuery';
import { buildInitialChannels } from '../crm/ContactChannelEditor';
import { StatusBadge } from '../ui/StatusBadge';
import { useToast } from '../ui/Toast';
import {
  INVOICE_STATUSES,
  LEAD_COMPANY_SIZES,
  PRIORITIES,
  PROJECT_STATUSES,
  TASK_STATUSES,
  type ClientAccountTier,
  type ClientHealthStatus,
  type ClientStatus,
  type CrmApprovalRequest,
  type CrmAuditLog,
  type CrmClient,
  type CrmCompany,
  type CrmContact,
  type CrmFile,
  type CrmInvoice,
  type CrmLead,
  type CrmOnboarding,
  type CrmOrder,
  type CrmPayment,
  type CrmProject,
  type CrmStaffPublic,
  type CrmTask,
  type CrmTimeLog,
  type CrmUser,
  type InvoiceStatus,
  type LeadCompanySize,
  type PreferredContact,
  type Priority,
  type ProjectStatus,
  type TaskStatus,
} from '../../types/crm';

interface ClientDetailDrawerProps {
  open: boolean;
  client: CrmClient | null;
  company?: CrmCompany | null;
  contacts?: CrmContact[];
  sourceLead?: CrmLead | null;
  staffUsers?: CrmUser[];
  staffPublicProfiles?: CrmStaffPublic[];
  projects: CrmProject[];
  tasks: CrmTask[];
  orders?: CrmOrder[];
  invoices: CrmInvoice[];
  payments: CrmPayment[];
  linkedUsers: CrmUser[];
  approvals: CrmApprovalRequest[];
  activityLogs?: CrmAuditLog[];
  canEditClient: boolean;
  canViewFinance: boolean;
  isOwnerOrAdmin: boolean;
  isStaff: boolean;
  currentUser: CrmUser;
  inlineMode?: boolean;
  profileEditorNode?: React.ReactNode;
  onClose: () => void;
  onEditClientModal: (client: CrmClient) => void;
  onStatusChange: (client: CrmClient, nextStatus: ClientStatus) => Promise<void>;
  onOpenChat: (client: CrmClient) => Promise<void>;
  onRefreshAll: () => Promise<void>;
  onOpenUser?: (uid: string) => void;
  onOpenLead?: (leadId: string) => void;
}

type DrawerTab =
  | 'overview'
  | 'profile'
  | 'contacts'
  | 'projects'
  | 'orders'
  | 'finance'
  | 'files'
  | 'onboarding'
  | 'admin'
  | 'activity';

const CLIENT_STATUSES: ClientStatus[] = ['Onboarding', 'Active', 'Paused', 'Churned'];
const CONTACT_PREFS: PreferredContact[] = ['Email', 'iChat', 'WhatsApp', 'Phone'];
const ACCOUNT_TIERS: ClientAccountTier[] = ['Standard', 'Growth', 'VIP', 'Enterprise'];
const HEALTH_STATUSES: ClientHealthStatus[] = ['Healthy', 'Watch', 'At Risk'];

export const ClientDetailDrawer: React.FC<ClientDetailDrawerProps> = ({
  open,
  client,
  company = null,
  contacts = [],
  sourceLead = null,
  staffUsers = [],
  staffPublicProfiles = [],
  projects,
  tasks,
  orders = [],
  invoices,
  payments,
  linkedUsers,
  approvals,
  activityLogs = [],
  canEditClient,
  canViewFinance,
  isOwnerOrAdmin,
  isStaff,
  currentUser,
  inlineMode = false,
  profileEditorNode,
  onClose,
  onEditClientModal,
  onStatusChange,
  onOpenChat,
  onRefreshAll,
  onOpenUser,
  onOpenLead,
}) => {
  const { formatMoney, formatDate } = useTheme();
  const { showToast } = useToast();

  const [rawActiveTab, setRawActiveTab] = useUrlQueryState('ptab', 'overview');
  const activeTab = (rawActiveTab as DrawerTab) || 'overview';
  const setActiveTab = (next: DrawerTab) => setRawActiveTab(next);

  const [checklist, setChecklist] = useState<CrmOnboarding[]>([]);
  const [files, setFiles] = useState<CrmFile[]>([]);
  const [timeLogs, setTimeLogs] = useState<CrmTimeLog[]>([]);
  const [subLoading, setSubLoading] = useState(false);

  // Onboarding quick add
  const [newStep, setNewStep] = useState('');

  // Quick add file link
  const [fileForm, setFileForm] = useState({ name: '', fileUrl: '' });
  const [savingFile, setSavingFile] = useState(false);

  // Quick add task under client project
  const [taskForm, setTaskForm] = useState({
    projectId: '',
    title: '',
    priority: 'Medium' as Priority,
    dueDate: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
  });
  const [savingTask, setSavingTask] = useState(false);

  // Quick add person under client
  const [addingPerson, setAddingPerson] = useState(false);
  const [newPersonForm, setNewPersonForm] = useState({
    name: '',
    jobTitle: '',
    email: '',
    phone: '',
  });
  const [savingNewPerson, setSavingNewPerson] = useState(false);

  // Admin Governance state
  const [adminForm, setAdminForm] = useState({
    accountTier: 'Standard' as ClientAccountTier,
    healthStatus: 'Healthy' as ClientHealthStatus,
    accountManagerUid: '',
    renewalDate: '',
    websiteUrl: '',
    industry: '',
    companySize: '' as LeadCompanySize | '',
    city: '',
    billingAddress: '',
    tags: '',
    internalAdminNotes: '',
  });
  const [savingAdmin, setSavingAdmin] = useState(false);

  // Inline portal user editor (Owner / Admin)
  const [editingPortalUser, setEditingPortalUser] = useState<CrmUser | null>(null);
  const [portalForm, setPortalForm] = useState({
    displayName: '',
    companyName: '',
    phone: '',
    websiteUrl: '',
    industry: '',
    billingAddress: '',
    preferredContact: 'Email' as PreferredContact,
    active: true,
  });
  const [savingPortal, setSavingPortal] = useState(false);

  useEffect(() => {
    if (!open || inlineMode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, inlineMode, onClose]);

  const loadClientDetails = useCallback(async () => {
    if (!open || !client) return;
    setSubLoading(true);
    try {
      const jobs: Promise<unknown>[] = [
        listCollectionPage<CrmOnboarding>('crm_onboarding', [where('clientId', '==', client.id)], 50).then(
          (r) => setChecklist(r.items),
        ),
        listCollectionPage<CrmFile>('crm_files', [where('clientId', '==', client.id)], 50).then(
          (r) => setFiles(r.items),
        ),
      ];
      if (isStaff) {
        jobs.push(
          listCollectionPage<CrmTimeLog>('crm_time_logs', [where('clientId', '==', client.id)], 100).then(
            (r) => setTimeLogs(r.items),
          ),
        );
      } else {
        setTimeLogs([]);
      }
      await Promise.all(jobs);
    } catch {
      // ignore optional load failures
    } finally {
      setSubLoading(false);
    }
  }, [open, client, isStaff]);

  useEffect(() => {
    if (open && client) {
      setEditingPortalUser(null);
      setAddingPerson(false);
      setTaskForm((prev) => ({
        ...prev,
        projectId: projects[0]?.id || '',
      }));
      setAdminForm({
        accountTier: client.accountTier || 'Standard',
        healthStatus: client.healthStatus || 'Healthy',
        accountManagerUid: client.accountManagerUid || '',
        renewalDate: client.renewalDate || '',
        websiteUrl: client.websiteUrl || company?.website || '',
        industry: client.industry || company?.industry || '',
        companySize: client.companySize || company?.companySize || '',
        city: client.city || company?.city || '',
        billingAddress: client.billingAddress || company?.address || '',
        tags: (client.tags || []).join(', '),
        internalAdminNotes: client.internalAdminNotes || '',
      });
      void loadClientDetails();
    }
  }, [open, client?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const metrics = useMemo(() => {
    const paidTotal = payments.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
    const outstandingTotal = invoices
      .filter((i) => i.status === 'Sent' || i.status === 'Overdue')
      .reduce((sum, i) => sum + (Number(i.total) || 0), 0);
    const overdueCount = invoices.filter((i) => i.status === 'Overdue').length;
    const doneTasks = tasks.filter((t) => t.status === 'Done').length;
    const pendingClientReview = tasks.filter((t) => t.status === 'Client Review').length;
    const loggedHours = timeLogs.reduce((sum, l) => sum + (Number(l.hours) || 0), 0);
    const billableHours = timeLogs
      .filter((l) => l.billable)
      .reduce((sum, l) => sum + (Number(l.hours) || 0), 0);

    return {
      paidTotal,
      outstandingTotal,
      overdueCount,
      doneTasks,
      pendingClientReview,
      loggedHours,
      billableHours,
    };
  }, [payments, invoices, tasks, timeLogs]);

  const accountManager = useMemo(() => {
    const uid = client?.accountManagerUid;
    if (!uid) return undefined;
    const full = staffUsers.find((u) => u.uid === uid);
    if (full) {
      return {
        uid: full.uid,
        displayName: full.displayName,
        role: full.role,
        department: full.department || 'Agency',
        avatarUrl: full.photoURL || '',
      };
    }
    const pub = staffPublicProfiles.find((u) => u.uid === uid);
    if (pub) {
      return {
        uid: pub.uid,
        displayName: pub.displayName,
        role: pub.role,
        department: pub.department || 'Agency',
        avatarUrl: pub.avatarUrl || '',
      };
    }
    return undefined;
  }, [client?.accountManagerUid, staffUsers, staffPublicProfiles]);

  if (!open || !client) return null;

  const pendingApprovals = approvals.filter((a) => a.status === 'Pending');
  const clientEmails = buildInitialChannels(client.emails, client.primaryEmail, 'Work').filter(
    (e) => e.value,
  );
  const clientPhones = buildInitialChannels(client.phones, client.primaryPhone, 'Mobile').filter(
    (p) => p.value,
  );

  const tierTone =
    client.accountTier === 'Enterprise' || client.accountTier === 'VIP'
      ? 'text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/40 border-indigo-200 dark:border-indigo-800'
      : 'text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700';

  const healthTone =
    client.healthStatus === 'At Risk'
      ? 'text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800'
      : client.healthStatus === 'Watch'
        ? 'text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800'
        : 'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800';

  const handleSaveAdminControls = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEditClient) return;
    setSavingAdmin(true);
    try {
      const tags = adminForm.tags
        .split(',')
        .map((t) => clampStr(t.trim(), 40))
        .filter(Boolean)
        .slice(0, 15);
      await updateDocumentFields(
        'crm_clients',
        client.id,
        stripUndefined({
          accountTier: adminForm.accountTier,
          healthStatus: adminForm.healthStatus,
          accountManagerUid: adminForm.accountManagerUid || '',
          renewalDate: adminForm.renewalDate.trim() ? clampStr(adminForm.renewalDate, 32) : '',
          websiteUrl: adminForm.websiteUrl.trim() ? clampStr(adminForm.websiteUrl, 300) : '',
          industry: adminForm.industry.trim() ? clampStr(adminForm.industry, 100) : '',
          companySize: adminForm.companySize || undefined,
          city: adminForm.city.trim() ? clampStr(adminForm.city, 80) : '',
          billingAddress: adminForm.billingAddress.trim()
            ? clampStr(adminForm.billingAddress, 300)
            : '',
          tags,
          internalAdminNotes: adminForm.internalAdminNotes.trim()
            ? clampStr(adminForm.internalAdminNotes, 3000)
            : '',
          updatedAt: serverTimestamp(),
        }),
      );
      await writeAuditLog({
        action: 'UPDATE_CLIENT_ADMIN_CONTROLS',
        entityType: 'crm_clients',
        entityId: client.id,
        summary: `Updated admin tier (${adminForm.accountTier}), health (${adminForm.healthStatus}), and governance notes for "${client.name}".`,
      });
      showToast('Admin profile controls saved', 'success');
      await onRefreshAll();
    } catch (err) {
      showToast('Failed to save admin controls', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingAdmin(false);
    }
  };

  const handleQuickAddPerson = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEditClient || !newPersonForm.name.trim() || !newPersonForm.email.trim()) return;
    setSavingNewPerson(true);
    try {
      const id = makeId('con');
      const emails = [{ label: 'Work', value: clampStr(newPersonForm.email.trim(), 200), primary: true }];
      const phones = newPersonForm.phone.trim()
        ? [{ label: 'Mobile', value: clampStr(newPersonForm.phone.trim(), 40), primary: true }]
        : [];
      await createDocumentWithId(
        'crm_contacts',
        id,
        stripUndefined({
          id,
          companyId: client.companyId || '',
          companyName: company?.name || client.name,
          profileType: client.companyId ? 'business_contact' : 'person',
          name: clampStr(newPersonForm.name.trim(), 120),
          jobTitle: newPersonForm.jobTitle.trim()
            ? clampStr(newPersonForm.jobTitle.trim(), 100)
            : undefined,
          role: newPersonForm.jobTitle.trim() ? clampStr(newPersonForm.jobTitle.trim(), 80) : undefined,
          email: clampStr(newPersonForm.email.trim(), 200),
          phone: phones[0]?.value,
          emails,
          phones,
          city: client.city,
          country: client.country,
          clientId: client.id,
          ownerUid: currentUser.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
      );
      setNewPersonForm({ name: '', jobTitle: '', email: '', phone: '' });
      setAddingPerson(false);
      showToast('Stakeholder added to Client Profile', 'success');
      await onRefreshAll();
    } catch (err) {
      showToast('Could not add person', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingNewPerson(false);
    }
  };

  const handleToggleOnboarding = async (step: CrmOnboarding) => {
    try {
      await updateDocumentFields('crm_onboarding', step.id, {
        completed: !step.completed,
        updatedAt: serverTimestamp(),
      });
      setChecklist((prev) =>
        prev.map((s) => (s.id === step.id ? { ...s, completed: !s.completed } : s)),
      );
    } catch (err) {
      showToast('Update failed', 'error', err instanceof Error ? err.message : undefined);
    }
  };

  const handleAddOnboardingStep = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newStep.trim() || !canEditClient) return;
    const id = makeId('onb');
    try {
      await createDocumentWithId('crm_onboarding', id, {
        id,
        clientId: client.id,
        title: clampStr(newStep, 200),
        completed: false,
        ownerUid: currentUser.uid,
        updatedAt: serverTimestamp(),
      });
      setNewStep('');
      await loadClientDetails();
    } catch (err) {
      showToast('Could not add step', 'error', err instanceof Error ? err.message : undefined);
    }
  };

  const handleProjectStatusUpdate = async (project: CrmProject, nextStatus: ProjectStatus) => {
    if (project.status === nextStatus) return;
    try {
      if (!isOwnerOrAdmin && (nextStatus === 'Completed' || nextStatus === 'On Hold')) {
        await submitApprovalRequest({
          type: 'project_major_change',
          action: 'update',
          entityType: 'crm_projects',
          entityId: project.id,
          clientId: project.clientId,
          title: `Project status ${nextStatus}: ${project.name}`,
          summary: `${currentUser.displayName} requested changing "${project.name}" from ${project.status} to ${nextStatus}.`,
          previousValues: { status: project.status },
          proposedValues: { status: nextStatus },
          requester: currentUser,
          projectName: project.name,
          clientName: client.name,
        });
        showToast('Submitted for Owner/Admin approval', 'info');
        return;
      }

      await updateDocumentFields('crm_projects', project.id, { status: nextStatus });
      await writeAuditLog({
        action: 'UPDATE_PROJECT_STATUS',
        entityType: 'crm_projects',
        entityId: project.id,
        summary: `Changed "${project.name}" status to ${nextStatus}.`,
      });
      showToast(`Project marked ${nextStatus}`, 'success');
      await onRefreshAll();
    } catch (err) {
      showToast('Status update failed', 'error', err instanceof Error ? err.message : undefined);
    }
  };

  const handleTaskStatusUpdate = async (task: CrmTask, nextStatus: TaskStatus) => {
    if (task.status === nextStatus) return;
    try {
      await updateDocumentFields('crm_tasks', task.id, {
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
      showToast(`Task moved to ${nextStatus}`, 'success');
      await onRefreshAll();
    } catch (err) {
      showToast('Task update failed', 'error', err instanceof Error ? err.message : undefined);
    }
  };

  const handleInvoiceStatusUpdate = async (inv: CrmInvoice, nextStatus: InvoiceStatus) => {
    if (inv.status === nextStatus) return;
    try {
      if (!isOwnerOrAdmin && (nextStatus === 'Paid' || nextStatus === 'Cancelled')) {
        await submitApprovalRequest({
          type: 'finance_major_change',
          action: 'update',
          entityType: 'crm_invoices',
          entityId: inv.id,
          clientId: inv.clientId,
          title: `Invoice ${inv.invoiceNumber} → ${nextStatus}`,
          summary: `${currentUser.displayName} requested setting invoice ${inv.invoiceNumber} to ${nextStatus}.`,
          previousValues: { status: inv.status },
          proposedValues: { status: nextStatus },
          requester: currentUser,
          clientName: client.name,
        });
        showToast('Submitted for Owner/Admin approval', 'info');
        return;
      }
      await updateDocumentFields('crm_invoices', inv.id, { status: nextStatus });
      showToast(`Invoice ${inv.invoiceNumber} → ${nextStatus}`, 'success');
      await onRefreshAll();
    } catch (err) {
      showToast('Invoice update failed', 'error', err instanceof Error ? err.message : undefined);
    }
  };

  const handleQuickAddTask = async (e: React.FormEvent) => {
    e.preventDefault();
    const pid = taskForm.projectId || projects[0]?.id;
    if (!pid || !taskForm.title.trim()) return;
    setSavingTask(true);
    try {
      const id = makeId('tsk');
      await createDocumentWithId('crm_tasks', id, {
        id,
        projectId: pid,
        clientId: client.id,
        title: clampStr(taskForm.title, 200),
        priority: taskForm.priority,
        status: 'To Do',
        estimatedHours: isStaff ? 2 : 0,
        actualHours: 0,
        dueDate: taskForm.dueDate,
        clientApprovalStatus: 'Pending',
        createdBy: currentUser.uid,
        updatedAt: serverTimestamp(),
      });
      setTaskForm((prev) => ({ ...prev, title: '' }));
      showToast('Task added', 'success');
      await onRefreshAll();
    } catch (err) {
      showToast('Could not add task', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingTask(false);
    }
  };

  const handleAddFile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fileForm.name.trim() || !fileForm.fileUrl.trim()) return;
    try {
      const parsed = new URL(fileForm.fileUrl.trim());
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        showToast('Enter a valid https:// or http:// link', 'error');
        return;
      }
    } catch {
      showToast('Enter a valid URL starting with https://', 'error');
      return;
    }

    setSavingFile(true);
    try {
      const id = makeId('fil');
      await createDocumentWithId('crm_files', id, {
        id,
        clientId: client.id,
        name: clampStr(fileForm.name, 200),
        fileUrl: clampStr(fileForm.fileUrl, 1000),
        uploadedBy: currentUser.uid,
        createdAt: serverTimestamp(),
      });
      setFileForm({ name: '', fileUrl: '' });
      await loadClientDetails();
      showToast('Deliverable link shared', 'success');
    } catch (err) {
      showToast('Failed to add file', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingFile(false);
    }
  };

  const startEditPortalUser = (u: CrmUser) => {
    setEditingPortalUser(u);
    setPortalForm({
      displayName: u.displayName || '',
      companyName: u.companyName || '',
      phone: u.phone || '',
      websiteUrl: u.websiteUrl || '',
      industry: u.industry || '',
      billingAddress: u.billingAddress || '',
      preferredContact: u.preferredContact || 'Email',
      active: u.active,
    });
  };

  const handleSavePortalUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPortalUser || !isOwnerOrAdmin) return;
    setSavingPortal(true);
    try {
      await updateDocumentFields('crm_users', editingPortalUser.uid, {
        displayName: clampStr(portalForm.displayName, 120) || editingPortalUser.displayName,
        companyName: clampStr(portalForm.companyName, 140),
        phone: clampStr(portalForm.phone, 40),
        websiteUrl: clampStr(portalForm.websiteUrl, 300),
        industry: clampStr(portalForm.industry, 100),
        billingAddress: clampStr(portalForm.billingAddress, 300),
        preferredContact: portalForm.preferredContact,
        active: portalForm.active,
        updatedAt: serverTimestamp(),
      });
      await writeAuditLog({
        action: 'OWNER_UPDATE_CLIENT_USER',
        entityType: 'crm_users',
        entityId: editingPortalUser.uid,
        summary: `Updated portal user profile for ${editingPortalUser.email} (${client.name}).`,
      });
      setEditingPortalUser(null);
      showToast('Client user profile updated', 'success');
      await onRefreshAll();
    } catch (err) {
      showToast('Could not save user details', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingPortal(false);
    }
  };

  const handleQuickApproval = async (req: CrmApprovalRequest, mode: 'approve' | 'reject') => {
    if (!isOwnerOrAdmin) return;
    try {
      if (mode === 'approve') {
        await approveRequest(req, currentUser, 'Approved from Client 360° workspace');
        showToast('Approved & applied', 'success');
      } else {
        await rejectRequest(req, currentUser, 'Declined by Owner/Admin during client review');
        showToast('Request declined', 'info');
      }
      await onRefreshAll();
    } catch (err) {
      showToast('Approval action failed', 'error', err instanceof Error ? err.message : undefined);
    }
  };

  const onboardingDone = checklist.filter((c) => c.completed).length;

  const allowedTabIds = new Set<DrawerTab>([
    'overview',
    ...(!isStaff && profileEditorNode ? (['profile'] as DrawerTab[]) : []),
    ...(isStaff ? (['contacts'] as DrawerTab[]) : []),
    'projects',
    'orders',
    ...(canViewFinance ? (['finance'] as DrawerTab[]) : []),
    'files',
    'onboarding',
    ...(isStaff ? (['admin'] as DrawerTab[]) : []),
    ...(isOwnerOrAdmin ? (['activity'] as DrawerTab[]) : []),
  ]);
  const safeTab: DrawerTab = allowedTabIds.has(activeTab) ? activeTab : 'overview';

  const wrapperClass = inlineMode
    ? 'w-full'
    : 'fixed inset-0 z-[80] flex justify-end bg-slate-950/50 backdrop-blur-[2px]';
  const panelClass = inlineMode
    ? 'w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-sm flex flex-col overflow-hidden'
    : 'w-full max-w-4xl h-full bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col overflow-hidden safe-bottom';

  return (
    <div
      className={wrapperClass}
      role={inlineMode ? undefined : 'dialog'}
      aria-modal={inlineMode ? undefined : 'true'}
      aria-label={inlineMode ? undefined : `Client 360: ${client.name}`}
      onMouseDown={
        inlineMode
          ? undefined
          : (e) => {
              if (e.target === e.currentTarget) onClose();
            }
      }
    >
      <aside className={panelClass}>
        {/* Top Executive Header */}
        <div className="px-5 md:px-6 py-4 md:py-5 border-b border-slate-200 dark:border-slate-800 flex flex-col gap-3.5 bg-gradient-to-b from-slate-50/80 to-white dark:from-slate-800/40 dark:to-slate-900">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="font-display text-lg md:text-xl font-bold text-slate-900 dark:text-slate-100 truncate">
                  {client.name}
                </h2>
                <StatusBadge status={client.status} />
                <span className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${tierTone}`}>
                  {client.accountTier || 'Standard'}
                </span>
                <span className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${healthTone}`}>
                  {client.healthStatus || 'Healthy'}
                </span>
                {pendingApprovals.length > 0 && (
                  <span className="text-xs font-medium text-amber-700 dark:text-amber-400 whitespace-nowrap">
                    · {pendingApprovals.length} pending approval
                  </span>
                )}
              </div>
              <div className="flex items-center flex-wrap gap-x-3 gap-y-1.5 text-xs mt-1.5">
                <span className="inline-flex items-center gap-1 font-mono text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/50 px-2.5 py-0.5 rounded-md border border-blue-200 dark:border-blue-800 font-medium">
                  <Mail className="w-3 h-3" />
                  {client.primaryEmail || 'No email specified'}
                  {clientEmails.length > 1 ? ` (+${clientEmails.length - 1})` : ''}
                </span>
                {clientPhones[0]?.value && (
                  <span className="inline-flex items-center gap-1 font-mono text-slate-600 dark:text-slate-300">
                    <Phone className="w-3 h-3" />
                    {clientPhones[0].value}
                    {clientPhones.length > 1 ? ` (+${clientPhones.length - 1})` : ''}
                  </span>
                )}
                {(client.city || client.country) && (
                  <span className="text-slate-500 dark:text-slate-400">
                    {[client.city, client.country].filter(Boolean).join(', ')}
                  </span>
                )}
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums font-medium text-slate-700 dark:text-slate-300">
                  {formatMoney(client.totalRetainerUsd, client.currency)} / mo
                </span>
              </div>
            </div>

            {!inlineMode && (
              <button
                type="button"
                onClick={onClose}
                className="min-w-[40px] min-h-[40px] -mr-2 -mt-1 flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
                aria-label="Close client workspace"
              >
                <X className="w-5 h-5" />
              </button>
            )}
          </div>

          {/* Action Bar + 999px Segmented Navigation */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-1">
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-full overflow-x-auto max-w-full no-scrollbar">
              {(
                [
                  { id: 'overview', label: 'Overview' },
                  ...(!isStaff && profileEditorNode ? [{ id: 'profile', label: 'My Profile' }] : []),
                  ...(isStaff ? [{ id: 'contacts', label: `People & Co (${contacts.length})` }] : []),
                  { id: 'projects', label: `Projects (${projects.length})` },
                  { id: 'orders', label: `Orders (${orders.length})` },
                  ...(canViewFinance ? [{ id: 'finance', label: `Billing (${invoices.length})` }] : []),
                  { id: 'files', label: `Files (${files.length})` },
                  { id: 'onboarding', label: `Onboarding (${onboardingDone}/${checklist.length})` },
                  ...(isStaff ? [{ id: 'admin', label: 'Admin Controls' }] : []),
                  ...(isOwnerOrAdmin ? [{ id: 'activity', label: `Activity (${activityLogs.length})` }] : []),
                ] as { id: DrawerTab; label: string }[]
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`px-3.5 py-1.5 min-h-[34px] text-xs font-semibold rounded-full whitespace-nowrap transition-colors ${
                    safeTab === tab.id
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2 shrink-0 flex-wrap">
              {canEditClient && (
                <select
                  value={client.status}
                  aria-label="Quick edit client status"
                  onChange={(e) => void onStatusChange(client, e.target.value as ClientStatus)}
                  className="h-9 px-3 text-xs font-medium rounded-full border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200"
                >
                  {CLIENT_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      Status: {s}
                    </option>
                  ))}
                </select>
              )}
              {canEditClient && (
                <button
                  type="button"
                  onClick={() => onEditClientModal(client)}
                  className="inline-flex items-center gap-1.5 px-3.5 h-9 rounded-full border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  Edit Account
                </button>
              )}
              {!isStaff && profileEditorNode && safeTab !== 'profile' && (
                <button
                  type="button"
                  onClick={() => setActiveTab('profile')}
                  className="inline-flex items-center gap-1.5 px-3.5 h-9 rounded-full border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  Edit My Profile
                </button>
              )}
              {isStaff && (
                <button
                  type="button"
                  onClick={() => void onOpenChat(client)}
                  className="inline-flex items-center gap-1.5 px-3.5 h-9 rounded-full bg-accent hover:bg-accent-hover text-white text-xs font-semibold whitespace-nowrap"
                >
                  <MessageSquarePlus className="w-3.5 h-3.5" />
                  iChat Room
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Drawer Body */}
        <div className={`${inlineMode ? 'p-5 md:p-6' : 'flex-1 overflow-y-auto px-5 md:px-6 py-5'} space-y-6`}>
          {/* 4-Metric Financial & Delivery Strip */}
          <div className="grid grid-cols-2 md:grid-cols-4 border border-slate-200 dark:border-slate-800 rounded-xl divide-y md:divide-y-0 md:divide-x divide-slate-200 dark:divide-slate-800">
            <div className="p-3.5">
              <p className="text-[11px] text-slate-500 dark:text-slate-400">Monthly Retainer</p>
              <p className="text-base font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                {formatMoney(client.totalRetainerUsd, client.currency)}
              </p>
            </div>
            <div className="p-3.5">
              <p className="text-[11px] text-slate-500 dark:text-slate-400">Collected Paid</p>
              <p className="text-base font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400 mt-0.5">
                {canViewFinance ? formatMoney(metrics.paidTotal, client.currency) : 'Restricted'}
              </p>
            </div>
            <div className="p-3.5">
              <p className="text-[11px] text-slate-500 dark:text-slate-400">Balance Due</p>
              <p className="text-base font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                {canViewFinance ? formatMoney(metrics.outstandingTotal, client.currency) : 'Restricted'}
              </p>
              {canViewFinance && metrics.overdueCount > 0 && (
                <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-0.5">
                  {metrics.overdueCount} overdue
                </p>
              )}
            </div>
            <div className="p-3.5">
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {isStaff ? 'Delivery & Hours' : 'Delivery & Tasks'}
              </p>
              <p className="text-base font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                {metrics.doneTasks}/{tasks.length} tasks
              </p>
              {isStaff ? (
                <p className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5">
                  {metrics.loggedHours.toFixed(1)}h logged
                </p>
              ) : metrics.pendingClientReview > 0 ? (
                <p className="text-[11px] text-amber-600 dark:text-amber-400 font-medium mt-0.5">
                  {metrics.pendingClientReview} ready for review
                </p>
              ) : null}
            </div>
          </div>

          {/* TAB 1: OVERVIEW */}
          {safeTab === 'overview' && (
            <div className="space-y-6">
              {/* Pending Owner Approvals for this Client */}
              {isOwnerOrAdmin && pendingApprovals.length > 0 && (
                <section className="space-y-2.5">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Pending Approval Requests ({pendingApprovals.length})
                  </h3>
                  <div className="border border-amber-200 dark:border-amber-800 rounded-xl divide-y divide-amber-100 dark:divide-amber-900/50 bg-amber-50/40 dark:bg-amber-950/20">
                    {pendingApprovals.map((req) => (
                      <div
                        key={req.id}
                        className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                            {req.title}
                          </p>
                          <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                            {req.summary}
                          </p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => void handleQuickApproval(req, 'approve')}
                            className="inline-flex items-center gap-1 px-3 h-8 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium whitespace-nowrap"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Approve
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleQuickApproval(req, 'reject')}
                            className="inline-flex items-center gap-1 px-3 h-8 rounded-lg border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-400 text-xs font-medium whitespace-nowrap"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            Reject
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* Lead Attribution Origin Banner */}
              {(sourceLead || client.sourceLeadId) && (
                <section className="rounded-xl border border-blue-200 dark:border-blue-900/70 bg-blue-50/50 dark:bg-blue-950/20 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-blue-600 dark:text-blue-400">
                      Originating Lead &amp; Attribution
                    </p>
                    <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                      {sourceLead
                        ? `${sourceLead.name} · ${sourceLead.source}${sourceLead.utmCampaign ? ` (${sourceLead.utmCampaign})` : ''}`
                        : `Converted from Lead ${client.sourceLeadId}`}
                    </p>
                    {sourceLead?.painPoints && (
                      <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5 line-clamp-2">
                        {sourceLead.painPoints}
                      </p>
                    )}
                  </div>
                  {onOpenLead && (sourceLead?.id || client.sourceLeadId) && (
                    <button
                      type="button"
                      onClick={() => onOpenLead(sourceLead?.id || client.sourceLeadId!)}
                      className="inline-flex items-center gap-1 px-3 h-8 rounded-lg bg-white dark:bg-slate-900 border border-blue-200 dark:border-blue-800 text-xs font-semibold text-blue-600 dark:text-blue-400 shrink-0"
                    >
                      <span>Open Lead</span>
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                </section>
              )}

              {/* Account Summary */}
              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Executive Account Profile
                  </h3>
                  {canEditClient && (
                    <button
                      type="button"
                      onClick={() => onEditClientModal(client)}
                      className="text-xs font-medium text-accent hover:underline"
                    >
                      Edit Account Details
                    </button>
                  )}
                </div>
                <dl className="grid grid-cols-2 sm:grid-cols-4 gap-4 py-3 border-y border-slate-100 dark:border-slate-800 text-xs">
                  <div>
                    <dt className="text-slate-500">Account Manager</dt>
                    <dd className="text-slate-900 dark:text-slate-100 font-medium mt-0.5 flex items-center gap-1.5 truncate">
                      {accountManager ? (
                        <>
                          {accountManager.avatarUrl ? (
                            <img
                              src={accountManager.avatarUrl}
                              alt={accountManager.displayName}
                              referrerPolicy="no-referrer"
                              className="w-5 h-5 rounded-full object-cover shrink-0 border border-slate-200 dark:border-slate-700"
                            />
                          ) : (
                            <span className="w-5 h-5 rounded-full bg-blue-600 text-white text-[10px] font-bold flex items-center justify-center shrink-0">
                              {accountManager.displayName.slice(0, 1).toUpperCase()}
                            </span>
                          )}
                          <span className="truncate">{accountManager.displayName}</span>
                        </>
                      ) : (
                        'Unassigned'
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Industry &amp; Size</dt>
                    <dd className="text-slate-900 dark:text-slate-100 mt-0.5 truncate">
                      {[client.industry || company?.industry, client.companySize || company?.companySize]
                        .filter(Boolean)
                        .join(' · ') || '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Website</dt>
                    <dd className="text-slate-900 dark:text-slate-100 mt-0.5 truncate">
                      {client.websiteUrl || company?.website ? (
                        <button
                          type="button"
                          onClick={() => {
                            const raw = client.websiteUrl || company?.website || '';
                            openSafeExternalUrl(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
                          }}
                          className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline truncate"
                        >
                          <span className="truncate">
                            {(client.websiteUrl || company?.website || '').replace(/^https?:\/\//i, '')}
                          </span>
                          <ExternalLink className="w-3 h-3 shrink-0" />
                        </button>
                      ) : (
                        '—'
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Renewal Date</dt>
                    <dd className="font-mono text-slate-900 dark:text-slate-100 mt-0.5">
                      {client.renewalDate ? formatDate(client.renewalDate) : '—'}
                    </dd>
                  </div>
                  {client.billingAddress && (
                    <div className="col-span-2 sm:col-span-2">
                      <dt className="text-slate-500">Billing Address</dt>
                      <dd className="text-slate-900 dark:text-slate-100 mt-0.5">
                        {client.billingAddress}
                      </dd>
                    </div>
                  )}
                  {client.tags && client.tags.length > 0 && (
                    <div className="col-span-2 sm:col-span-2">
                      <dt className="text-slate-500">Account Tags</dt>
                      <dd className="flex flex-wrap gap-1.5 mt-1">
                        {client.tags.map((tag) => (
                          <span
                            key={tag}
                            className="px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-700 dark:text-slate-300"
                          >
                            {tag}
                          </span>
                        ))}
                      </dd>
                    </div>
                  )}
                </dl>

                {/* Dedicated Account Manager Card for Client Portal */}
                {!isStaff && accountManager && (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-4 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      {accountManager.avatarUrl ? (
                        <img
                          src={accountManager.avatarUrl}
                          alt={accountManager.displayName}
                          referrerPolicy="no-referrer"
                          className="w-10 h-10 rounded-full object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                        />
                      ) : (
                        <div className="w-10 h-10 rounded-full bg-blue-600 text-white text-sm font-bold flex items-center justify-center shrink-0">
                          {accountManager.displayName.slice(0, 1).toUpperCase()}
                        </div>
                      )}
                      <div className="min-w-0">
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                          Dedicated Account Manager
                        </p>
                        <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {accountManager.displayName}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                          {accountManager.role}
                          {accountManager.department ? ` · ${accountManager.department}` : ''}
                        </p>
                      </div>
                    </div>
                  </div>
                )}
              </section>

              {/* Multi-Channel Emails & Mobiles */}
              <section className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2">
                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                    <Mail className="w-3.5 h-3.5 text-slate-400" />
                    Client Emails ({clientEmails.length})
                  </p>
                  {clientEmails.map((em, i) => (
                    <div key={`ce-${i}`} className="flex items-center justify-between gap-2 text-xs">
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
                <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2">
                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                    <Phone className="w-3.5 h-3.5 text-slate-400" />
                    Mobiles &amp; Direct ({clientPhones.length})
                  </p>
                  {clientPhones.length === 0 ? (
                    <p className="text-xs text-slate-400">No phone numbers on file.</p>
                  ) : (
                    clientPhones.map((ph, i) => (
                      <div key={`cp-${i}`} className="flex items-center justify-between gap-2 text-xs">
                        <span className="text-slate-400 shrink-0">{ph.label}</span>
                        <a
                          href={`tel:${ph.value}`}
                          className="font-mono text-slate-800 dark:text-slate-200 hover:underline truncate"
                        >
                          {ph.value}
                        </a>
                      </div>
                    ))
                  )}
                </div>
              </section>

              {/* Internal Admin Notes Snapshot */}
              {isStaff && client.internalAdminNotes && (
                <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-4 space-y-1.5">
                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                    Internal Admin Notes
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-300 whitespace-pre-wrap leading-relaxed">
                    {client.internalAdminNotes}
                  </p>
                </section>
              )}

              {/* Linked Portal Users & Extended Profile Info */}
              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Client Portal Users ({linkedUsers.length})
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Registered logins granted portal access for this account.
                    </p>
                  </div>
                </div>

                {linkedUsers.length === 0 ? (
                  <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 text-xs text-slate-500">
                    No client user account linked to <strong>{client.name}</strong> yet. When{' '}
                    <span className="font-mono">{client.primaryEmail}</span> signs in or is linked under Team &amp; Audit, their portal login appears here.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
                    {linkedUsers.map((u) => (
                      <div key={u.uid} className="p-4 space-y-3">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <UserCheck className="w-4 h-4 text-accent shrink-0" />
                              <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                                {u.displayName}
                              </span>
                              <span className="text-xs text-slate-500">· {u.role}</span>
                              <StatusBadge status={u.active ? 'Active' : 'Paused'} />
                            </div>
                            <p className="text-xs text-slate-500 mt-0.5 flex items-center gap-3 flex-wrap">
                              <span className="inline-flex items-center gap-1">
                                <Mail className="w-3 h-3" /> {u.email}
                              </span>
                              {u.phone && (
                                <span className="inline-flex items-center gap-1 font-mono">
                                  <Phone className="w-3 h-3" /> {u.phone}
                                </span>
                              )}
                              {u.websiteUrl && (
                                <span className="inline-flex items-center gap-1">
                                  <Globe className="w-3 h-3" /> {u.websiteUrl}
                                </span>
                              )}
                            </p>
                          </div>

                          {isOwnerOrAdmin && editingPortalUser?.uid !== u.uid && (
                            <div className="flex items-center gap-1.5 shrink-0 self-start sm:self-auto">
                              {onOpenUser && (
                                <button
                                  type="button"
                                  onClick={() => onOpenUser(u.uid)}
                                  className="inline-flex items-center gap-1 px-2.5 h-8 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-accent hover:bg-accent-soft"
                                >
                                  Inspect 360°
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => startEditPortalUser(u)}
                                className="inline-flex items-center gap-1.5 px-3 h-8 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                              >
                                <Pencil className="w-3 h-3" />
                                Edit Portal User
                              </button>
                            </div>
                          )}
                        </div>

                        {editingPortalUser?.uid === u.uid ? (
                          <form
                            onSubmit={(e) => void handleSavePortalUser(e)}
                            className="pt-3 border-t border-slate-100 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-3"
                          >
                            <div>
                              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                                Contact Name
                              </label>
                              <input
                                required
                                value={portalForm.displayName}
                                onChange={(e) =>
                                  setPortalForm({ ...portalForm, displayName: e.target.value })
                                }
                                className="w-full h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                                Company Name
                              </label>
                              <input
                                value={portalForm.companyName}
                                onChange={(e) =>
                                  setPortalForm({ ...portalForm, companyName: e.target.value })
                                }
                                className="w-full h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                                Phone / WhatsApp
                              </label>
                              <input
                                value={portalForm.phone}
                                onChange={(e) => setPortalForm({ ...portalForm, phone: e.target.value })}
                                className="w-full h-9 px-3 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                                Preferred Contact
                              </label>
                              <select
                                value={portalForm.preferredContact}
                                onChange={(e) =>
                                  setPortalForm({
                                    ...portalForm,
                                    preferredContact: e.target.value as PreferredContact,
                                  })
                                }
                                className="w-full h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                              >
                                {CONTACT_PREFS.map((p) => (
                                  <option key={p} value={p}>
                                    {p}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                              <input
                                type="checkbox"
                                checked={portalForm.active}
                                onChange={(e) => setPortalForm({ ...portalForm, active: e.target.checked })}
                                className="rounded border-slate-300"
                              />
                              Portal access enabled
                            </label>
                            <div className="flex items-center justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => setEditingPortalUser(null)}
                                className="px-3 h-8 rounded-lg border border-slate-300 dark:border-slate-700 text-xs"
                              >
                                Cancel
                              </button>
                              <button
                                type="submit"
                                disabled={savingPortal}
                                className="px-3.5 h-8 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-medium disabled:opacity-50"
                              >
                                {savingPortal ? 'Saving...' : 'Save User Info'}
                              </button>
                            </div>
                          </form>
                        ) : (
                          <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1 text-xs">
                            <div>
                              <dt className="text-slate-500">Company</dt>
                              <dd className="text-slate-800 dark:text-slate-200 mt-0.5 truncate">
                                {u.companyName || '—'}
                              </dd>
                            </div>
                            <div>
                              <dt className="text-slate-500">Industry</dt>
                              <dd className="text-slate-800 dark:text-slate-200 mt-0.5 truncate">
                                {u.industry || '—'}
                              </dd>
                            </div>
                            <div>
                              <dt className="text-slate-500">Preferred Channel</dt>
                              <dd className="text-slate-800 dark:text-slate-200 mt-0.5 truncate">
                                {u.preferredContact || 'Email'}
                              </dd>
                            </div>
                            <div>
                              <dt className="text-slate-500">Billing Address</dt>
                              <dd className="text-slate-800 dark:text-slate-200 mt-0.5 truncate">
                                {u.billingAddress || '—'}
                              </dd>
                            </div>
                          </dl>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}

          {/* TAB 1A: CLIENT SELF-SERVICE PROFILE EDITOR */}
          {safeTab === 'profile' && !isStaff && profileEditorNode && (
            <div className="space-y-4">{profileEditorNode}</div>
          )}

          {/* TAB 1B: PEOPLE & COMPANY HIERARCHY (STAFF) */}
          {safeTab === 'contacts' && isStaff && (
            <div className="space-y-6">
              {/* Company Profile Record */}
              <section className="space-y-2.5">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                  <Building2 className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                  Linked Company Profile
                </h3>
                {company ? (
                  <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {company.name}
                        </p>
                        <p className="text-slate-500 dark:text-slate-400">
                          {[
                            company.industry,
                            company.companySize ? `${company.companySize} employees` : '',
                            [company.city, company.country].filter(Boolean).join(', '),
                          ]
                            .filter(Boolean)
                            .join(' · ') || 'Registered Organization'}
                        </p>
                      </div>
                      {company.website && (
                        <button
                          type="button"
                          onClick={() =>
                            openSafeExternalUrl(
                              /^https?:\/\//i.test(company.website!)
                                ? company.website!
                                : `https://${company.website!}`,
                            )
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-blue-600 dark:text-blue-400 hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          <span>Website</span>
                          <ExternalLink className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 text-xs text-slate-500">
                    No separate organization profile linked yet (individual account or unlinked).
                  </div>
                )}
              </section>

              {/* Stakeholders / Person Profiles */}
              <section className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                    <Users className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                    Person Profiles &amp; Stakeholders ({contacts.length})
                  </h3>
                  {canEditClient && (
                    <button
                      type="button"
                      onClick={() => setAddingPerson((v) => !v)}
                      className="inline-flex items-center gap-1 px-3 h-8 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add Person
                    </button>
                  )}
                </div>

                {addingPerson && canEditClient && (
                  <form
                    onSubmit={(e) => void handleQuickAddPerson(e)}
                    className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 grid grid-cols-1 sm:grid-cols-2 gap-3"
                  >
                    <input
                      required
                      placeholder="Full Name *"
                      value={newPersonForm.name}
                      onChange={(e) => setNewPersonForm({ ...newPersonForm, name: e.target.value })}
                      className="h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                    <input
                      placeholder="Role / Title (e.g. CFO, Brand Lead)"
                      value={newPersonForm.jobTitle}
                      onChange={(e) => setNewPersonForm({ ...newPersonForm, jobTitle: e.target.value })}
                      className="h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                    <input
                      type="email"
                      required
                      placeholder="Email *"
                      value={newPersonForm.email}
                      onChange={(e) => setNewPersonForm({ ...newPersonForm, email: e.target.value })}
                      className="h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                    <input
                      type="tel"
                      placeholder="Mobile / Phone"
                      value={newPersonForm.phone}
                      onChange={(e) => setNewPersonForm({ ...newPersonForm, phone: e.target.value })}
                      className="h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                    <div className="sm:col-span-2 flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setAddingPerson(false)}
                        className="px-3 h-8 rounded-lg border border-slate-300 dark:border-slate-700 text-xs"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={savingNewPerson}
                        className="px-3.5 h-8 rounded-lg bg-blue-600 text-white text-xs font-semibold disabled:opacity-60"
                      >
                        {savingNewPerson ? 'Saving...' : 'Save Person Profile'}
                      </button>
                    </div>
                  </form>
                )}

                {contacts.length === 0 ? (
                  <p className="py-6 text-center text-xs text-slate-500 border border-slate-200 dark:border-slate-800 rounded-xl">
                    No person profiles linked to {client.name} yet.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
                    {contacts.map((person) => {
                      const pEmails = buildInitialChannels(person.emails, person.email, 'Work').filter(
                        (e) => e.value,
                      );
                      const pPhones = buildInitialChannels(
                        person.phones,
                        person.phone || person.whatsapp,
                        'Mobile',
                      ).filter((p) => p.value);
                      return (
                        <div key={person.id} className="p-4 space-y-2 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <User className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                              <span className="font-semibold text-sm text-slate-900 dark:text-slate-100 truncate">
                                {person.name}
                              </span>
                              {(person.jobTitle || person.role) && (
                                <span className="text-slate-500 truncate">
                                  · {person.jobTitle || person.role}
                                </span>
                              )}
                            </div>
                            {person.id === client.primaryContactId && (
                              <span className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                                Primary Contact
                              </span>
                            )}
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                            <div className="space-y-1">
                              {pEmails.map((em, idx) => (
                                <div key={idx} className="flex items-center gap-2">
                                  <span className="text-slate-400">{em.label}:</span>
                                  <a
                                    href={`mailto:${em.value}`}
                                    className="text-blue-600 dark:text-blue-400 hover:underline truncate"
                                  >
                                    {em.value}
                                  </a>
                                </div>
                              ))}
                            </div>
                            <div className="space-y-1">
                              {pPhones.map((ph, idx) => (
                                <div key={idx} className="flex items-center gap-2">
                                  <span className="text-slate-400">{ph.label}:</span>
                                  <a
                                    href={`tel:${ph.value}`}
                                    className="font-mono text-slate-800 dark:text-slate-200 hover:underline"
                                  >
                                    {ph.value}
                                  </a>
                                </div>
                              ))}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>
          )}

          {/* TAB 2: PROJECTS & TASKS */}
          {safeTab === 'projects' && (
            <div className="space-y-5">
              {projects.length > 0 && (
                <form
                  onSubmit={(e) => void handleQuickAddTask(e)}
                  className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-center"
                >
                  <select
                    value={taskForm.projectId || projects[0]?.id || ''}
                    onChange={(e) => setTaskForm({ ...taskForm, projectId: e.target.value })}
                    aria-label="Target project"
                    className="sm:col-span-3 h-9 px-2.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  >
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                  <input
                    required
                    value={taskForm.title}
                    onChange={(e) => setTaskForm({ ...taskForm, title: e.target.value })}
                    placeholder="Add task under selected project..."
                    className="sm:col-span-4 h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                  <select
                    value={taskForm.priority}
                    onChange={(e) => setTaskForm({ ...taskForm, priority: e.target.value as Priority })}
                    aria-label="Task priority"
                    className="sm:col-span-2 h-9 px-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  >
                    {PRIORITIES.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                  <input
                    type="date"
                    required
                    value={taskForm.dueDate}
                    onChange={(e) => setTaskForm({ ...taskForm, dueDate: e.target.value })}
                    className="sm:col-span-2 h-9 px-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                  <button
                    type="submit"
                    disabled={savingTask}
                    className="sm:col-span-1 h-9 px-2.5 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-medium inline-flex items-center justify-center disabled:opacity-50"
                    title="Add task"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </form>
              )}

              {projects.length === 0 ? (
                <p className="py-10 text-center text-xs text-slate-500 border border-slate-200 dark:border-slate-800 rounded-xl">
                  No projects created for {client.name} yet.
                </p>
              ) : (
                <div className="space-y-4">
                  {projects.map((p) => {
                    const pTasks = tasks.filter((t) => t.projectId === p.id);
                    const pDone = pTasks.filter((t) => t.status === 'Done').length;
                    return (
                      <div
                        key={p.id}
                        className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden"
                      >
                        <div className="px-4 py-3 bg-slate-50/70 dark:bg-slate-800/40 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                                {p.name}
                              </h4>
                              <StatusBadge status={p.status} />
                              {(p.approvalStatus === 'Pending Approval' || p.approvalStatus === 'Rejected') && (
                                <StatusBadge status={p.approvalStatus} />
                              )}
                            </div>
                            <p className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5">
                              {formatMoney(p.budgetUsd, 'USD')} · {formatDate(p.startDate)} →{' '}
                              {formatDate(p.dueDate)} · {pDone}/{pTasks.length} tasks done
                            </p>
                          </div>

                          {canEditClient && (
                            <select
                              value={p.status}
                              aria-label={`Edit status for ${p.name}`}
                              onChange={(e) =>
                                void handleProjectStatusUpdate(p, e.target.value as ProjectStatus)
                              }
                              className="h-8 px-2.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 shrink-0 self-start sm:self-auto"
                            >
                              {PROJECT_STATUSES.map((s) => (
                                <option key={s} value={s}>
                                  {s}
                                </option>
                              ))}
                            </select>
                          )}
                        </div>

                        <div className="divide-y divide-slate-100 dark:divide-slate-800">
                          {pTasks.length === 0 ? (
                            <p className="px-4 py-4 text-xs text-slate-500">No tasks under this project.</p>
                          ) : (
                            pTasks.map((t) => (
                              <div
                                key={t.id}
                                className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                              >
                                <div className="min-w-0">
                                  <p className="font-medium text-slate-800 dark:text-slate-200 truncate">
                                    {t.title}
                                  </p>
                                  <p className="text-[11px] text-slate-500 mt-0.5 font-mono tabular-nums">
                                    {t.priority} · Due {formatDate(t.dueDate)} · {t.actualHours}/
                                    {t.estimatedHours}h · Client Review: {t.clientApprovalStatus}
                                  </p>
                                </div>

                                <div className="shrink-0">
                                  {isStaff ? (
                                    <select
                                      value={t.status}
                                      aria-label={`Status for task ${t.title}`}
                                      onChange={(e) =>
                                        void handleTaskStatusUpdate(t, e.target.value as TaskStatus)
                                      }
                                      className="h-8 px-2 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                                    >
                                      {TASK_STATUSES.map((s) => (
                                        <option key={s} value={s}>
                                          {s}
                                        </option>
                                      ))}
                                    </select>
                                  ) : (
                                    <StatusBadge status={t.status} />
                                  )}
                                </div>
                              </div>
                            ))
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* TAB 2B: CLIENT SERVICE ORDERS */}
          {safeTab === 'orders' && (
            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Service Marketplace Orders ({orders.length})
              </h3>
              {orders.length === 0 ? (
                <p className="py-8 text-center text-xs text-slate-500 border border-slate-200 dark:border-slate-800 rounded-xl">
                  No service orders placed for {client.name} yet.
                </p>
              ) : (
                <div className="border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-100 dark:divide-slate-800">
                  {orders.map((ord) => (
                    <div
                      key={ord.id}
                      className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                            {ord.orderNumber}
                          </span>
                          <span className="font-medium text-slate-800 dark:text-slate-200">
                            {ord.serviceName}
                          </span>
                          {ord.packageTier && (
                            <span className="text-[11px] text-slate-500">({ord.packageTier})</span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          Ordered by {ord.orderedByName} · Due {formatDate(ord.dueDate)}
                        </p>
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                          {formatMoney(ord.priceUsd, 'USD')}
                        </span>
                        <StatusBadge status={ord.status} />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB 3: BILLING & PAYMENTS */}
          {safeTab === 'finance' && canViewFinance && (
            <div className="space-y-5">
              <section className="space-y-2.5">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Invoices ({invoices.length})
                </h3>
                {invoices.length === 0 ? (
                  <p className="py-8 text-center text-xs text-slate-500 border border-slate-200 dark:border-slate-800 rounded-xl">
                    No invoices issued to {client.name} yet.
                  </p>
                ) : (
                  <div className="border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-100 dark:divide-slate-800">
                    {invoices.map((inv) => (
                      <div
                        key={inv.id}
                        className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                      >
                        <div>
                          <p className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                            {inv.invoiceNumber}
                          </p>
                          <p className="text-[11px] text-slate-500 font-mono mt-0.5">
                            Issued {formatDate(inv.issueDate)} · Due {formatDate(inv.dueDate)}
                          </p>
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                          <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                            {formatMoney(inv.total, inv.currency)}
                          </span>
                          {isOwnerOrAdmin ? (
                            <select
                              value={inv.status}
                              aria-label={`Status for invoice ${inv.invoiceNumber}`}
                              onChange={(e) =>
                                void handleInvoiceStatusUpdate(inv, e.target.value as InvoiceStatus)
                              }
                              className="h-8 px-2 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                            >
                              {INVOICE_STATUSES.map((s) => (
                                <option key={s} value={s}>
                                  {s}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <StatusBadge status={inv.status} />
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <section className="space-y-2.5">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Payment History ({payments.length})
                </h3>
                {payments.length === 0 ? (
                  <p className="py-6 text-center text-xs text-slate-500 border border-slate-200 dark:border-slate-800 rounded-xl">
                    No payments recorded yet.
                  </p>
                ) : (
                  <div className="border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-100 dark:divide-slate-800">
                    {payments.map((pay) => (
                      <div key={pay.id} className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs">
                        <div>
                          <p className="font-medium text-slate-900 dark:text-slate-100">{pay.method}</p>
                          <p className="text-[11px] text-slate-500 font-mono">
                            Paid {formatDate(pay.paidAt)}
                            {pay.reference ? ` · Ref: ${pay.reference}` : ''}
                          </p>
                        </div>
                        <span className="font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
                          {formatMoney(pay.amount, pay.currency)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}

          {/* TAB 4: FILES */}
          {safeTab === 'files' && (
            <div className="space-y-4">
              <form
                onSubmit={(e) => void handleAddFile(e)}
                className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-center"
              >
                  <input
                    required
                    value={fileForm.name}
                    onChange={(e) => setFileForm({ ...fileForm, name: e.target.value })}
                    placeholder="Deliverable or asset title"
                    className="sm:col-span-4 h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                  <input
                    required
                    type="url"
                    value={fileForm.fileUrl}
                    onChange={(e) => setFileForm({ ...fileForm, fileUrl: e.target.value })}
                    placeholder="https://drive.google.com/..."
                    className="sm:col-span-6 h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                  <button
                    type="submit"
                    disabled={savingFile}
                    className="sm:col-span-2 h-9 px-3 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                  >
                    <FolderPlus className="w-3.5 h-3.5" />
                    Share
                  </button>
                </form>

              {subLoading ? (
                <p className="py-8 text-center text-xs text-slate-500">Loading shared files...</p>
              ) : files.length === 0 ? (
                <p className="py-8 text-center text-xs text-slate-500 border border-slate-200 dark:border-slate-800 rounded-xl">
                  No files or deliverables shared with {client.name} yet.
                </p>
              ) : (
                <div className="border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-100 dark:divide-slate-800">
                  {files.map((f) => (
                    <div key={f.id} className="px-4 py-3 flex items-center justify-between gap-3 text-xs">
                      <div className="min-w-0">
                        <p className="font-medium text-slate-900 dark:text-slate-100 truncate">{f.name}</p>
                        <p className="text-[11px] text-slate-500 truncate font-mono mt-0.5">{f.fileUrl}</p>
                      </div>
                      <a
                        href={f.fileUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 h-8 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium text-accent hover:bg-slate-50 dark:hover:bg-slate-800 shrink-0 whitespace-nowrap"
                      >
                        Open
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB 5: ONBOARDING */}
          {safeTab === 'onboarding' && (
            <div className="space-y-4">
              {checklist.length > 0 && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-600 dark:text-slate-400">Onboarding Progress</span>
                    <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                      {onboardingDone} / {checklist.length} (
                      {Math.round((onboardingDone / checklist.length) * 100)}%)
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full bg-accent transition-all duration-300"
                      style={{ width: `${Math.round((onboardingDone / checklist.length) * 100)}%` }}
                    />
                  </div>
                </div>
              )}

              <div className="border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-100 dark:divide-slate-800">
                {checklist.map((step) => (
                  <button
                    key={step.id}
                    type="button"
                    onClick={() => void handleToggleOnboarding(step)}
                    className="w-full flex items-center gap-3 px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/50 text-left transition-colors"
                  >
                    {step.completed ? (
                      <CheckSquare className="w-4 h-4 text-emerald-600 shrink-0" />
                    ) : (
                      <Square className="w-4 h-4 text-slate-400 shrink-0" />
                    )}
                    <span
                      className={`text-xs ${
                        step.completed
                          ? 'line-through text-slate-400'
                          : 'text-slate-800 dark:text-slate-200 font-medium'
                      }`}
                    >
                      {step.title}
                    </span>
                  </button>
                ))}
                {checklist.length === 0 && !subLoading && (
                  <p className="py-8 text-center text-xs text-slate-500">No onboarding steps yet.</p>
                )}
              </div>

              {canEditClient && (
                <form onSubmit={(e) => void handleAddOnboardingStep(e)} className="flex gap-2">
                  <input
                    value={newStep}
                    onChange={(e) => setNewStep(e.target.value)}
                    placeholder="Add onboarding checklist item..."
                    className="flex-1 h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                  <button
                    type="submit"
                    className="px-4 h-9 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-medium whitespace-nowrap"
                  >
                    Add Step
                  </button>
                </form>
              )}
            </div>
          )}

          {/* TAB 6: ADMIN EXECUTIVE CONTROLS */}
          {safeTab === 'admin' && isStaff && (
            <div className="space-y-6">
              <form
                onSubmit={(e) => void handleSaveAdminControls(e)}
                className="border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                      <Activity className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                      Admin Account Governance &amp; Health
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Configure executive tier, account health signal, owner assignment, and internal admin notes.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Account Tier
                    </label>
                    <select
                      disabled={!canEditClient}
                      value={adminForm.accountTier}
                      onChange={(e) =>
                        setAdminForm((f) => ({
                          ...f,
                          accountTier: e.target.value as ClientAccountTier,
                        }))
                      }
                      className="w-full h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 disabled:opacity-60"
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
                      Account Health Status
                    </label>
                    <select
                      disabled={!canEditClient}
                      value={adminForm.healthStatus}
                      onChange={(e) =>
                        setAdminForm((f) => ({
                          ...f,
                          healthStatus: e.target.value as ClientHealthStatus,
                        }))
                      }
                      className="w-full h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 disabled:opacity-60"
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
                      Assigned Account Manager
                    </label>
                    <select
                      disabled={!canEditClient}
                      value={adminForm.accountManagerUid}
                      onChange={(e) =>
                        setAdminForm((f) => ({ ...f, accountManagerUid: e.target.value }))
                      }
                      className="w-full h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 disabled:opacity-60"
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
                      Contract Renewal Date
                    </label>
                    <input
                      type="date"
                      disabled={!canEditClient}
                      value={adminForm.renewalDate}
                      onChange={(e) => setAdminForm((f) => ({ ...f, renewalDate: e.target.value }))}
                      className="w-full h-9 px-3 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 disabled:opacity-60"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Website URL
                    </label>
                    <input
                      disabled={!canEditClient}
                      value={adminForm.websiteUrl}
                      onChange={(e) => setAdminForm((f) => ({ ...f, websiteUrl: e.target.value }))}
                      placeholder="https://clientdomain.com"
                      className="w-full h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 disabled:opacity-60"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Industry &amp; Size
                    </label>
                    <div className="flex gap-2">
                      <input
                        disabled={!canEditClient}
                        value={adminForm.industry}
                        onChange={(e) => setAdminForm((f) => ({ ...f, industry: e.target.value }))}
                        placeholder="Industry"
                        className="flex-1 h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 disabled:opacity-60"
                      />
                      <select
                        disabled={!canEditClient}
                        value={adminForm.companySize}
                        onChange={(e) =>
                          setAdminForm((f) => ({
                            ...f,
                            companySize: e.target.value as LeadCompanySize | '',
                          }))
                        }
                        className="w-24 h-9 px-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 disabled:opacity-60"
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
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      City
                    </label>
                    <input
                      disabled={!canEditClient}
                      value={adminForm.city}
                      onChange={(e) => setAdminForm((f) => ({ ...f, city: e.target.value }))}
                      className="w-full h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 disabled:opacity-60"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Account Tags
                    </label>
                    <input
                      disabled={!canEditClient}
                      value={adminForm.tags}
                      onChange={(e) => setAdminForm((f) => ({ ...f, tags: e.target.value }))}
                      placeholder="retainer, seo, vip"
                      className="w-full h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 disabled:opacity-60"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Billing Address
                    </label>
                    <input
                      disabled={!canEditClient}
                      value={adminForm.billingAddress}
                      onChange={(e) => setAdminForm((f) => ({ ...f, billingAddress: e.target.value }))}
                      className="w-full h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 disabled:opacity-60"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Internal Admin Notes (Staff-Only)
                    </label>
                    <textarea
                      rows={3}
                      disabled={!canEditClient}
                      value={adminForm.internalAdminNotes}
                      onChange={(e) =>
                        setAdminForm((f) => ({ ...f, internalAdminNotes: e.target.value }))
                      }
                      placeholder="Confidential SLA agreements, escalation points, billing expectations..."
                      className="w-full p-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 disabled:opacity-60"
                    />
                  </div>
                </div>

                {canEditClient && (
                  <div className="flex justify-end pt-1">
                    <button
                      type="submit"
                      disabled={savingAdmin}
                      className="px-4 h-9 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold disabled:opacity-60"
                    >
                      {savingAdmin ? 'Saving Controls...' : 'Save Admin Controls'}
                    </button>
                  </div>
                )}
              </form>

              {/* Status Governance */}
              {canEditClient && (
                <div className="border border-rose-200 dark:border-rose-900/60 bg-rose-50/40 dark:bg-rose-950/20 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold text-rose-800 dark:text-rose-300 flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5" />
                      Lifecycle Controls
                    </p>
                    <p className="text-[11px] text-rose-700/80 dark:text-rose-300/80 mt-0.5">
                      Switch operational account status cleanly (Owner/Admin sign-off enforced automatically for non-admins).
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 flex-wrap">
                    {CLIENT_STATUSES.map((st) => (
                      <button
                        key={st}
                        type="button"
                        disabled={client.status === st}
                        onClick={() => void onStatusChange(client, st)}
                        className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors ${
                          client.status === st
                            ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 border-transparent'
                            : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        {st}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 7: CLIENT ACTIVITY & AUDIT TRAIL */}
          {safeTab === 'activity' && isOwnerOrAdmin && (
            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Client Actions &amp; Activity History ({activityLogs.length})
              </h3>
              {activityLogs.length === 0 ? (
                <p className="py-8 text-center text-xs text-slate-500 border border-slate-200 dark:border-slate-800 rounded-xl">
                  No recorded actions for {client.name} yet.
                </p>
              ) : (
                <div className="border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-100 dark:divide-slate-800">
                  {activityLogs.map((log) => (
                    <div
                      key={log.id}
                      className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                            {log.action}
                          </span>
                          <span className="text-[11px] text-slate-500">{log.actorEmail}</span>
                        </div>
                        <p className="text-slate-700 dark:text-slate-300 mt-0.5 leading-relaxed">
                          {log.summary}
                        </p>
                      </div>
                      <span className="text-[11px] font-mono text-slate-400 shrink-0">
                        {log.createdAt?.toDate
                          ? log.createdAt.toDate().toLocaleString('en-US', {
                              month: 'short',
                              day: 'numeric',
                              hour: 'numeric',
                              minute: '2-digit',
                            })
                          : formatDate(log.createdAt)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
};
