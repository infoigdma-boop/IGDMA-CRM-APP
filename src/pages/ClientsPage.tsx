import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckSquare,
  Eye,
  MessageSquarePlus,
  Pencil,
  Plus,
  Square,
  Trash2,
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
  updateDocumentFields,
  where,
  writeAuditLog,
} from '../services/firestoreService';
import { createChatRoom } from '../services/ichatService';
import { submitApprovalRequest } from '../services/approvalService';
import { notifyActivity, sendUserInvitationEmail } from '../services/notificationService';
import { ClientDetailDrawer } from '../components/clients/ClientDetailDrawer';
import { DataTable, type ColumnDef } from '../components/ui/DataTable';
import { KpiCard } from '../components/ui/KpiCard';
import { Modal } from '../components/ui/Modal';
import { StatusBadge } from '../components/ui/StatusBadge';
import { useToast } from '../components/ui/Toast';
import { getEffectiveClientIds } from '../utils/clientScope';
import {
  ALL_CURRENCIES,
  canViewFinanceRole,
  isOwnerOrAdminRole,
  isSalesOrManagerRole,
  isStaffRole,
  type ClientStatus,
  type CrmApprovalRequest,
  type CrmAuditLog,
  type CrmClient,
  type CrmInvoice,
  type CrmOnboarding,
  type CrmOrder,
  type CrmPayment,
  type CrmProject,
  type CrmTask,
  type CrmUser,
  type Currency,
} from '../types/crm';

interface ClientsPageProps {
  searchQuery: string;
  initialClientId?: string | null;
  onConsumeInitialClient?: () => void;
  onOpenUser?: (uid: string) => void;
}

const CLIENT_STATUSES: ClientStatus[] = ['Onboarding', 'Active', 'Paused', 'Churned'];

export const ClientsPage: React.FC<ClientsPageProps> = ({
  searchQuery,
  initialClientId,
  onConsumeInitialClient,
  onOpenUser,
}) => {
  const { profile } = useAuth();
  const { formatMoney } = useTheme();
  const { hasCapability } = useSiteConfig();
  const { showToast } = useToast();

  const [clients, setClients] = useState<CrmClient[]>([]);
  const [projects, setProjects] = useState<CrmProject[]>([]);
  const [tasks, setTasks] = useState<CrmTask[]>([]);
  const [orders, setOrders] = useState<CrmOrder[]>([]);
  const [invoices, setInvoices] = useState<CrmInvoice[]>([]);
  const [payments, setPayments] = useState<CrmPayment[]>([]);
  const [users, setUsers] = useState<CrmUser[]>([]);
  const [approvals, setApprovals] = useState<CrmApprovalRequest[]>([]);
  const [auditLogs, setAuditLogs] = useState<CrmAuditLog[]>([]);

  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<'All' | ClientStatus>('All');
  const [selectedClientId, setSelectedClientId] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<CrmClient | null>(null);
  const [form, setForm] = useState({
    name: '',
    primaryEmail: '',
    country: 'United States',
    currency: 'USD' as Currency,
    status: 'Onboarding' as ClientStatus,
    totalRetainerUsd: '2500',
    createRoom: true,
    sendWelcomeInvite: true,
  });

  const [onboardingClient, setOnboardingClient] = useState<CrmClient | null>(null);
  const [checklist, setChecklist] = useState<CrmOnboarding[]>([]);
  const [newStep, setNewStep] = useState('');

  const isStaff = profile ? isStaffRole(profile.role) : false;
  const isOwnerOrAdmin = profile ? isOwnerOrAdminRole(profile.role) : false;
  const canViewFinance = profile ? canViewFinanceRole(profile.role) : false;
  const canWrite = profile
    ? isSalesOrManagerRole(profile.role) && hasCapability('manage_clients', profile.role)
    : false;

  const loadClients = useCallback(async () => {
    if (!profile) return;
    setLoading(true);
    try {
      const staff = isStaffRole(profile.role);
      const ownerOrAdmin = isOwnerOrAdminRole(profile.role);
      const financeVisible = canViewFinanceRole(profile.role);

      if (staff) {
        const jobs: Promise<unknown>[] = [
          listCollectionPage<CrmClient>('crm_clients', [], 100).then((r) => setClients(r.items)),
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
            listCollectionPage<CrmInvoice>('crm_invoices', [where('clientId', 'in', sliceIds)], 50).then((r) =>
              setInvoices(r.items),
            ),
            listCollectionPage<CrmPayment>('crm_payments', [where('clientId', 'in', sliceIds)], 50).then((r) =>
              setPayments(r.items),
            ),
          ]);
          setOrders([]);
          setUsers([profile]);
          setApprovals([]);
          setAuditLogs([]);
        } else {
          setClients([]);
          setProjects([]);
          setTasks([]);
          setOrders([]);
          setInvoices([]);
          setPayments([]);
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
  }, [initialClientId, loading, isStaff, clients, onConsumeInitialClient]);

  const openEditModal = (row: CrmClient) => {
    setEditing(row);
    setForm({
      name: row.name,
      primaryEmail: row.primaryEmail,
      country: row.country,
      currency: row.currency,
      status: row.status,
      totalRetainerUsd: String(row.totalRetainerUsd),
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
    try {
      if (editing) {
        const nextRetainer = Math.max(0, Number(form.totalRetainerUsd) || 0);
        const nextPayload = {
          name: clampStr(form.name, 140),
          primaryEmail: clampStr(form.primaryEmail, 200),
          country: clampStr(form.country, 80),
          currency: form.currency,
          status: form.status,
          totalRetainerUsd: nextRetainer,
        };
        const isMajorChange =
          !isOwnerOrAdmin &&
          (nextRetainer !== editing.totalRetainerUsd ||
            ((form.status === 'Paused' || form.status === 'Churned') && form.status !== editing.status));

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
            proposedValues: nextPayload,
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
          showToast('Client updated', 'success');
        }
      } else {
        const id = makeId('cli');
        await createDocumentWithId('crm_clients', id, {
          id,
          name: clampStr(form.name, 140),
          primaryEmail: clampStr(form.primaryEmail, 200),
          country: clampStr(form.country, 80),
          currency: form.currency,
          status: form.status,
          totalRetainerUsd: Math.max(0, Number(form.totalRetainerUsd) || 0),
          createdAt: serverTimestamp(),
        });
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
          summary: `Onboarded client ${form.name}`,
        });

        let welcomeNote = form.createRoom ? 'Private client iChat room created.' : '';
        const emailLower = form.primaryEmail.trim().toLowerCase();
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
        showToast(
          'Client created',
          'success',
          welcomeNote || undefined,
        );
      }
      setModalOpen(false);
      await loadClients();
    } catch (err) {
      showToast('Save failed', 'error', err instanceof Error ? err.message : undefined);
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

  const filtered = clients.filter((c) => {
    if (statusFilter !== 'All' && c.status !== statusFilter) return false;
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      c.name.toLowerCase().includes(q) ||
      c.primaryEmail.toLowerCase().includes(q) ||
      c.country.toLowerCase().includes(q)
    );
  });

  const selectedClient = useMemo(
    () => clients.find((c) => c.id === selectedClientId) || null,
    [clients, selectedClientId],
  );

  const selectedClientData = useMemo(() => {
    if (!selectedClient) {
      return {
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
      projects: clientProjects,
      tasks: tasks.filter((t) => t.clientId === selectedClient.id),
      orders: clientOrders,
      invoices: invoices.filter((i) => i.clientId === selectedClient.id),
      payments: payments.filter((p) => p.clientId === selectedClient.id),
      linkedUsers: clientUsers,
      approvals: approvals.filter((a) => a.clientId === selectedClient.id),
      activityLogs,
    };
  }, [selectedClient, projects, tasks, orders, invoices, payments, users, approvals, auditLogs]);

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
              {stats && stats.pendingApprovalCount > 0 && (
                <span className="text-[11px] font-medium text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/50 px-2 py-0.5 rounded-md border border-amber-200 dark:border-amber-800">
                  {stats.pendingApprovalCount} approval pending
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 flex-wrap text-xs">
              <span className="inline-flex items-center gap-1 font-mono text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/50 px-2 py-0.5 rounded-md border border-blue-200 dark:border-blue-800">
                ✉️ {r.primaryEmail || 'No email specified'}
              </span>
              <span className="text-slate-400">·</span>
              <span className="text-slate-500 dark:text-slate-400">{r.country}</span>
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
              onClick={() => setSelectedClientId(r.id)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md text-accent hover:bg-accent-soft whitespace-nowrap"
            >
              <Eye className="w-3.5 h-3.5" />
              360°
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

  return (
    <div className="space-y-5">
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
                : 'Click any client row for 360° view'
            }
          />
        </div>
      )}

      {/* Filter Bar & Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3 flex-wrap">
          <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800/80 overflow-x-auto max-w-full">
            {(['All', ...CLIENT_STATUSES] as const).map((st) => {
              const count =
                st === 'All' ? clients.length : clients.filter((c) => c.status === st).length;
              return (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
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
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Click any client row to open full Client 360° info, orders, activity &amp; status controls
            </p>
          )}
        </div>

        {canWrite && (
          <button
            type="button"
            onClick={() => {
              setEditing(null);
              setForm({
                name: '',
                primaryEmail: '',
                country: 'United States',
                currency: 'USD',
                status: 'Onboarding',
                totalRetainerUsd: '2500',
                createRoom: true,
                sendWelcomeInvite: true,
              });
              setModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium whitespace-nowrap shrink-0 self-start sm:self-auto"
          >
            <Plus className="w-4 h-4" />
            Add Client
          </button>
        )}
      </div>

      <DataTable
        columns={columns}
        data={filtered}
        loading={loading}
        onRowClick={isStaff ? (row) => setSelectedClientId(row.id) : undefined}
        emptyTitle="No clients match"
        emptyDescription="Onboard your first client or switch status filter to inspect client accounts."
      />

      {profile && isStaff && (
        <ClientDetailDrawer
          open={Boolean(selectedClient)}
          client={selectedClient}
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
          onClose={() => setSelectedClientId(null)}
          onEditClientModal={openEditModal}
          onStatusChange={handleStatusChange}
          onOpenChat={handleOpenChatRoom}
          onRefreshAll={loadClients}
          onOpenUser={(uid) => {
            setSelectedClientId(null);
            onOpenUser?.(uid);
          }}
        />
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Edit Client Account' : 'New Client'}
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
              className="px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 text-white"
            >
              Save Client
            </button>
          </>
        }
      >
        <form
          id="client-form"
          onSubmit={(e) => void handleSave(e)}
          className="grid grid-cols-1 sm:grid-cols-2 gap-3.5"
        >
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Client Name
            </label>
            <input
              required
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Primary Email
            </label>
            <input
              type="email"
              required
              value={form.primaryEmail}
              onChange={(e) => setForm({ ...form, primaryEmail: e.target.value })}
              className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Country
            </label>
            <input
              required
              value={form.country}
              onChange={(e) => setForm({ ...form, country: e.target.value })}
              className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Currency
            </label>
            <select
              value={form.currency}
              onChange={(e) => setForm({ ...form, currency: e.target.value as Currency })}
              className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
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
              className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              {CLIENT_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Monthly Retainer (USD)
            </label>
            <input
              type="number"
              min="0"
              value={form.totalRetainerUsd}
              onChange={(e) => setForm({ ...form, totalRetainerUsd: e.target.value })}
              className="w-full h-10 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>
          {!editing && (
            <div className="sm:col-span-2 space-y-2 pt-1">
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
                  Pre-link Client email &amp; send Welcome Gmail (https://igdma-agency-crm.ai.studio/)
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
