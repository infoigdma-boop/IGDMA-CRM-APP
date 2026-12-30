import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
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
  Square,
  UserCheck,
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
  updateDocumentFields,
  where,
  writeAuditLog,
} from '../../services/firestoreService';
import { approveRequest, rejectRequest, submitApprovalRequest } from '../../services/approvalService';
import { StatusBadge } from '../ui/StatusBadge';
import { useToast } from '../ui/Toast';
import {
  INVOICE_STATUSES,
  PRIORITIES,
  PROJECT_STATUSES,
  TASK_STATUSES,
  type ClientStatus,
  type CrmApprovalRequest,
  type CrmAuditLog,
  type CrmClient,
  type CrmFile,
  type CrmInvoice,
  type CrmOnboarding,
  type CrmOrder,
  type CrmPayment,
  type CrmProject,
  type CrmTask,
  type CrmTimeLog,
  type CrmUser,
  type InvoiceStatus,
  type PreferredContact,
  type Priority,
  type ProjectStatus,
  type TaskStatus,
} from '../../types/crm';

interface ClientDetailDrawerProps {
  open: boolean;
  client: CrmClient | null;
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
  onClose: () => void;
  onEditClientModal: (client: CrmClient) => void;
  onStatusChange: (client: CrmClient, nextStatus: ClientStatus) => Promise<void>;
  onOpenChat: (client: CrmClient) => Promise<void>;
  onRefreshAll: () => Promise<void>;
  onOpenUser?: (uid: string) => void;
}

type DrawerTab = 'overview' | 'projects' | 'orders' | 'finance' | 'files' | 'onboarding' | 'activity';

const CLIENT_STATUSES: ClientStatus[] = ['Onboarding', 'Active', 'Paused', 'Churned'];
const CONTACT_PREFS: PreferredContact[] = ['Email', 'iChat', 'WhatsApp', 'Phone'];

export const ClientDetailDrawer: React.FC<ClientDetailDrawerProps> = ({
  open,
  client,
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
  onClose,
  onEditClientModal,
  onStatusChange,
  onOpenChat,
  onRefreshAll,
  onOpenUser,
}) => {
  const { formatMoney, formatDate } = useTheme();
  const { showToast } = useToast();

  const [activeTab, setActiveTab] = useState<DrawerTab>('overview');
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
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const loadClientDetails = useCallback(async () => {
    if (!open || !client) return;
    setSubLoading(true);
    try {
      const jobs: Promise<unknown>[] = [
        listCollectionPage<CrmOnboarding>('crm_onboarding', [where('clientId', '==', client.id)], 50).then(
          (r) => setChecklist(r.items)
        ),
        listCollectionPage<CrmFile>('crm_files', [where('clientId', '==', client.id)], 50).then(
          (r) => setFiles(r.items)
        ),
      ];
      if (isStaff) {
        jobs.push(
          listCollectionPage<CrmTimeLog>('crm_time_logs', [where('clientId', '==', client.id)], 100).then(
            (r) => setTimeLogs(r.items)
          )
        );
      } else {
        setTimeLogs([]);
      }
      await Promise.all(jobs);
    } catch {
      // keep existing items quietly if an optional query fails
    } finally {
      setSubLoading(false);
    }
  }, [open, client, isStaff]);

  useEffect(() => {
    if (open && client) {
      setActiveTab('overview');
      setEditingPortalUser(null);
      setTaskForm((prev) => ({
        ...prev,
        projectId: projects[0]?.id || '',
      }));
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

  if (!open || !client) return null;

  const pendingApprovals = approvals.filter((a) => a.status === 'Pending');

  const handleToggleOnboarding = async (step: CrmOnboarding) => {
    try {
      await updateDocumentFields('crm_onboarding', step.id, {
        completed: !step.completed,
        updatedAt: serverTimestamp(),
      });
      setChecklist((prev) =>
        prev.map((s) => (s.id === step.id ? { ...s, completed: !s.completed } : s))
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

  return (
    <div
      className="fixed inset-0 z-[80] flex justify-end bg-slate-950/50 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label={`Client 360: ${client.name}`}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside className="w-full max-w-4xl h-full bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col overflow-hidden safe-bottom">
        {/* Top Executive Header */}
        <div className="px-5 md:px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col gap-3">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="flex items-center gap-2.5 flex-wrap">
                <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100 truncate">
                  {client.name}
                </h2>
                <StatusBadge status={client.status} />
                {pendingApprovals.length > 0 && (
                  <span className="text-xs font-medium text-amber-700 dark:text-amber-400 whitespace-nowrap">
                    · {pendingApprovals.length} pending approval
                  </span>
                )}
              </div>
              <div className="flex items-center flex-wrap gap-x-3 gap-y-1.5 text-xs mt-1.5">
                <span className="inline-flex items-center gap-1 font-mono text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/50 px-2.5 py-0.5 rounded-md border border-blue-200 dark:border-blue-800 font-medium">
                  ✉️ {client.primaryEmail || 'No email specified'}
                </span>
                <span className="text-slate-500 dark:text-slate-400">{client.country}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">{client.currency}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums font-medium text-slate-700 dark:text-slate-300">
                  {formatMoney(client.totalRetainerUsd, client.currency)} / mo
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="min-w-[40px] min-h-[40px] -mr-2 -mt-1 flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
              aria-label="Close client workspace"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Action Bar + Segmented Navigation */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-1">
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg overflow-x-auto max-w-full">
              {(
                [
                  { id: 'overview', label: 'Overview' },
                  { id: 'projects', label: `Projects (${projects.length})` },
                  { id: 'orders', label: `Orders (${orders.length})` },
                  ...(canViewFinance ? [{ id: 'finance', label: `Billing (${invoices.length})` }] : []),
                  { id: 'files', label: `Files (${files.length})` },
                  { id: 'onboarding', label: `Onboarding (${onboardingDone}/${checklist.length})` },
                  ...(isOwnerOrAdmin ? [{ id: 'activity', label: `Activity (${activityLogs.length})` }] : []),
                ] as { id: DrawerTab; label: string }[]
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${
                    activeTab === tab.id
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
                  className="h-9 px-2.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200"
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
                  className="inline-flex items-center gap-1.5 px-3 h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  Edit Account
                </button>
              )}
              {isStaff && (
                <button
                  type="button"
                  onClick={() => void onOpenChat(client)}
                  className="inline-flex items-center gap-1.5 px-3 h-9 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-medium whitespace-nowrap"
                >
                  <MessageSquarePlus className="w-3.5 h-3.5" />
                  iChat Room
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Drawer Body */}
        <div className="flex-1 overflow-y-auto px-5 md:px-6 py-5 space-y-6">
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
              <p className="text-[11px] text-slate-500 dark:text-slate-400">Delivery &amp; Hours</p>
              <p className="text-base font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                {metrics.doneTasks}/{tasks.length} tasks
              </p>
              {isStaff && (
                <p className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5">
                  {metrics.loggedHours.toFixed(1)}h logged
                </p>
              )}
            </div>
          </div>

          {/* TAB 1: OVERVIEW */}
          {activeTab === 'overview' && (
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

              {/* Account Summary */}
              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Account Information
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
                <dl className="grid grid-cols-1 sm:grid-cols-3 gap-4 py-3 border-y border-slate-100 dark:border-slate-800 text-xs">
                  <div>
                    <dt className="text-slate-500">Client ID</dt>
                    <dd className="font-mono text-slate-900 dark:text-slate-100 mt-0.5 truncate">
                      {client.id}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Primary Email</dt>
                    <dd className="text-slate-900 dark:text-slate-100 mt-0.5 truncate">
                      {client.primaryEmail}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Country / Billing Currency</dt>
                    <dd className="text-slate-900 dark:text-slate-100 mt-0.5">
                      {client.country} · <span className="font-mono">{client.currency}</span>
                    </dd>
                  </div>
                </dl>
              </section>

              {/* Linked Portal Users & Extended Profile Info */}
              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Client Portal Users &amp; Company Profile
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Registered portal logins, company profile details, and contact preferences.
                    </p>
                  </div>
                </div>

                {linkedUsers.length === 0 ? (
                  <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 text-xs text-slate-500">
                    No client user account linked to <strong>{client.name}</strong> yet. When{' '}
                    <span className="font-mono">{client.primaryEmail}</span> signs in or is linked under Team &amp; Audit, their profile details appear here.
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
                                Edit Profile Info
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
                                onChange={(e) => setPortalForm({ ...portalForm, displayName: e.target.value })}
                                className="w-full h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                                Company Name
                              </label>
                              <input
                                value={portalForm.companyName}
                                onChange={(e) => setPortalForm({ ...portalForm, companyName: e.target.value })}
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
                                Industry
                              </label>
                              <input
                                value={portalForm.industry}
                                onChange={(e) => setPortalForm({ ...portalForm, industry: e.target.value })}
                                className="w-full h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                                Website URL
                              </label>
                              <input
                                value={portalForm.websiteUrl}
                                onChange={(e) => setPortalForm({ ...portalForm, websiteUrl: e.target.value })}
                                placeholder="https://..."
                                className="w-full h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                                Preferred Contact
                              </label>
                              <select
                                value={portalForm.preferredContact}
                                onChange={(e) =>
                                  setPortalForm({ ...portalForm, preferredContact: e.target.value as PreferredContact })
                                }
                                className="w-full h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                              >
                                {CONTACT_PREFS.map((p) => (
                                  <option key={p} value={p}>{p}</option>
                                ))}
                              </select>
                            </div>
                            <div className="sm:col-span-2">
                              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                                Billing Address
                              </label>
                              <input
                                value={portalForm.billingAddress}
                                onChange={(e) => setPortalForm({ ...portalForm, billingAddress: e.target.value })}
                                className="w-full h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                              />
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

          {/* TAB 2: PROJECTS & TASKS */}
          {activeTab === 'projects' && (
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
                      <option key={p} value={p}>{p}</option>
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
                              {formatMoney(p.budgetUsd, 'USD')} · {formatDate(p.startDate)} → {formatDate(p.dueDate)} ·{' '}
                              {pDone}/{pTasks.length} tasks done
                            </p>
                          </div>

                          {canEditClient && (
                            <select
                              value={p.status}
                              aria-label={`Edit status for ${p.name}`}
                              onChange={(e) => void handleProjectStatusUpdate(p, e.target.value as ProjectStatus)}
                              className="h-8 px-2.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 shrink-0 self-start sm:self-auto"
                            >
                              {PROJECT_STATUSES.map((s) => (
                                <option key={s} value={s}>{s}</option>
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
                                    {t.priority} · Due {formatDate(t.dueDate)} · {t.actualHours}/{t.estimatedHours}h · Client Review:{' '}
                                    {t.clientApprovalStatus}
                                  </p>
                                </div>

                                <div className="shrink-0">
                                  {isStaff ? (
                                    <select
                                      value={t.status}
                                      aria-label={`Status for task ${t.title}`}
                                      onChange={(e) => void handleTaskStatusUpdate(t, e.target.value as TaskStatus)}
                                      className="h-8 px-2 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                                    >
                                      {TASK_STATUSES.map((s) => (
                                        <option key={s} value={s}>{s}</option>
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
          {activeTab === 'orders' && (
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
          {activeTab === 'finance' && canViewFinance && (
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
                              onChange={(e) => void handleInvoiceStatusUpdate(inv, e.target.value as InvoiceStatus)}
                              className="h-8 px-2 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                            >
                              {INVOICE_STATUSES.map((s) => (
                                <option key={s} value={s}>{s}</option>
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
                            Paid {formatDate(pay.paidAt)}{pay.reference ? ` · Ref: ${pay.reference}` : ''}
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
          {activeTab === 'files' && (
            <div className="space-y-4">
              {isStaff && (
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
              )}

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
          {activeTab === 'onboarding' && (
            <div className="space-y-4">
              {checklist.length > 0 && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-600 dark:text-slate-400">Onboarding Progress</span>
                    <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                      {onboardingDone} / {checklist.length} ({Math.round((onboardingDone / checklist.length) * 100)}%)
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

          {/* TAB 6: CLIENT ACTIVITY & AUDIT TRAIL */}
          {activeTab === 'activity' && isOwnerOrAdmin && (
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
