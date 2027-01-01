import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  FileCheck2,
  Filter,
  ShieldCheck,
  Trash2,
  Undo2,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import {
  listCollectionPage,
  orderBy,
  where,
} from '../services/firestoreService';
import {
  approveRequest,
  cancelApprovalRequest,
  rejectRequest,
} from '../services/approvalService';
import { Modal } from '../components/ui/Modal';
import { StatusBadge } from '../components/ui/StatusBadge';
import { useToast } from '../components/ui/Toast';
import { useUrlQueryState } from '../utils/urlQuery';
import {
  isOwnerOrAdminRole,
  type ApprovalRequestStatus,
  type ApprovalRequestType,
  type CrmApprovalRequest,
} from '../types/crm';

interface ApprovalsPageProps {
  searchQuery?: string;
}

const TYPE_LABELS: Record<ApprovalRequestType, string> = {
  client_project: 'Client Project',
  service_order: 'Service Order',
  project_major_change: 'Project Change',
  deal_major_change: 'Deal Change',
  client_major_change: 'Client Change',
  finance_major_change: 'Finance Change',
  delete_request: 'Delete Request',
};

const FIELD_LABELS: Record<string, string> = {
  name: 'Project Name',
  title: 'Title',
  status: 'Status',
  stage: 'Stage',
  budgetUsd: 'Budget (USD)',
  valueUsd: 'Value (USD)',
  totalRetainerUsd: 'Retainer (USD)',
  dueDate: 'Due Date',
  startDate: 'Start Date',
  expectedCloseDate: 'Expected Close',
  clientId: 'Client ID',
  probability: 'Probability (%)',
  amount: 'Amount',
  currency: 'Currency',
  vendor: 'Vendor',
  category: 'Category',
  date: 'Date',
  total: 'Total',
  invoiceNumber: 'Invoice #',
  approvalStatus: 'Approval Status',
};

function formatFieldVal(key: string, val: unknown): string {
  if (val === undefined || val === null || val === '') return '—';
  if (key.endsWith('Usd') || key === 'amount' || key === 'total' || key === 'subtotal') {
    const n = Number(val);
    if (!Number.isNaN(n)) return `$${n.toLocaleString()}`;
  }
  if (key === 'probability') return `${val}%`;
  if (typeof val === 'object') return JSON.stringify(val);
  return String(val);
}

export const ApprovalsPage: React.FC<ApprovalsPageProps> = ({ searchQuery = '' }) => {
  const { profile } = useAuth();
  const { formatDate } = useTheme();
  const { showToast } = useToast();

  const formatTimestamp = (value: unknown): string => {
    if (!value) return '—';
    if (typeof value === 'object' && value !== null && 'toDate' in value) {
      const d = (value as { toDate: () => Date }).toDate();
      return d.toLocaleString('en-US', {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      });
    }
    return formatDate(value);
  };

  const [requests, setRequests] = useState<CrmApprovalRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useUrlQueryState<'All' | ApprovalRequestStatus>('astatus', 'Pending');
  const [categoryFilter, setCategoryFilter] = useUrlQueryState<'all' | 'projects' | 'changes' | 'deletes'>('acat', 'all');
  const [processingId, setProcessingId] = useState<string | null>(null);

  const [reviewModal, setReviewModal] = useState<{
    req: CrmApprovalRequest;
    mode: 'approve' | 'reject';
  } | null>(null);
  const [reviewNote, setReviewNote] = useState('');

  const isOwnerOrAdmin = profile ? isOwnerOrAdminRole(profile.role) : false;

  const loadApprovals = useCallback(async () => {
    if (!profile) return;
    setLoading(true);
    try {
      const constraints = isOwnerOrAdmin
        ? [orderBy('createdAt', 'desc')]
        : [where('requestedByUid', '==', profile.uid), orderBy('createdAt', 'desc')];

      const res = await listCollectionPage<CrmApprovalRequest>('crm_approvals', constraints, 60);
      setRequests(res.items);
    } catch {
      // Fallback without composite index if needed for non-admin queries
      try {
        const res = await listCollectionPage<CrmApprovalRequest>(
          'crm_approvals',
          isOwnerOrAdmin ? [] : [where('requestedByUid', '==', profile.uid)],
          60
        );
        const sorted = [...res.items].sort((a, b) => {
          const am = a.createdAt?.toMillis?.() || 0;
          const bm = b.createdAt?.toMillis?.() || 0;
          return bm - am;
        });
        setRequests(sorted);
      } catch (err) {
        showToast('Failed to load approvals', 'error', err instanceof Error ? err.message : undefined);
      }
    } finally {
      setLoading(false);
    }
  }, [profile, isOwnerOrAdmin, showToast]);

  useEffect(() => {
    void loadApprovals();
  }, [loadApprovals]);

  const counts = useMemo(() => {
    return {
      Pending: requests.filter((r) => r.status === 'Pending').length,
      Approved: requests.filter((r) => r.status === 'Approved').length,
      Rejected: requests.filter((r) => r.status === 'Rejected').length,
      All: requests.length,
    };
  }, [requests]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return requests.filter((r) => {
      if (statusFilter !== 'All' && r.status !== statusFilter) return false;
      if (categoryFilter === 'projects' && r.type !== 'client_project' && r.type !== 'service_order') {
        return false;
      }
      if (
        categoryFilter === 'changes' &&
        (r.type === 'client_project' || r.type === 'service_order' || r.type === 'delete_request')
      ) {
        return false;
      }
      if (categoryFilter === 'deletes' && r.type !== 'delete_request') return false;
      if (!q) return true;
      return (
        r.title.toLowerCase().includes(q) ||
        r.summary.toLowerCase().includes(q) ||
        r.requestedByName.toLowerCase().includes(q) ||
        r.requestedByEmail.toLowerCase().includes(q) ||
        TYPE_LABELS[r.type].toLowerCase().includes(q)
      );
    });
  }, [requests, statusFilter, categoryFilter, searchQuery]);

  const handleConfirmReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !reviewModal || !isOwnerOrAdmin) return;
    const { req, mode } = reviewModal;
    setProcessingId(req.id);
    try {
      if (mode === 'approve') {
        const res = await approveRequest(req, profile, reviewNote);
        showToast(
          'Approved & applied',
          'success',
          res.spawnedTasks > 0
            ? `Project activated and ${res.spawnedTasks} starter tasks created.`
            : 'Change has been applied and requester notified.'
        );
      } else {
        await rejectRequest(req, profile, reviewNote || 'Declined by agency leadership');
        showToast('Request declined', 'info', 'The requester has been notified.');
      }
      setReviewModal(null);
      setReviewNote('');
      await loadApprovals();
    } catch (err) {
      showToast('Action failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setProcessingId(null);
    }
  };

  const handleWithdraw = async (req: CrmApprovalRequest) => {
    if (!profile) return;
    setProcessingId(req.id);
    try {
      await cancelApprovalRequest(req, profile);
      showToast('Request withdrawn', 'info');
      await loadApprovals();
    } catch (err) {
      showToast('Could not withdraw', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setProcessingId(null);
    }
  };

  if (!profile) return null;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-accent" />
            {isOwnerOrAdmin ? 'Owner & Admin Approval Queue' : 'My Approval Requests'}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {isOwnerOrAdmin
              ? 'Client project launches and major team edits wait here until an Owner or Admin approves and applies them.'
              : 'Track the status of your project submissions and major change requests awaiting Owner or Admin sign-off.'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadApprovals()}
          className="px-3.5 h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 shrink-0 self-start sm:self-auto"
        >
          Refresh Queue
        </button>
      </div>

      {/* Filters */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 p-1 bg-slate-200/60 dark:bg-slate-800/70 rounded-full overflow-x-auto max-w-full no-scrollbar">
          {(['Pending', 'Approved', 'Rejected', 'All'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setStatusFilter(tab)}
              className={`px-4 py-2 min-h-[38px] text-xs font-semibold rounded-full whitespace-nowrap transition-colors ${
                statusFilter === tab
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {tab} ({counts[tab]})
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <Filter className="w-3.5 h-3.5 text-slate-400 mr-0.5" />
          {(
            [
              { id: 'all', label: 'All Types' },
              { id: 'projects', label: 'Client Projects' },
              { id: 'changes', label: 'Major Changes' },
              { id: 'deletes', label: 'Deletions' },
            ] as const
          ).map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setCategoryFilter(c.id)}
              className={`px-4 py-2 min-h-[36px] rounded-full border text-xs font-semibold whitespace-nowrap transition-colors ${
                categoryFilter === c.id
                  ? 'bg-slate-900 dark:bg-accent border-slate-900 dark:border-accent text-white shadow-2xs'
                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>
      </div>

      {/* List */}
      {loading ? (
        <div className="space-y-3">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="h-32 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 animate-pulse"
            />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-2">
          <FileCheck2 className="w-8 h-8 text-slate-400 mx-auto" />
          <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {statusFilter === 'Pending' ? 'No pending approvals' : 'No matching approval records'}
          </p>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            {statusFilter === 'Pending'
              ? 'Everything is up to date. New client projects and major edits from team members will appear here for review.'
              : 'Try switching status tabs or clearing filters.'}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((req) => {
            const diffKeys = Object.keys(req.proposedValues || {}).filter(
              (k) => !k.startsWith('_') && k !== 'id' && k !== 'ownerUid' && k !== 'recordedBy'
            );
            const isDelete = req.action === 'delete';

            return (
              <div
                key={req.id}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 md:p-5 space-y-3"
              >
                <div className="flex flex-col md:flex-row md:items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-300">
                        {TYPE_LABELS[req.type]}
                      </span>
                      <StatusBadge status={req.status} />
                      <span className="text-[11px] text-slate-400 font-mono">
                        {formatTimestamp(req.createdAt)}
                      </span>
                    </div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {req.title}
                    </h3>
                    <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                      {req.summary}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Requested by <strong className="text-slate-700 dark:text-slate-200">{req.requestedByName}</strong>{' '}
                      ({req.requestedByRole} · {req.requestedByEmail})
                    </p>
                  </div>

                  {/* Actions */}
                  <div className="flex items-center gap-2 shrink-0 flex-wrap">
                    {isOwnerOrAdmin && req.status === 'Pending' && (
                      <>
                        <button
                          type="button"
                          disabled={processingId === req.id}
                          onClick={() => {
                            setReviewNote('');
                            setReviewModal({ req, mode: 'approve' });
                          }}
                          className="inline-flex items-center gap-1.5 px-3.5 h-9 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium disabled:opacity-50"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Approve &amp; Apply
                        </button>
                        <button
                          type="button"
                          disabled={processingId === req.id}
                          onClick={() => {
                            setReviewNote('');
                            setReviewModal({ req, mode: 'reject' });
                          }}
                          className="inline-flex items-center gap-1.5 px-3.5 h-9 rounded-lg border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 text-xs font-medium disabled:opacity-50"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          Reject
                        </button>
                      </>
                    )}

                    {!isOwnerOrAdmin && req.status === 'Pending' && req.requestedByUid === profile.uid && (
                      <button
                        type="button"
                        disabled={processingId === req.id}
                        onClick={() => void handleWithdraw(req)}
                        className="inline-flex items-center gap-1.5 px-3 h-9 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium disabled:opacity-50"
                      >
                        <Undo2 className="w-3.5 h-3.5" />
                        Withdraw
                      </button>
                    )}

                    {req.status === 'Pending' && !isOwnerOrAdmin && (
                      <span className="inline-flex items-center gap-1 text-[11px] text-amber-600 dark:text-amber-400">
                        <Clock className="w-3.5 h-3.5" />
                        Waiting for Owner/Admin
                      </span>
                    )}
                  </div>
                </div>

                {/* Before -> Proposed Diff Box */}
                {diffKeys.length > 0 && (
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 overflow-hidden">
                    <div className="grid grid-cols-3 gap-2 px-3 py-1.5 bg-slate-100/80 dark:bg-slate-800/70 text-[11px] font-medium text-slate-500">
                      <span>Field</span>
                      <span>Current</span>
                      <span>Proposed</span>
                    </div>
                    <div className="divide-y divide-slate-200/70 dark:divide-slate-800">
                      {diffKeys.slice(0, 8).map((k) => (
                        <div key={k} className="grid grid-cols-3 gap-2 px-3 py-2 text-xs">
                          <span className="font-medium text-slate-700 dark:text-slate-300 truncate">
                            {FIELD_LABELS[k] || k}
                          </span>
                          <span className="text-slate-500 font-mono truncate">
                            {req.previousValues ? formatFieldVal(k, req.previousValues[k]) : 'New'}
                          </span>
                          <span className="text-slate-900 dark:text-slate-100 font-mono font-medium truncate">
                            {formatFieldVal(k, req.proposedValues?.[k])}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {isDelete && req.previousValues && (
                  <div className="rounded-lg border border-rose-200 dark:border-rose-900/60 bg-rose-50/60 dark:bg-rose-950/20 px-3 py-2.5 flex items-center gap-2 text-xs text-rose-800 dark:text-rose-300">
                    <Trash2 className="w-4 h-4 shrink-0" />
                    <span>
                      Permanent deletion queued for record{' '}
                      <strong>
                        {String(
                          req.previousValues.name ||
                            req.previousValues.title ||
                            req.previousValues.invoiceNumber ||
                            req.previousValues.vendor ||
                            req.entityId
                        )}
                      </strong>
                    </span>
                  </div>
                )}

                {/* Decision Audit Footer */}
                {req.reviewedByName && (
                  <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-[11px] text-slate-500">
                    <span>
                      Reviewed by <strong>{req.reviewedByName}</strong>
                      {req.reviewNote ? ` · Note: "${req.reviewNote}"` : ''}
                    </span>
                    {req.reviewedAt && <span className="font-mono">{formatTimestamp(req.reviewedAt)}</span>}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Confirm Approve / Reject Modal */}
      <Modal
        open={Boolean(reviewModal)}
        onClose={() => setReviewModal(null)}
        size="sm"
        title={reviewModal?.mode === 'approve' ? 'Approve & Apply Request' : 'Decline Request'}
        description={reviewModal?.req.title}
        footer={
          <>
            <button
              type="button"
              onClick={() => setReviewModal(null)}
              className="px-4 h-9 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="approval-decision-form"
              disabled={Boolean(processingId)}
              className={`px-4 h-9 rounded-lg text-white text-xs font-medium disabled:opacity-50 ${
                reviewModal?.mode === 'approve'
                  ? 'bg-emerald-600 hover:bg-emerald-700'
                  : 'bg-rose-600 hover:bg-rose-700'
              }`}
            >
              {processingId
                ? 'Processing...'
                : reviewModal?.mode === 'approve'
                ? 'Confirm Approval'
                : 'Confirm Rejection'}
            </button>
          </>
        }
      >
        <form id="approval-decision-form" onSubmit={(e) => void handleConfirmReview(e)} className="space-y-3">
          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            {reviewModal?.mode === 'approve'
              ? 'Approving this request will immediately apply the change and notify the requester via in-app alerts and email.'
              : 'Rejecting this request keeps existing records unchanged (rejected client projects are placed On Hold) and notifies the requester.'}
          </p>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              {reviewModal?.mode === 'approve' ? 'Note to requester (optional)' : 'Reason for declining'}
            </label>
            <textarea
              rows={3}
              required={reviewModal?.mode === 'reject'}
              value={reviewNote}
              onChange={(e) => setReviewNote(e.target.value)}
              placeholder={
                reviewModal?.mode === 'approve'
                  ? 'Approved — kickoff scheduled.'
                  : 'Explain what needs to be adjusted before re-submitting...'
              }
              className="w-full p-2.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>
        </form>
      </Modal>
    </div>
  );
};
