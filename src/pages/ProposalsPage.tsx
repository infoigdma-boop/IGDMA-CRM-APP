import React, { useCallback, useEffect, useState } from 'react';
import { Check, CheckCircle2, FileText, Globe, MessageSquare, RotateCcw, X } from 'lucide-react';
import { AdminProposalsPanel } from '../components/admin/AdminProposalsPanel';
import { StatusBadge } from '../components/ui/StatusBadge';
import { Modal } from '../components/ui/Modal';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../components/ui/Toast';
import {
  clampStr,
  listCollectionPage,
  serverTimestamp,
  updateDocumentFields,
  where,
  writeAuditLog,
} from '../services/firestoreService';
import { notifyActivity } from '../services/notificationService';
import { getEffectiveClientIds } from '../utils/clientScope';
import {
  isStaffRole,
  type AppTab,
  type CrmProposal,
  type ProposalStatus,
} from '../types/crm';

interface ProposalsPageProps {
  onNavigate: (tab: AppTab) => void;
}

const ClientProposalsView: React.FC<{ onNavigate: (tab: AppTab) => void }> = ({ onNavigate }) => {
  const { profile } = useAuth();
  const { formatMoney, formatDate } = useTheme();
  const { showToast } = useToast();

  const [proposals, setProposals] = useState<CrmProposal[]>([]);
  const [loading, setLoading] = useState(true);
  const [respondingId, setRespondingId] = useState<string | null>(null);
  const [feedbackModal, setFeedbackModal] = useState<{
    proposal: CrmProposal;
    nextStatus: Extract<ProposalStatus, 'Revision Requested' | 'Declined'>;
  } | null>(null);
  const [feedbackNote, setFeedbackNote] = useState('');

  const loadClientProposals = useCallback(async () => {
    if (!profile) return;
    setLoading(true);
    try {
      const emailLower = (profile.email || '').trim().toLowerCase();
      const clientIds = getEffectiveClientIds(profile);
      const jobs: Promise<{ items: CrmProposal[] }>[] = [];
      if (emailLower) {
        jobs.push(
          listCollectionPage<CrmProposal>(
            'crm_proposals',
            [where('clientEmailLower', '==', emailLower)],
            30,
          ),
        );
      }
      if (clientIds.length > 0) {
        jobs.push(
          listCollectionPage<CrmProposal>(
            'crm_proposals',
            [where('clientId', 'in', clientIds)],
            30,
          ),
        );
      }
      const results = await Promise.all(jobs);
      const map = new Map<string, CrmProposal>();
      for (const res of results) {
        for (const p of res.items) {
          map.set(p.id, p);
        }
      }
      const sorted = Array.from(map.values()).sort(
        (a, b) => (b.updatedAt?.toMillis?.() ?? 0) - (a.updatedAt?.toMillis?.() ?? 0),
      );
      setProposals(sorted);
    } catch (err) {
      showToast(
        'Could not load proposals',
        'error',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setLoading(false);
    }
  }, [profile, showToast]);

  useEffect(() => {
    void loadClientProposals();
  }, [loadClientProposals]);

  const submitProposalDecision = async (
    proposal: CrmProposal,
    status: Extract<ProposalStatus, 'Accepted' | 'Revision Requested' | 'Declined'>,
    feedback?: string,
  ) => {
    if (!profile) return;
    setRespondingId(proposal.id);
    try {
      const cleanFeedback = clampStr((feedback || '').trim(), 2000);
      await updateDocumentFields('crm_proposals', proposal.id, {
        status,
        clientFeedback: cleanFeedback || proposal.clientFeedback || '',
        updatedAt: serverTimestamp(),
      });
      await writeAuditLog({
        action: 'PROPOSAL_CLIENT_RESPONSE',
        entityType: 'proposal',
        entityId: proposal.id,
        summary: `Client marked proposal "${proposal.title}" as ${status}`,
      });
      await notifyActivity({
        eventType: 'approval_update',
        category: 'approval',
        title: `Proposal ${status}: ${proposal.title}`,
        body: `${profile.displayName} marked "${proposal.title}" as ${status}.`,
        linkTab: 'proposals',
        actorUid: profile.uid,
        actorName: profile.displayName,
        notifyAgencyLeadership: true,
        priority: status === 'Accepted' ? 'important' : 'normal',
      });
      showToast(`Proposal ${status}`, 'success');
      setFeedbackModal(null);
      setFeedbackNote('');
      await loadClientProposals();
    } catch (err) {
      showToast(
        'Could not update proposal',
        'error',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setRespondingId(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
            <FileText className="w-5 h-5" />
          </div>
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
              My Proposals
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Review scope breakdowns, compare totals, and approve or request revisions directly.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('audits')}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap"
          >
            <Globe className="w-3.5 h-3.5" />
            Website Audits
          </button>
          <button
            type="button"
            onClick={() => onNavigate('ichat')}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 min-h-[44px] rounded-xl bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 text-white text-xs font-semibold whitespace-nowrap"
          >
            <MessageSquare className="w-3.5 h-3.5" />
            Discuss in iChat
          </button>
        </div>
      </div>

      {loading ? (
        <div className="space-y-3">
          {[1, 2].map((idx) => (
            <div
              key={idx}
              className="h-36 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 animate-pulse"
            />
          ))}
        </div>
      ) : proposals.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center space-y-3">
          <FileText className="w-8 h-8 text-slate-400 mx-auto" />
          <div>
            <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              No proposals received yet
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-sm mx-auto">
              When the agency prepares a custom growth proposal or audit roadmap for your account, it will appear here.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('audits')}
            className="inline-flex items-center justify-center gap-1.5 px-4 min-h-[44px] rounded-xl bg-slate-900 text-white text-xs font-semibold"
          >
            Request Free Website Audit
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {proposals.map((p) => {
            const busy = respondingId === p.id;
            const canRespond = p.status === 'Sent' || p.status === 'Revision Requested';
            return (
              <article
                key={p.id}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4"
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
                        {p.title}
                      </h3>
                      <StatusBadge status={p.status} />
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                      Version {p.version}
                      {p.validUntil ? ` · Valid until ${formatDate(p.validUntil)}` : ''}
                    </p>
                  </div>
                  <div className="sm:text-right shrink-0">
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">Proposal Total</p>
                    <p className="font-display text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                      {formatMoney(p.totalUsd, 'USD')}
                    </p>
                  </div>
                </div>

                {Array.isArray(p.lineItems) && p.lineItems.length > 0 && (
                  <div className="border-t border-b border-slate-100 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
                    {p.lineItems.map((li) => (
                      <div
                        key={li.id}
                        className="py-2.5 flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-medium text-slate-800 dark:text-slate-200">
                            {li.description}
                          </p>
                          <p className="text-[11px] text-slate-500 tabular-nums">
                            Qty {li.quantity} × {formatMoney(li.unitPrice, 'USD')}
                          </p>
                        </div>
                        <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums shrink-0">
                          {formatMoney(li.total, 'USD')}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {p.notes && (
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
                    {p.notes}
                  </p>
                )}

                {p.clientFeedback && (
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 p-3 text-xs text-slate-700 dark:text-slate-300">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">Your note: </span>
                    {p.clientFeedback}
                  </div>
                )}

                {canRespond ? (
                  <div className="flex flex-col sm:flex-row gap-2 pt-1">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void submitProposalDecision(p, 'Accepted')}
                      className="flex-1 min-h-[44px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      {busy ? 'Updating...' : 'Accept Proposal'}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setFeedbackNote(p.clientFeedback || '');
                        setFeedbackModal({ proposal: p, nextStatus: 'Revision Requested' });
                      }}
                      className="flex-1 min-h-[44px] px-4 rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-200 text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
                    >
                      <RotateCcw className="w-4 h-4" />
                      Request Revision
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setFeedbackNote(p.clientFeedback || '');
                        setFeedbackModal({ proposal: p, nextStatus: 'Declined' });
                      }}
                      className="min-h-[44px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
                    >
                      <X className="w-4 h-4" />
                      Decline
                    </button>
                  </div>
                ) : p.status === 'Accepted' ? (
                  <p className="text-xs font-medium text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
                    <Check className="w-4 h-4" />
                    Accepted — our delivery team will kick off this scope with you.
                  </p>
                ) : null}
              </article>
            );
          })}
        </div>
      )}

      <Modal
        open={Boolean(feedbackModal)}
        onClose={() => setFeedbackModal(null)}
        title={
          feedbackModal?.nextStatus === 'Declined'
            ? 'Decline Proposal'
            : 'Request Proposal Revision'
        }
        size="sm"
        footer={
          <>
            <button
              type="button"
              onClick={() => setFeedbackModal(null)}
              className="min-h-[44px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!feedbackModal || respondingId === feedbackModal?.proposal.id}
              onClick={() => {
                if (!feedbackModal) return;
                void submitProposalDecision(
                  feedbackModal.proposal,
                  feedbackModal.nextStatus,
                  feedbackNote,
                );
              }}
              className="min-h-[44px] px-4 rounded-xl bg-slate-900 dark:bg-blue-600 text-white text-xs font-semibold disabled:opacity-60"
            >
              Submit Response
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <p className="text-xs text-slate-600 dark:text-slate-300">
            Share any adjustments, timeline preferences, or scope comments for{' '}
            <strong>{feedbackModal?.proposal.title}</strong>.
          </p>
          <textarea
            rows={4}
            value={feedbackNote}
            onChange={(e) => setFeedbackNote(e.target.value)}
            placeholder="Write your feedback for the agency team..."
            className="w-full p-3 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
          />
        </div>
      </Modal>
    </div>
  );
};

export const ProposalsPage: React.FC<ProposalsPageProps> = ({ onNavigate }) => {
  const { profile } = useAuth();
  const isStaff = profile ? isStaffRole(profile.role) : false;

  if (!isStaff) {
    return <ClientProposalsView onNavigate={onNavigate} />;
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
            <FileText className="w-5 h-5" />
          </div>
          <div>
            <h2 className="font-display text-xl font-bold text-slate-900 dark:text-slate-100">
              Proposals
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Create, version, send, and track client proposals with automatic email and bell notifications.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('audits')}
          className="inline-flex items-center justify-center gap-1.5 px-3.5 h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors shrink-0 whitespace-nowrap"
        >
          <Globe className="w-3.5 h-3.5" />
          Website Audits
        </button>
      </div>

      <AdminProposalsPanel />
    </div>
  );
};
