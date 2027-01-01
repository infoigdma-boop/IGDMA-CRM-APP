import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  ExternalLink,
  FileBarChart2,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../components/ui/Toast';
import { StatusBadge } from '../components/ui/StatusBadge';
import {
  PublishReportModal,
  RequestReportModal,
} from '../components/dashboard/WorkReportModals';
import {
  deleteDocumentById,
  listCollectionPage,
  where,
  writeAuditLog,
} from '../services/firestoreService';
import { getEffectiveClientIds } from '../utils/clientScope';
import { useUrlQueryState } from '../utils/urlQuery';
import {
  isOwnerOrAdminRole,
  isStaffRole,
  WORK_REPORT_STATUSES,
  type CrmClient,
  type CrmProject,
  type CrmWorkReport,
} from '../types/crm';

interface WorkReportsPageProps {
  searchQuery?: string;
}

export const WorkReportsPage: React.FC<WorkReportsPageProps> = ({ searchQuery = '' }) => {
  const { profile } = useAuth();
  const { formatDate } = useTheme();
  const { showToast } = useToast();

  const isStaff = profile ? isStaffRole(profile.role) : false;
  const canDelete = profile ? isOwnerOrAdminRole(profile.role) : false;

  const [reports, setReports] = useState<CrmWorkReport[]>([]);
  const [clients, setClients] = useState<CrmClient[]>([]);
  const [projects, setProjects] = useState<CrmProject[]>([]);
  const [loading, setLoading] = useState(true);
  const [localSearch, setLocalSearch] = useState('');
  const [statusFilter, setStatusFilter] = useUrlQueryState<string>('rstatus', 'All');

  const [requestOpen, setRequestOpen] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  const [editingReport, setEditingReport] = useState<CrmWorkReport | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CrmWorkReport | null>(null);

  const loadReports = useCallback(async () => {
    if (!profile) return;
    setLoading(true);
    try {
      const emailLower = (profile.email || '').trim().toLowerCase();
      if (isStaff) {
        const [rptRes, cliRes, projRes] = await Promise.all([
          listCollectionPage<CrmWorkReport>('crm_work_reports', [], 100),
          listCollectionPage<CrmClient>('crm_clients', [], 100),
          listCollectionPage<CrmProject>('crm_projects', [], 100),
        ]);
        setReports(
          [...rptRes.items].sort((a, b) => {
            const ta = (a.updatedAt ?? a.createdAt)?.toMillis?.() ?? 0;
            const tb = (b.updatedAt ?? b.createdAt)?.toMillis?.() ?? 0;
            return tb - ta;
          }),
        );
        setClients(cliRes.items);
        setProjects(projRes.items);
      } else {
        const clientIds = getEffectiveClientIds(profile);
        const [byEmail, byUid, byClient, projRes, cliRes] = await Promise.all([
          emailLower
            ? listCollectionPage<CrmWorkReport>(
                'crm_work_reports',
                [where('clientEmailLower', '==', emailLower)],
                50,
              )
            : Promise.resolve({ items: [] as CrmWorkReport[] }),
          listCollectionPage<CrmWorkReport>(
            'crm_work_reports',
            [where('requestedByUid', '==', profile.uid)],
            50,
          ),
          clientIds.length > 0
            ? listCollectionPage<CrmWorkReport>(
                'crm_work_reports',
                [where('clientId', 'in', clientIds)],
                50,
              )
            : Promise.resolve({ items: [] as CrmWorkReport[] }),
          clientIds.length > 0
            ? listCollectionPage<CrmProject>(
                'crm_projects',
                [where('clientId', 'in', clientIds)],
                50,
              )
            : Promise.resolve({ items: [] as CrmProject[] }),
          clientIds.length > 0
            ? listCollectionPage<CrmClient>(
                'crm_clients',
                [where('id', 'in', clientIds)],
                25,
              ).catch(() => ({ items: [] as CrmClient[] }))
            : Promise.resolve({ items: [] as CrmClient[] }),
        ]);

        const map = new Map<string, CrmWorkReport>();
        for (const r of [...byEmail.items, ...byUid.items, ...byClient.items]) {
          map.set(r.id, r);
        }
        setReports(
          Array.from(map.values()).sort((a, b) => {
            const ta = (a.updatedAt ?? a.createdAt)?.toMillis?.() ?? 0;
            const tb = (b.updatedAt ?? b.createdAt)?.toMillis?.() ?? 0;
            return tb - ta;
          }),
        );
        setProjects(projRes.items);
        setClients(cliRes.items);
      }
    } catch (err) {
      showToast(
        'Could not load work reports',
        'error',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setLoading(false);
    }
  }, [profile, isStaff, showToast]);

  useEffect(() => {
    void loadReports();
  }, [loadReports]);

  const effectiveSearch = (localSearch || searchQuery).trim().toLowerCase();

  const filtered = useMemo(() => {
    return reports.filter((r) => {
      if (statusFilter !== 'All' && r.status !== statusFilter) return false;
      if (!effectiveSearch) return true;
      return (
        r.title.toLowerCase().includes(effectiveSearch) ||
        r.reportType.toLowerCase().includes(effectiveSearch) ||
        (r.clientName || '').toLowerCase().includes(effectiveSearch) ||
        (r.clientEmail || '').toLowerCase().includes(effectiveSearch) ||
        (r.projectName || '').toLowerCase().includes(effectiveSearch) ||
        (r.periodLabel || '').toLowerCase().includes(effectiveSearch) ||
        (r.summary || '').toLowerCase().includes(effectiveSearch)
      );
    });
  }, [reports, statusFilter, effectiveSearch]);

  const counts = useMemo(() => {
    const requested = reports.filter((r) => r.status === 'Requested').length;
    const inProgress = reports.filter((r) => r.status === 'In Progress').length;
    const delivered = reports.filter(
      (r) => r.status === 'Ready' || r.status === 'Delivered',
    ).length;
    return { requested, inProgress, delivered };
  }, [reports]);

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await deleteDocumentById('crm_work_reports', deleteTarget.id);
      void writeAuditLog({
        action: 'WORK_REPORT_DELETED',
        entityType: 'crm_work_reports',
        entityId: deleteTarget.id,
        summary: `Deleted work report "${deleteTarget.title}".`,
      });
      setDeleteTarget(null);
      showToast('Work report deleted', 'success');
      await loadReports();
    } catch (err) {
      showToast(
        'Could not delete report',
        'error',
        err instanceof Error ? err.message : undefined,
      );
    }
  };

  if (!profile) return null;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-teal-50 dark:bg-teal-950/40 text-teal-600 dark:text-teal-400 flex items-center justify-center shrink-0">
            <FileBarChart2 className="w-5 h-5" />
          </div>
          <div>
            <h2 className="font-display text-xl font-bold text-slate-900 dark:text-slate-100">
              Work Reports
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {isStaff
                ? 'Fulfill client report requests and publish weekly, monthly, or project status deliverables.'
                : 'Track published agency progress reports and request custom updates anytime.'}
            </p>
          </div>
        </div>
        {isStaff ? (
          <button
            type="button"
            onClick={() => {
              setEditingReport(null);
              setPublishOpen(true);
            }}
            className="inline-flex items-center justify-center gap-1.5 px-4 h-9 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-medium transition-colors shrink-0 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            New Report
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setRequestOpen(true)}
            className="inline-flex items-center justify-center gap-1.5 px-4 h-9 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-medium transition-colors shrink-0 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            Request Report
          </button>
        )}
      </div>

      {/* Summary Metrics */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex items-center justify-between gap-3">
          <div>
            <p className="text-xs text-slate-500 dark:text-slate-400">Requested</p>
            <p className="font-display text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
              {loading ? '—' : counts.requested}
            </p>
          </div>
          <div className="w-9 h-9 rounded-lg bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
            <Clock className="w-4 h-4" />
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex items-center justify-between gap-3">
          <div>
            <p className="text-xs text-slate-500 dark:text-slate-400">In Progress</p>
            <p className="font-display text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
              {loading ? '—' : counts.inProgress}
            </p>
          </div>
          <div className="w-9 h-9 rounded-lg bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
            <FileBarChart2 className="w-4 h-4" />
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex items-center justify-between gap-3">
          <div>
            <p className="text-xs text-slate-500 dark:text-slate-400">Ready &amp; Delivered</p>
            <p className="font-display text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
              {loading ? '—' : counts.delivered}
            </p>
          </div>
          <div className="w-9 h-9 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
            <CheckCircle2 className="w-4 h-4" />
          </div>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={localSearch}
            onChange={(e) => setLocalSearch(e.target.value)}
            placeholder="Search by title, client, project, or type..."
            className="w-full h-9 pl-9 pr-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-accent"
          />
        </div>
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
          {['All', ...WORK_REPORT_STATUSES].map((st) => {
            const active = statusFilter === st;
            return (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`shrink-0 px-4 py-2 min-h-[36px] rounded-full text-xs font-semibold border transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-accent-soft border-accent text-accent'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                {st}
              </button>
            );
          })}
        </div>
      </div>

      {/* Reports List */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-10 text-center text-xs text-slate-500 dark:text-slate-400">
            Loading work reports...
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <FileBarChart2 className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto" />
            <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
              {reports.length === 0 ? 'No work reports yet' : 'No matching reports'}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
              {isStaff
                ? 'Publish a weekly summary, SEO report, or project status update for any client.'
                : 'Need a progress summary, SEO update, or ads ROI report? Request one anytime.'}
            </p>
            {reports.length === 0 && (
              <button
                type="button"
                onClick={() => {
                  if (isStaff) {
                    setEditingReport(null);
                    setPublishOpen(true);
                  } else {
                    setRequestOpen(true);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-4 h-9 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-medium"
              >
                <Plus className="w-3.5 h-3.5" />
                {isStaff ? 'Publish First Report' : 'Request Your First Report'}
              </button>
            )}
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {filtered.map((rpt) => {
              const dateVal = rpt.deliveredAt ?? rpt.updatedAt ?? rpt.createdAt;
              return (
                <div key={rpt.id} className="p-5 space-y-2.5 hover:bg-slate-50/60 dark:hover:bg-slate-800/30 transition-colors">
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {rpt.title}
                        </h3>
                        <StatusBadge status={rpt.status} />
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                        {rpt.reportType}
                        {rpt.periodLabel ? ` · ${rpt.periodLabel}` : ''}
                        {rpt.projectName ? ` · ${rpt.projectName}` : ''}
                        {isStaff
                          ? ` · ${rpt.clientName && rpt.clientEmail ? `${rpt.clientName} (${rpt.clientEmail})` : rpt.clientName || rpt.clientEmail}`
                          : ''}
                        {dateVal ? ` · ${formatDate(dateVal)}` : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {rpt.reportUrl && (
                        <a
                          href={rpt.reportUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 px-3 h-8 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-blue-600 dark:text-blue-400"
                        >
                          Open Report
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                      {isStaff && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingReport(rpt);
                            setPublishOpen(true);
                          }}
                          className="px-3 h-8 rounded-lg bg-accent-soft text-accent hover:opacity-90 text-xs font-medium"
                        >
                          {rpt.status === 'Requested' ? 'Fulfill' : 'Edit'}
                        </button>
                      )}
                      {canDelete && (
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(rpt)}
                          className="p-2 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                          aria-label={`Delete ${rpt.title}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>

                  {rpt.summary && (
                    <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-3 whitespace-pre-line">
                      {rpt.summary}
                    </p>
                  )}

                  {rpt.highlights && (
                    <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                      <strong className="text-slate-800 dark:text-slate-200">Highlights:</strong>{' '}
                      {rpt.highlights}
                    </p>
                  )}

                  {rpt.requestNotes && (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 italic leading-relaxed">
                      Client request note: {rpt.requestNotes}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Modals */}
      {!isStaff && (
        <RequestReportModal
          open={requestOpen}
          onClose={() => setRequestOpen(false)}
          profile={profile}
          projects={projects}
          clients={clients}
          onCreated={loadReports}
        />
      )}

      {isStaff && (
        <PublishReportModal
          open={publishOpen}
          onClose={() => {
            setPublishOpen(false);
            setEditingReport(null);
          }}
          profile={profile}
          clients={clients}
          projects={projects}
          editingReport={editingReport}
          onSaved={loadReports}
        />
      )}

      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={() => setDeleteTarget(null)}
        >
          <div
            className="w-full max-w-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Delete Work Report
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Permanently remove &quot;{deleteTarget.title}&quot;? This cannot be undone.
              </p>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-3.5 h-9 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDelete()}
                className="px-3.5 h-9 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-medium"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
