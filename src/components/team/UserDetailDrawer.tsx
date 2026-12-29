import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Briefcase,
  Building2,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileText,
  Globe,
  Mail,
  Phone,
  Save,
  Send,
  Shield,
  ShoppingBag,
  User as UserIcon,
  X,
  XCircle,
} from 'lucide-react';
import { useTheme } from '../../context/ThemeContext';
import {
  clampStr,
  createDocumentWithId,
  listCollectionPage,
  serverTimestamp,
  updateDocumentFields,
  writeAuditLog,
} from '../../services/firestoreService';
import { approveRequest, rejectRequest } from '../../services/approvalService';
import { notifyActivity, sendUserInvitationEmail } from '../../services/notificationService';
import { StatusBadge } from '../ui/StatusBadge';
import { useToast } from '../ui/Toast';
import {
  ALL_ROLES,
  isStaffRole,
  PROJECT_STATUSES,
  TASK_STATUSES,
  type CrmApprovalRequest,
  type CrmAuditLog,
  type CrmClient,
  type CrmDeal,
  type CrmFile,
  type CrmLead,
  type CrmOrder,
  type CrmProject,
  type CrmTask,
  type CrmTimeLog,
  type CrmUser,
  type PreferredContact,
  type ProjectStatus,
  type TaskStatus,
  type UserRole,
} from '../../types/crm';

interface UserDetailDrawerProps {
  open: boolean;
  user: CrmUser | null;
  clients: CrmClient[];
  auditLogs: CrmAuditLog[];
  currentUser: CrmUser;
  onClose: () => void;
  onRefreshTeam: () => Promise<void>;
  onOpenClient?: (clientId: string) => void;
}

type InspectorTab = 'profile' | 'activity' | 'work' | 'records';

const CONTACT_PREFS: PreferredContact[] = ['Email', 'iChat', 'WhatsApp', 'Phone'];

export const UserDetailDrawer: React.FC<UserDetailDrawerProps> = ({
  open,
  user,
  clients,
  auditLogs,
  currentUser,
  onClose,
  onRefreshTeam,
  onOpenClient,
}) => {
  const { formatDate, formatMoney } = useTheme();
  const { showToast } = useToast();

  const [tab, setTab] = useState<InspectorTab>('profile');
  const [loadingWork, setLoadingWork] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [sendingWelcome, setSendingWelcome] = useState(false);

  const [orders, setOrders] = useState<CrmOrder[]>([]);
  const [projects, setProjects] = useState<CrmProject[]>([]);
  const [tasks, setTasks] = useState<CrmTask[]>([]);
  const [approvals, setApprovals] = useState<CrmApprovalRequest[]>([]);
  const [timeLogs, setTimeLogs] = useState<CrmTimeLog[]>([]);
  const [leads, setLeads] = useState<CrmLead[]>([]);
  const [deals, setDeals] = useState<CrmDeal[]>([]);
  const [files, setFiles] = useState<CrmFile[]>([]);

  const [form, setForm] = useState({
    displayName: '',
    role: 'Team Member' as UserRole,
    active: true,
    clientIds: [] as string[],
    department: '',
    jobTitle: '',
    phone: '',
    country: '',
    timezone: '',
    skills: '',
    availability: '',
    linkedinUrl: '',
    companyName: '',
    websiteUrl: '',
    industry: '',
    billingAddress: '',
    preferredContact: 'Email' as PreferredContact,
    bio: '',
  });

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!user) return;
    setForm({
      displayName: user.displayName || '',
      role: user.role,
      active: user.active !== false,
      clientIds: Array.isArray(user.clientIds) ? [...user.clientIds] : [],
      department: user.department || '',
      jobTitle: user.jobTitle || '',
      phone: user.phone || '',
      country: user.country || '',
      timezone: user.timezone || '',
      skills: user.skills || '',
      availability: user.availability || '',
      linkedinUrl: user.linkedinUrl || '',
      companyName: user.companyName || '',
      websiteUrl: user.websiteUrl || '',
      industry: user.industry || '',
      billingAddress: user.billingAddress || '',
      preferredContact: user.preferredContact || 'Email',
      bio: user.bio || '',
    });
  }, [user]);

  const loadUserRecords = useCallback(async () => {
    if (!open || !user) return;
    setLoadingWork(true);
    try {
      const [ordRes, prjRes, tskRes, aprRes, logRes, leadRes, dealRes, filRes] =
        await Promise.allSettled([
          listCollectionPage<CrmOrder>('crm_orders', [], 120),
          listCollectionPage<CrmProject>('crm_projects', [], 150),
          listCollectionPage<CrmTask>('crm_tasks', [], 250),
          listCollectionPage<CrmApprovalRequest>('crm_approvals', [], 120),
          listCollectionPage<CrmTimeLog>('crm_time_logs', [], 200),
          listCollectionPage<CrmLead>('crm_leads', [], 150),
          listCollectionPage<CrmDeal>('crm_deals', [], 150),
          listCollectionPage<CrmFile>('crm_files', [], 150),
        ]);

      const cIds = new Set(user.clientIds || []);
      cIds.add(`cli_${user.uid}`);

      if (ordRes.status === 'fulfilled') {
        const list = ordRes.value.items
          .filter(
            (o) =>
              o.orderedByUid === user.uid ||
              o.assignedManagerUid === user.uid ||
              cIds.has(o.clientId)
          )
          .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
        setOrders(list);
      }
      if (prjRes.status === 'fulfilled') {
        setProjects(
          prjRes.value.items.filter((p) => p.managerUid === user.uid || cIds.has(p.clientId))
        );
      }
      if (tskRes.status === 'fulfilled') {
        setTasks(
          tskRes.value.items.filter(
            (t) => t.assigneeUid === user.uid || t.createdBy === user.uid || cIds.has(t.clientId)
          )
        );
      }
      if (aprRes.status === 'fulfilled') {
        const list = aprRes.value.items
          .filter(
            (a) =>
              a.requestedByUid === user.uid ||
              a.reviewedByUid === user.uid ||
              (a.clientId && cIds.has(a.clientId))
          )
          .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
        setApprovals(list);
      }
      if (logRes.status === 'fulfilled') {
        setTimeLogs(logRes.value.items.filter((l) => l.userUid === user.uid));
      }
      if (leadRes.status === 'fulfilled') {
        setLeads(leadRes.value.items.filter((l) => l.ownerUid === user.uid));
      }
      if (dealRes.status === 'fulfilled') {
        setDeals(dealRes.value.items.filter((d) => d.ownerUid === user.uid));
      }
      if (filRes.status === 'fulfilled') {
        setFiles(
          filRes.value.items.filter((f) => f.uploadedBy === user.uid || cIds.has(f.clientId))
        );
      }
    } finally {
      setLoadingWork(false);
    }
  }, [open, user]);

  useEffect(() => {
    if (open && user) {
      setTab('profile');
      void loadUserRecords();
    }
  }, [open, user?.uid]); // eslint-disable-line react-hooks/exhaustive-deps

  const userAuditLogs = useMemo(() => {
    if (!user) return [];
    const emailLower = user.email.toLowerCase();
    return auditLogs
      .filter((l) => l.actorUid === user.uid || l.actorEmail.toLowerCase() === emailLower)
      .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
  }, [auditLogs, user]);

  const metrics = useMemo(() => {
    const loggedHours = timeLogs.reduce((s, l) => s + (Number(l.hours) || 0), 0);
    const billableHours = timeLogs
      .filter((l) => l.billable)
      .reduce((s, l) => s + (Number(l.hours) || 0), 0);
    const doneTasks = tasks.filter((t) => t.status === 'Done').length;
    const orderTotal = orders
      .filter((o) => o.status !== 'Cancelled')
      .reduce((s, o) => s + (Number(o.priceUsd) || 0), 0);
    const pendingApprovals = approvals.filter((a) => a.status === 'Pending');
    return { loggedHours, billableHours, doneTasks, orderTotal, pendingApprovals };
  }, [timeLogs, tasks, orders, approvals]);

  if (!open || !user) return null;

  const clientMap = new Map(clients.map((c) => [c.id, c]));
  const isStaff = isStaffRole(form.role);
  const isBootstrap = user.email.toLowerCase() === 'info.igdma@gmail.com';

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      const nextRole = isBootstrap ? 'Owner' : form.role;
      const patch: Record<string, unknown> = {
        displayName: clampStr(form.displayName.trim() || user.displayName, 120),
        role: nextRole,
        active: isBootstrap ? true : Boolean(form.active),
        clientIds: form.clientIds,
        department: clampStr(form.department.trim(), 80),
        jobTitle: clampStr(form.jobTitle.trim(), 100),
        phone: clampStr(form.phone.trim(), 40),
        country: clampStr(form.country.trim(), 80),
        timezone: clampStr(form.timezone.trim(), 64),
        skills: clampStr(form.skills.trim(), 240),
        availability: clampStr(form.availability.trim(), 120),
        linkedinUrl: clampStr(form.linkedinUrl.trim(), 300),
        companyName: clampStr(form.companyName.trim(), 140),
        websiteUrl: clampStr(form.websiteUrl.trim(), 300),
        industry: clampStr(form.industry.trim(), 100),
        billingAddress: clampStr(form.billingAddress.trim(), 300),
        preferredContact: form.preferredContact,
        bio: clampStr(form.bio.trim(), 600),
        updatedAt: serverTimestamp(),
      };

      await updateDocumentFields('crm_users', user.uid, patch);

      if (isStaffRole(nextRole)) {
        await createDocumentWithId('crm_staff_public', user.uid, {
          uid: user.uid,
          displayName: clampStr(form.displayName.trim() || user.displayName, 120),
          role: nextRole,
          ...(form.department.trim() ? { department: clampStr(form.department.trim(), 80) } : {}),
          ...(user.photoURL ? { avatarUrl: user.photoURL } : {}),
        });
      }

      await writeAuditLog({
        action: 'OWNER_UPDATE_USER_PROFILE',
        entityType: 'crm_users',
        entityId: user.uid,
        summary: `Updated profile, role (${nextRole}), and workspace access for ${user.email}.`,
      });

      if (nextRole !== user.role) {
        void notifyActivity({
          eventType: 'user_invited',
          category: 'team',
          priority: 'important',
          title: `Your workspace role is now ${nextRole}`,
          body: `${currentUser.displayName} updated your account role from ${user.role} to ${nextRole}. Sign in at https://igdma-agency-crm.ai.studio/ to use your updated access.`,
          linkTab: 'dashboard',
          actorUid: currentUser.uid,
          actorName: currentUser.displayName,
          recipientUids: [user.uid],
          recipientEmails: [user.email],
        });
      }

      showToast('User profile & access updated', 'success');
      await onRefreshTeam();
    } catch (err) {
      showToast('Failed to update user', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSendWelcomeEmail = async () => {
    setSendingWelcome(true);
    try {
      const clientNames = (user.clientIds || [])
        .map((cid) => clientMap.get(cid)?.name)
        .filter((n): n is string => Boolean(n));
      const res = await sendUserInvitationEmail({
        email: user.email,
        role: user.role,
        recipientName: user.displayName,
        clientNames,
        inviterName: currentUser.displayName || currentUser.email,
      });
      if (res.ok && !res.skipped) {
        showToast(
          'Welcome & login email sent',
          'success',
          `Sent to ${user.email} (${res.loginUrl || 'https://igdma-agency-crm.ai.studio/'}).`
        );
      } else if (res.skipped) {
        showToast('Email skipped', 'info', res.reason || 'Configure Gmail SMTP in Admin Control → Email & SMTP.');
      } else {
        showToast('Could not send welcome email', 'error', res.error);
      }
    } finally {
      setSendingWelcome(false);
    }
  };

  const handleApprovalDecision = async (req: CrmApprovalRequest, mode: 'approve' | 'reject') => {
    try {
      if (mode === 'approve') {
        await approveRequest(req, currentUser, 'Approved from User 360° Inspector');
        showToast('Request approved & applied', 'success');
      } else {
        await rejectRequest(req, currentUser, 'Declined from User 360° Inspector');
        showToast('Request declined', 'info');
      }
      await loadUserRecords();
      await onRefreshTeam();
    } catch (err) {
      showToast('Action failed', 'error', err instanceof Error ? err.message : undefined);
    }
  };

  const handleProjectStatus = async (p: CrmProject, next: ProjectStatus) => {
    if (p.status === next) return;
    try {
      await updateDocumentFields('crm_projects', p.id, { status: next });
      await writeAuditLog({
        action: 'UPDATE_PROJECT_STATUS',
        entityType: 'crm_projects',
        entityId: p.id,
        summary: `Updated "${p.name}" status to ${next} via User Inspector.`,
      });
      setProjects((prev) => prev.map((row) => (row.id === p.id ? { ...row, status: next } : row)));
      showToast(`Project marked ${next}`, 'success');
    } catch (err) {
      showToast('Update failed', 'error', err instanceof Error ? err.message : undefined);
    }
  };

  const handleTaskStatus = async (t: CrmTask, next: TaskStatus) => {
    if (t.status === next) return;
    try {
      await updateDocumentFields('crm_tasks', t.id, {
        status: next,
        updatedAt: serverTimestamp(),
      });
      setTasks((prev) => prev.map((row) => (row.id === t.id ? { ...row, status: next } : row)));
      showToast(`Task moved to ${next}`, 'success');
    } catch (err) {
      showToast('Update failed', 'error', err instanceof Error ? err.message : undefined);
    }
  };

  const formatDateTime = (val: unknown) => {
    if (!val) return '—';
    if (typeof val === 'object' && val !== null && 'toDate' in val) {
      return (val as { toDate: () => Date }).toDate().toLocaleString('en-US', {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      });
    }
    return formatDate(val);
  };

  return (
    <div
      className="fixed inset-0 z-[80] flex justify-end bg-slate-950/50 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label={`User 360: ${user.displayName}`}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside className="w-full max-w-4xl h-full bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col overflow-hidden safe-bottom">
        {/* Top Executive Header */}
        <div className="px-5 md:px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col gap-3">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-start gap-3 min-w-0">
              {user.photoURL ? (
                <img
                  src={user.photoURL}
                  alt={user.displayName}
                  className="w-11 h-11 rounded-xl object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                />
              ) : (
                <div className="w-11 h-11 rounded-xl bg-accent-soft text-accent font-display font-bold text-sm flex items-center justify-center shrink-0">
                  {(user.displayName || user.email).slice(0, 2).toUpperCase()}
                </div>
              )}
              <div className="min-w-0">
                <div className="flex items-center gap-2.5 flex-wrap">
                  <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100 truncate">
                    {user.displayName}
                  </h2>
                  <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                    {user.role}
                  </span>
                  <StatusBadge status={user.active ? 'Active' : 'Paused'} />
                </div>
                <div className="flex items-center flex-wrap gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400 mt-1">
                  <span className="inline-flex items-center gap-1">
                    <Mail className="w-3 h-3" /> {user.email}
                  </span>
                  {user.jobTitle && <span>· {user.jobTitle}</span>}
                  {user.department && <span>· {user.department}</span>}
                  {user.phone && (
                    <span className="inline-flex items-center gap-1 font-mono">
                      <Phone className="w-3 h-3" /> {user.phone}
                    </span>
                  )}
                  {user.country && <span>· {user.country}</span>}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={sendingWelcome}
                onClick={() => void handleSendWelcomeEmail()}
                className="inline-flex items-center gap-1.5 px-3 h-9 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" />
                {sendingWelcome ? 'Sending...' : 'Send Welcome Email'}
              </button>
              <button
                type="button"
                onClick={onClose}
                className="min-w-[40px] min-h-[40px] -mr-2 -mt-1 flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
                aria-label="Close user inspector"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Segmented Navigation */}
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg overflow-x-auto max-w-full">
            {(
              [
                { id: 'profile', label: 'Profile & Access', icon: UserIcon },
                {
                  id: 'activity',
                  label: `Actions & Activity (${userAuditLogs.length})`,
                  icon: Activity,
                },
                {
                  id: 'work',
                  label: `Orders, Projects & Tasks (${orders.length + projects.length + tasks.length})`,
                  icon: Briefcase,
                },
                {
                  id: 'records',
                  label: `Time, Sales & Files (${timeLogs.length + leads.length + deals.length + files.length})`,
                  icon: FileText,
                },
              ] as { id: InspectorTab; label: string; icon: React.ComponentType<{ className?: string }> }[]
            ).map((t) => {
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${
                    tab === t.id
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {t.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Drawer Body */}
        <div className="flex-1 overflow-y-auto px-5 md:px-6 py-5 space-y-6">
          {/* 4-Metric Individual Summary Strip */}
          <div className="grid grid-cols-2 md:grid-cols-4 border border-slate-200 dark:border-slate-800 rounded-xl divide-y md:divide-y-0 md:divide-x divide-slate-200 dark:divide-slate-800">
            <div className="p-3.5">
              <p className="text-[11px] text-slate-500">Logged Actions</p>
              <p className="text-base font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                {userAuditLogs.length}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {metrics.pendingApprovals.length} pending approvals
              </p>
            </div>
            <div className="p-3.5">
              <p className="text-[11px] text-slate-500">Orders &amp; Volume</p>
              <p className="text-base font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                {orders.length} ({formatMoney(metrics.orderTotal, 'USD')})
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">{projects.length} linked projects</p>
            </div>
            <div className="p-3.5">
              <p className="text-[11px] text-slate-500">Tasks Progress</p>
              <p className="text-base font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                {metrics.doneTasks}/{tasks.length} done
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {tasks.filter((t) => t.status !== 'Done').length} open tasks
              </p>
            </div>
            <div className="p-3.5">
              <p className="text-[11px] text-slate-500">
                {isStaffRole(user.role) ? 'Logged Hours & Pipeline' : 'Workspaces Linked'}
              </p>
              <p className="text-base font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                {isStaffRole(user.role)
                  ? `${metrics.loggedHours.toFixed(1)}h`
                  : `${user.clientIds.length} workspace${user.clientIds.length === 1 ? '' : 's'}`}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {isStaffRole(user.role)
                  ? `${leads.length} leads · ${deals.length} deals`
                  : `Preferred: ${user.preferredContact || 'Email'}`}
              </p>
            </div>
          </div>

          {/* TAB 1: PROFILE & ACCESS */}
          {tab === 'profile' && (
            <form onSubmit={(e) => void handleSaveProfile(e)} className="space-y-5">
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                    <Shield className="w-4 h-4 text-accent" />
                    Role, Workspace Access &amp; Identity
                  </h3>
                  <span className="text-[11px] font-mono text-slate-400">
                    Joined {formatDate(user.createdAt)}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Display Name
                    </label>
                    <input
                      required
                      value={form.displayName}
                      onChange={(e) => setForm({ ...form, displayName: e.target.value })}
                      className="w-full h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Workspace Role
                    </label>
                    <select
                      disabled={isBootstrap}
                      value={form.role}
                      onChange={(e) => setForm({ ...form, role: e.target.value as UserRole })}
                      className="w-full h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 disabled:opacity-60"
                    >
                      {ALL_ROLES.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Job Title
                    </label>
                    <input
                      value={form.jobTitle}
                      onChange={(e) => setForm({ ...form, jobTitle: e.target.value })}
                      placeholder="e.g. Growth Lead, Founder, Account Manager"
                      className="w-full h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Department
                    </label>
                    <input
                      value={form.department}
                      onChange={(e) => setForm({ ...form, department: e.target.value })}
                      placeholder="e.g. Performance Marketing, SEO, Client Success"
                      className="w-full h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Phone / WhatsApp
                    </label>
                    <input
                      value={form.phone}
                      onChange={(e) => setForm({ ...form, phone: e.target.value })}
                      className="w-full h-9 px-3 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Country &amp; Timezone
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        value={form.country}
                        onChange={(e) => setForm({ ...form, country: e.target.value })}
                        placeholder="Country"
                        className="h-9 px-2.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                      />
                      <input
                        value={form.timezone}
                        onChange={(e) => setForm({ ...form, timezone: e.target.value })}
                        placeholder="UTC+6 / EST"
                        className="h-9 px-2.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                      />
                    </div>
                  </div>
                </div>

                {isStaff ? (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Core Skills
                      </label>
                      <input
                        value={form.skills}
                        onChange={(e) => setForm({ ...form, skills: e.target.value })}
                        placeholder="SEO, Meta Ads, React..."
                        className="w-full h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Availability
                      </label>
                      <input
                        value={form.availability}
                        onChange={(e) => setForm({ ...form, availability: e.target.value })}
                        placeholder="Mon–Fri · 40h/wk"
                        className="w-full h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                        LinkedIn URL
                      </label>
                      <input
                        value={form.linkedinUrl}
                        onChange={(e) => setForm({ ...form, linkedinUrl: e.target.value })}
                        placeholder="https://linkedin.com/in/..."
                        className="w-full h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                      />
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Company / Brand Name
                      </label>
                      <input
                        value={form.companyName}
                        onChange={(e) => setForm({ ...form, companyName: e.target.value })}
                        className="w-full h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Industry
                      </label>
                      <input
                        value={form.industry}
                        onChange={(e) => setForm({ ...form, industry: e.target.value })}
                        className="w-full h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Website URL
                      </label>
                      <input
                        value={form.websiteUrl}
                        onChange={(e) => setForm({ ...form, websiteUrl: e.target.value })}
                        placeholder="https://..."
                        className="w-full h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Preferred Contact
                      </label>
                      <select
                        value={form.preferredContact}
                        onChange={(e) =>
                          setForm({ ...form, preferredContact: e.target.value as PreferredContact })
                        }
                        className="w-full h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                      >
                        {CONTACT_PREFS.map((p) => (
                          <option key={p} value={p}>
                            {p}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Billing Address
                      </label>
                      <input
                        value={form.billingAddress}
                        onChange={(e) => setForm({ ...form, billingAddress: e.target.value })}
                        className="w-full h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                      />
                    </div>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Profile Bio / Internal Notes
                  </label>
                  <textarea
                    rows={2}
                    maxLength={600}
                    value={form.bio}
                    onChange={(e) => setForm({ ...form, bio: e.target.value })}
                    className="w-full p-2.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                </div>

                {/* Linked Client Workspaces */}
                <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                      <Building2 className="w-3.5 h-3.5 text-slate-400" />
                      Assigned Client Workspaces ({form.clientIds.length})
                    </label>
                    {form.clientIds.length > 0 && onOpenClient && (
                      <button
                        type="button"
                        onClick={() => onOpenClient(form.clientIds[0])}
                        className="text-xs text-accent hover:underline"
                      >
                        Open Primary Client 360°
                      </button>
                    )}
                  </div>
                  {clients.length === 0 ? (
                    <p className="text-xs text-slate-400">No client accounts created yet.</p>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {clients.map((c) => {
                        const checked = form.clientIds.includes(c.id);
                        return (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() =>
                              setForm((f) => ({
                                ...f,
                                clientIds: checked
                                  ? f.clientIds.filter((id) => id !== c.id)
                                  : [...f.clientIds, c.id],
                              }))
                            }
                            className={`px-2.5 py-1 rounded-md text-xs border transition-colors ${
                              checked
                                ? 'bg-accent text-white border-accent'
                                : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                            }`}
                          >
                            {c.name}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-slate-100 dark:border-slate-800">
                  <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      disabled={isBootstrap}
                      checked={form.active}
                      onChange={(e) => setForm({ ...form, active: e.target.checked })}
                      className="rounded border-slate-300"
                    />
                    Account active (allow workspace login)
                  </label>
                  <button
                    type="submit"
                    disabled={savingProfile}
                    className="inline-flex items-center justify-center gap-1.5 px-4 h-9 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-medium disabled:opacity-50"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {savingProfile ? 'Saving...' : 'Save Profile & Access'}
                  </button>
                </div>
              </div>
            </form>
          )}

          {/* TAB 2: ACTIONS & ACTIVITY TIMELINE */}
          {tab === 'activity' && (
            <div className="space-y-5">
              {metrics.pendingApprovals.length > 0 && (
                <section className="space-y-2.5">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Pending Approval Requests ({metrics.pendingApprovals.length})
                  </h3>
                  <div className="border border-amber-200 dark:border-amber-800 rounded-xl divide-y divide-amber-100 dark:divide-amber-900/50 bg-amber-50/40 dark:bg-amber-950/20">
                    {metrics.pendingApprovals.map((req) => (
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
                            onClick={() => void handleApprovalDecision(req, 'approve')}
                            className="inline-flex items-center gap-1 px-3 h-8 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Approve
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleApprovalDecision(req, 'reject')}
                            className="inline-flex items-center gap-1 px-3 h-8 rounded-lg border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-400 text-xs font-medium"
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

              <section className="space-y-2.5">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  All Recorded User Actions ({userAuditLogs.length})
                </h3>
                {userAuditLogs.length === 0 ? (
                  <p className="py-8 text-center text-xs text-slate-500 border border-slate-200 dark:border-slate-800 rounded-xl">
                    No actions recorded for {user.displayName} yet.
                  </p>
                ) : (
                  <div className="border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-100 dark:divide-slate-800">
                    {userAuditLogs.map((log) => (
                      <div
                        key={log.id}
                        className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                              {log.action}
                            </span>
                            <span className="text-[11px] font-mono text-slate-400">
                              {log.entityType}
                            </span>
                          </div>
                          <p className="text-slate-600 dark:text-slate-300 mt-0.5 leading-relaxed">
                            {log.summary}
                          </p>
                        </div>
                        <span className="text-[11px] font-mono text-slate-400 shrink-0">
                          {formatDateTime(log.createdAt)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {approvals.length > 0 && (
                <section className="space-y-2.5">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Approval History ({approvals.length})
                  </h3>
                  <div className="border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-100 dark:divide-slate-800">
                    {approvals.map((apr) => (
                      <div
                        key={apr.id}
                        className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-medium text-slate-900 dark:text-slate-100 truncate">
                            {apr.title}
                          </p>
                          <p className="text-[11px] text-slate-500 truncate">{apr.summary}</p>
                        </div>
                        <StatusBadge status={apr.status} />
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </div>
          )}

          {/* TAB 3: ORDERS, PROJECTS & TASKS */}
          {tab === 'work' && (
            <div className="space-y-6">
              {loadingWork ? (
                <p className="py-8 text-center text-xs text-slate-500">Loading orders, projects &amp; tasks...</p>
              ) : (
                <>
                  <section className="space-y-2.5">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                      <ShoppingBag className="w-4 h-4 text-accent" />
                      Service Orders ({orders.length})
                    </h3>
                    {orders.length === 0 ? (
                      <p className="py-6 text-center text-xs text-slate-500 border border-slate-200 dark:border-slate-800 rounded-xl">
                        No service orders associated with this user.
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
                                {clientMap.get(ord.clientId)?.name || ord.clientId} · Due{' '}
                                {formatDate(ord.dueDate)}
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
                  </section>

                  <section className="space-y-2.5">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Projects ({projects.length})
                    </h3>
                    {projects.length === 0 ? (
                      <p className="py-6 text-center text-xs text-slate-500 border border-slate-200 dark:border-slate-800 rounded-xl">
                        No linked projects.
                      </p>
                    ) : (
                      <div className="border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-100 dark:divide-slate-800">
                        {projects.map((p) => (
                          <div
                            key={p.id}
                            className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                          >
                            <div className="min-w-0">
                              <p className="font-medium text-slate-900 dark:text-slate-100 truncate">
                                {p.name}
                              </p>
                              <p className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5">
                                {clientMap.get(p.clientId)?.name || p.clientId} ·{' '}
                                {formatMoney(p.budgetUsd, 'USD')} · Due {formatDate(p.dueDate)}
                              </p>
                            </div>
                            <select
                              value={p.status}
                              onChange={(e) =>
                                void handleProjectStatus(p, e.target.value as ProjectStatus)
                              }
                              className="h-8 px-2 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shrink-0 self-start sm:self-auto"
                            >
                              {PROJECT_STATUSES.map((st) => (
                                <option key={st} value={st}>
                                  {st}
                                </option>
                              ))}
                            </select>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>

                  <section className="space-y-2.5">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Tasks ({tasks.length})
                    </h3>
                    {tasks.length === 0 ? (
                      <p className="py-6 text-center text-xs text-slate-500 border border-slate-200 dark:border-slate-800 rounded-xl">
                        No assigned or created tasks.
                      </p>
                    ) : (
                      <div className="border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-100 dark:divide-slate-800">
                        {tasks.slice(0, 30).map((t) => (
                          <div
                            key={t.id}
                            className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                          >
                            <div className="min-w-0">
                              <p className="font-medium text-slate-800 dark:text-slate-200 truncate">
                                {t.title}
                              </p>
                              <p className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5">
                                {t.priority} · Due {formatDate(t.dueDate)} · {t.actualHours}/
                                {t.estimatedHours}h
                              </p>
                            </div>
                            <select
                              value={t.status}
                              onChange={(e) =>
                                void handleTaskStatus(t, e.target.value as TaskStatus)
                              }
                              className="h-8 px-2 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shrink-0 self-start sm:self-auto"
                            >
                              {TASK_STATUSES.map((st) => (
                                <option key={st} value={st}>
                                  {st}
                                </option>
                              ))}
                            </select>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>
                </>
              )}
            </div>
          )}

          {/* TAB 4: TIME LOGS, SALES & FILES */}
          {tab === 'records' && (
            <div className="space-y-6">
              {loadingWork ? (
                <p className="py-8 text-center text-xs text-slate-500">Loading time logs, sales &amp; files...</p>
              ) : (
                <>
                  <section className="space-y-2.5">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                      <Clock className="w-4 h-4 text-accent" />
                      Time Logs ({timeLogs.length} · {metrics.billableHours.toFixed(1)}h billable /{' '}
                      {metrics.loggedHours.toFixed(1)}h total)
                    </h3>
                    {timeLogs.length === 0 ? (
                      <p className="py-6 text-center text-xs text-slate-500 border border-slate-200 dark:border-slate-800 rounded-xl">
                        No time logs recorded by this user.
                      </p>
                    ) : (
                      <div className="border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-100 dark:divide-slate-800">
                        {timeLogs.slice(0, 20).map((l) => (
                          <div
                            key={l.id}
                            className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs"
                          >
                            <div className="min-w-0">
                              <p className="font-medium text-slate-900 dark:text-slate-100 truncate">
                                {l.note}
                              </p>
                              <p className="text-[11px] text-slate-500 font-mono">
                                {formatDate(l.date)} · {l.billable ? 'Billable' : 'Internal'}
                              </p>
                            </div>
                            <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 shrink-0">
                              {l.hours}h
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>

                  <section className="space-y-2.5">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                      <Globe className="w-4 h-4 text-accent" />
                      Leads &amp; Deals Owned ({leads.length} leads · {deals.length} deals)
                    </h3>
                    {leads.length === 0 && deals.length === 0 ? (
                      <p className="py-6 text-center text-xs text-slate-500 border border-slate-200 dark:border-slate-800 rounded-xl">
                        No leads or deals owned by this user.
                      </p>
                    ) : (
                      <div className="border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-100 dark:divide-slate-800">
                        {deals.map((d) => (
                          <div
                            key={d.id}
                            className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs"
                          >
                            <div>
                              <p className="font-medium text-slate-900 dark:text-slate-100">
                                {d.title}
                              </p>
                              <p className="text-[11px] text-slate-500 font-mono">
                                Deal · {d.probability}% prob · Close {formatDate(d.expectedCloseDate)}
                              </p>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <span className="font-mono font-semibold">
                                {formatMoney(d.valueUsd, d.currency)}
                              </span>
                              <StatusBadge status={d.stage} />
                            </div>
                          </div>
                        ))}
                        {leads.map((l) => (
                          <div
                            key={l.id}
                            className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs"
                          >
                            <div>
                              <p className="font-medium text-slate-900 dark:text-slate-100">
                                {l.name} ({l.companyName})
                              </p>
                              <p className="text-[11px] text-slate-500">
                                Lead · {l.email} · {l.source}
                              </p>
                            </div>
                            <StatusBadge status={l.status} />
                          </div>
                        ))}
                      </div>
                    )}
                  </section>

                  <section className="space-y-2.5">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Shared Files ({files.length})
                    </h3>
                    {files.length === 0 ? (
                      <p className="py-6 text-center text-xs text-slate-500 border border-slate-200 dark:border-slate-800 rounded-xl">
                        No files shared or uploaded by this user.
                      </p>
                    ) : (
                      <div className="border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-100 dark:divide-slate-800">
                        {files.map((f) => (
                          <div
                            key={f.id}
                            className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs"
                          >
                            <div className="min-w-0">
                              <p className="font-medium text-slate-900 dark:text-slate-100 truncate">
                                {f.name}
                              </p>
                              <p className="text-[11px] text-slate-500 font-mono truncate">
                                {f.fileUrl}
                              </p>
                            </div>
                            <a
                              href={f.fileUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 px-2.5 h-8 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium text-accent shrink-0"
                            >
                              Open
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>
                </>
              )}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
};
