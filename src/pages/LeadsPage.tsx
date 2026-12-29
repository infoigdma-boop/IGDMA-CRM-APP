import React, { useCallback, useEffect, useState } from 'react';
import { ArrowRightCircle, Plus, Trash2 } from 'lucide-react';
import type { DocumentData, QueryDocumentSnapshot } from 'firebase/firestore';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import {
  clampStr,
  createDocumentWithId,
  deleteDocumentById,
  listCollectionPage,
  makeId,
  serverTimestamp,
  updateDocumentFields,
  writeAuditLog,
} from '../services/firestoreService';
import { notifyActivity } from '../services/notificationService';
import { DataTable, type ColumnDef } from '../components/ui/DataTable';
import { Modal } from '../components/ui/Modal';
import { StatusBadge } from '../components/ui/StatusBadge';
import { useToast } from '../components/ui/Toast';
import {
  isSalesOrManagerRole,
  LEAD_STATUSES,
  type CrmLead,
  type LeadStatus,
} from '../types/crm';

interface LeadsPageProps {
  searchQuery: string;
}

const LEAD_SOURCES = ['Inbound Web', 'Google Ads', 'Meta Ads', 'LinkedIn', 'Referral', 'Cold Outreach', 'Partner'];

export const LeadsPage: React.FC<LeadsPageProps> = ({ searchQuery }) => {
  const { profile } = useAuth();
  const { formatMoney, formatDate } = useTheme();
  const { showToast } = useToast();

  const [leads, setLeads] = useState<CrmLead[]>([]);
  const [cursor, setCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'All' | LeadStatus>('All');

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<CrmLead | null>(null);
  const [form, setForm] = useState({
    name: '',
    companyName: '',
    email: '',
    phone: '',
    source: 'Inbound Web',
    estMonthlyBudgetUsd: '2000',
    estTraffic: '',
    status: 'New' as LeadStatus,
    notes: '',
  });
  const [saving, setSaving] = useState(false);

  const canWrite = profile ? isSalesOrManagerRole(profile.role) : false;

  const loadPage = useCallback(async (append = false, last?: QueryDocumentSnapshot<DocumentData> | null) => {
    if (append) setLoadingMore(true);
    else setLoading(true);
    try {
      const res = await listCollectionPage<CrmLead>('crm_leads', [], 25, append ? last : null);
      setLeads((prev) => (append ? [...prev, ...res.items] : res.items));
      setCursor(res.lastDoc);
      setHasMore(res.hasMore);
    } catch (err) {
      showToast('Could not load leads', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, [showToast]);

  useEffect(() => {
    void loadPage(false);
  }, [loadPage]);

  const openCreate = () => {
    setEditing(null);
    setForm({
      name: '',
      companyName: '',
      email: '',
      phone: '',
      source: 'Inbound Web',
      estMonthlyBudgetUsd: '2000',
      estTraffic: '',
      status: 'New',
      notes: '',
    });
    setModalOpen(true);
  };

  const openEdit = (lead: CrmLead) => {
    setEditing(lead);
    setForm({
      name: lead.name,
      companyName: lead.companyName,
      email: lead.email,
      phone: lead.phone || '',
      source: lead.source,
      estMonthlyBudgetUsd: String(lead.estMonthlyBudgetUsd ?? 0),
      estTraffic: lead.estTraffic !== undefined ? String(lead.estTraffic) : '',
      status: lead.status,
      notes: lead.notes || '',
    });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !canWrite) return;
    setSaving(true);
    try {
      const budget = Math.max(0, Number(form.estMonthlyBudgetUsd) || 0);
      const traffic = form.estTraffic.trim() ? Math.max(0, Number(form.estTraffic) || 0) : undefined;
      if (editing) {
        await updateDocumentFields('crm_leads', editing.id, {
          name: clampStr(form.name, 120),
          companyName: clampStr(form.companyName, 140),
          email: clampStr(form.email, 200),
          phone: form.phone.trim() ? clampStr(form.phone, 40) : undefined,
          source: clampStr(form.source, 80),
          estMonthlyBudgetUsd: budget,
          estTraffic: traffic,
          status: form.status,
          notes: form.notes.trim() ? clampStr(form.notes, 2000) : undefined,
        });
        await writeAuditLog({
          action: 'UPDATE_LEAD',
          entityType: 'crm_leads',
          entityId: editing.id,
          summary: `Updated lead ${form.name} (${form.companyName})`,
        });
        showToast('Lead updated', 'success');
      } else {
        const id = makeId('lead');
        await createDocumentWithId('crm_leads', id, {
          id,
          name: clampStr(form.name, 120),
          companyName: clampStr(form.companyName, 140),
          email: clampStr(form.email, 200),
          phone: form.phone.trim() ? clampStr(form.phone, 40) : undefined,
          source: clampStr(form.source, 80),
          estMonthlyBudgetUsd: budget,
          estTraffic: traffic,
          status: form.status,
          ownerUid: profile.uid,
          notes: form.notes.trim() ? clampStr(form.notes, 2000) : undefined,
          createdAt: serverTimestamp(),
        });
        await writeAuditLog({
          action: 'CREATE_LEAD',
          entityType: 'crm_leads',
          entityId: id,
          summary: `Added lead ${form.name} (${form.companyName})`,
        });
        void notifyActivity({
          eventType: 'project_created',
          category: 'team',
          title: `New lead: ${clampStr(form.companyName || form.name, 90)}`,
          body: `${profile.displayName} added lead ${form.name} (${form.companyName}, est. $${budget.toLocaleString()}/mo via ${form.source}).`,
          linkTab: 'leads',
          actorUid: profile.uid,
          actorName: profile.displayName,
          notifyAgencyLeadership: true,
          amountLabel: `$${budget.toLocaleString()}/mo`,
        });
        showToast('Lead added', 'success');
      }
      setModalOpen(false);
      await loadPage(false);
    } catch (err) {
      showToast('Failed to save lead', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const convertToDeal = async (lead: CrmLead) => {
    if (!profile || !canWrite) return;
    try {
      const companyId = makeId('cmp');
      const dealId = makeId('deal');
      await createDocumentWithId('crm_companies', companyId, {
        id: companyId,
        name: clampStr(lead.companyName, 140),
        ownerUid: profile.uid,
        createdAt: serverTimestamp(),
      });
      await createDocumentWithId('crm_deals', dealId, {
        id: dealId,
        title: clampStr(`${lead.companyName} Growth Retainer`, 160),
        companyId,
        leadId: lead.id,
        valueUsd: Math.max(0, lead.estMonthlyBudgetUsd || 0),
        currency: 'USD',
        stage: 'Qualified' === lead.status ? 'Meeting' : 'New',
        probability: 40,
        expectedCloseDate: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
        ownerUid: profile.uid,
        createdAt: serverTimestamp(),
      });
      await updateDocumentFields('crm_leads', lead.id, { status: 'Converted' });
      await writeAuditLog({
        action: 'CONVERT_LEAD',
        entityType: 'crm_leads',
        entityId: lead.id,
        summary: `Converted lead ${lead.companyName} into deal ${dealId}`,
      });
      void notifyActivity({
        eventType: 'project_created',
        category: 'finance',
        priority: 'important',
        title: `Lead converted: ${clampStr(lead.companyName, 90)}`,
        body: `${profile.displayName} converted ${lead.name} (${lead.companyName}) into an active sales pipeline deal.`,
        linkTab: 'deals',
        actorUid: profile.uid,
        actorName: profile.displayName,
        notifyAgencyLeadership: true,
      });
      showToast('Converted to deal', 'success', `${lead.companyName} added to pipeline.`);
      await loadPage(false);
    } catch (err) {
      showToast('Conversion failed', 'error', err instanceof Error ? err.message : undefined);
    }
  };

  const handleDelete = async (lead: CrmLead) => {
    if (!canWrite) return;
    try {
      await deleteDocumentById('crm_leads', lead.id);
      await writeAuditLog({
        action: 'DELETE_LEAD',
        entityType: 'crm_leads',
        entityId: lead.id,
        summary: `Deleted lead ${lead.name}`,
      });
      showToast('Lead removed', 'success');
      await loadPage(false);
    } catch (err) {
      showToast('Delete failed', 'error', err instanceof Error ? err.message : undefined);
    }
  };

  const filtered = leads.filter((l) => {
    if (statusFilter !== 'All' && l.status !== statusFilter) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      return (
        l.name.toLowerCase().includes(q) ||
        l.companyName.toLowerCase().includes(q) ||
        l.email.toLowerCase().includes(q) ||
        l.source.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const columns: ColumnDef<CrmLead>[] = [
    {
      key: 'name',
      header: 'Lead & Company',
      render: (row) => (
        <div className="min-w-0">
          <p className="font-medium text-slate-900 dark:text-slate-100 truncate">{row.name}</p>
          <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
            {row.companyName} · {row.email}
          </p>
        </div>
      ),
    },
    {
      key: 'source',
      header: 'Source',
      render: (row) => <span className="text-xs text-slate-600 dark:text-slate-300">{row.source}</span>,
    },
    {
      key: 'budget',
      header: 'Est. Monthly Budget',
      align: 'right',
      render: (row) => (
        <span className="font-mono tabular-nums text-xs font-medium text-slate-900 dark:text-slate-100">
          {formatMoney(row.estMonthlyBudgetUsd, 'USD')}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (row) => <StatusBadge status={row.status} />,
    },
    {
      key: 'created',
      header: 'Added',
      render: (row) => <span className="text-xs text-slate-500 font-mono">{formatDate(row.createdAt)}</span>,
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (row) =>
        canWrite ? (
          <div className="flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
            {row.status !== 'Converted' && (
              <button
                type="button"
                onClick={() => void convertToDeal(row)}
                title="Convert to Deal"
                className="p-2 rounded-lg text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/40"
              >
                <ArrowRightCircle className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleDelete(row)}
              title="Delete Lead"
              className="p-2 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        ) : null,
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-200/60 dark:bg-slate-800/70 rounded-lg overflow-x-auto max-w-full">
          {(['All', ...LEAD_STATUSES] as const).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setStatusFilter(s)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${
                statusFilter === s
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {s}
            </button>
          ))}
        </div>

        {canWrite && (
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 min-h-[40px] rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            Add Lead
          </button>
        )}
      </div>

      <DataTable
        columns={columns}
        data={filtered}
        loading={loading}
        hasMore={hasMore}
        loadingMore={loadingMore}
        onLoadMore={() => void loadPage(true, cursor)}
        onRowClick={canWrite ? openEdit : undefined}
        emptyTitle="No leads found"
        emptyDescription="Capture inbound prospects and convert qualified leads directly into pipeline deals."
        emptyActionLabel={canWrite ? 'Add First Lead' : undefined}
        onEmptyAction={canWrite ? openCreate : undefined}
      />

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Edit Lead' : 'New Lead'}
        size="md"
        footer={
          <>
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="lead-form"
              disabled={saving}
              className="px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-60"
            >
              {saving ? 'Saving...' : editing ? 'Save Changes' : 'Create Lead'}
            </button>
          </>
        }
      >
        <form id="lead-form" onSubmit={(e) => void handleSave(e)} className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Contact Name</label>
            <input
              required
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Company Name</label>
            <input
              required
              value={form.companyName}
              onChange={(e) => setForm({ ...form, companyName: e.target.value })}
              className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Email</label>
            <input
              type="email"
              required
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Phone</label>
            <input
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
              className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Source</label>
            <select
              value={form.source}
              onChange={(e) => setForm({ ...form, source: e.target.value })}
              className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              {LEAD_SOURCES.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Status</label>
            <select
              value={form.status}
              onChange={(e) => setForm({ ...form, status: e.target.value as LeadStatus })}
              className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              {LEAD_STATUSES.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Est. Monthly Budget (USD)</label>
            <input
              type="number"
              min="0"
              value={form.estMonthlyBudgetUsd}
              onChange={(e) => setForm({ ...form, estMonthlyBudgetUsd: e.target.value })}
              className="w-full h-10 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Est. Monthly Traffic</label>
            <input
              type="number"
              min="0"
              value={form.estTraffic}
              onChange={(e) => setForm({ ...form, estTraffic: e.target.value })}
              placeholder="Optional"
              className="w-full h-10 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Notes</label>
            <textarea
              rows={3}
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              className="w-full p-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>
        </form>
      </Modal>
    </div>
  );
};
