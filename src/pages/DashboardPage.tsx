import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Briefcase,
  Building2,
  Check,
  CheckCircle2,
  CheckSquare,
  Clock,
  Database,
  ExternalLink,
  FolderKanban,
  Megaphone,
  Menu,
  MessageSquare,
  Palette,
  Receipt,
  Rocket,
  ShieldCheck,
  ShoppingBag,
  SlidersHorizontal,
  Sparkles,
  Target,
  Users,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useSiteConfig } from '../context/SiteConfigContext';
import {
  isStarterDataInitialized,
  seedStarterData,
} from '../config/seedData';
import {
  getCollectionCount,
  listCollectionPage,
  serverTimestamp,
  updateDocumentFields,
  where,
  writeAuditLog,
} from '../services/firestoreService';
import { KpiCard } from '../components/ui/KpiCard';
import { StatusBadge } from '../components/ui/StatusBadge';
import { useToast } from '../components/ui/Toast';
import {
  canViewFinanceRole,
  DEAL_STAGES,
  DEFAULT_MENU_ITEMS,
  isOwnerOrAdminRole,
  isStaffRole,
  type AdminCmsTab,
  type AppTab,
  type CrmAuditLog,
  type CrmClient,
  type CrmDeal,
  type CrmInvoice,
  type CrmLead,
  type CrmOrder,
  type CrmPayment,
  type CrmProject,
  type CrmTask,
  type CrmUser,
  type DashboardWidgetId,
} from '../types/crm';

interface DashboardPageProps {
  onNavigate: (tab: AppTab, adminSection?: AdminCmsTab) => void;
  onOpenClient?: (clientId: string) => void;
  onOpenUser?: (uid: string) => void;
  onOpenChatRoom?: (roomId: string) => void;
  onOpenProjectTasks?: (projectId: string) => void;
}

const KNOWN_TABS = new Set<AppTab>(DEFAULT_MENU_ITEMS.map((m) => m.id));

export const DashboardPage: React.FC<DashboardPageProps> = ({
  onNavigate,
  onOpenClient,
  onOpenUser,
  onOpenChatRoom,
  onOpenProjectTasks,
}) => {
  const { profile, authReady } = useAuth();
  const { formatMoney, formatDate } = useTheme();
  const { config } = useSiteConfig();
  const { showToast } = useToast();

  const [loading, setLoading] = useState(true);
  const [seeding, setSeeding] = useState(false);
  const [initialized, setInitialized] = useState<boolean | null>(null);
  const [activeServiceCount, setActiveServiceCount] = useState<number>(0);
  const [pendingApprovalRequestsCount, setPendingApprovalRequestsCount] = useState<number>(0);

  const [leads, setLeads] = useState<CrmLead[]>([]);
  const [deals, setDeals] = useState<CrmDeal[]>([]);
  const [clients, setClients] = useState<CrmClient[]>([]);
  const [orders, setOrders] = useState<CrmOrder[]>([]);
  const [projects, setProjects] = useState<CrmProject[]>([]);
  const [tasks, setTasks] = useState<CrmTask[]>([]);
  const [invoices, setInvoices] = useState<CrmInvoice[]>([]);
  const [payments, setPayments] = useState<CrmPayment[]>([]);
  const [users, setUsers] = useState<CrmUser[]>([]);
  const [auditLogs, setAuditLogs] = useState<CrmAuditLog[]>([]);

  const loadDashboard = useCallback(async () => {
    if (!authReady || !profile) return;
    setLoading(true);
    try {
      const initStatus = await isStarterDataInitialized();
      setInitialized(initStatus);

      const isStaff = isStaffRole(profile.role);
      const clientIds = profile.clientIds || [];

      if (isStaff) {
        const promises: Promise<unknown>[] = [
          listCollectionPage<CrmLead>('crm_leads', [], 50).then((r) => setLeads(r.items)),
          listCollectionPage<CrmDeal>('crm_deals', [], 50).then((r) => setDeals(r.items)),
          listCollectionPage<CrmClient>('crm_clients', [], 50).then((r) => setClients(r.items)),
          listCollectionPage<CrmOrder>('crm_orders', [], 50)
            .then((r) =>
              setOrders(
                [...r.items].sort(
                  (a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0),
                ),
              ),
            )
            .catch(() => setOrders([])),
          listCollectionPage<CrmProject>('crm_projects', [], 75).then((r) => setProjects(r.items)),
          listCollectionPage<CrmTask>('crm_tasks', [], 100).then((r) => setTasks(r.items)),
        ];
        if (canViewFinanceRole(profile.role)) {
          promises.push(
            listCollectionPage<CrmInvoice>('crm_invoices', [], 75).then((r) => setInvoices(r.items)),
            listCollectionPage<CrmPayment>('crm_payments', [], 75).then((r) => setPayments(r.items)),
          );
        } else {
          setInvoices([]);
          setPayments([]);
        }
        if (isOwnerOrAdminRole(profile.role)) {
          promises.push(
            getCollectionCount('crm_services', [where('active', '==', true)]).then((c) =>
              setActiveServiceCount(c),
            ),
            getCollectionCount('crm_approvals', [where('status', '==', 'Pending')]).then((c) =>
              setPendingApprovalRequestsCount(c),
            ),
            listCollectionPage<CrmUser>('crm_users', [], 100)
              .then((r) => setUsers(r.items))
              .catch(() => setUsers([])),
            listCollectionPage<CrmAuditLog>('crm_audit_log', [], 80)
              .then((r) =>
                setAuditLogs(
                  [...r.items]
                    .sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0))
                    .slice(0, 12),
                ),
              )
              .catch(() => setAuditLogs([])),
          );
        } else {
          setUsers([]);
          setAuditLogs([]);
        }
        await Promise.all(promises);
      } else if (clientIds.length > 0) {
        const sliceIds = clientIds.slice(0, 10);
        await Promise.all([
          listCollectionPage<CrmClient>('crm_clients', [where('id', 'in', sliceIds)], 25).then((r) =>
            setClients(r.items),
          ),
          listCollectionPage<CrmOrder>('crm_orders', [where('clientId', 'in', sliceIds)], 50)
            .then((r) =>
              setOrders(
                [...r.items].sort(
                  (a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0),
                ),
              ),
            )
            .catch(() => setOrders([])),
          listCollectionPage<CrmProject>('crm_projects', [where('clientId', 'in', sliceIds)], 50).then(
            (r) => setProjects(r.items),
          ),
          listCollectionPage<CrmTask>('crm_tasks', [where('clientId', 'in', sliceIds)], 75).then(
            (r) => setTasks(r.items),
          ),
          listCollectionPage<CrmInvoice>('crm_invoices', [where('clientId', 'in', sliceIds)], 50).then(
            (r) => setInvoices(r.items),
          ),
          listCollectionPage<CrmPayment>('crm_payments', [where('clientId', 'in', sliceIds)], 50).then(
            (r) => setPayments(r.items),
          ),
        ]);
        setUsers([]);
        setAuditLogs([]);
      } else {
        setClients([]);
        setOrders([]);
        setProjects([]);
        setTasks([]);
        setInvoices([]);
        setPayments([]);
        setUsers([]);
        setAuditLogs([]);
      }
    } catch (err) {
      console.error('Dashboard load error:', err);
      showToast('Some dashboard metrics could not load', 'error');
    } finally {
      setLoading(false);
    }
  }, [authReady, profile, showToast]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const handleSeedStarterData = async () => {
    if (!profile) return;
    setSeeding(true);
    try {
      const res = await seedStarterData(profile.uid);
      if (res.alreadyInitialized) {
        showToast('Starter data already loaded', 'info', 'No duplicate records were created.');
      } else {
        await writeAuditLog({
          action: 'SEED_STARTER_DATA',
          entityType: 'crm_meta',
          entityId: 'bootstrap',
          summary: `Loaded 19 agency services, task templates, and default iChat channels (${res.created} docs).`,
        });
        showToast(
          'Starter data initialized',
          'success',
          '19 services, templates, settings, and 4 iChat channels created.',
        );
      }
      setInitialized(true);
    } catch (err) {
      showToast('Failed to load starter data', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setSeeding(false);
    }
  };

  const handleApproveTask = async (task: CrmTask) => {
    try {
      await updateDocumentFields('crm_tasks', task.id, {
        clientApprovalStatus: 'Approved',
        status: 'Done',
        updatedAt: serverTimestamp(),
      });
      setTasks((prev) =>
        prev.map((t) =>
          t.id === task.id ? { ...t, clientApprovalStatus: 'Approved', status: 'Done' } : t,
        ),
      );
      showToast('Deliverable approved', 'success', `Task "${task.title}" marked as Completed.`);
    } catch {
      showToast('Could not update deliverable approval', 'error');
    }
  };

  const handleQuickLink = (target: string) => {
    const clean = (target || '').trim();
    if (KNOWN_TABS.has(clean as AppTab)) {
      onNavigate(clean as AppTab);
      return;
    }
    try {
      const parsed = new URL(clean);
      if (parsed.protocol === 'https:') {
        window.open(parsed.toString(), '_blank', 'noopener,noreferrer');
      }
    } catch {
      onNavigate('dashboard');
    }
  };

  const visibleWidgets = useMemo(
    () => new Set<DashboardWidgetId>(config.dashboard.widgets.filter((w) => w.visible).map((w) => w.id)),
    [config.dashboard.widgets],
  );

  const clientPortfolioRows = useMemo(() => {
    const priorityScore = (status: CrmClient['status']) =>
      status === 'Active' ? 0 : status === 'Onboarding' ? 1 : status === 'Paused' ? 2 : 3;

    return [...clients]
      .sort((a, b) => {
        const diff = priorityScore(a.status) - priorityScore(b.status);
        if (diff !== 0) return diff;
        return (Number(b.totalRetainerUsd) || 0) - (Number(a.totalRetainerUsd) || 0);
      })
      .slice(0, 6)
      .map((c) => {
        const cProjects = projects.filter((p) => p.clientId === c.id);
        const activeProj = cProjects.filter((p) => p.status !== 'Completed' && p.status !== 'On Hold').length;
        const cOpenTasks = tasks.filter((t) => t.clientId === c.id && t.status !== 'Done').length;
        const cDue = invoices
          .filter((i) => i.clientId === c.id && (i.status === 'Sent' || i.status === 'Overdue'))
          .reduce((s, i) => s + (Number(i.total) || 0), 0);
        return {
          client: c,
          activeProj,
          totalProj: cProjects.length,
          openTasks: cOpenTasks,
          balanceDue: cDue,
        };
      });
  }, [clients, projects, tasks, invoices]);

  const clientNameMap = useMemo(
    () => new Map(clients.map((c) => [c.id, c.name])),
    [clients],
  );

  const userByUidMap = useMemo(
    () => new Map(users.map((u) => [u.uid, u])),
    [users],
  );

  if (!profile) return null;

  const isStaff = isStaffRole(profile.role);
  const canSeed = isOwnerOrAdminRole(profile.role);
  const canViewFinance = canViewFinanceRole(profile.role);

  const activeClients = clients.filter((c) => c.status === 'Active' || c.status === 'Onboarding');
  const activeMrrUsd = activeClients.reduce((sum, c) => sum + (Number(c.totalRetainerUsd) || 0), 0);

  const openDealsValue = deals
    .filter((d) => d.stage !== 'Lost' && d.stage !== 'Won')
    .reduce((sum, d) => sum + (Number(d.valueUsd) || 0), 0);

  const wonDealsValue = deals
    .filter((d) => d.stage === 'Won')
    .reduce((sum, d) => sum + (Number(d.valueUsd) || 0), 0);

  const paidInvoicesTotal =
    payments.length > 0
      ? payments.reduce((sum, p) => sum + (Number(p.amount) || 0), 0)
      : invoices.filter((i) => i.status === 'Paid').reduce((sum, i) => sum + (Number(i.total) || 0), 0);

  const outstandingInvoicesTotal = invoices
    .filter((i) => i.status === 'Sent' || i.status === 'Overdue')
    .reduce((sum, i) => sum + (Number(i.total) || 0), 0);

  const overdueInvoices = invoices.filter((i) => i.status === 'Overdue');
  const overdueTotal = overdueInvoices.reduce((sum, i) => sum + (Number(i.total) || 0), 0);

  const pendingApprovals = tasks.filter(
    (t) => t.status === 'Client Review' || t.clientApprovalStatus === 'Pending',
  ).length;

  const pendingOrders = orders.filter((o) => o.status === 'Pending Approval');
  const activeOrders = orders.filter((o) => o.status !== 'Completed' && o.status !== 'Cancelled');
  const activeOrdersVolumeUsd = activeOrders.reduce((sum, o) => sum + (Number(o.priceUsd) || 0), 0);
  const revisionRequestedOrders = orders.filter((o) => o.status === 'Revision Requested');

  const pipelineChartData = DEAL_STAGES.filter((s) => s !== 'Lost').map((stage) => {
    const stageDeals = deals.filter((d) => d.stage === stage);
    return {
      stage,
      value: Math.round(stageDeals.reduce((sum, d) => sum + (Number(d.valueUsd) || 0), 0)),
      count: stageDeals.length,
    };
  });

  const taskStatusData = (['To Do', 'In Progress', 'Client Review', 'Done'] as const).map((s) => ({
    status: s,
    count: tasks.filter((t) => t.status === s).length,
  }));

  const visibleMenuCount = config.menuItems.filter((m) => m.visible).length;
  const kpiLabels = config.dashboard.kpiLabels;

  const showPipelineOrInvoices = visibleWidgets.has('pipeline_chart');
  const showTaskChart = visibleWidgets.has('task_chart');
  const showRecentDeliverables = visibleWidgets.has('recent_deliverables');

  const hasAlerts =
    (canSeed && (pendingApprovalRequestsCount > 0 || pendingOrders.length > 0)) ||
    (canViewFinance && overdueInvoices.length > 0);

  return (
    <div className="space-y-6">
      {/* 1. Executive Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-bold text-slate-900 dark:text-slate-100">
            {config.hero.welcomeHeadline || 'Welcome back'}, {profile.displayName.split(' ')[0]}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {config.hero.welcomeSubtitle} · Role: {profile.role}
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {canSeed && initialized === false && (
            <button
              type="button"
              disabled={seeding}
              onClick={() => void handleSeedStarterData()}
              className="inline-flex items-center gap-2 px-4 py-2 min-h-[40px] rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-medium transition-colors disabled:opacity-60 whitespace-nowrap"
            >
              <Database className="w-3.5 h-3.5" />
              {seeding ? 'Loading Starter Data...' : 'Load Starter Data'}
            </button>
          )}
          <button
            type="button"
            onClick={() => onNavigate('orders')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium transition-colors whitespace-nowrap"
          >
            <ShoppingBag className="w-3.5 h-3.5" />
            Orders
            {pendingOrders.length > 0 && (
              <span className="px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-700 dark:text-blue-300 font-mono text-[10px] font-semibold tabular-nums">
                {pendingOrders.length}
              </span>
            )}
          </button>
          {isStaff && (
            <button
              type="button"
              onClick={() => onNavigate('clients')}
              className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-medium transition-colors whitespace-nowrap"
            >
              <Building2 className="w-3.5 h-3.5" />
              Clients 360°
            </button>
          )}
          {canSeed && (
            <button
              type="button"
              onClick={() => onNavigate('team')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium transition-colors whitespace-nowrap"
            >
              <Users className="w-3.5 h-3.5" />
              Users &amp; Roles
            </button>
          )}
          <button
            type="button"
            onClick={() => onNavigate('ichat')}
            className="px-4 py-2 min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium transition-colors whitespace-nowrap"
          >
            Open iChat
          </button>
        </div>
      </div>

      {/* 2. Urgent Operational Alerts (Approvals, Pending Orders & Overdue Invoices) */}
      {hasAlerts && (
        <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-3">
          {canSeed && pendingApprovalRequestsCount > 0 && (
            <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <ShieldCheck className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-semibold text-amber-950 dark:text-amber-100">
                    {pendingApprovalRequestsCount} request{pendingApprovalRequestsCount === 1 ? '' : 's'} awaiting approval
                  </p>
                  <p className="text-xs text-amber-800 dark:text-amber-300 mt-0.5">
                    Client projects and major team changes are queued for review.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('approvals')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-medium shrink-0 whitespace-nowrap"
              >
                Review
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {canSeed && pendingOrders.length > 0 && (
            <div className="bg-blue-50 dark:bg-blue-950/30 border border-blue-300 dark:border-blue-800 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <ShoppingBag className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-semibold text-blue-950 dark:text-blue-100">
                    {pendingOrders.length} new service order{pendingOrders.length === 1 ? '' : 's'}
                  </p>
                  <p className="text-xs text-blue-800 dark:text-blue-300 mt-0.5">
                    Accept orders in the Orders Desk to kick off delivery.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('orders')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium shrink-0 whitespace-nowrap"
              >
                Open Orders
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {canViewFinance && overdueInvoices.length > 0 && (
            <div className="bg-rose-50 dark:bg-rose-950/30 border border-rose-300 dark:border-rose-900 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-semibold text-rose-950 dark:text-rose-100">
                    {overdueInvoices.length} overdue invoice{overdueInvoices.length === 1 ? '' : 's'} ({formatMoney(overdueTotal, 'USD')})
                  </p>
                  <p className="text-xs text-rose-800 dark:text-rose-300 mt-0.5">
                    Follow up with clients or reconcile recent payments in Finance.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('finance')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-medium shrink-0 whitespace-nowrap"
              >
                Open Finance
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* Starter Seed Banner for Owner/Admin */}
      {canSeed && initialized === false && (
        <div className="bg-white dark:bg-slate-900 border border-accent rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Initialize agency catalog &amp; chat channels
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              One-time setup writes 19 starter agency services, task templates, default workspace settings, and #general, #sales, #finance, #management iChat rooms.
            </p>
          </div>
          <button
            type="button"
            disabled={seeding}
            onClick={() => void handleSeedStarterData()}
            className="px-4 py-2 min-h-[40px] rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-medium shrink-0 disabled:opacity-60 whitespace-nowrap"
          >
            {seeding ? 'Seeding...' : 'Initialize Now'}
          </button>
        </div>
      )}

      {/* Client Portal Notice */}
      {!isStaff && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Client Portal
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
              {config.hero.clientNotice || 'Browse services, track orders, launch projects, add tasks, and chat with your agency team anytime.'}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            <button
              type="button"
              onClick={() => onNavigate('services')}
              className="inline-flex items-center gap-1.5 px-3.5 min-h-[38px] rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-medium whitespace-nowrap"
            >
              Browse Services
            </button>
            <button
              type="button"
              onClick={() => onNavigate('orders')}
              className="inline-flex items-center gap-1.5 px-3.5 min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              My Orders
            </button>
            <button
              type="button"
              onClick={() => onNavigate('projects')}
              className="inline-flex items-center gap-1.5 px-3.5 min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              New Project
            </button>
            <button
              type="button"
              onClick={() => onNavigate('ichat')}
              className="inline-flex items-center gap-1.5 px-3.5 min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              Start Chat
            </button>
          </div>
        </div>
      )}

      {/* 3. Zone 1 — Core Executive KPI Strip */}
      {visibleWidgets.has('kpis') && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4">
          {isStaff ? (
            <>
              <KpiCard
                label={kpiLabels.activeClients || 'Active Clients'}
                value={loading ? '—' : activeClients.length}
                helper={`${formatMoney(activeMrrUsd, 'USD')}/mo MRR · ${projects.filter((p) => p.status === 'In Progress').length} active`}
                icon={<Building2 className="w-4 h-4" />}
              />
              <KpiCard
                label="Service Orders"
                value={loading ? '—' : activeOrders.length}
                helper={`${formatMoney(activeOrdersVolumeUsd, 'USD')} active · ${revisionRequestedOrders.length} revisions`}
                icon={<ShoppingBag className="w-4 h-4" />}
              />
              {canViewFinance ? (
                <KpiCard
                  label={kpiLabels.revenuePaid || 'Revenue Paid'}
                  value={loading ? '—' : formatMoney(paidInvoicesTotal, 'USD')}
                  helper={`${formatMoney(outstandingInvoicesTotal, 'USD')} due${overdueInvoices.length > 0 ? ` · ${overdueInvoices.length} overdue` : ''}`}
                  icon={<Receipt className="w-4 h-4" />}
                />
              ) : (
                <KpiCard
                  label={kpiLabels.weightedPipeline || 'Weighted Pipeline'}
                  value={loading ? '—' : formatMoney(openDealsValue, 'USD')}
                  helper={`${formatMoney(wonDealsValue, 'USD')} won · ${leads.length} leads`}
                  icon={<Target className="w-4 h-4" />}
                />
              )}
              <KpiCard
                label={kpiLabels.openTasks || 'Open Tasks'}
                value={loading ? '—' : tasks.filter((t) => t.status !== 'Done').length}
                helper={`${pendingApprovals} client review · ${pendingApprovalRequestsCount} approvals`}
                icon={<CheckSquare className="w-4 h-4" />}
              />
            </>
          ) : (
            <>
              <KpiCard
                label="Active Orders"
                value={loading ? '—' : activeOrders.length}
                helper={`${orders.length} total orders`}
                icon={<ShoppingBag className="w-4 h-4" />}
              />
              <KpiCard
                label="Active Projects"
                value={loading ? '—' : projects.filter((p) => p.status !== 'Completed').length}
                helper={`${clients.length} workspace${clients.length === 1 ? '' : 's'}`}
                icon={<Briefcase className="w-4 h-4" />}
              />
              <KpiCard
                label={kpiLabels.pendingApprovals || 'Tasks for Review'}
                value={loading ? '—' : tasks.filter((t) => t.status === 'Client Review').length}
                helper="Ready for your feedback"
                icon={<CheckSquare className="w-4 h-4" />}
              />
              <KpiCard
                label={kpiLabels.overdueInvoices || 'Balance Due'}
                value={loading ? '—' : formatMoney(outstandingInvoicesTotal, 'USD')}
                helper={`${formatMoney(paidInvoicesTotal, 'USD')} paid`}
                icon={<Receipt className="w-4 h-4" />}
              />
            </>
          )}
        </div>
      )}

      {/* 4. Zone 2 — 2-Column Analytics Split */}
      {(showPipelineOrInvoices || showTaskChart) && (
        <div
          className={`grid grid-cols-1 ${
            showPipelineOrInvoices && showTaskChart ? 'lg:grid-cols-2' : ''
          } gap-5`}
        >
          {showPipelineOrInvoices &&
            (isStaff ? (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
                <div className="flex items-center justify-between mb-4">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Pipeline Value by Stage
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">USD equivalent</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate('deals')}
                    className="text-xs font-medium text-accent hover:underline"
                  >
                    View Deals
                  </button>
                </div>
                <div className="h-56 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={pipelineChartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.2)" />
                      <XAxis dataKey="stage" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                      <YAxis tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} width={54} />
                      <Tooltip
                        formatter={(val: unknown) => [formatMoney(Number(val) || 0, 'USD'), 'Value']}
                        contentStyle={{
                          backgroundColor: '#0f172a',
                          border: '1px solid #334155',
                          borderRadius: '8px',
                          color: '#f8fafc',
                          fontSize: '12px',
                        }}
                      />
                      <Bar dataKey="value" fill="#2563eb" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            ) : (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
                <div className="flex items-center justify-between mb-4">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Recent Invoices
                  </h3>
                  <button
                    type="button"
                    onClick={() => onNavigate('finance')}
                    className="text-xs font-medium text-accent hover:underline"
                  >
                    View All
                  </button>
                </div>
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {invoices.slice(0, 5).map((inv) => (
                    <div key={inv.id} className="py-2.5 flex items-center justify-between gap-3 text-sm">
                      <div className="min-w-0">
                        <p className="font-mono text-xs font-medium text-slate-900 dark:text-slate-100">
                          {inv.invoiceNumber}
                        </p>
                        <p className="text-xs text-slate-500">Due {formatDate(inv.dueDate)}</p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="font-mono tabular-nums text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {formatMoney(inv.total, inv.currency)}
                        </p>
                        <StatusBadge status={inv.status} />
                      </div>
                    </div>
                  ))}
                  {invoices.length === 0 && (
                    <p className="py-8 text-center text-xs text-slate-500">No invoices available yet.</p>
                  )}
                </div>
              </div>
            ))}

          {showTaskChart && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Task Delivery Breakdown
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Across active tasks</p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('tasks')}
                  className="text-xs font-medium text-accent hover:underline"
                >
                  Open Tasks
                </button>
              </div>
              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={taskStatusData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.2)" />
                    <XAxis dataKey="status" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} width={36} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0f172a',
                        border: '1px solid #334155',
                        borderRadius: '8px',
                        color: '#f8fafc',
                        fontSize: '12px',
                      }}
                    />
                    <Bar dataKey="count" fill="#0f172a" className="dark:fill-slate-300" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 5. Zone 3 — Executive Operations Split (Client Portfolio Health + Recent Service Orders) */}
      <div className={`grid grid-cols-1 ${isStaff ? 'lg:grid-cols-12' : ''} gap-5`}>
        {isStaff && (
          <section className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Client Portfolio Health
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Click any client to inspect projects, orders, invoices, profile &amp; status
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('clients')}
                className="text-xs font-medium text-accent hover:underline whitespace-nowrap shrink-0"
              >
                All Clients ({clients.length})
              </button>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {clientPortfolioRows.map(({ client: c, activeProj, totalProj, openTasks, balanceDue }) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => (onOpenClient ? onOpenClient(c.id) : onNavigate('clients'))}
                  className="w-full px-5 py-3 flex items-center justify-between gap-4 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                        {c.name}
                      </p>
                      <StatusBadge status={c.status} />
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate tabular-nums">
                      {activeProj}/{totalProj} projects · {openTasks} open tasks · {c.country}
                    </p>
                  </div>

                  <div className="text-right shrink-0">
                    <p className="font-mono tabular-nums text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {formatMoney(c.totalRetainerUsd, c.currency)}/mo
                    </p>
                    {canViewFinance && (
                      <p className="font-mono tabular-nums text-[11px] text-slate-500 mt-0.5">
                        Due: {formatMoney(balanceDue, c.currency)}
                      </p>
                    )}
                  </div>
                </button>
              ))}
              {clientPortfolioRows.length === 0 && !loading && (
                <p className="px-5 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  No client accounts added yet.
                </p>
              )}
            </div>
          </section>
        )}

        <section
          className={`${
            isStaff ? 'lg:col-span-5' : ''
          } bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden`}
        >
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Recent Service Orders
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Marketplace queue &amp; delivery status
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('orders')}
              className="text-xs font-medium text-accent hover:underline whitespace-nowrap shrink-0"
            >
              Orders Desk ({orders.length})
            </button>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {orders.slice(0, 6).map((ord) => (
              <div
                key={ord.id}
                onClick={() => onNavigate('orders')}
                className="px-5 py-3 flex items-center justify-between gap-3 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
              >
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                    <span className="font-mono text-slate-500 mr-1.5">{ord.orderNumber}</span>
                    {ord.serviceName}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate tabular-nums">
                    {isStaff ? `${clientNameMap.get(ord.clientId) || ord.orderedByName} · ` : ''}
                    Due {formatDate(ord.dueDate)} · {formatMoney(ord.priceUsd, 'USD')}
                  </p>
                </div>
                <div className="shrink-0">
                  <StatusBadge status={ord.status} />
                </div>
              </div>
            ))}
            {orders.length === 0 && (
              <p className="px-5 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                No service orders placed yet.
              </p>
            )}
          </div>
        </section>
      </div>

      {/* 6. Zone 4 — Owner User Actions & Activity Oversight + Deliverables */}
      {(canSeed || showRecentDeliverables) && (
        <div
          className={`grid grid-cols-1 ${
            canSeed && showRecentDeliverables ? 'lg:grid-cols-12' : ''
          } gap-5`}
        >
          {canSeed && (
            <section
              className={`${
                showRecentDeliverables ? 'lg:col-span-6' : ''
              } bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden`}
            >
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                    <Activity className="w-4 h-4 text-accent" />
                    User Profiles &amp; Live Activity
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Click any user to inspect their 360° profile, role access, and all actions
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('team')}
                  className="text-xs font-medium text-accent hover:underline whitespace-nowrap shrink-0"
                >
                  All Users ({users.length})
                </button>
              </div>

              {users.length > 0 && (
                <div className="px-5 py-3 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 flex flex-wrap gap-1.5">
                  {users.slice(0, 8).map((u) => (
                    <button
                      key={u.uid}
                      type="button"
                      onClick={() => (onOpenUser ? onOpenUser(u.uid) : onNavigate('team'))}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-accent text-xs text-slate-700 dark:text-slate-200 transition-colors"
                    >
                      <span className="font-medium truncate max-w-[120px]">{u.displayName}</span>
                      <span className="text-[10px] text-slate-400">{u.role}</span>
                    </button>
                  ))}
                </div>
              )}

              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {auditLogs.slice(0, 6).map((log) => {
                  const actor = userByUidMap.get(log.actorUid);
                  return (
                    <button
                      key={log.id}
                      type="button"
                      onClick={() =>
                        actor && onOpenUser ? onOpenUser(actor.uid) : onNavigate('team')
                      }
                      className="w-full px-5 py-2.5 flex items-start justify-between gap-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                          {log.summary}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                          {actor ? `${actor.displayName} (${actor.role})` : log.actorEmail} ·{' '}
                          <span className="font-mono">{log.action}</span>
                        </p>
                      </div>
                      <span className="text-[11px] text-slate-400 whitespace-nowrap shrink-0 tabular-nums">
                        {log.createdAt?.toDate ? log.createdAt.toDate().toLocaleDateString() : 'Now'}
                      </span>
                    </button>
                  );
                })}
                {auditLogs.length === 0 && (
                  <p className="px-5 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                    No audit activity recorded yet.
                  </p>
                )}
              </div>
            </section>
          )}

          {showRecentDeliverables && (
            <section
              className={`${
                canSeed ? 'lg:col-span-6' : ''
              } bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden`}
            >
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Recent Deliverables &amp; Approvals
                </h3>
                <button
                  type="button"
                  onClick={() => onNavigate('tasks')}
                  className="text-xs font-medium text-accent hover:underline whitespace-nowrap shrink-0"
                >
                  Manage Tasks
                </button>
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {tasks.slice(0, 6).map((t) => (
                  <div
                    key={t.id}
                    onClick={() => onNavigate('tasks')}
                    className="px-5 py-3 flex items-center justify-between gap-3 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                        {t.title}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 font-mono tabular-nums">
                        Due {formatDate(t.dueDate)} · {t.estimatedHours}h · {t.clientApprovalStatus}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <StatusBadge status={t.priority} />
                      <StatusBadge status={t.status} />
                    </div>
                  </div>
                ))}
                {tasks.length === 0 && (
                  <p className="px-5 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                    No tasks logged yet. Create a project and add tasks to track delivery.
                  </p>
                )}
              </div>
            </section>
          )}
        </div>
      )}

      {/* 6. Zone 4 — Workspace Shortcuts & Admin Control */}
      {visibleWidgets.has('quick_actions') && config.dashboard.quickLinks.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {config.dashboard.quickLinks.map((ql) => {
            const isExternal = ql.target.startsWith('https://');
            return (
              <button
                key={ql.id}
                type="button"
                onClick={() => handleQuickLink(ql.target)}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:border-slate-300 dark:hover:border-slate-700 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors min-h-[56px]"
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {ql.label}
                  </p>
                  {ql.description && (
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      {ql.description}
                    </p>
                  )}
                </div>
                {isExternal ? (
                  <ExternalLink className="w-4 h-4 text-slate-400 shrink-0" />
                ) : (
                  <ArrowRight className="w-4 h-4 text-slate-400 shrink-0" />
                )}
              </button>
            );
          })}
        </div>
      )}

      {visibleWidgets.has('admin_control') && canSeed && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-accent-soft text-accent flex items-center justify-center shrink-0">
                <SlidersHorizontal className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Workspace Administration
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                  {activeServiceCount} active services · {visibleMenuCount} visible pages · Announcement:{' '}
                  {config.announcement.enabled ? 'On' : 'Off'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('admin', 'branding')}
              className="inline-flex items-center gap-1.5 px-3.5 min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 text-xs font-medium transition-colors shrink-0 whitespace-nowrap"
            >
              Open Full Editor
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5 pt-4">
            <button
              type="button"
              onClick={() => onNavigate('admin', 'branding')}
              className="flex items-center gap-2.5 p-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-left transition-colors min-h-[44px]"
            >
              <Palette className="w-4 h-4 text-accent shrink-0" />
              <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                  Edit Branding
                </p>
                <p className="text-[11px] text-slate-500 truncate">Logo, name &amp; color</p>
              </div>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('admin', 'menus')}
              className="flex items-center gap-2.5 p-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-left transition-colors min-h-[44px]"
            >
              <Menu className="w-4 h-4 text-accent shrink-0" />
              <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                  Edit Menu
                </p>
                <p className="text-[11px] text-slate-500 truncate">Order &amp; labels</p>
              </div>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('admin', 'services')}
              className="flex items-center gap-2.5 p-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-left transition-colors min-h-[44px]"
            >
              <Briefcase className="w-4 h-4 text-accent shrink-0" />
              <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                  Manage Services
                </p>
                <p className="text-[11px] text-slate-500 truncate">Rates &amp; templates</p>
              </div>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('admin', 'announcement')}
              className="flex items-center gap-2.5 p-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-left transition-colors min-h-[44px]"
            >
              <Megaphone className="w-4 h-4 text-accent shrink-0" />
              <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                  Post Announcement
                </p>
                <p className="text-[11px] text-slate-500 truncate">Banner &amp; hero text</p>
              </div>
            </button>
          </div>
        </section>
      )}
    </div>
  );
};

