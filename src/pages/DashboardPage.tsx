import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Briefcase,
  Building2,
  CheckSquare,
  Database,
  ExternalLink,
  Megaphone,
  Menu,
  Palette,
  Receipt,
  ShieldCheck,
  SlidersHorizontal,
  Target,
  UserPlus,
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
  type CrmClient,
  type CrmDeal,
  type CrmInvoice,
  type CrmLead,
  type CrmProject,
  type CrmTask,
  type DashboardWidgetId,
} from '../types/crm';

interface DashboardPageProps {
  onNavigate: (tab: AppTab, adminSection?: AdminCmsTab) => void;
}

const KNOWN_TABS = new Set<AppTab>(DEFAULT_MENU_ITEMS.map((m) => m.id));

export const DashboardPage: React.FC<DashboardPageProps> = ({ onNavigate }) => {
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
  const [projects, setProjects] = useState<CrmProject[]>([]);
  const [tasks, setTasks] = useState<CrmTask[]>([]);
  const [invoices, setInvoices] = useState<CrmInvoice[]>([]);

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
          listCollectionPage<CrmLead>('crm_leads', [], 25).then((r) => setLeads(r.items)),
          listCollectionPage<CrmDeal>('crm_deals', [], 25).then((r) => setDeals(r.items)),
          listCollectionPage<CrmClient>('crm_clients', [], 25).then((r) => setClients(r.items)),
          listCollectionPage<CrmProject>('crm_projects', [], 25).then((r) => setProjects(r.items)),
          listCollectionPage<CrmTask>('crm_tasks', [], 25).then((r) => setTasks(r.items)),
        ];
        if (canViewFinanceRole(profile.role)) {
          promises.push(
            listCollectionPage<CrmInvoice>('crm_invoices', [], 25).then((r) => setInvoices(r.items))
          );
        }
        if (isOwnerOrAdminRole(profile.role)) {
          promises.push(
            getCollectionCount('crm_services', [where('active', '==', true)]).then((c) =>
              setActiveServiceCount(c),
            ),
            getCollectionCount('crm_approvals', [where('status', '==', 'Pending')]).then((c) =>
              setPendingApprovalRequestsCount(c),
            ),
          );
        }
        await Promise.all(promises);
      } else if (clientIds.length > 0) {
        const sliceIds = clientIds.slice(0, 10);
        await Promise.all([
          listCollectionPage<CrmClient>('crm_clients', [where('id', 'in', sliceIds)], 25).then((r) =>
            setClients(r.items)
          ),
          listCollectionPage<CrmProject>('crm_projects', [where('clientId', 'in', sliceIds)], 25).then(
            (r) => setProjects(r.items)
          ),
          listCollectionPage<CrmTask>('crm_tasks', [where('clientId', 'in', sliceIds)], 25).then(
            (r) => setTasks(r.items)
          ),
          listCollectionPage<CrmInvoice>('crm_invoices', [where('clientId', 'in', sliceIds)], 25).then(
            (r) => setInvoices(r.items)
          ),
        ]);
      } else {
        setClients([]);
        setProjects([]);
        setTasks([]);
        setInvoices([]);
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
          `19 services, templates, settings, and 4 iChat channels created.`
        );
      }
      setInitialized(true);
    } catch (err) {
      showToast('Failed to load starter data', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setSeeding(false);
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

  const orderedWidgets = useMemo(
    () => [...config.dashboard.widgets].sort((a, b) => a.order - b.order).filter((w) => w.visible),
    [config.dashboard.widgets],
  );

  if (!profile) return null;

  const isStaff = isStaffRole(profile.role);
  const canSeed = isOwnerOrAdminRole(profile.role);

  const openDealsValue = deals
    .filter((d) => d.stage !== 'Lost' && d.stage !== 'Won')
    .reduce((sum, d) => sum + (Number(d.valueUsd) || 0), 0);

  const wonDealsValue = deals
    .filter((d) => d.stage === 'Won')
    .reduce((sum, d) => sum + (Number(d.valueUsd) || 0), 0);

  const paidInvoicesTotal = invoices
    .filter((i) => i.status === 'Paid')
    .reduce((sum, i) => sum + (Number(i.total) || 0), 0);

  const outstandingInvoicesTotal = invoices
    .filter((i) => i.status === 'Sent' || i.status === 'Overdue')
    .reduce((sum, i) => sum + (Number(i.total) || 0), 0);

  const pendingApprovals = tasks.filter(
    (t) => t.status === 'Client Review' || t.clientApprovalStatus === 'Pending'
  ).length;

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

  const renderWidget = (id: DashboardWidgetId) => {
    switch (id) {
      case 'admin_control':
        if (!canSeed) return null;
        return (
          <section
            key={id}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-lg bg-accent-soft text-accent flex items-center justify-center shrink-0">
                  <SlidersHorizontal className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Admin Control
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
                className="inline-flex items-center gap-1.5 px-3.5 min-h-[38px] rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-medium transition-colors shrink-0"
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
        );

      case 'quick_actions':
        if (config.dashboard.quickLinks.length === 0) return null;
        return (
          <div key={id} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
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
        );

      case 'kpis':
        return (
          <div key={id} className="grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4">
            {isStaff ? (
              <>
                <KpiCard
                  label={kpiLabels.activeClients || 'Active Clients'}
                  value={loading ? '—' : clients.filter((c) => c.status === 'Active' || c.status === 'Onboarding').length}
                  helper={`${projects.filter((p) => p.status === 'In Progress').length} projects in progress`}
                  icon={<Building2 className="w-4 h-4" />}
                />
                <KpiCard
                  label={kpiLabels.weightedPipeline || 'Weighted Pipeline'}
                  value={loading ? '—' : formatMoney(openDealsValue, 'USD')}
                  helper={`${formatMoney(wonDealsValue, 'USD')} won · ${leads.length} leads`}
                  icon={<Target className="w-4 h-4" />}
                />
                {canViewFinanceRole(profile.role) ? (
                  <KpiCard
                    label={kpiLabels.revenuePaid || 'Revenue Paid'}
                    value={loading ? '—' : formatMoney(paidInvoicesTotal, 'USD')}
                    helper={`${formatMoney(outstandingInvoicesTotal, 'USD')} outstanding`}
                    icon={<Receipt className="w-4 h-4" />}
                  />
                ) : (
                  <KpiCard
                    label="Active Leads"
                    value={loading ? '—' : leads.filter((l) => l.status !== 'Disqualified').length}
                    helper={`${leads.filter((l) => l.status === 'Qualified').length} qualified`}
                    icon={<UserPlus className="w-4 h-4" />}
                  />
                )}
                <KpiCard
                  label={kpiLabels.openTasks || 'Open Tasks'}
                  value={loading ? '—' : tasks.filter((t) => t.status !== 'Done').length}
                  helper={`${pendingApprovals} ${kpiLabels.pendingApprovals.toLowerCase() || 'pending approvals'}`}
                  icon={<CheckSquare className="w-4 h-4" />}
                />
              </>
            ) : (
              <>
                <KpiCard
                  label="Client Accounts"
                  value={loading ? '—' : clients.length}
                  icon={<Building2 className="w-4 h-4" />}
                />
                <KpiCard
                  label="Active Projects"
                  value={loading ? '—' : projects.filter((p) => p.status !== 'Completed').length}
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
        );

      case 'pipeline_chart':
        return isStaff ? (
          <div
            key={id}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5"
          >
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
            <div className="h-60 w-full">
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
          <div
            key={id}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5"
          >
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
        );

      case 'task_chart':
        return (
          <div
            key={id}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5"
          >
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Task Delivery Breakdown
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">Across recent tasks</p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('tasks')}
                className="text-xs font-medium text-accent hover:underline"
              >
                Open Tasks
              </button>
            </div>
            <div className="h-60 w-full">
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
        );

      case 'recent_deliverables':
        return (
          <div
            key={id}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Recent Deliverables &amp; Approvals
              </h3>
              <button
                type="button"
                onClick={() => onNavigate('tasks')}
                className="text-xs font-medium text-accent hover:underline"
              >
                Manage Tasks
              </button>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {tasks.slice(0, 6).map((t) => (
                <div
                  key={t.id}
                  onClick={() => onNavigate('tasks')}
                  className="px-5 py-3 flex items-center justify-between gap-4 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                      {t.title}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Due {formatDate(t.dueDate)} · {t.estimatedHours}h est · Approval: {t.clientApprovalStatus}
                    </p>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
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
          </div>
        );

      default:
        return null;
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Row */}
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
            onClick={() => onNavigate('ichat')}
            className="px-4 py-2 min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium transition-colors whitespace-nowrap"
          >
            Open iChat
          </button>
        </div>
      </div>

      {/* Pending Owner / Admin Approvals Alert */}
      {canSeed && pendingApprovalRequestsCount > 0 && (
        <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <ShieldCheck className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-semibold text-amber-950 dark:text-amber-100">
                {pendingApprovalRequestsCount} request{pendingApprovalRequestsCount === 1 ? '' : 's'} waiting for Owner/Admin approval
              </p>
              <p className="text-xs text-amber-800 dark:text-amber-300 mt-0.5">
                New client projects and major team changes remain paused until reviewed and approved.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('approvals')}
            className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[38px] rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-medium shrink-0"
          >
            Review Approvals
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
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
            className="px-4 py-2 min-h-[40px] rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-medium shrink-0 disabled:opacity-60"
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
              {config.hero.clientNotice || 'Browse services, launch projects, add tasks, and chat with your agency team anytime.'}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            <button
              type="button"
              onClick={() => onNavigate('services')}
              className="inline-flex items-center gap-1.5 px-3.5 min-h-[38px] rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-medium"
            >
              Browse Services
            </button>
            <button
              type="button"
              onClick={() => onNavigate('projects')}
              className="inline-flex items-center gap-1.5 px-3.5 min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              New Project
            </button>
            <button
              type="button"
              onClick={() => onNavigate('ichat')}
              className="inline-flex items-center gap-1.5 px-3.5 min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              Start Chat
            </button>
          </div>
        </div>
      )}

      {/* Dynamic CMS-Ordered Dashboard Widgets */}
      <div className="space-y-5">
        {orderedWidgets.map((widget) => renderWidget(widget.id))}
      </div>
    </div>
  );
};

