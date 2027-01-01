import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowRight, Building2, FileText, Plus, Trash2, User } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import {
  clampStr,
  createDocumentWithId,
  deleteDocumentById,
  listCollectionPage,
  makeId,
  serverTimestamp,
  stripUndefined,
  updateDocumentFields,
  writeAuditLog,
} from '../services/firestoreService';
import { submitApprovalRequest } from '../services/approvalService';
import { notifyActivity } from '../services/notificationService';
import { useUrlQueryState } from '../utils/urlQuery';
import { DataTable, type ColumnDef } from '../components/ui/DataTable';
import { Modal } from '../components/ui/Modal';
import { StatusBadge } from '../components/ui/StatusBadge';
import { useToast } from '../components/ui/Toast';
import {
  ALL_CURRENCIES,
  DEAL_STAGES,
  isOwnerOrAdminRole,
  isSalesOrManagerRole,
  type CrmCompany,
  type CrmContact,
  type CrmDeal,
  type CrmProposal,
  type Currency,
  type DealStage,
  type LineItem,
  type ProposalStatus,
} from '../types/crm';

export type DealsTab = 'deals' | 'proposals';

interface DealsPageProps {
  searchQuery: string;
  initialTab?: DealsTab;
  onTabChange?: (tab: DealsTab) => void;
}

export const DealsPage: React.FC<DealsPageProps> = ({ searchQuery, initialTab, onTabChange }) => {
  const { profile } = useAuth();
  const { formatMoney, formatDate } = useTheme();
  const { showToast } = useToast();

  const [tab, setTab] = useState<DealsTab>(initialTab || 'deals');
  const [viewMode, setViewMode] = useUrlQueryState('dview', 'board');
  const [stageFilter, setStageFilter] = useUrlQueryState('dstage', 'All');
  const [urlDealId, setUrlDealId] = useUrlQueryState('deal', '');

  useEffect(() => {
    if (initialTab && initialTab !== tab) {
      setTab(initialTab);
    }
  }, [initialTab]); // eslint-disable-line react-hooks/exhaustive-deps

  const selectTab = (next: DealsTab) => {
    setTab(next);
    onTabChange?.(next);
  };

  const [deals, setDeals] = useState<CrmDeal[]>([]);
  const [proposals, setProposals] = useState<CrmProposal[]>([]);
  const [companies, setCompanies] = useState<CrmCompany[]>([]);
  const [contacts, setContacts] = useState<CrmContact[]>([]);
  const [loading, setLoading] = useState(true);

  const [dealModal, setDealModal] = useState(false);
  const [editingDeal, setEditingDeal] = useState<CrmDeal | null>(null);
  const [dealForm, setDealForm] = useState({
    title: '',
    companyId: '',
    contactId: '',
    valueUsd: '3500',
    currency: 'USD' as Currency,
    stage: 'New' as DealStage,
    probability: '30',
    expectedCloseDate: new Date(Date.now() + 21 * 86400000).toISOString().slice(0, 10),
  });

  const [proposalModal, setProposalModal] = useState(false);
  const [propForm, setPropForm] = useState({
    dealId: '',
    title: '',
    version: '1',
    status: 'Draft' as ProposalStatus,
    lineDesc: 'Growth Strategy & Paid Media Management',
    lineQty: '1',
    linePrice: '3500',
  });

  const isOwnerOrAdmin = profile ? isOwnerOrAdminRole(profile.role) : false;
  const canWrite = profile ? isSalesOrManagerRole(profile.role) : false;

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [dRes, pRes, coRes, cnRes] = await Promise.all([
        listCollectionPage<CrmDeal>('crm_deals', [], 80),
        listCollectionPage<CrmProposal>('crm_proposals', [], 50),
        listCollectionPage<CrmCompany>('crm_companies', [], 120).catch(() => ({ items: [] as CrmCompany[] })),
        listCollectionPage<CrmContact>('crm_contacts', [], 120).catch(() => ({ items: [] as CrmContact[] })),
      ]);
      setDeals(dRes.items);
      setProposals(pRes.items);
      setCompanies(coRes.items);
      setContacts(cnRes.items);
    } catch (err) {
      showToast('Failed to load deals', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const companyMap = useMemo(() => {
    const m = new Map<string, CrmCompany>();
    companies.forEach((c) => m.set(c.id, c));
    return m;
  }, [companies]);

  const contactMap = useMemo(() => {
    const m = new Map<string, CrmContact>();
    contacts.forEach((c) => m.set(c.id, c));
    return m;
  }, [contacts]);

  const openCreateDeal = () => {
    setEditingDeal(null);
    setUrlDealId('');
    setDealForm({
      title: '',
      companyId: '',
      contactId: '',
      valueUsd: '3500',
      currency: 'USD',
      stage: 'New',
      probability: '30',
      expectedCloseDate: new Date(Date.now() + 21 * 86400000).toISOString().slice(0, 10),
    });
    setDealModal(true);
  };

  const openEditDeal = useCallback(
    (d: CrmDeal) => {
      setEditingDeal(d);
      setUrlDealId(d.id, { push: true });
      setDealForm({
        title: d.title,
        companyId: d.companyId || '',
        contactId: d.contactId || '',
        valueUsd: String(d.valueUsd),
        currency: d.currency,
        stage: d.stage,
        probability: String(d.probability),
        expectedCloseDate: d.expectedCloseDate,
      });
      setDealModal(true);
    },
    [setUrlDealId],
  );

  // Open deal from ?deal=<id> deep-link if loaded
  useEffect(() => {
    if (!urlDealId || loading || dealModal || deals.length === 0) return;
    const match = deals.find((d) => d.id === urlDealId);
    if (match && canWrite) {
      openEditDeal(match);
    }
  }, [urlDealId, loading, dealModal, deals, canWrite, openEditDeal]);

  const closeDealModal = () => {
    setDealModal(false);
    if (urlDealId) setUrlDealId('');
  };

  const saveDeal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !canWrite) return;
    try {
      const numericValueUsd = Math.max(0, Number(dealForm.valueUsd) || 0);
      const cleanTitle = clampStr(dealForm.title, 160);
      const payload = stripUndefined({
        title: cleanTitle,
        companyId: dealForm.companyId || undefined,
        contactId: dealForm.contactId || undefined,
        valueUsd: numericValueUsd,
        currency: dealForm.currency,
        stage: dealForm.stage,
        probability: Math.min(100, Math.max(0, Number(dealForm.probability) || 0)),
        expectedCloseDate: dealForm.expectedCloseDate,
      });
      if (editingDeal) {
        const valueDiff = Math.abs(numericValueUsd - editingDeal.valueUsd);
        const pctDiff = editingDeal.valueUsd > 0 ? valueDiff / editingDeal.valueUsd : 0;
        const isMajorChange =
          !isOwnerOrAdmin &&
          ((dealForm.stage !== editingDeal.stage && (dealForm.stage === 'Won' || dealForm.stage === 'Lost')) ||
            valueDiff >= 1000 ||
            pctDiff >= 0.2);

        if (isMajorChange) {
          await submitApprovalRequest({
            type: 'deal_major_change',
            action: 'update',
            entityType: 'crm_deals',
            entityId: editingDeal.id,
            title: `Deal update: ${cleanTitle}`,
            summary: `${profile.displayName} proposed major changes on deal "${editingDeal.title}" (stage ${editingDeal.stage} → ${dealForm.stage}, value $${editingDeal.valueUsd.toLocaleString()} → $${numericValueUsd.toLocaleString()}).`,
            previousValues: {
              title: editingDeal.title,
              stage: editingDeal.stage,
              valueUsd: editingDeal.valueUsd,
              probability: editingDeal.probability,
            },
            proposedValues: payload,
            requester: profile,
          });
          showToast(
            'Submitted for Owner/Admin approval',
            'info',
            'Closing a deal (Won/Lost) or major value changes require Owner/Admin sign-off.',
          );
        } else {
          await updateDocumentFields('crm_deals', editingDeal.id, payload);
          await writeAuditLog({
            action: 'UPDATE_DEAL',
            entityType: 'crm_deals',
            entityId: editingDeal.id,
            summary: `Updated deal "${cleanTitle}" to ${dealForm.stage}`,
          });
          showToast('Deal updated', 'success');
        }
      } else {
        const id = makeId('deal');
        await createDocumentWithId('crm_deals', id, {
          id,
          ...payload,
          ownerUid: profile.uid,
          createdAt: serverTimestamp(),
        });
        await writeAuditLog({
          action: 'CREATE_DEAL',
          entityType: 'crm_deals',
          entityId: id,
          summary: `Created deal "${cleanTitle}"`,
        });
        void notifyActivity({
          eventType: 'project_created',
          category: 'finance',
          title: `New deal: ${clampStr(cleanTitle, 90)}`,
          body: `${profile.displayName} opened deal "${cleanTitle}" (${dealForm.currency} ${numericValueUsd.toLocaleString()} · ${dealForm.stage}).`,
          linkTab: 'deals',
          actorUid: profile.uid,
          actorName: profile.displayName,
          notifyAgencyLeadership: true,
          amountLabel: `${dealForm.currency} ${numericValueUsd.toLocaleString()}`,
        });
        showToast('Deal created', 'success');
      }
      closeDealModal();
      await loadData();
    } catch (err) {
      showToast('Save failed', 'error', err instanceof Error ? err.message : undefined);
    }
  };

  const moveStage = async (deal: CrmDeal, stage: DealStage) => {
    if (!canWrite || !profile || deal.stage === stage) return;
    const probMap: Record<DealStage, number> = {
      New: 15,
      Contacted: 30,
      Meeting: 45,
      Proposal: 65,
      Negotiation: 85,
      Won: 100,
      Lost: 0,
    };
    if (!isOwnerOrAdmin && (stage === 'Won' || stage === 'Lost')) {
      await submitApprovalRequest({
        type: 'deal_major_change',
        action: 'update',
        entityType: 'crm_deals',
        entityId: deal.id,
        title: `Close deal as ${stage}: ${deal.title}`,
        summary: `${profile.displayName} requested marking deal "${deal.title}" ($${deal.valueUsd.toLocaleString()}) as ${stage}.`,
        previousValues: { stage: deal.stage, probability: deal.probability },
        proposedValues: { stage, probability: probMap[stage] },
        requester: profile,
      });
      showToast(
        'Submitted for Owner/Admin approval',
        'info',
        `Marking a deal ${stage} requires Owner/Admin approval.`,
      );
      return;
    }
    await updateDocumentFields('crm_deals', deal.id, { stage, probability: probMap[stage] });
    if (stage === 'Won' || stage === 'Lost' || stage === 'Proposal') {
      void notifyActivity({
        eventType: 'project_created',
        category: 'finance',
        priority: stage === 'Won' ? 'important' : 'normal',
        title: `Deal ${stage}: ${clampStr(deal.title, 90)}`,
        body: `${profile.displayName} moved deal "${deal.title}" (${deal.currency} ${deal.valueUsd.toLocaleString()}) to ${stage}.`,
        linkTab: 'deals',
        actorUid: profile.uid,
        actorName: profile.displayName,
        notifyAgencyLeadership: true,
        amountLabel: `${deal.currency} ${deal.valueUsd.toLocaleString()}`,
      });
    }
    showToast(`Moved to ${stage}`, 'success');
    await loadData();
  };

  const saveProposal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite || !propForm.dealId) return;
    const qty = Math.max(1, Number(propForm.lineQty) || 1);
    const price = Math.max(0, Number(propForm.linePrice) || 0);
    const item: LineItem = {
      id: makeId('li'),
      description: clampStr(propForm.lineDesc, 200),
      quantity: qty,
      unitPrice: price,
      total: qty * price,
    };
    const id = makeId('prop');
    try {
      await createDocumentWithId('crm_proposals', id, {
        id,
        dealId: propForm.dealId,
        version: Math.max(1, Number(propForm.version) || 1),
        title: clampStr(propForm.title, 160),
        lineItems: [item],
        totalUsd: item.total,
        status: propForm.status,
        updatedAt: serverTimestamp(),
      });
      await writeAuditLog({
        action: 'CREATE_PROPOSAL',
        entityType: 'crm_proposals',
        entityId: id,
        summary: `Created proposal "${propForm.title}"`,
      });
      if (profile) {
        const linkedDeal = deals.find((d) => d.id === propForm.dealId);
        void notifyActivity({
          eventType: 'invoice_sent',
          category: 'finance',
          priority: 'important',
          title: `Proposal ${propForm.status}: ${clampStr(propForm.title, 85)}`,
          body: `${profile.displayName} created v${Math.max(1, Number(propForm.version) || 1)} proposal "${propForm.title}"${linkedDeal ? ` for deal "${linkedDeal.title}"` : ''} ($${item.total.toLocaleString()}).`,
          linkTab: 'deals',
          actorUid: profile.uid,
          actorName: profile.displayName,
          notifyAgencyLeadership: true,
          projectName: linkedDeal?.title || propForm.title,
          amountLabel: `$${item.total.toLocaleString()}`,
        });
      }
      setProposalModal(false);
      showToast('Proposal created', 'success');
      await loadData();
    } catch (err) {
      showToast('Could not create proposal', 'error', err instanceof Error ? err.message : undefined);
    }
  };

  const filteredDeals = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return deals.filter((d) => {
      if (stageFilter !== 'All' && d.stage !== stageFilter) return false;
      if (!q) return true;
      const compName = (d.companyId ? companyMap.get(d.companyId)?.name : '') || '';
      const personName = (d.contactId ? contactMap.get(d.contactId)?.name : '') || '';
      return (
        d.title.toLowerCase().includes(q) ||
        compName.toLowerCase().includes(q) ||
        personName.toLowerCase().includes(q)
      );
    });
  }, [deals, stageFilter, searchQuery, companyMap, contactMap]);

  const dealColumns: ColumnDef<CrmDeal>[] = [
    {
      key: 'title',
      header: 'Deal & Account',
      render: (r) => {
        const comp = r.companyId ? companyMap.get(r.companyId) : undefined;
        const person = r.contactId ? contactMap.get(r.contactId) : undefined;
        return (
          <div className="min-w-0">
            <p className="font-medium text-slate-900 dark:text-slate-100 truncate">{r.title}</p>
            {(comp || person) && (
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {[comp?.name, person?.name].filter(Boolean).join(' · ')}
              </p>
            )}
          </div>
        );
      },
    },
    {
      key: 'value',
      header: 'Value',
      align: 'right',
      render: (r) => (
        <span className="font-mono tabular-nums text-xs">{formatMoney(r.valueUsd, r.currency)}</span>
      ),
    },
    { key: 'stage', header: 'Stage', render: (r) => <StatusBadge status={r.stage} /> },
    {
      key: 'prob',
      header: 'Prob.',
      align: 'right',
      render: (r) => <span className="font-mono tabular-nums text-xs">{r.probability}%</span>,
    },
    {
      key: 'close',
      header: 'Expected Close',
      render: (r) => (
        <span className="font-mono text-xs text-slate-500">{formatDate(r.expectedCloseDate)}</span>
      ),
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (r) =>
        canWrite ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              if (!profile) return;
              if (isOwnerOrAdmin) {
                void deleteDocumentById('crm_deals', r.id).then(() => loadData());
              } else {
                void submitApprovalRequest({
                  type: 'delete_request',
                  action: 'delete',
                  entityType: 'crm_deals',
                  entityId: r.id,
                  title: `Delete deal: ${r.title}`,
                  summary: `${profile.displayName} requested permanent deletion of deal "${r.title}".`,
                  previousValues: { title: r.title, valueUsd: r.valueUsd, stage: r.stage },
                  requester: profile,
                }).then(() => showToast('Deletion submitted for Owner/Admin approval', 'info'));
              }
            }}
            className="p-2 text-slate-400 hover:text-rose-600"
            aria-label="Delete deal"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        ) : null,
    },
  ];

  const proposalColumns: ColumnDef<CrmProposal>[] = [
    {
      key: 'title',
      header: 'Proposal',
      render: (r) => (
        <div>
          <p className="font-medium text-slate-900 dark:text-slate-100">{r.title}</p>
          <p className="text-xs text-slate-500 font-mono">v{r.version}</p>
        </div>
      ),
    },
    {
      key: 'total',
      header: 'Total (USD)',
      align: 'right',
      render: (r) => (
        <span className="font-mono tabular-nums text-xs">{formatMoney(r.totalUsd, 'USD')}</span>
      ),
    },
    { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> },
    {
      key: 'feedback',
      header: 'Client Feedback',
      render: (r) => <span className="text-xs text-slate-500 truncate">{r.clientFeedback || '—'}</span>,
    },
  ];

  const visibleStages = stageFilter === 'All' ? DEAL_STAGES : DEAL_STAGES.filter((s) => s === stageFilter);

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center gap-1.5 p-1 bg-slate-200/70 dark:bg-slate-800/80 rounded-full">
            <button
              type="button"
              onClick={() => selectTab('deals')}
              className={`px-4 py-2 min-h-[36px] text-xs font-semibold rounded-full whitespace-nowrap transition-colors ${
                tab === 'deals'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-2xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Pipeline ({deals.length})
            </button>
            <button
              type="button"
              onClick={() => selectTab('proposals')}
              className={`px-4 py-2 min-h-[36px] text-xs font-semibold rounded-full whitespace-nowrap transition-colors ${
                tab === 'proposals'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-2xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Proposals ({proposals.length})
            </button>
          </div>

          {tab === 'deals' && (
            <div className="flex items-center gap-1 p-1 bg-slate-200/60 dark:bg-slate-800/70 rounded-full">
              <button
                type="button"
                onClick={() => setViewMode('board')}
                className={`px-3.5 py-1.5 text-xs font-semibold rounded-full transition-colors ${
                  viewMode === 'board'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Board
              </button>
              <button
                type="button"
                onClick={() => setViewMode('table')}
                className={`px-3.5 py-1.5 text-xs font-semibold rounded-full transition-colors ${
                  viewMode === 'table'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Table
              </button>
            </div>
          )}
        </div>

        {canWrite && (
          <div className="flex items-center gap-2">
            {deals.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setPropForm((f) => ({ ...f, dealId: deals[0].id }));
                  setProposalModal(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 text-xs font-medium"
              >
                <FileText className="w-3.5 h-3.5" />
                New Proposal
              </button>
            )}
            <button
              type="button"
              onClick={openCreateDeal}
              className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium"
            >
              <Plus className="w-4 h-4" />
              New Deal
            </button>
          </div>
        )}
      </div>

      {/* Stage Filter Chips (999px Pill Strip) */}
      {tab === 'deals' && (
        <div className="flex items-center gap-1.5 p-1.5 bg-slate-100 dark:bg-slate-800/70 rounded-full overflow-x-auto max-w-full w-fit">
          {(['All', ...DEAL_STAGES] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStageFilter(st)}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-full whitespace-nowrap transition-colors ${
                stageFilter === st
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-2xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {st}
            </button>
          ))}
        </div>
      )}

      {tab === 'deals' ? (
        viewMode === 'board' ? (
          <div className="overflow-x-auto pb-2">
            <div className="flex gap-3 min-w-max">
              {visibleStages.map((stage) => {
                const stageIdx = DEAL_STAGES.indexOf(stage);
                const nextStage =
                  stageIdx >= 0 && stageIdx < DEAL_STAGES.length - 2
                    ? DEAL_STAGES[stageIdx + 1]
                    : null;
                const items = filteredDeals.filter((d) => d.stage === stage);
                const stageTotal = items.reduce((s, d) => s + (Number(d.valueUsd) || 0), 0);
                return (
                  <div
                    key={stage}
                    className="w-[270px] bg-slate-100/80 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 rounded-xl p-3 flex flex-col gap-2.5"
                  >
                    <div className="flex items-center justify-between px-1">
                      <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                        {stage} <span className="text-slate-400 font-normal">({items.length})</span>
                      </span>
                      <span className="text-[11px] font-mono tabular-nums text-slate-500">
                        {formatMoney(stageTotal, 'USD')}
                      </span>
                    </div>
                    <div className="space-y-2 min-h-[80px]">
                      {items.map((deal) => {
                        const comp = deal.companyId ? companyMap.get(deal.companyId) : undefined;
                        const person = deal.contactId ? contactMap.get(deal.contactId) : undefined;
                        return (
                          <div
                            key={deal.id}
                            onClick={() => canWrite && openEditDeal(deal)}
                            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3 space-y-2 cursor-pointer hover:border-blue-400 dark:hover:border-blue-600 transition-colors"
                          >
                            <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                              {deal.title}
                            </p>
                            {(comp || person) && (
                              <p className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5 truncate">
                                {comp && (
                                  <span className="inline-flex items-center gap-1 truncate">
                                    <Building2 className="w-3 h-3 shrink-0" />
                                    {comp.name}
                                  </span>
                                )}
                                {comp && person && <span>·</span>}
                                {person && (
                                  <span className="inline-flex items-center gap-1 truncate">
                                    <User className="w-3 h-3 shrink-0" />
                                    {person.name}
                                  </span>
                                )}
                              </p>
                            )}
                            <div className="flex items-center justify-between text-[11px]">
                              <span className="font-mono tabular-nums font-semibold text-slate-800 dark:text-slate-200">
                                {formatMoney(deal.valueUsd, deal.currency)}
                              </span>
                              <span className="font-mono tabular-nums text-slate-500">
                                {deal.probability}%
                              </span>
                            </div>
                            {canWrite && (
                              <div
                                className="flex items-center gap-1.5 pt-1"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <select
                                  value={deal.stage}
                                  onChange={(e) => void moveStage(deal, e.target.value as DealStage)}
                                  aria-label="Move stage"
                                  className="flex-1 h-7 px-2 text-[11px] rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
                                >
                                  {DEAL_STAGES.map((st) => (
                                    <option key={st} value={st}>
                                      {st}
                                    </option>
                                  ))}
                                </select>
                                {nextStage && (
                                  <button
                                    type="button"
                                    title={`Advance to ${nextStage}`}
                                    onClick={() => void moveStage(deal, nextStage)}
                                    className="h-7 w-7 rounded border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-500 hover:text-blue-600 hover:border-blue-400"
                                  >
                                    <ArrowRight className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                      {items.length === 0 && (
                        <p className="text-[11px] text-slate-400 text-center py-6">No deals</p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <DataTable
            columns={dealColumns}
            data={filteredDeals}
            loading={loading}
            onRowClick={canWrite ? openEditDeal : undefined}
            emptyTitle="No deals in pipeline"
            emptyDescription="Create your first sales opportunity to track weighted pipeline value."
            emptyActionLabel={canWrite ? 'New Deal' : undefined}
            onEmptyAction={canWrite ? openCreateDeal : undefined}
          />
        )
      ) : (
        <DataTable
          columns={proposalColumns}
          data={proposals}
          loading={loading}
          emptyTitle="No proposals yet"
          emptyDescription="Create a versioned proposal linked to an active pipeline deal."
        />
      )}

      <Modal
        open={dealModal}
        onClose={closeDealModal}
        title={editingDeal ? 'Edit Deal' : 'New Deal'}
        footer={
          <>
            <button
              type="button"
              onClick={closeDealModal}
              className="px-4 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="deal-form"
              className="px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 text-white"
            >
              Save Deal
            </button>
          </>
        }
      >
        <form id="deal-form" onSubmit={(e) => void saveDeal(e)} className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Deal Title
            </label>
            <input
              required
              value={dealForm.title}
              onChange={(e) => setDealForm({ ...dealForm, title: e.target.value })}
              className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Company Profile
            </label>
            <select
              value={dealForm.companyId}
              onChange={(e) => setDealForm({ ...dealForm, companyId: e.target.value })}
              className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              <option value="">None linked</option>
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Person Contact
            </label>
            <select
              value={dealForm.contactId}
              onChange={(e) => setDealForm({ ...dealForm, contactId: e.target.value })}
              className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              <option value="">None linked</option>
              {contacts.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Value
            </label>
            <input
              type="number"
              min="0"
              required
              value={dealForm.valueUsd}
              onChange={(e) => setDealForm({ ...dealForm, valueUsd: e.target.value })}
              className="w-full h-10 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Currency
            </label>
            <select
              value={dealForm.currency}
              onChange={(e) => setDealForm({ ...dealForm, currency: e.target.value as Currency })}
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
              Stage
            </label>
            <select
              value={dealForm.stage}
              onChange={(e) => setDealForm({ ...dealForm, stage: e.target.value as DealStage })}
              className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              {DEAL_STAGES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Probability (%)
            </label>
            <input
              type="number"
              min="0"
              max="100"
              value={dealForm.probability}
              onChange={(e) => setDealForm({ ...dealForm, probability: e.target.value })}
              className="w-full h-10 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Expected Close Date
            </label>
            <input
              type="date"
              required
              value={dealForm.expectedCloseDate}
              onChange={(e) => setDealForm({ ...dealForm, expectedCloseDate: e.target.value })}
              className="w-full h-10 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>
        </form>
      </Modal>

      <Modal
        open={proposalModal}
        onClose={() => setProposalModal(false)}
        title="New Proposal"
        footer={
          <>
            <button
              type="button"
              onClick={() => setProposalModal(false)}
              className="px-4 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="prop-form"
              className="px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 text-white"
            >
              Create Proposal
            </button>
          </>
        }
      >
        <form id="prop-form" onSubmit={(e) => void saveProposal(e)} className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Linked Deal
            </label>
            <select
              value={propForm.dealId}
              onChange={(e) => setPropForm({ ...propForm, dealId: e.target.value })}
              className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              {deals.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.title}
                </option>
              ))}
            </select>
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Proposal Title
            </label>
            <input
              required
              value={propForm.title}
              onChange={(e) => setPropForm({ ...propForm, title: e.target.value })}
              placeholder="Q1 Full-Funnel Growth Proposal"
              className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Primary Line Item
            </label>
            <input
              required
              value={propForm.lineDesc}
              onChange={(e) => setPropForm({ ...propForm, lineDesc: e.target.value })}
              className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Qty
            </label>
            <input
              type="number"
              min="1"
              value={propForm.lineQty}
              onChange={(e) => setPropForm({ ...propForm, lineQty: e.target.value })}
              className="w-full h-10 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Unit Price (USD)
            </label>
            <input
              type="number"
              min="0"
              value={propForm.linePrice}
              onChange={(e) => setPropForm({ ...propForm, linePrice: e.target.value })}
              className="w-full h-10 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>
        </form>
      </Modal>
    </div>
  );
};
