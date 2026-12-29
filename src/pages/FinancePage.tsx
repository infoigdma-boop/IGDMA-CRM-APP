import React, { useCallback, useEffect, useState } from 'react';
import { CreditCard, Plus, Printer, Trash2 } from 'lucide-react';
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
import { notifyActivity } from '../services/notificationService';
import { submitApprovalRequest } from '../services/approvalService';
import { DataTable, type ColumnDef } from '../components/ui/DataTable';
import { KpiCard } from '../components/ui/KpiCard';
import { Modal } from '../components/ui/Modal';
import { StatusBadge } from '../components/ui/StatusBadge';
import { useToast } from '../components/ui/Toast';
import {
  ALL_CURRENCIES,
  INVOICE_STATUSES,
  isFinanceOrAdminRole,
  isOwnerOrAdminRole,
  PAYMENT_METHODS,
  type CrmClient,
  type CrmExpense,
  type CrmInvoice,
  type CrmPayment,
  type Currency,
  type InvoiceStatus,
  type LineItem,
  type PaymentMethod,
} from '../types/crm';

export const FinancePage: React.FC = () => {
  const { profile } = useAuth();
  const { formatMoney, formatDate } = useTheme();
  const { hasCapability } = useSiteConfig();
  const { showToast } = useToast();

  const [tab, setTab] = useState<'invoices' | 'payments' | 'expenses'>('invoices');
  const [invoices, setInvoices] = useState<CrmInvoice[]>([]);
  const [payments, setPayments] = useState<CrmPayment[]>([]);
  const [expenses, setExpenses] = useState<CrmExpense[]>([]);
  const [clients, setClients] = useState<CrmClient[]>([]);
  const [loading, setLoading] = useState(true);

  const [invoiceModal, setInvoiceModal] = useState(false);
  const [printInvoice, setPrintInvoice] = useState<CrmInvoice | null>(null);
  const [invForm, setInvForm] = useState({
    invoiceNumber: `IGD-${new Date().getFullYear()}-001`,
    clientId: '',
    currency: 'USD' as Currency,
    taxRate: '0',
    status: 'Draft' as InvoiceStatus,
    issueDate: new Date().toISOString().slice(0, 10),
    dueDate: new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10),
  });
  const [lineItems, setLineItems] = useState<LineItem[]>([
    { id: 'li_1', description: 'Monthly Digital Growth Retainer', quantity: 1, unitPrice: 2500, total: 2500 },
  ]);

  const [payModal, setPayModal] = useState(false);
  const [payForm, setPayForm] = useState({
    invoiceId: '',
    amount: '',
    method: 'Stripe' as PaymentMethod,
    reference: '',
    paidAt: new Date().toISOString().slice(0, 10),
  });

  const [expModal, setExpModal] = useState(false);
  const [expForm, setExpForm] = useState({
    category: 'Software & Tools',
    vendor: '',
    amount: '',
    currency: 'USD' as Currency,
    date: new Date().toISOString().slice(0, 10),
    description: '',
  });

  const isOwnerOrAdmin = profile ? isOwnerOrAdminRole(profile.role) : false;
  const canWrite = profile
    ? isFinanceOrAdminRole(profile.role) && hasCapability('manage_invoices', profile.role)
    : false;
  const canExpenses = profile
    ? isFinanceOrAdminRole(profile.role) && hasCapability('record_expenses', profile.role)
    : false;

  const loadData = useCallback(async () => {
    if (!profile) return;
    setLoading(true);
    try {
      if (profile.role === 'Client') {
        if (profile.clientIds.length > 0) {
          const ids = profile.clientIds.slice(0, 10);
          const [iRes, pRes, cRes] = await Promise.all([
            listCollectionPage<CrmInvoice>('crm_invoices', [where('clientId', 'in', ids)], 50),
            listCollectionPage<CrmPayment>('crm_payments', [where('clientId', 'in', ids)], 50),
            listCollectionPage<CrmClient>('crm_clients', [where('id', 'in', ids)], 25),
          ]);
          setInvoices(iRes.items);
          setPayments(pRes.items);
          setClients(cRes.items);
        } else {
          setInvoices([]);
          setPayments([]);
          setClients([]);
        }
        setExpenses([]);
      } else {
        const jobs: Promise<unknown>[] = [
          listCollectionPage<CrmInvoice>('crm_invoices', [], 50).then((r) => setInvoices(r.items)),
          listCollectionPage<CrmPayment>('crm_payments', [], 50).then((r) => setPayments(r.items)),
          listCollectionPage<CrmClient>('crm_clients', [], 50).then((r) => setClients(r.items)),
        ];
        if (isFinanceOrAdminRole(profile.role)) {
          jobs.push(
            listCollectionPage<CrmExpense>('crm_expenses', [], 50).then((r) => setExpenses(r.items))
          );
        }
        await Promise.all(jobs);
      }
    } catch (err) {
      showToast('Could not load finance data', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [profile, showToast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const subtotal = lineItems.reduce((s, li) => s + li.quantity * li.unitPrice, 0);
  const taxRateNum = Math.min(100, Math.max(0, Number(invForm.taxRate) || 0));
  const taxAmount = Math.round(subtotal * (taxRateNum / 100) * 100) / 100;
  const total = Math.round((subtotal + taxAmount) * 100) / 100;

  const updateLine = (idx: number, patch: Partial<LineItem>) => {
    setLineItems((prev) =>
      prev.map((item, i) => {
        if (i !== idx) return item;
        const next = { ...item, ...patch };
        next.total = Math.round((Number(next.quantity) || 0) * (Number(next.unitPrice) || 0) * 100) / 100;
        return next;
      })
    );
  };

  const saveInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite || !invForm.clientId || !profile) return;
    const id = makeId('inv');
    const cleanItems = lineItems.filter((l) => l.description.trim()).slice(0, 100);
    const targetClient = clients.find((c) => c.id === invForm.clientId);

    try {
      if (!isOwnerOrAdmin && (invForm.status === 'Paid' || invForm.status === 'Cancelled')) {
        await submitApprovalRequest({
          type: 'finance_major_change',
          action: 'create',
          entityType: 'crm_invoices',
          entityId: id,
          clientId: invForm.clientId,
          title: `Create ${invForm.status} invoice ${invForm.invoiceNumber}`,
          summary: `${profile.displayName} requested creating invoice ${invForm.invoiceNumber} (${invForm.currency} ${total.toFixed(2)}) directly in ${invForm.status} status.`,
          proposedValues: {
            invoiceNumber: clampStr(invForm.invoiceNumber, 40),
            clientId: invForm.clientId,
            currency: invForm.currency,
            lineItems: cleanItems,
            subtotal,
            taxRate: taxRateNum,
            taxAmount,
            total,
            status: invForm.status,
            issueDate: invForm.issueDate,
            dueDate: invForm.dueDate,
          },
          requester: profile,
          clientName: targetClient?.name,
          dueDate: invForm.dueDate,
        });
        setInvoiceModal(false);
        showToast('Invoice submitted for Owner/Admin approval', 'info');
        return;
      }

      await createDocumentWithId('crm_invoices', id, {
        id,
        invoiceNumber: clampStr(invForm.invoiceNumber, 40),
        clientId: invForm.clientId,
        currency: invForm.currency,
        lineItems: cleanItems,
        subtotal,
        taxRate: taxRateNum,
        taxAmount,
        total,
        status: invForm.status,
        issueDate: invForm.issueDate,
        dueDate: invForm.dueDate,
        createdAt: serverTimestamp(),
      });
      await writeAuditLog({
        action: 'CREATE_INVOICE',
        entityType: 'crm_invoices',
        entityId: id,
        summary: `Created invoice ${invForm.invoiceNumber} (${invForm.currency} ${total})`,
      });
      void notifyActivity({
        eventType: 'invoice_sent',
        category: 'finance',
        title: `Invoice ${invForm.invoiceNumber} (${invForm.status})`,
        body: `Invoice ${invForm.invoiceNumber} for ${formatMoney(total, invForm.currency)} is due ${invForm.dueDate}.`,
        linkTab: 'finance',
        actorUid: profile.uid,
        actorName: profile.displayName,
        notifyAgencyLeadership: true,
        recipientEmails:
          invForm.status !== 'Draft' && targetClient?.primaryEmail
            ? [targetClient.primaryEmail]
            : undefined,
        clientName: targetClient?.name,
        amountLabel: `${invForm.currency} ${total.toFixed(2)}`,
        dueDate: invForm.dueDate,
      });
      setInvoiceModal(false);
      showToast('Invoice created', 'success');
      await loadData();
    } catch (err) {
      showToast('Invoice save failed', 'error', err instanceof Error ? err.message : undefined);
    }
  };

  const savePayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite || !payForm.invoiceId || !profile) return;
    const inv = invoices.find((i) => i.id === payForm.invoiceId);
    if (!inv) return;
    const amt = Math.max(0.01, Number(payForm.amount) || 0);
    const id = makeId('pay');
    const targetClient = clients.find((c) => c.id === inv.clientId);

    try {
      if (!isOwnerOrAdmin && amt >= inv.total) {
        await submitApprovalRequest({
          type: 'finance_major_change',
          action: 'update',
          entityType: 'crm_invoices',
          entityId: inv.id,
          clientId: inv.clientId,
          title: `Mark invoice ${inv.invoiceNumber} as Paid`,
          summary: `${profile.displayName} recorded ${formatMoney(amt, inv.currency)} via ${payForm.method} and requested marking ${inv.invoiceNumber} Paid.`,
          previousValues: { status: inv.status, total: inv.total },
          proposedValues: {
            status: 'Paid',
            _recordPayment: {
              clientId: inv.clientId,
              amount: amt,
              currency: inv.currency,
              method: payForm.method,
              reference: payForm.reference.trim() ? clampStr(payForm.reference, 140) : undefined,
              paidAt: payForm.paidAt,
            },
          },
          requester: profile,
          clientName: targetClient?.name,
          dueDate: payForm.paidAt,
        });
        setPayModal(false);
        showToast('Payment approval requested', 'info', 'Owner/Admin must approve marking an invoice Paid.');
        return;
      }

      await createDocumentWithId('crm_payments', id, {
        id,
        invoiceId: inv.id,
        clientId: inv.clientId,
        amount: amt,
        currency: inv.currency,
        method: payForm.method,
        reference: payForm.reference.trim() ? clampStr(payForm.reference, 140) : undefined,
        paidAt: payForm.paidAt,
        createdAt: serverTimestamp(),
      });
      if (amt >= inv.total) {
        await updateDocumentFields('crm_invoices', inv.id, { status: 'Paid' });
      }
      await writeAuditLog({
        action: 'RECORD_PAYMENT',
        entityType: 'crm_payments',
        entityId: id,
        summary: `Recorded payment of ${inv.currency} ${amt} for ${inv.invoiceNumber}`,
      });
      void notifyActivity({
        eventType: 'payment_recorded',
        category: 'finance',
        title: `Payment received: ${inv.invoiceNumber}`,
        body: `Recorded ${formatMoney(amt, inv.currency)} via ${payForm.method} for invoice ${inv.invoiceNumber}.`,
        linkTab: 'finance',
        actorUid: profile.uid,
        actorName: profile.displayName,
        notifyAgencyLeadership: true,
        recipientEmails: targetClient?.primaryEmail ? [targetClient.primaryEmail] : undefined,
        clientName: targetClient?.name,
        amountLabel: `${inv.currency} ${amt.toFixed(2)}`,
        dueDate: payForm.paidAt,
      });
      setPayModal(false);
      showToast('Payment recorded', 'success');
      await loadData();
    } catch (err) {
      showToast('Payment failed', 'error', err instanceof Error ? err.message : undefined);
    }
  };

  const saveExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canExpenses || !profile) return;
    const id = makeId('exp');
    const amount = Math.max(0.01, Number(expForm.amount) || 0);
    const expensePayload = {
      category: clampStr(expForm.category, 80),
      vendor: clampStr(expForm.vendor, 140),
      amount,
      currency: expForm.currency,
      date: expForm.date,
      description: clampStr(expForm.description || expForm.vendor, 1000),
      recordedBy: profile.uid,
    };

    try {
      if (!isOwnerOrAdmin && amount >= 500) {
        await submitApprovalRequest({
          type: 'finance_major_change',
          action: 'create',
          entityType: 'crm_expenses',
          entityId: id,
          title: `Approve expense: ${expensePayload.vendor} (${formatMoney(amount, expForm.currency)})`,
          summary: `${profile.displayName} submitted a high-value expense (${formatMoney(amount, expForm.currency)} at ${expensePayload.vendor}) for Owner/Admin approval.`,
          proposedValues: expensePayload,
          requester: profile,
          dueDate: expForm.date,
        });
        setExpModal(false);
        showToast('Expense submitted for Owner/Admin approval', 'info', 'Expenses of 500+ require leadership sign-off.');
        return;
      }

      await createDocumentWithId('crm_expenses', id, {
        id,
        ...expensePayload,
        createdAt: serverTimestamp(),
      });
      await writeAuditLog({
        action: 'CREATE_EXPENSE',
        entityType: 'crm_expenses',
        entityId: id,
        summary: `Logged expense ${expForm.vendor} (${expForm.currency} ${expForm.amount})`,
      });
      void notifyActivity({
        eventType: 'payment_recorded',
        category: 'finance',
        title: `Expense logged: ${expensePayload.vendor}`,
        body: `${profile.displayName} recorded ${formatMoney(amount, expForm.currency)} (${expensePayload.category}) to ${expensePayload.vendor}.`,
        linkTab: 'finance',
        actorUid: profile.uid,
        actorName: profile.displayName,
        notifyAgencyLeadership: true,
        amountLabel: `${expForm.currency} ${amount.toFixed(2)}`,
        dueDate: expForm.date,
      });
      setExpModal(false);
      showToast('Expense recorded', 'success');
      await loadData();
    } catch (err) {
      showToast('Expense save failed', 'error', err instanceof Error ? err.message : undefined);
    }
  };

  const clientName = (id: string) => clients.find((c) => c.id === id)?.name || id;
  const totalPaid = payments.reduce((s, p) => s + (Number(p.amount) || 0), 0);
  const totalOutstanding = invoices
    .filter((i) => i.status === 'Sent' || i.status === 'Overdue')
    .reduce((s, i) => s + (Number(i.total) || 0), 0);
  const totalExpenses = expenses.reduce((s, ex) => s + (Number(ex.amount) || 0), 0);

  const invColumns: ColumnDef<CrmInvoice>[] = [
    {
      key: 'num',
      header: 'Invoice #',
      render: (r) => (
        <div>
          <p className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">{r.invoiceNumber}</p>
          <p className="text-xs text-slate-500">{clientName(r.clientId)}</p>
        </div>
      ),
    },
    { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> },
    {
      key: 'total',
      header: 'Total',
      align: 'right',
      render: (r) => <span className="font-mono tabular-nums text-xs font-semibold">{formatMoney(r.total, r.currency)}</span>,
    },
    { key: 'due', header: 'Due Date', render: (r) => <span className="font-mono text-xs text-slate-500">{formatDate(r.dueDate)}</span> },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (r) => (
        <div className="flex items-center justify-end gap-1">
          <button
            type="button"
            onClick={() => setPrintInvoice(r)}
            title="Preview / Print PDF"
            className="p-2 text-slate-500 hover:text-blue-600 rounded-lg"
          >
            <Printer className="w-4 h-4" />
          </button>
          {canWrite && r.status !== 'Paid' && (
            <button
              type="button"
              onClick={() => {
                setPayForm({
                  invoiceId: r.id,
                  amount: String(r.total),
                  method: 'Stripe',
                  reference: '',
                  paidAt: new Date().toISOString().slice(0, 10),
                });
                setPayModal(true);
              }}
              title="Record Payment"
              className="p-2 text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 rounded-lg"
            >
              <CreditCard className="w-4 h-4" />
            </button>
          )}
          {canWrite && (
            <button
              type="button"
              onClick={() => {
                if (!profile) return;
                if (isOwnerOrAdmin) {
                  void deleteDocumentById('crm_invoices', r.id).then(() => loadData());
                } else {
                  void submitApprovalRequest({
                    type: 'delete_request',
                    action: 'delete',
                    entityType: 'crm_invoices',
                    entityId: r.id,
                    clientId: r.clientId,
                    title: `Delete invoice ${r.invoiceNumber}`,
                    summary: `${profile.displayName} requested deletion of invoice ${r.invoiceNumber} (${formatMoney(r.total, r.currency)}).`,
                    previousValues: { invoiceNumber: r.invoiceNumber, total: r.total, status: r.status },
                    requester: profile,
                  }).then(() => showToast('Deletion submitted for Owner/Admin approval', 'info'));
                }
              }}
              className="p-2 text-slate-400 hover:text-rose-600 rounded-lg"
              aria-label="Delete invoice"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
        </div>
      ),
    },
  ];

  const payColumns: ColumnDef<CrmPayment>[] = [
    { key: 'client', header: 'Client', render: (r) => <span className="font-medium text-sm">{clientName(r.clientId)}</span> },
    { key: 'method', header: 'Method', render: (r) => <span className="text-xs">{r.method}</span> },
    { key: 'ref', header: 'Reference', render: (r) => <span className="font-mono text-xs text-slate-500">{r.reference || '—'}</span> },
    {
      key: 'amount',
      header: 'Amount',
      align: 'right',
      render: (r) => <span className="font-mono tabular-nums text-xs font-semibold text-emerald-700 dark:text-emerald-400">{formatMoney(r.amount, r.currency)}</span>,
    },
    { key: 'date', header: 'Paid Date', render: (r) => <span className="font-mono text-xs text-slate-500">{formatDate(r.paidAt)}</span> },
  ];

  const expColumns: ColumnDef<CrmExpense>[] = [
    {
      key: 'vendor',
      header: 'Vendor & Description',
      render: (r) => (
        <div>
          <p className="font-medium text-slate-900 dark:text-slate-100">{r.vendor}</p>
          <p className="text-xs text-slate-500">{r.description}</p>
        </div>
      ),
    },
    { key: 'category', header: 'Category', render: (r) => <span className="text-xs">{r.category}</span> },
    {
      key: 'amount',
      header: 'Amount',
      align: 'right',
      render: (r) => <span className="font-mono tabular-nums text-xs font-semibold">{formatMoney(r.amount, r.currency)}</span>,
    },
    { key: 'date', header: 'Date', render: (r) => <span className="font-mono text-xs text-slate-500">{formatDate(r.date)}</span> },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (r) =>
        canExpenses ? (
          <button
            type="button"
            onClick={() => {
              if (!profile) return;
              if (isOwnerOrAdmin) {
                void deleteDocumentById('crm_expenses', r.id).then(() => loadData());
              } else {
                void submitApprovalRequest({
                  type: 'delete_request',
                  action: 'delete',
                  entityType: 'crm_expenses',
                  entityId: r.id,
                  title: `Delete expense: ${r.vendor}`,
                  summary: `${profile.displayName} requested deletion of expense "${r.vendor}" (${formatMoney(r.amount, r.currency)}).`,
                  previousValues: { vendor: r.vendor, amount: r.amount, date: r.date },
                  requester: profile,
                }).then(() => showToast('Deletion submitted for Owner/Admin approval', 'info'));
              }
            }}
            className="p-2 text-slate-400 hover:text-rose-600"
            aria-label="Delete expense"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        ) : null,
    },
  ];

  return (
    <div className="space-y-4">
      <div className={`grid grid-cols-2 ${canExpenses ? 'lg:grid-cols-3' : 'lg:grid-cols-2'} gap-3`}>
        <KpiCard label="Collected Payments" value={formatMoney(totalPaid, 'USD')} />
        <KpiCard label="Outstanding Invoices" value={formatMoney(totalOutstanding, 'USD')} />
        {canExpenses && <KpiCard label="Operating Expenses" value={formatMoney(totalExpenses, 'USD')} />}
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-200/60 dark:bg-slate-800/70 rounded-lg">
          <button
            type="button"
            onClick={() => setTab('invoices')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md ${tab === 'invoices' ? 'bg-white dark:bg-slate-900 shadow-sm text-slate-900 dark:text-slate-100' : 'text-slate-600 dark:text-slate-400'}`}
          >
            Invoices ({invoices.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('payments')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md ${tab === 'payments' ? 'bg-white dark:bg-slate-900 shadow-sm text-slate-900 dark:text-slate-100' : 'text-slate-600 dark:text-slate-400'}`}
          >
            Payments ({payments.length})
          </button>
          {canExpenses && (
            <button
              type="button"
              onClick={() => setTab('expenses')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md ${tab === 'expenses' ? 'bg-white dark:bg-slate-900 shadow-sm text-slate-900 dark:text-slate-100' : 'text-slate-600 dark:text-slate-400'}`}
            >
              Expenses ({expenses.length})
            </button>
          )}
        </div>

        {(tab === 'expenses' ? canExpenses : canWrite) && (
          <div className="flex items-center gap-2">
            {tab === 'expenses' ? (
              <button
                type="button"
                onClick={() => setExpModal(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg bg-blue-600 text-white text-xs font-medium"
              >
                <Plus className="w-4 h-4" />
                Log Expense
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  const nextNum = String(invoices.length + 1).padStart(3, '0');
                  setInvForm((f) => ({
                    ...f,
                    invoiceNumber: `IGD-${new Date().getFullYear()}-${nextNum}`,
                    clientId: clients[0]?.id || '',
                    currency: clients[0]?.currency || 'USD',
                  }));
                  setInvoiceModal(true);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg bg-blue-600 text-white text-xs font-medium"
              >
                <Plus className="w-4 h-4" />
                New Invoice
              </button>
            )}
          </div>
        )}
      </div>

      {tab === 'invoices' && (
        <DataTable columns={invColumns} data={invoices} loading={loading} emptyTitle="No invoices yet" emptyDescription="Generate multi-currency invoices with dynamic line items and print-ready PDF views." />
      )}
      {tab === 'payments' && (
        <DataTable columns={payColumns} data={payments} loading={loading} emptyTitle="No payments recorded" emptyDescription="Payments recorded against invoices appear here." />
      )}
      {tab === 'expenses' && canExpenses && (
        <DataTable columns={expColumns} data={expenses} loading={loading} emptyTitle="No expenses logged" emptyDescription="Track agency subscriptions, contractors, and ad spend tools." />
      )}

      {/* Invoice Builder Modal */}
      <Modal
        open={invoiceModal}
        onClose={() => setInvoiceModal(false)}
        title="Multi-Currency Invoice Builder"
        size="lg"
        footer={
          <>
            <button type="button" onClick={() => setInvoiceModal(false)} className="px-4 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700">Cancel</button>
            <button type="submit" form="inv-form" className="px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 text-white">Create Invoice</button>
          </>
        }
      >
        <form id="inv-form" onSubmit={(e) => void saveInvoice(e)} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Invoice #</label>
              <input required value={invForm.invoiceNumber} onChange={(e) => setInvForm({ ...invForm, invoiceNumber: e.target.value })} className="w-full h-10 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Client</label>
              <select required value={invForm.clientId} onChange={(e) => setInvForm({ ...invForm, clientId: e.target.value })} className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800">
                <option value="">Select client...</option>
                {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Currency</label>
              <select value={invForm.currency} onChange={(e) => setInvForm({ ...invForm, currency: e.target.value as Currency })} className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800">
                {ALL_CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Issue Date</label>
              <input type="date" required value={invForm.issueDate} onChange={(e) => setInvForm({ ...invForm, issueDate: e.target.value })} className="w-full h-10 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Due Date</label>
              <input type="date" required value={invForm.dueDate} onChange={(e) => setInvForm({ ...invForm, dueDate: e.target.value })} className="w-full h-10 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Status</label>
              <select value={invForm.status} onChange={(e) => setInvForm({ ...invForm, status: e.target.value as InvoiceStatus })} className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800">
                {INVOICE_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
          </div>

          <div className="space-y-2 border-t border-slate-200 dark:border-slate-800 pt-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">Line Items</span>
              <button
                type="button"
                onClick={() =>
                  setLineItems((prev) => [
                    ...prev,
                    { id: makeId('li'), description: '', quantity: 1, unitPrice: 0, total: 0 },
                  ])
                }
                className="text-xs font-medium text-blue-600 hover:underline"
              >
                + Add Line
              </button>
            </div>
            {lineItems.map((li, idx) => (
              <div key={li.id} className="grid grid-cols-12 gap-2 items-center">
                <input
                  required
                  placeholder="Service description"
                  value={li.description}
                  onChange={(e) => updateLine(idx, { description: e.target.value })}
                  className="col-span-6 h-9 px-2.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
                <input
                  type="number"
                  min="1"
                  value={li.quantity}
                  onChange={(e) => updateLine(idx, { quantity: Number(e.target.value) || 0 })}
                  className="col-span-2 h-9 px-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={li.unitPrice}
                  onChange={(e) => updateLine(idx, { unitPrice: Number(e.target.value) || 0 })}
                  className="col-span-3 h-9 px-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
                <button
                  type="button"
                  onClick={() => setLineItems((prev) => prev.length > 1 ? prev.filter((_, i) => i !== idx) : prev)}
                  className="col-span-1 flex justify-center text-slate-400 hover:text-rose-600"
                  aria-label="Remove line"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>

          <div className="border-t border-slate-200 dark:border-slate-800 pt-3 flex flex-col items-end gap-1.5 text-xs">
            <div className="flex items-center gap-4">
              <span className="text-slate-500">Subtotal</span>
              <span className="font-mono tabular-nums w-28 text-right">{formatMoney(subtotal, invForm.currency)}</span>
            </div>
            <div className="flex items-center gap-2">
              <label className="text-slate-500">Tax %</label>
              <input
                type="number"
                min="0"
                max="100"
                step="0.5"
                value={invForm.taxRate}
                onChange={(e) => setInvForm({ ...invForm, taxRate: e.target.value })}
                className="w-16 h-7 px-2 text-right font-mono rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
              <span className="font-mono tabular-nums w-28 text-right">{formatMoney(taxAmount, invForm.currency)}</span>
            </div>
            <div className="flex items-center gap-4 text-sm font-bold text-slate-900 dark:text-slate-100 pt-1">
              <span>Total Due</span>
              <span className="font-mono tabular-nums w-28 text-right">{formatMoney(total, invForm.currency)}</span>
            </div>
          </div>
        </form>
      </Modal>

      {/* Record Payment Modal */}
      <Modal
        open={payModal}
        onClose={() => setPayModal(false)}
        title="Record Payment"
        footer={
          <>
            <button type="button" onClick={() => setPayModal(false)} className="px-4 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700">Cancel</button>
            <button type="submit" form="pay-form" className="px-4 py-2 text-xs font-medium rounded-lg bg-emerald-600 text-white">Save Payment</button>
          </>
        }
      >
        <form id="pay-form" onSubmit={(e) => void savePayment(e)} className="space-y-3.5">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Amount</label>
            <input type="number" step="0.01" min="0.01" required value={payForm.amount} onChange={(e) => setPayForm({ ...payForm, amount: e.target.value })} className="w-full h-10 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800" />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Payment Method</label>
            <select value={payForm.method} onChange={(e) => setPayForm({ ...payForm, method: e.target.value as PaymentMethod })} className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800">
              {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Paid Date</label>
            <input type="date" required value={payForm.paidAt} onChange={(e) => setPayForm({ ...payForm, paidAt: e.target.value })} className="w-full h-10 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800" />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Reference / Txn ID</label>
            <input value={payForm.reference} onChange={(e) => setPayForm({ ...payForm, reference: e.target.value })} className="w-full h-10 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800" />
          </div>
        </form>
      </Modal>

      {/* Expense Modal */}
      <Modal
        open={expModal}
        onClose={() => setExpModal(false)}
        title="Log Operating Expense"
        footer={
          <>
            <button type="button" onClick={() => setExpModal(false)} className="px-4 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700">Cancel</button>
            <button type="submit" form="exp-form" className="px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 text-white">Save Expense</button>
          </>
        }
      >
        <form id="exp-form" onSubmit={(e) => void saveExpense(e)} className="grid grid-cols-2 gap-3.5">
          <div className="col-span-2">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Vendor</label>
            <input required value={expForm.vendor} onChange={(e) => setExpForm({ ...expForm, vendor: e.target.value })} placeholder="Ahrefs / Google Workspace / Contractor" className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800" />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Category</label>
            <input required value={expForm.category} onChange={(e) => setExpForm({ ...expForm, category: e.target.value })} className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800" />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Date</label>
            <input type="date" required value={expForm.date} onChange={(e) => setExpForm({ ...expForm, date: e.target.value })} className="w-full h-10 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800" />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Amount</label>
            <input type="number" step="0.01" min="0.01" required value={expForm.amount} onChange={(e) => setExpForm({ ...expForm, amount: e.target.value })} className="w-full h-10 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800" />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Currency</label>
            <select value={expForm.currency} onChange={(e) => setExpForm({ ...expForm, currency: e.target.value as Currency })} className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800">
              {ALL_CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          <div className="col-span-2">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Description</label>
            <textarea rows={2} value={expForm.description} onChange={(e) => setExpForm({ ...expForm, description: e.target.value })} className="w-full p-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800" />
          </div>
        </form>
      </Modal>

      {/* Printable Invoice Preview Modal */}
      <Modal
        open={Boolean(printInvoice)}
        onClose={() => setPrintInvoice(null)}
        title={`Invoice ${printInvoice?.invoiceNumber || ''}`}
        size="lg"
        footer={
          <>
            <button type="button" onClick={() => setPrintInvoice(null)} className="no-print px-4 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700">Close</button>
            <button
              type="button"
              onClick={() => window.print()}
              className="no-print inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-slate-900 dark:bg-blue-600 text-white"
            >
              <Printer className="w-3.5 h-3.5" />
              Print / Save PDF
            </button>
          </>
        }
      >
        {printInvoice && (
          <div className="print-invoice-surface space-y-6 p-2 text-slate-900 dark:text-slate-100">
            <div className="flex justify-between items-start border-b border-slate-200 dark:border-slate-800 pb-4">
              <div>
                <h3 className="font-display text-lg font-bold">IGDMA Agency</h3>
                <p className="text-xs text-slate-500">International Growth &amp; Digital Marketing Agency</p>
              </div>
              <div className="text-right">
                <p className="font-mono text-sm font-bold">{printInvoice.invoiceNumber}</p>
                <p className="text-xs text-slate-500">Status: {printInvoice.status}</p>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4 text-xs">
              <div>
                <p className="text-slate-500">Billed To</p>
                <p className="font-semibold text-sm mt-0.5">{clientName(printInvoice.clientId)}</p>
              </div>
              <div className="text-right font-mono space-y-0.5">
                <p>Issue: {formatDate(printInvoice.issueDate)}</p>
                <p>Due: {formatDate(printInvoice.dueDate)}</p>
              </div>
            </div>
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-300 dark:border-slate-700 text-slate-500">
                  <th className="py-2 text-left">Description</th>
                  <th className="py-2 text-right">Qty</th>
                  <th className="py-2 text-right">Unit Price</th>
                  <th className="py-2 text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {printInvoice.lineItems.map((li) => (
                  <tr key={li.id}>
                    <td className="py-2.5">{li.description}</td>
                    <td className="py-2.5 text-right font-mono tabular-nums">{li.quantity}</td>
                    <td className="py-2.5 text-right font-mono tabular-nums">{formatMoney(li.unitPrice, printInvoice.currency)}</td>
                    <td className="py-2.5 text-right font-mono tabular-nums font-medium">{formatMoney(li.total, printInvoice.currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="flex flex-col items-end gap-1 text-xs pt-2 border-t border-slate-200 dark:border-slate-800">
              <div className="flex gap-6"><span className="text-slate-500">Subtotal</span><span className="font-mono tabular-nums">{formatMoney(printInvoice.subtotal, printInvoice.currency)}</span></div>
              <div className="flex gap-6"><span className="text-slate-500">Tax ({printInvoice.taxRate}%)</span><span className="font-mono tabular-nums">{formatMoney(printInvoice.taxAmount, printInvoice.currency)}</span></div>
              <div className="flex gap-6 text-sm font-bold pt-1"><span>Total ({printInvoice.currency})</span><span className="font-mono tabular-nums">{formatMoney(printInvoice.total, printInvoice.currency)}</span></div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
