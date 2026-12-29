import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Copy,
  FileText,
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
  type CrmClient,
  type CrmDeal,
  type CrmProposal,
  type CrmUser,
  type LineItem,
  type ProposalStatus,
} from '../../types/crm';

const PROPOSAL_STATUSES: ProposalStatus[] = [
  'Draft',
  'Sent',
  'Accepted',
  'Revision Requested',
  'Declined',
];

export const AdminProposalsPanel: React.FC = () => {
  const { profile } = useAuth();
  const { formatMoney, formatDate } = useTheme();
  const { showToast } = useToast();

  const [proposals, setProposals] = useState<CrmProposal[]>([]);
  const [deals, setDeals] = useState<CrmDeal[]>([]);
  const [clients, setClients] = useState<CrmClient[]>([]);
  const [users, setUsers] = useState<CrmUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<CrmProposal | null>(null);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    title: '',
    dealId: '',
    clientId: '',
    clientEmail: '',
    clientName: '',
    version: 1,
    validUntil: new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10),
    notes: '',
  });
  const [lines, setLines] = useState<Array<{ desc: string; qty: string; price: string }>>([
    { desc: 'Growth Campaign Strategy & Execution', qty: '1', price: '1500' },
  ]);

  const isOwnerOrAdmin = profile ? isOwnerOrAdminRole(profile.role) : false;

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [pRes, dRes, cRes, uRes] = await Promise.all([
        listCollectionPage<CrmProposal>('crm_proposals', [], 80),
        listCollectionPage<CrmDeal>('crm_deals', [], 50),
        listCollectionPage<CrmClient>('crm_clients', [], 50),
        isOwnerOrAdmin
          ? listCollectionPage<CrmUser>('crm_users', [], 100).catch(() => ({ items: [] as CrmUser[], lastDoc: null, hasMore: false }))
          : Promise.resolve({ items: [] as CrmUser[], lastDoc: null, hasMore: false }),
      ]);
      const sorted = [...pRes.items].sort((a, b) => {
        const at = a.updatedAt?.toMillis?.() ?? 0;
        const bt = b.updatedAt?.toMillis?.() ?? 0;
        return bt - at;
      });
      setProposals(sorted);
      setDeals(dRes.items);
      setClients(cRes.items);
      setUsers(uRes.items);
    } catch (err) {
      showToast('Failed to load proposals', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [isOwnerOrAdmin, showToast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return proposals;
    return proposals.filter(
      (p) =>
        p.title.toLowerCase().includes(q) ||
        (p.clientEmail || '').toLowerCase().includes(q) ||
        (p.clientName || '').toLowerCase().includes(q),
    );
  }, [proposals, search]);

  const findRecipientUid = async (emailLower?: string): Promise<string | undefined> => {
    if (!emailLower) return undefined;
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

  const openCreate = () => {
    setEditing(null);
    setForm({
      title: '',
      dealId: deals[0]?.id || '',
      clientId: '',
      clientEmail: '',
      clientName: '',
      version: 1,
      validUntil: new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10),
      notes: '',
    });
    setLines([{ desc: 'Growth Campaign Strategy & Execution', qty: '1', price: '1500' }]);
    setModalOpen(true);
  };

  const openNewVersion = (p: CrmProposal) => {
    setEditing(null);
    setForm({
      title: p.title,
      dealId: p.dealId,
      clientId: p.clientId || '',
      clientEmail: p.clientEmail || '',
      clientName: p.clientName || '',
      version: (Number(p.version) || 1) + 1,
      validUntil: p.validUntil || new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10),
      notes: p.notes || '',
    });
    setLines(
      p.lineItems.length > 0
        ? p.lineItems.map((li) => ({
            desc: li.description,
            qty: String(li.quantity),
            price: String(li.unitPrice),
          }))
        : [{ desc: p.title, qty: '1', price: String(p.totalUsd) }],
    );
    setModalOpen(true);
  };

  const handleSave = async (sendNow: boolean) => {
    if (!profile) return;
    if (!form.title.trim()) {
      showToast('Proposal title is required', 'error');
      return;
    }
    const cleanItems: LineItem[] = lines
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

    const totalUsd = cleanItems.reduce((s, li) => s + li.total, 0);
    const id = editing ? editing.id : makeId('prop');
    const selectedClient = clients.find((c) => c.id === form.clientId);
    const emailRaw = (form.clientEmail || selectedClient?.primaryEmail || '').trim().toLowerCase();

    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        id,
        dealId: form.dealId || `direct_${id}`.slice(0, 128),
        version: Math.max(1, Number(form.version) || 1),
        title: clampStr(form.title.trim(), 160),
        lineItems: cleanItems,
        totalUsd,
        status: sendNow ? 'Sent' : editing?.status || 'Draft',
        validUntil: form.validUntil,
        notes: clampStr(form.notes.trim(), 3000),
        updatedAt: serverTimestamp(),
      };
      if (form.clientId) payload.clientId = form.clientId;
      if (emailRaw) {
        payload.clientEmail = emailRaw;
        payload.clientEmailLower = emailRaw;
      }
      if (form.clientName || selectedClient?.name) {
        payload.clientName = clampStr((form.clientName || selectedClient?.name || '').trim(), 140);
      }
      if (sendNow) payload.sentAt = serverTimestamp();

      await createDocumentWithId('crm_proposals', id, payload);
      await writeAuditLog({
        action: sendNow ? 'SEND_PROPOSAL' : 'UPSERT_PROPOSAL',
        entityType: 'crm_proposals',
        entityId: id,
        summary: `${sendNow ? 'Sent' : 'Saved'} proposal "${form.title.trim()}" v${payload.version} ($${totalUsd.toLocaleString()}).`,
      });

      if (sendNow && emailRaw) {
        const recipientUid = await findRecipientUid(emailRaw);
        void notifyActivity({
          eventType: 'invoice_sent',
          category: 'finance',
          priority: 'important',
          title: `Proposal v${payload.version}: ${clampStr(form.title.trim(), 80)}`,
          body: `${profile.displayName} sent proposal "${form.title.trim()}" totaling $${totalUsd.toLocaleString()} (valid until ${form.validUntil}). Sign in to review and approve.`,
          linkTab: 'dashboard',
          actorUid: profile.uid,
          actorName: profile.displayName,
          recipientUids: recipientUid ? [recipientUid] : [],
          recipientEmails: [emailRaw],
          clientName: (payload.clientName as string) || emailRaw,
          projectName: form.title.trim(),
          amountLabel: `$${totalUsd.toLocaleString()}`,
          dueDate: form.validUntil,
        });
      }

      showToast(sendNow ? 'Proposal sent' : 'Proposal saved', 'success');
      setModalOpen(false);
      await loadData();
    } catch (err) {
      showToast('Failed to save proposal', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleSendExisting = async (p: CrmProposal) => {
    if (!profile) return;
    const emailLower = (p.clientEmailLower || p.clientEmail || '').trim().toLowerCase();
    try {
      await updateDocumentFields('crm_proposals', p.id, {
        status: 'Sent',
        sentAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      if (p.auditId) {
        await updateDocumentFields('crm_website_audits', p.auditId, {
          status: 'Proposal Sent',
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }
      if (emailLower) {
        const recipientUid = await findRecipientUid(emailLower);
        void notifyActivity({
          eventType: 'invoice_sent',
          category: 'finance',
          priority: 'important',
          title: `Proposal Sent: ${clampStr(p.title, 80)} (v${p.version})`,
          body: `Your proposal totaling $${p.totalUsd.toLocaleString()} is ready for review. Sign in to accept or request revisions.`,
          linkTab: 'dashboard',
          actorUid: profile.uid,
          actorName: profile.displayName,
          recipientUids: recipientUid ? [recipientUid] : [],
          recipientEmails: [emailLower],
          clientName: p.clientName || emailLower,
          projectName: p.title,
          amountLabel: `$${p.totalUsd.toLocaleString()}`,
          dueDate: p.validUntil,
        });
      }
      showToast('Proposal sent & client notified', 'success');
      await loadData();
    } catch {
      showToast('Could not send proposal', 'error');
    }
  };

  const handleStatusChange = async (p: CrmProposal, next: ProposalStatus) => {
    try {
      await updateDocumentFields('crm_proposals', p.id, {
        status: next,
        updatedAt: serverTimestamp(),
      });
      showToast(`Status updated to ${next}`, 'success');
      await loadData();
    } catch {
      showToast('Failed to update status', 'error');
    }
  };

  const handleDelete = async (p: CrmProposal) => {
    try {
      await deleteDocumentById('crm_proposals', p.id);
      await writeAuditLog({
        action: 'DELETE_PROPOSAL',
        entityType: 'crm_proposals',
        entityId: p.id,
        summary: `Deleted proposal "${p.title}" v${p.version}.`,
      });
      showToast('Proposal deleted', 'success');
      await loadData();
    } catch {
      showToast('Failed to delete proposal', 'error');
    }
  };

  const modalTotal = lines.reduce(
    (s, l) => s + Math.max(1, Number(l.qty) || 1) * Math.max(0, Number(l.price) || 0),
    0,
  );

  return (
    <div className="space-y-4">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Proposals Management
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Create versioned proposals, send via email &amp; in-app alerts, and track client approvals.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="relative w-48 sm:w-56">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search proposals..."
              className="w-full h-9 pl-8 pr-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center gap-1.5 px-3.5 h-9 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-medium shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            New Proposal
          </button>
        </div>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        {loading ? (
          <p className="p-8 text-center text-xs text-slate-500">Loading proposals...</p>
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <FileText className="w-8 h-8 text-slate-400 mx-auto" />
            <p className="text-sm font-semibold">No proposals created yet</p>
            <p className="text-xs text-slate-500">
              Create a proposal here or directly from a Website Audit request.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {filtered.map((p) => (
              <div
                key={p.id}
                className="p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {p.title}
                    </p>
                    <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                      v{p.version}
                    </span>
                    <StatusBadge status={p.status} />
                  </div>
                  <div className="flex items-center flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                    <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                      {formatMoney(p.totalUsd, 'USD')}
                    </span>
                    {p.clientEmail && (
                      <span className="inline-flex items-center gap-1">
                        <Mail className="w-3.5 h-3.5" />
                        {p.clientName ? `${p.clientName} · ${p.clientEmail}` : p.clientEmail}
                      </span>
                    )}
                    {p.validUntil && <span>Valid until {formatDate(p.validUntil)}</span>}
                    {p.auditId && <span className="font-mono text-[11px]">Audit: {p.auditId}</span>}
                  </div>
                  {p.clientFeedback && (
                    <p className="text-xs text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-lg px-3 py-1.5 mt-1">
                      Client feedback: {p.clientFeedback}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0 flex-wrap">
                  <select
                    value={p.status}
                    onChange={(e) => void handleStatusChange(p, e.target.value as ProposalStatus)}
                    className="h-8 px-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    {PROPOSAL_STATUSES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => void handleSendExisting(p)}
                    className="inline-flex items-center gap-1 px-3 h-8 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-medium"
                  >
                    <Send className="w-3 h-3" />
                    Send
                  </button>
                  <button
                    type="button"
                    onClick={() => openNewVersion(p)}
                    className="inline-flex items-center gap-1 px-3 h-8 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200"
                    title="Create next version"
                  >
                    <Copy className="w-3 h-3" />
                    v{p.version + 1}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDelete(p)}
                    className="p-2 text-slate-400 hover:text-rose-600 rounded-lg"
                    aria-label="Delete proposal"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? `Edit Proposal v${form.version}` : `New Proposal (v${form.version})`}
        size="lg"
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
              type="button"
              disabled={saving}
              onClick={() => void handleSave(false)}
              className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700"
            >
              Save Draft
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave(true)}
              className="px-4 py-2 text-xs font-medium rounded-lg bg-accent text-white inline-flex items-center gap-1.5 disabled:opacity-60"
            >
              <Send className="w-3.5 h-3.5" />
              {saving ? 'Sending...' : 'Save & Send'}
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Proposal Title
              </label>
              <input
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                placeholder="Q1 Full-Funnel Growth Proposal"
                className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Valid Until
              </label>
              <input
                type="date"
                value={form.validUntil}
                onChange={(e) => setForm({ ...form, validUntil: e.target.value })}
                className="w-full h-10 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Client Account (Optional)
              </label>
              <select
                value={form.clientId}
                onChange={(e) => {
                  const cid = e.target.value;
                  const c = clients.find((x) => x.id === cid);
                  setForm({
                    ...form,
                    clientId: cid,
                    clientEmail: c?.primaryEmail || form.clientEmail,
                    clientName: c?.name || form.clientName,
                  });
                }}
                className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              >
                <option value="">Direct / Prospect Email</option>
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Client Email (for notification &amp; portal sync)
              </label>
              <input
                type="email"
                value={form.clientEmail}
                onChange={(e) => setForm({ ...form, clientEmail: e.target.value })}
                placeholder="client@company.com"
                className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold">Line Items</label>
              <button
                type="button"
                onClick={() => setLines((prev) => [...prev, { desc: '', qty: '1', price: '500' }])}
                className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Line Item
              </button>
            </div>
            {lines.map((line, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                <input
                  value={line.desc}
                  onChange={(e) =>
                    setLines((prev) =>
                      prev.map((item, i) => (i === idx ? { ...item, desc: e.target.value } : item)),
                    )
                  }
                  placeholder="Deliverable description"
                  className="col-span-7 h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
                <input
                  type="number"
                  min={1}
                  value={line.qty}
                  onChange={(e) =>
                    setLines((prev) =>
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
                    setLines((prev) =>
                      prev.map((item, i) => (i === idx ? { ...item, price: e.target.value } : item)),
                    )
                  }
                  className="col-span-2 h-9 px-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
                <button
                  type="button"
                  disabled={lines.length === 1}
                  onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                  className="col-span-1 flex items-center justify-center text-slate-400 hover:text-rose-600 disabled:opacity-30"
                  aria-label="Remove item"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
            <div className="text-right text-xs font-mono font-bold pt-1">
              Total: ${modalTotal.toLocaleString()} USD
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Scope Notes &amp; Payment Terms
            </label>
            <textarea
              rows={3}
              maxLength={3000}
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              className="w-full p-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>
        </div>
      </Modal>
    </div>
  );
};
