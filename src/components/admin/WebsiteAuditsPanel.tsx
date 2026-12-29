import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  FileText,
  Globe,
  Mail,
  Plus,
  Search,
  Send,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { useToast } from '../ui/Toast';
import { Modal } from '../ui/Modal';
import { StatusBadge } from '../ui/StatusBadge';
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
} from '../../services/firestoreService';
import { notifyActivity } from '../../services/notificationService';
import {
  isOwnerOrAdminRole,
  WEBSITE_AUDIT_STATUSES,
  type CrmProposal,
  type CrmUser,
  type CrmWebsiteAudit,
  type LineItem,
  type WebsiteAuditStatus,
} from '../../types/crm';

interface WebsiteAuditsPanelProps {
  onProposalCreated?: () => void;
}

export const WebsiteAuditsPanel: React.FC<WebsiteAuditsPanelProps> = ({ onProposalCreated }) => {
  const { profile } = useAuth();
  const { formatDate } = useTheme();
  const { showToast } = useToast();

  const [audits, setAudits] = useState<CrmWebsiteAudit[]>([]);
  const [users, setUsers] = useState<CrmUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('All');

  // Review modal state
  const [selected, setSelected] = useState<CrmWebsiteAudit | null>(null);
  const [reviewForm, setReviewForm] = useState({
    status: 'In Review' as WebsiteAuditStatus,
    auditScore: '',
    findingsSummary: '',
    recommendations: '',
    notifyClient: true,
  });
  const [savingReview, setSavingReview] = useState(false);

  // Proposal builder modal from audit
  const [proposalTarget, setProposalTarget] = useState<CrmWebsiteAudit | null>(null);
  const [propTitle, setPropTitle] = useState('');
  const [propValidUntil, setPropValidUntil] = useState(
    new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10),
  );
  const [propNotes, setPropNotes] = useState('');
  const [propLines, setPropLines] = useState<Array<{ desc: string; qty: string; price: string }>>([
    { desc: 'SEO & Technical Performance Fix Sprint', qty: '1', price: '1200' },
  ]);
  const [savingProposal, setSavingProposal] = useState(false);

  const isOwnerOrAdmin = profile ? isOwnerOrAdminRole(profile.role) : false;

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [audRes, usrRes] = await Promise.all([
        listCollectionPage<CrmWebsiteAudit>('crm_website_audits', [], 80),
        isOwnerOrAdmin
          ? listCollectionPage<CrmUser>('crm_users', [], 100).catch(() => ({ items: [] as CrmUser[], lastDoc: null, hasMore: false }))
          : Promise.resolve({ items: [] as CrmUser[], lastDoc: null, hasMore: false }),
      ]);
      const sorted = [...audRes.items].sort((a, b) => {
        const at = a.createdAt?.toMillis?.() ?? 0;
        const bt = b.createdAt?.toMillis?.() ?? 0;
        return bt - at;
      });
      setAudits(sorted);
      setUsers(usrRes.items);
    } catch (err) {
      showToast('Could not load website audits', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [isOwnerOrAdmin, showToast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return audits.filter((a) => {
      if (statusFilter !== 'All' && a.status !== statusFilter) return false;
      if (!q) return true;
      return (
        a.websiteUrl.toLowerCase().includes(q) ||
        a.email.toLowerCase().includes(q) ||
        (a.contactName || '').toLowerCase().includes(q)
      );
    });
  }, [audits, search, statusFilter]);

  const findRecipientUid = async (emailLower: string): Promise<string | undefined> => {
    const cached = users.find((u) => (u.email || '').toLowerCase() === emailLower);
    if (cached) return cached.uid;
    if (!isOwnerOrAdmin) return undefined;
    try {
      const res = await listCollectionPage<CrmUser>('crm_users', [where('email', '==', emailLower)], 1);
      return res.items[0]?.uid;
    } catch {
      return undefined;
    }
  };

  const openReview = (audit: CrmWebsiteAudit) => {
    setSelected(audit);
    setReviewForm({
      status: audit.status,
      auditScore: typeof audit.auditScore === 'number' ? String(audit.auditScore) : '',
      findingsSummary: audit.findingsSummary || '',
      recommendations: audit.recommendations || '',
      notifyClient: true,
    });
  };

  const handleSaveReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected || !profile) return;
    setSavingReview(true);
    try {
      const patch: Record<string, unknown> = {
        status: reviewForm.status,
        findingsSummary: clampStr(reviewForm.findingsSummary, 3000),
        recommendations: clampStr(reviewForm.recommendations, 3000),
        reviewedByUid: profile.uid,
        reviewedByName: clampStr(profile.displayName, 120),
        updatedAt: serverTimestamp(),
      };
      if (reviewForm.auditScore.trim() !== '') {
        const parsed = Number(reviewForm.auditScore);
        if (Number.isFinite(parsed)) {
          patch.auditScore = Math.max(0, Math.min(100, Math.round(parsed)));
        }
      }

      await updateDocumentFields('crm_website_audits', selected.id, patch);
      await writeAuditLog({
        action: 'UPDATE_WEBSITE_AUDIT',
        entityType: 'crm_website_audits',
        entityId: selected.id,
        summary: `Updated website audit for ${selected.websiteUrl} to ${reviewForm.status}.`,
      });

      if (reviewForm.notifyClient) {
        const recipientUid = await findRecipientUid(selected.emailLower);
        const scorePart = patch.auditScore !== undefined ? ` · Health Score: ${patch.auditScore}/100` : '';
        void notifyActivity({
          eventType: 'approval_update',
          category: 'project',
          priority: reviewForm.status === 'Audit Ready' ? 'important' : 'normal',
          title: `Website Audit Update: ${reviewForm.status}`,
          body: `Your audit for ${selected.websiteUrl} is now "${reviewForm.status}"${scorePart}.${
            reviewForm.findingsSummary.trim()
              ? `\n\nKey Findings:\n${clampStr(reviewForm.findingsSummary.trim(), 360)}`
              : ''
          }`,
          linkTab: 'dashboard',
          actorUid: profile.uid,
          actorName: profile.displayName,
          recipientUids: recipientUid ? [recipientUid] : [],
          recipientEmails: [selected.email],
          clientName: selected.contactName || selected.email,
          projectName: selected.websiteUrl,
        });
      }

      showToast('Audit review saved', 'success', reviewForm.notifyClient ? 'Client notification & email queued.' : undefined);
      setSelected(null);
      await loadData();
    } catch (err) {
      showToast('Failed to save audit review', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingReview(false);
    }
  };

  const openProposalBuilder = (audit: CrmWebsiteAudit) => {
    setProposalTarget(audit);
    let host = audit.websiteUrl;
    try {
      host = new URL(audit.websiteUrl).hostname.replace(/^www\./, '');
    } catch {
      // keep raw
    }
    setPropTitle(`Growth & SEO Proposal — ${host}`);
    setPropValidUntil(new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10));
    setPropNotes(
      audit.recommendations?.trim() ||
        `Custom action plan prepared following our review of ${audit.websiteUrl}.`,
    );
    setPropLines([
      { desc: `Technical Audit Fixes & On-Page SEO (${host})`, qty: '1', price: '1200' },
    ]);
  };

  const handleSaveAuditProposal = async (sendNow: boolean) => {
    if (!proposalTarget || !profile) return;
    if (!propTitle.trim()) {
      showToast('Proposal title is required', 'error');
      return;
    }
    const cleanItems: LineItem[] = propLines
      .filter((l) => l.desc.trim())
      .map((l) => {
        const qty = Math.max(1, Number(l.qty) || 1);
        const unitPrice = Math.max(0, Number(l.price) || 0);
        return {
          id: makeId('li'),
          description: clampStr(l.desc.trim(), 200),
          quantity: qty,
          unitPrice,
          total: qty * unitPrice,
        };
      });

    if (cleanItems.length === 0) {
      showToast('Add at least one line item', 'error');
      return;
    }

    const totalUsd = cleanItems.reduce((s, item) => s + item.total, 0);
    const proposalId = makeId('prop');
    const dealRefId = `audit_${proposalTarget.id}`.slice(0, 128);
    setSavingProposal(true);

    try {
      const recipientUid = await findRecipientUid(proposalTarget.emailLower);
      const matchedUser = users.find((u) => (u.email || '').toLowerCase() === proposalTarget.emailLower);
      const linkedClientId = proposalTarget.clientId || matchedUser?.clientIds?.[0];

      const docPayload: Record<string, unknown> = {
        id: proposalId,
        dealId: dealRefId,
        auditId: proposalTarget.id,
        clientEmail: proposalTarget.email,
        clientEmailLower: proposalTarget.emailLower,
        version: 1,
        title: clampStr(propTitle.trim(), 160),
        lineItems: cleanItems,
        totalUsd,
        status: sendNow ? 'Sent' : 'Draft',
        notes: clampStr(propNotes.trim(), 3000),
        validUntil: propValidUntil,
        updatedAt: serverTimestamp(),
      };
      if (linkedClientId) docPayload.clientId = linkedClientId;
      if (proposalTarget.contactName) docPayload.clientName = proposalTarget.contactName;
      if (sendNow) docPayload.sentAt = serverTimestamp();

      await createDocumentWithId('crm_proposals', proposalId, docPayload as Partial<CrmProposal>);
      await updateDocumentFields('crm_website_audits', proposalTarget.id, {
        status: sendNow ? 'Proposal Sent' : proposalTarget.status === 'Pending Review' ? 'Audit Ready' : proposalTarget.status,
        proposalId,
        reviewedByUid: profile.uid,
        reviewedByName: clampStr(profile.displayName, 120),
        updatedAt: serverTimestamp(),
      });

      await writeAuditLog({
        action: sendNow ? 'SEND_AUDIT_PROPOSAL' : 'CREATE_AUDIT_PROPOSAL',
        entityType: 'crm_proposals',
        entityId: proposalId,
        summary: `${sendNow ? 'Sent' : 'Drafted'} proposal "${propTitle.trim()}" ($${totalUsd.toLocaleString()}) for audit ${proposalTarget.websiteUrl}.`,
      });

      if (sendNow) {
        void notifyActivity({
          eventType: 'invoice_sent',
          category: 'finance',
          priority: 'important',
          title: `Your Proposal Is Ready: ${clampStr(propTitle.trim(), 80)}`,
          body: `We reviewed ${proposalTarget.websiteUrl} and prepared a custom proposal totaling $${totalUsd.toLocaleString()} (valid until ${propValidUntil}). Sign in to review, accept, or request revisions.`,
          linkTab: 'dashboard',
          actorUid: profile.uid,
          actorName: profile.displayName,
          recipientUids: recipientUid ? [recipientUid] : [],
          recipientEmails: [proposalTarget.email],
          clientName: proposalTarget.contactName || proposalTarget.email,
          projectName: propTitle.trim(),
          amountLabel: `$${totalUsd.toLocaleString()}`,
          dueDate: propValidUntil,
        });
      }

      showToast(
        sendNow ? 'Proposal sent to client' : 'Proposal draft saved',
        'success',
        sendNow ? `Email & notification queued for ${proposalTarget.email}.` : undefined,
      );
      setProposalTarget(null);
      await loadData();
      onProposalCreated?.();
    } catch (err) {
      showToast('Could not save proposal', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingProposal(false);
    }
  };

  const handleDelete = async (audit: CrmWebsiteAudit) => {
    if (!isOwnerOrAdmin) return;
    try {
      await deleteDocumentById('crm_website_audits', audit.id);
      await writeAuditLog({
        action: 'DELETE_WEBSITE_AUDIT',
        entityType: 'crm_website_audits',
        entityId: audit.id,
        summary: `Deleted website audit for ${audit.websiteUrl}.`,
      });
      showToast('Audit request removed', 'success');
      await loadData();
    } catch {
      showToast('Failed to delete audit', 'error');
    }
  };

  const proposalTotal = propLines.reduce(
    (s, l) => s + Math.max(1, Number(l.qty) || 1) * Math.max(0, Number(l.price) || 0),
    0,
  );

  return (
    <div className="space-y-4">
      {/* Header & Filter Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Website Audit Requests
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Leads submitted from the public landing hero. Review, score, notify clients, and send custom proposals.
            </p>
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search URL or email..."
              className="w-full h-9 pl-8 pr-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:border-accent"
            />
          </div>
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {['All', ...WEBSITE_AUDIT_STATUSES].map((st) => {
            const count = st === 'All' ? audits.length : audits.filter((a) => a.status === st).length;
            const active = statusFilter === st;
            return (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`shrink-0 px-3 h-8 rounded-lg text-[11px] font-medium border transition-colors ${
                  active
                    ? 'bg-accent-soft border-accent text-accent'
                    : 'bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                }`}
              >
                {st} ({count})
              </button>
            );
          })}
        </div>
      </div>

      {/* Audit List */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        {loading ? (
          <p className="p-8 text-center text-xs text-slate-500">Loading website audits...</p>
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <Globe className="w-8 h-8 text-slate-400 mx-auto" />
            <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
              No website audits yet
            </p>
            <p className="text-xs text-slate-500">
              When visitors submit their website URL and email on the public landing page, they appear here.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {filtered.map((audit) => (
              <div
                key={audit.id}
                className="p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
              >
                <div className="min-w-0 space-y-1.5">
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <a
                      href={audit.websiteUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-sm font-semibold text-slate-900 dark:text-slate-100 hover:text-accent inline-flex items-center gap-1 break-all"
                    >
                      {audit.websiteUrl}
                      <ExternalLink className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                    </a>
                    <StatusBadge status={audit.status} />
                    {typeof audit.auditScore === 'number' && (
                      <span className="font-mono text-[11px] font-semibold px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
                        Score: {audit.auditScore}/100
                      </span>
                    )}
                  </div>
                  <div className="flex items-center flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                    <span className="inline-flex items-center gap-1">
                      <Mail className="w-3.5 h-3.5" />
                      {audit.contactName ? `${audit.contactName} · ${audit.email}` : audit.email}
                    </span>
                    <span className="font-mono text-[11px]">
                      {formatDate(audit.createdAt)}
                    </span>
                    <span className="font-mono text-[11px] text-slate-400">
                      {audit.id}
                    </span>
                  </div>
                  {audit.clientNotes && (
                    <p className="text-xs text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-1.5 max-w-2xl">
                      Goal: {audit.clientNotes}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0 flex-wrap">
                  <button
                    type="button"
                    onClick={() => openReview(audit)}
                    className="px-3.5 h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    Review &amp; Score
                  </button>
                  <button
                    type="button"
                    onClick={() => openProposalBuilder(audit)}
                    className="inline-flex items-center gap-1.5 px-3.5 h-9 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-medium"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    {audit.proposalId ? 'New Proposal' : 'Make Proposal'}
                  </button>
                  {isOwnerOrAdmin && (
                    <button
                      type="button"
                      onClick={() => void handleDelete(audit)}
                      className="p-2 text-slate-400 hover:text-rose-600 rounded-lg"
                      aria-label="Delete audit"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Review & Score Modal */}
      <Modal
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        title={selected ? `Review Audit: ${selected.websiteUrl}` : 'Review Audit'}
        footer={
          <>
            <button
              type="button"
              onClick={() => setSelected(null)}
              className="px-4 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="audit-review-form"
              disabled={savingReview}
              className="px-4 py-2 text-xs font-medium rounded-lg bg-accent text-white disabled:opacity-60 inline-flex items-center gap-1.5"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              {savingReview ? 'Saving...' : 'Save Audit Update'}
            </button>
          </>
        }
      >
        {selected && (
          <form id="audit-review-form" onSubmit={(e) => void handleSaveReview(e)} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Audit Status
                </label>
                <select
                  value={reviewForm.status}
                  onChange={(e) => setReviewForm({ ...reviewForm, status: e.target.value as WebsiteAuditStatus })}
                  className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                >
                  {WEBSITE_AUDIT_STATUSES.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Health Score (0–100)
                </label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={reviewForm.auditScore}
                  onChange={(e) => setReviewForm({ ...reviewForm, auditScore: e.target.value })}
                  placeholder="e.g. 68"
                  className="w-full h-10 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Key Findings Summary
              </label>
              <textarea
                rows={4}
                maxLength={3000}
                value={reviewForm.findingsSummary}
                onChange={(e) => setReviewForm({ ...reviewForm, findingsSummary: e.target.value })}
                placeholder="Summarize Core Web Vitals, indexing, SEO gaps, and UX blockers..."
                className="w-full p-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Action Plan &amp; Recommendations
              </label>
              <textarea
                rows={4}
                maxLength={3000}
                value={reviewForm.recommendations}
                onChange={(e) => setReviewForm({ ...reviewForm, recommendations: e.target.value })}
                placeholder="Outline the prioritized growth fixes to include in the proposal..."
                className="w-full p-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={reviewForm.notifyClient}
                onChange={(e) => setReviewForm({ ...reviewForm, notifyClient: e.target.checked })}
                className="rounded border-slate-300"
              />
              Send email &amp; in-app notification update to {selected.email}
            </label>
          </form>
        )}
      </Modal>

      {/* Make Proposal from Audit Modal */}
      <Modal
        open={Boolean(proposalTarget)}
        onClose={() => setProposalTarget(null)}
        title="Create Proposal from Website Audit"
        size="lg"
        footer={
          <>
            <button
              type="button"
              onClick={() => setProposalTarget(null)}
              className="px-4 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={savingProposal}
              onClick={() => void handleSaveAuditProposal(false)}
              className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200"
            >
              Save Draft
            </button>
            <button
              type="button"
              disabled={savingProposal}
              onClick={() => void handleSaveAuditProposal(true)}
              className="px-4 py-2 text-xs font-medium rounded-lg bg-accent text-white inline-flex items-center gap-1.5 disabled:opacity-60"
            >
              <Send className="w-3.5 h-3.5" />
              {savingProposal ? 'Sending...' : 'Send Proposal & Notify Client'}
            </button>
          </>
        }
      >
        {proposalTarget && (
          <div className="space-y-4">
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs flex flex-wrap items-center justify-between gap-2">
              <span className="truncate font-medium">{proposalTarget.websiteUrl}</span>
              <span className="text-slate-500">{proposalTarget.email}</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Proposal Title
                </label>
                <input
                  required
                  value={propTitle}
                  onChange={(e) => setPropTitle(e.target.value)}
                  className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Valid Until
                </label>
                <input
                  type="date"
                  value={propValidUntil}
                  onChange={(e) => setPropValidUntil(e.target.value)}
                  className="w-full h-10 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Scope &amp; Line Items
                </label>
                <button
                  type="button"
                  onClick={() => setPropLines((prev) => [...prev, { desc: '', qty: '1', price: '500' }])}
                  className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Item
                </button>
              </div>
              {propLines.map((line, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                  <input
                    value={line.desc}
                    onChange={(e) =>
                      setPropLines((prev) =>
                        prev.map((item, i) => (i === idx ? { ...item, desc: e.target.value } : item)),
                      )
                    }
                    placeholder="Service / deliverable description"
                    className="col-span-7 h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                  <input
                    type="number"
                    min={1}
                    value={line.qty}
                    onChange={(e) =>
                      setPropLines((prev) =>
                        prev.map((item, i) => (i === idx ? { ...item, qty: e.target.value } : item)),
                      )
                    }
                    className="col-span-2 h-9 px-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                  <input
                    type="number"
                    min={0}
                    value={line.price}
                    onChange={(e) =>
                      setPropLines((prev) =>
                        prev.map((item, i) => (i === idx ? { ...item, price: e.target.value } : item)),
                      )
                    }
                    className="col-span-2 h-9 px-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                  <button
                    type="button"
                    disabled={propLines.length === 1}
                    onClick={() => setPropLines((prev) => prev.filter((_, i) => i !== idx))}
                    className="col-span-1 flex items-center justify-center text-slate-400 hover:text-rose-600 disabled:opacity-30"
                    aria-label="Remove item"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
              <div className="text-right pt-1 text-xs font-mono font-bold text-slate-900 dark:text-slate-100">
                Total: ${proposalTotal.toLocaleString()} USD
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Proposal Notes &amp; Payment Terms
              </label>
              <textarea
                rows={3}
                maxLength={3000}
                value={propNotes}
                onChange={(e) => setPropNotes(e.target.value)}
                className="w-full p-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
