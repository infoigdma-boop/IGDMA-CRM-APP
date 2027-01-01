import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  CreditCard,
  ExternalLink,
  Plus,
  Printer,
  Settings2,
  ShieldAlert,
  Trash2,
  Wallet,
  XCircle,
} from 'lucide-react';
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
import {
  getEnabledAgencyMethods,
  isMethodConfigured,
  loadPaymentConfig,
} from '../services/paymentConfigService';
import { PaymentMethodsRulesCard } from '../components/finance/PaymentMethodsRulesCard';
import { PaymentSettingsPanel } from '../components/finance/PaymentSettingsPanel';
import { DataTable, type ColumnDef } from '../components/ui/DataTable';
import { KpiCard } from '../components/ui/KpiCard';
import { Modal } from '../components/ui/Modal';
import { StatusBadge } from '../components/ui/StatusBadge';
import { useToast } from '../components/ui/Toast';
import { triggerNativePrint } from '../utils/androidBridge';
import { getEffectiveClientIds } from '../utils/clientScope';
import { useUrlQueryState } from '../utils/urlQuery';
import {
  ALL_CURRENCIES,
  DEFAULT_PAYMENT_CONFIG,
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
  type PaymentConfig,
  type PaymentMethod,
} from '../types/crm';

export type FinanceTab = 'invoices' | 'payments' | 'methods' | 'expenses';

interface FinancePageProps {
  initialTab?: FinanceTab;
  onTabChange?: (tab: FinanceTab) => void;
}

export const FinancePage: React.FC<FinancePageProps> = ({ initialTab, onTabChange }) => {
  const { profile } = useAuth();
  const { formatMoney, formatDate } = useTheme();
  const { hasCapability } = useSiteConfig();
  const { showToast } = useToast();

  const [tab, setTab] = useState<FinanceTab>(initialTab || 'invoices');
  const [invoiceStatusFilter, setInvoiceStatusFilter] = useUrlQueryState<'All' | InvoiceStatus>('fstatus', 'All');
  const [editingRules, setEditingRules] = useState(false);

  useEffect(() => {
    if (initialTab && initialTab !== tab) {
      setTab(initialTab);
      setEditingRules(false);
    }
  }, [initialTab]); // eslint-disable-line react-hooks/exhaustive-deps

  const selectTab = (next: FinanceTab) => {
    setTab(next);
    setEditingRules(false);
    onTabChange?.(next);
  };

  const [invoices, setInvoices] = useState<CrmInvoice[]>([]);
  const [payments, setPayments] = useState<CrmPayment[]>([]);
  const [expenses, setExpenses] = useState<CrmExpense[]>([]);
  const [clients, setClients] = useState<CrmClient[]>([]);
  const [paymentConfig, setPaymentConfig] = useState<PaymentConfig>(DEFAULT_PAYMENT_CONFIG);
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
    dueDate: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
  });
  const [lineItems, setLineItems] = useState<LineItem[]>([
    { id: 'li_1', description: 'Monthly Digital Growth Retainer', quantity: 1, unitPrice: 2500, total: 2500 },
  ]);

  // Staff direct payment modal
  const [payModal, setPayModal] = useState(false);
  const [payForm, setPayForm] = useState({
    invoiceId: '',
    amount: '',
    method: 'Payoneer' as PaymentMethod,
    reference: '',
    paidAt: new Date().toISOString().slice(0, 10),
  });

  // Client "Pay Now / Submit Payment Proof" modal
  const [clientPayModal, setClientPayModal] = useState(false);
  const [clientPaySubmitting, setClientPaySubmitting] = useState(false);
  const [clientPayForm, setClientPayForm] = useState({
    invoiceId: '',
    method: 'Payoneer' as PaymentMethod,
    amount: '',
    reference: '',
    payerEmail: '',
    receiptUrl: '',
    proofNote: '',
    paidAt: new Date().toISOString().slice(0, 10),
  });

  // Reject proof modal
  const [rejectTarget, setRejectTarget] = useState<CrmPayment | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [verifyingId, setVerifyingId] = useState<string | null>(null);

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
  const isClient = profile?.role === 'Client';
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
      const cfgPromise = loadPaymentConfig().then((cfg) => setPaymentConfig(cfg));

      if (profile.role === 'Client') {
        const clientScope = getEffectiveClientIds(profile);
        const [iRes, pRes, cRes] = await Promise.all([
          listCollectionPage<CrmInvoice>('crm_invoices', [where('clientId', 'in', clientScope)], 50),
          listCollectionPage<CrmPayment>('crm_payments', [where('clientId', 'in', clientScope)], 50),
          listCollectionPage<CrmClient>('crm_clients', [where('id', 'in', clientScope)], 25),
          cfgPromise,
        ]);
        setInvoices(iRes.items);
        setPayments(
          [...pRes.items].sort(
            (a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0),
          ),
        );
        setClients(cRes.items);
        setExpenses([]);
      } else {
        const jobs: Promise<unknown>[] = [
          cfgPromise,
          listCollectionPage<CrmInvoice>('crm_invoices', [], 80).then((r) => setInvoices(r.items)),
          listCollectionPage<CrmPayment>('crm_payments', [], 80).then((r) =>
            setPayments(
              [...r.items].sort(
                (a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0),
              ),
            ),
          ),
          listCollectionPage<CrmClient>('crm_clients', [], 80).then((r) => setClients(r.items)),
        ];
        if (isFinanceOrAdminRole(profile.role)) {
          jobs.push(
            listCollectionPage<CrmExpense>('crm_expenses', [], 50).then((r) => setExpenses(r.items)),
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
      }),
    );
  };

  const verifiedPaidByInvoice = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of payments) {
      const st = p.status ?? 'Verified';
      if (st === 'Verified') {
        map.set(p.invoiceId, (map.get(p.invoiceId) || 0) + (Number(p.amount) || 0));
      }
    }
    return map;
  }, [payments]);

  const unpaidInvoices = useMemo(
    () => invoices.filter((i) => i.status === 'Sent' || i.status === 'Overdue'),
    [invoices],
  );

  const filteredInvoices = useMemo(
    () => (invoiceStatusFilter === 'All' ? invoices : invoices.filter((i) => i.status === invoiceStatusFilter)),
    [invoices, invoiceStatusFilter],
  );

  const pendingVerificationPayments = useMemo(
    () => payments.filter((p) => (p.status ?? 'Verified') === 'Pending Verification'),
    [payments],
  );

  const enabledMethods = useMemo(
    () => getEnabledAgencyMethods(paymentConfig),
    [paymentConfig],
  );

  const openClientPayModal = (invoice?: CrmInvoice, preferredMethod?: PaymentMethod) => {
    const targetInv = invoice ?? unpaidInvoices[0];
    if (!targetInv) {
      showToast('No unpaid invoices available', 'info', 'Your invoices are either paid or still in Draft.');
      return;
    }
    const alreadyPaid = verifiedPaidByInvoice.get(targetInv.id) || 0;
    const remaining = Math.max(0.01, Math.round((targetInv.total - alreadyPaid) * 100) / 100);
    setClientPayForm({
      invoiceId: targetInv.id,
      method: preferredMethod ?? enabledMethods[0] ?? 'Payoneer',
      amount: String(remaining),
      reference: '',
      payerEmail: profile?.email || '',
      receiptUrl: '',
      proofNote: '',
      paidAt: new Date().toISOString().slice(0, 10),
    });
    setClientPayModal(true);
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
        body: `Invoice ${invForm.invoiceNumber} for ${formatMoney(total, invForm.currency)} is due ${invForm.dueDate}. Accepted methods: ${enabledMethods.join(', ')}.`,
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
        ...(payForm.reference.trim() ? { reference: clampStr(payForm.reference, 140) } : {}),
        paidAt: payForm.paidAt,
        status: 'Verified',
        submittedByUid: profile.uid,
        submittedByName: clampStr(profile.displayName || profile.email, 120),
        verifiedByUid: profile.uid,
        verifiedByName: clampStr(profile.displayName || profile.email, 120),
        updatedAt: serverTimestamp(),
        createdAt: serverTimestamp(),
      });
      const existingVerified = verifiedPaidByInvoice.get(inv.id) || 0;
      if (existingVerified + amt + 0.01 >= inv.total) {
        await updateDocumentFields('crm_invoices', inv.id, { status: 'Paid' });
      }
      await writeAuditLog({
        action: 'RECORD_PAYMENT',
        entityType: 'crm_payments',
        entityId: id,
        summary: `Recorded payment of ${inv.currency} ${amt} via ${payForm.method} for ${inv.invoiceNumber}`,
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

  const handleSubmitClientProof = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !clientPayForm.invoiceId) return;
    const inv = invoices.find((i) => i.id === clientPayForm.invoiceId);
    if (!inv) return;

    const amt = Math.round((Number(clientPayForm.amount) || 0) * 100) / 100;
    if (amt <= 0) {
      showToast('Enter a valid payment amount', 'error');
      return;
    }
    const alreadyPaid = verifiedPaidByInvoice.get(inv.id) || 0;
    const remaining = Math.max(0, inv.total - alreadyPaid);
    if (
      paymentConfig.rules.minimumPaymentUsd > 0 &&
      amt < paymentConfig.rules.minimumPaymentUsd &&
      remaining >= paymentConfig.rules.minimumPaymentUsd
    ) {
      showToast(
        `Minimum payment is $${paymentConfig.rules.minimumPaymentUsd}`,
        'error',
        'Please pay at least the minimum rule amount or the full remaining balance.',
      );
      return;
    }
    if (!clientPayForm.reference.trim()) {
      showToast('Transaction / Reference ID is required', 'error');
      return;
    }

    setClientPaySubmitting(true);
    const id = makeId('pay');
    const targetClient = clients.find((c) => c.id === inv.clientId);

    try {
      await createDocumentWithId('crm_payments', id, {
        id,
        invoiceId: inv.id,
        clientId: inv.clientId,
        amount: amt,
        currency: inv.currency,
        method: clientPayForm.method,
        reference: clampStr(clientPayForm.reference.trim(), 140),
        paidAt: clientPayForm.paidAt,
        status: 'Pending Verification',
        submittedByUid: profile.uid,
        submittedByName: clampStr(profile.displayName || profile.email, 120),
        ...(clientPayForm.payerEmail.trim()
          ? { payerEmail: clampStr(clientPayForm.payerEmail.trim(), 200) }
          : {}),
        ...(clientPayForm.receiptUrl.trim()
          ? { receiptUrl: clampStr(clientPayForm.receiptUrl.trim(), 1000) }
          : {}),
        ...(clientPayForm.proofNote.trim()
          ? { proofNote: clampStr(clientPayForm.proofNote.trim(), 600) }
          : {}),
        updatedAt: serverTimestamp(),
        createdAt: serverTimestamp(),
      });

      await writeAuditLog({
        action: 'SUBMIT_PAYMENT_PROOF',
        entityType: 'crm_payments',
        entityId: id,
        summary: `${profile.displayName} submitted ${inv.currency} ${amt} payment proof (${clientPayForm.method}, ref: ${clientPayForm.reference.trim()}) for ${inv.invoiceNumber}.`,
      });

      void notifyActivity({
        eventType: 'payment_recorded',
        category: 'finance',
        priority: 'important',
        title: `Payment proof submitted: ${inv.invoiceNumber}`,
        body: `${profile.displayName} submitted ${formatMoney(amt, inv.currency)} via ${clientPayForm.method} (Ref: ${clientPayForm.reference.trim()}) for invoice ${inv.invoiceNumber} — ready for Finance verification.`,
        linkTab: 'finance',
        actorUid: profile.uid,
        actorName: profile.displayName,
        notifyAgencyLeadership: true,
        clientName: targetClient?.name,
        amountLabel: `${inv.currency} ${amt.toFixed(2)}`,
        dueDate: clientPayForm.paidAt,
      });

      setClientPayModal(false);
      selectTab('payments');
      showToast(
        'Payment proof submitted',
        'success',
        'Owner/Admin/Finance have been notified to verify and mark your invoice Paid.',
      );
      await loadData();
    } catch (err) {
      showToast('Could not submit payment proof', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setClientPaySubmitting(false);
    }
  };

  const handleVerifyPayment = async (p: CrmPayment) => {
    if (!canWrite || !profile) return;
    setVerifyingId(p.id);
    const inv = invoices.find((i) => i.id === p.invoiceId);
    const targetClient = clients.find((c) => c.id === p.clientId);

    try {
      await updateDocumentFields('crm_payments', p.id, {
        status: 'Verified',
        verifiedByUid: profile.uid,
        verifiedByName: clampStr(profile.displayName || profile.email, 120),
        updatedAt: serverTimestamp(),
      });

      const currentVerifiedTotal = verifiedPaidByInvoice.get(p.invoiceId) || 0;
      const newVerifiedTotal = currentVerifiedTotal + (Number(p.amount) || 0);
      if (inv && newVerifiedTotal + 0.01 >= inv.total && inv.status !== 'Paid') {
        await updateDocumentFields('crm_invoices', inv.id, { status: 'Paid' });
      }

      await writeAuditLog({
        action: 'VERIFY_PAYMENT',
        entityType: 'crm_payments',
        entityId: p.id,
        summary: `Verified ${p.currency} ${p.amount} payment (${p.method}) for invoice ${inv?.invoiceNumber || p.invoiceId}.`,
      });

      void notifyActivity({
        eventType: 'payment_recorded',
        category: 'finance',
        priority: 'important',
        title: `Payment verified: ${inv?.invoiceNumber || p.invoiceId}`,
        body: `Your payment of ${formatMoney(p.amount, p.currency)} via ${p.method} (Ref: ${p.reference || '—'}) has been verified by ${profile.displayName}.`,
        linkTab: 'finance',
        actorUid: profile.uid,
        actorName: profile.displayName,
        recipientUids: p.submittedByUid ? [p.submittedByUid] : undefined,
        recipientEmails:
          targetClient?.primaryEmail || p.payerEmail
            ? Array.from(new Set([targetClient?.primaryEmail, p.payerEmail].filter(Boolean) as string[]))
            : undefined,
        notifyAgencyLeadership: true,
        clientName: targetClient?.name,
        amountLabel: `${p.currency} ${Number(p.amount).toFixed(2)}`,
        dueDate: p.paidAt,
      });

      showToast('Payment verified & receipt sent', 'success');
      await loadData();
    } catch (err) {
      showToast('Verification failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setVerifyingId(null);
    }
  };

  const handleRejectPayment = async () => {
    if (!canWrite || !profile || !rejectTarget) return;
    setVerifyingId(rejectTarget.id);
    const inv = invoices.find((i) => i.id === rejectTarget.invoiceId);
    const targetClient = clients.find((c) => c.id === rejectTarget.clientId);
    const note = clampStr(rejectReason.trim() || 'Could not confirm transaction reference.', 500);

    try {
      await updateDocumentFields('crm_payments', rejectTarget.id, {
        status: 'Rejected',
        verifiedByUid: profile.uid,
        verifiedByName: clampStr(profile.displayName || profile.email, 120),
        rejectionNote: note,
        updatedAt: serverTimestamp(),
      });

      await writeAuditLog({
        action: 'REJECT_PAYMENT',
        entityType: 'crm_payments',
        entityId: rejectTarget.id,
        summary: `Rejected payment proof (${rejectTarget.method}, ${rejectTarget.currency} ${rejectTarget.amount}): ${note}`,
      });

      void notifyActivity({
        eventType: 'payment_recorded',
        category: 'finance',
        priority: 'urgent',
        title: `Payment proof needs attention: ${inv?.invoiceNumber || rejectTarget.invoiceId}`,
        body: `${profile.displayName} could not verify your ${formatMoney(rejectTarget.amount, rejectTarget.currency)} ${rejectTarget.method} proof: ${note}`,
        linkTab: 'finance',
        actorUid: profile.uid,
        actorName: profile.displayName,
        recipientUids: rejectTarget.submittedByUid ? [rejectTarget.submittedByUid] : undefined,
        recipientEmails:
          targetClient?.primaryEmail || rejectTarget.payerEmail
            ? Array.from(new Set([targetClient?.primaryEmail, rejectTarget.payerEmail].filter(Boolean) as string[]))
            : undefined,
        clientName: targetClient?.name,
        amountLabel: `${rejectTarget.currency} ${Number(rejectTarget.amount).toFixed(2)}`,
      });

      setRejectTarget(null);
      setRejectReason('');
      showToast('Payment marked Rejected', 'info');
      await loadData();
    } catch (err) {
      showToast('Could not reject payment', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setVerifyingId(null);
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
  const clientEmail = (id: string) => clients.find((c) => c.id === id)?.primaryEmail || '';
  const clientLabel = (id: string) => {
    const c = clients.find((x) => x.id === id);
    if (!c) return id;
    return c.primaryEmail ? `${c.name} (${c.primaryEmail})` : c.name;
  };
  const invoiceNumberFor = (id: string) => invoices.find((i) => i.id === id)?.invoiceNumber || id;

  const totalPaid = payments
    .filter((p) => (p.status ?? 'Verified') === 'Verified')
    .reduce((s, p) => s + (Number(p.amount) || 0), 0);
  const totalOutstanding = unpaidInvoices.reduce((s, i) => s + (Number(i.total) || 0), 0);
  const totalExpenses = expenses.reduce((s, ex) => s + (Number(ex.amount) || 0), 0);

  const selectedClientPayInvoice = invoices.find((i) => i.id === clientPayForm.invoiceId);

  const invColumns: ColumnDef<CrmInvoice>[] = [
    {
      key: 'num',
      header: 'Invoice #',
      render: (r) => (
        <div>
          <p className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">{r.invoiceNumber}</p>
          <p className="text-xs text-slate-500">{clientLabel(r.clientId)}</p>
        </div>
      ),
    },
    { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> },
    {
      key: 'total',
      header: 'Total',
      align: 'right',
      render: (r) => {
        const verified = verifiedPaidByInvoice.get(r.id) || 0;
        return (
          <div>
            <span className="font-mono tabular-nums text-xs font-semibold">{formatMoney(r.total, r.currency)}</span>
            {verified > 0 && r.status !== 'Paid' && (
              <p className="text-[10px] text-emerald-600 dark:text-emerald-400 font-mono">
                Paid: {formatMoney(verified, r.currency)}
              </p>
            )}
          </div>
        );
      },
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
          {isClient && (r.status === 'Sent' || r.status === 'Overdue') && (
            <button
              type="button"
              onClick={() => openClientPayModal(r)}
              className="inline-flex items-center gap-1 px-2.5 h-8 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold whitespace-nowrap"
            >
              <Wallet className="w-3.5 h-3.5" />
              Pay Now
            </button>
          )}
          {canWrite && r.status !== 'Paid' && r.status !== 'Cancelled' && (
            <button
              type="button"
              onClick={() => {
                setPayForm({
                  invoiceId: r.id,
                  amount: String(Math.max(0.01, r.total - (verifiedPaidByInvoice.get(r.id) || 0))),
                  method: enabledMethods[0] ?? 'Payoneer',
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
    {
      key: 'client',
      header: 'Client & Invoice',
      render: (r) => (
        <div>
          <p className="font-medium text-xs text-slate-900 dark:text-slate-100">{clientLabel(r.clientId)}</p>
          <p className="font-mono text-[11px] text-slate-500">{invoiceNumberFor(r.invoiceId)}</p>
        </div>
      ),
    },
    {
      key: 'method',
      header: 'Method & Ref',
      render: (r) => (
        <div>
          <p className="text-xs font-medium text-slate-800 dark:text-slate-200">{r.method}</p>
          <p className="font-mono text-[11px] text-slate-500 truncate max-w-[180px]">
            {r.reference || '—'}
          </p>
          {r.receiptUrl && r.receiptUrl.startsWith('https://') && (
            <a
              href={r.receiptUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[10px] text-accent hover:underline"
            >
              <ExternalLink className="w-3 h-3" />
              Receipt Link
            </a>
          )}
          {r.rejectionNote && r.status === 'Rejected' && (
            <p className="text-[10px] text-rose-600 dark:text-rose-400 mt-0.5">
              Note: {r.rejectionNote}
            </p>
          )}
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Verification',
      render: (r) => {
        const st = r.status ?? 'Verified';
        return (
          <div>
            <StatusBadge status={st} />
            {r.verifiedByName && st !== 'Pending Verification' && (
              <p className="text-[10px] text-slate-400 mt-0.5">by {r.verifiedByName}</p>
            )}
          </div>
        );
      },
    },
    {
      key: 'amount',
      header: 'Amount',
      align: 'right',
      render: (r) => (
        <span className="font-mono tabular-nums text-xs font-semibold text-emerald-700 dark:text-emerald-400">
          {formatMoney(r.amount, r.currency)}
        </span>
      ),
    },
    { key: 'date', header: 'Paid Date', render: (r) => <span className="font-mono text-xs text-slate-500">{formatDate(r.paidAt)}</span> },
    ...(canWrite
      ? [
          {
            key: 'verify_actions',
            header: '',
            align: 'right' as const,
            render: (r: CrmPayment) =>
              (r.status ?? 'Verified') === 'Pending Verification' ? (
                <div className="flex items-center justify-end gap-1.5">
                  <button
                    type="button"
                    disabled={verifyingId === r.id}
                    onClick={() => void handleVerifyPayment(r)}
                    className="inline-flex items-center gap-1 px-2.5 h-7 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold disabled:opacity-50"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Verify
                  </button>
                  <button
                    type="button"
                    disabled={verifyingId === r.id}
                    onClick={() => {
                      setRejectTarget(r);
                      setRejectReason('');
                    }}
                    className="inline-flex items-center gap-1 px-2.5 h-7 rounded-lg border border-rose-300 dark:border-rose-800 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 text-[11px] font-medium disabled:opacity-50"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    Reject
                  </button>
                </div>
              ) : null,
          },
        ]
      : []),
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

  const renderSelectedMethodDetails = (method: PaymentMethod) => {
    if (method === 'Payoneer') {
      const configured = isMethodConfigured(paymentConfig, 'Payoneer');
      return (
        <div className="rounded-lg border border-orange-200 dark:border-orange-900/60 bg-orange-50/50 dark:bg-orange-950/20 p-3 space-y-1.5 text-xs">
          <p className="font-semibold text-slate-900 dark:text-slate-100">
            Payoneer Transfer Details
          </p>
          {configured ? (
            <>
              {paymentConfig.payoneer.accountEmail && (
                <p><span className="text-slate-500">Payoneer Email:</span> <span className="font-mono">{paymentConfig.payoneer.accountEmail}</span></p>
              )}
              {paymentConfig.payoneer.accountHolderName && (
                <p><span className="text-slate-500">Beneficiary:</span> {paymentConfig.payoneer.accountHolderName}</p>
              )}
              {paymentConfig.payoneer.receivingBankDetails && (
                <p className="whitespace-pre-line text-slate-700 dark:text-slate-300">{paymentConfig.payoneer.receivingBankDetails}</p>
              )}
              {paymentConfig.payoneer.paymentLinkUrl.startsWith('https://') && (
                <a
                  href={paymentConfig.payoneer.paymentLinkUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-accent font-medium hover:underline"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Open Payoneer Pay Request Link
                </a>
              )}
            </>
          ) : (
            <p className="text-amber-700 dark:text-amber-300">
              Payoneer account details are not set yet in Admin Control → Payments &amp; Rules.
            </p>
          )}
          <p className="text-[11px] text-slate-500">{paymentConfig.payoneer.instructions}</p>
        </div>
      );
    }
    if (method === 'Bank Transfer') {
      const configured = isMethodConfigured(paymentConfig, 'Bank Transfer');
      return (
        <div className="rounded-lg border border-blue-200 dark:border-blue-900/60 bg-blue-50/50 dark:bg-blue-950/20 p-3 space-y-1.5 text-xs">
          <p className="font-semibold text-slate-900 dark:text-slate-100">
            Bank Transfer Details
          </p>
          {configured ? (
            <>
              {paymentConfig.bankTransfer.bankName && (
                <p><span className="text-slate-500">Bank:</span> {paymentConfig.bankTransfer.bankName} {paymentConfig.bankTransfer.bankCountry ? `(${paymentConfig.bankTransfer.bankCountry})` : ''}</p>
              )}
              {paymentConfig.bankTransfer.accountHolderName && (
                <p><span className="text-slate-500">Account Holder:</span> {paymentConfig.bankTransfer.accountHolderName}</p>
              )}
              {paymentConfig.bankTransfer.accountNumberOrIban && (
                <p><span className="text-slate-500">Account / IBAN:</span> <span className="font-mono">{paymentConfig.bankTransfer.accountNumberOrIban}</span></p>
              )}
              {(paymentConfig.bankTransfer.swiftBic || paymentConfig.bankTransfer.routingOrBranchCode) && (
                <p className="font-mono text-[11px]">
                  {paymentConfig.bankTransfer.swiftBic ? `SWIFT: ${paymentConfig.bankTransfer.swiftBic} ` : ''}
                  {paymentConfig.bankTransfer.routingOrBranchCode ? `· Routing/Branch: ${paymentConfig.bankTransfer.routingOrBranchCode}` : ''}
                </p>
              )}
            </>
          ) : (
            <p className="text-amber-700 dark:text-amber-300">
              Bank Transfer details are not set yet in Admin Control → Payments &amp; Rules.
            </p>
          )}
          <p className="text-[11px] text-slate-500">{paymentConfig.bankTransfer.instructions}</p>
        </div>
      );
    }
    const configured = isMethodConfigured(paymentConfig, 'Visa Card Transfer');
    return (
      <div className="rounded-lg border border-indigo-200 dark:border-indigo-900/60 bg-indigo-50/50 dark:bg-indigo-950/20 p-3 space-y-1.5 text-xs">
        <p className="font-semibold text-slate-900 dark:text-slate-100">
          Visa Card Transfer Details
        </p>
        {configured ? (
          <>
            {paymentConfig.visaTransfer.recipientName && (
              <p><span className="text-slate-500">Recipient:</span> {paymentConfig.visaTransfer.recipientName}</p>
            )}
            {paymentConfig.visaTransfer.cardMaskOrTag && (
              <p><span className="text-slate-500">Visa Reference / Tag:</span> <span className="font-mono">{paymentConfig.visaTransfer.cardMaskOrTag}</span></p>
            )}
            {paymentConfig.visaTransfer.paymentLinkUrl.startsWith('https://') && (
              <a
                href={paymentConfig.visaTransfer.paymentLinkUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-accent font-medium hover:underline"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Open Visa Payment Checkout Link
              </a>
            )}
          </>
        ) : (
          <p className="text-amber-700 dark:text-amber-300">
            Visa Card Transfer info is not set yet in Admin Control → Payments &amp; Rules.
          </p>
        )}
        <p className="text-[11px] text-slate-500">{paymentConfig.visaTransfer.instructions}</p>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      <div className={`grid grid-cols-2 ${canExpenses ? 'lg:grid-cols-4' : 'lg:grid-cols-3'} gap-3`}>
        <KpiCard label="Verified Payments" value={formatMoney(totalPaid, 'USD')} />
        <KpiCard label="Outstanding Invoices" value={formatMoney(totalOutstanding, 'USD')} />
        <KpiCard
          label="Pending Verification"
          value={String(pendingVerificationPayments.length)}
          helper={pendingVerificationPayments.length > 0 ? 'Awaiting Finance review' : 'All proofs reviewed'}
        />
        {canExpenses && <KpiCard label="Operating Expenses" value={formatMoney(totalExpenses, 'USD')} />}
      </div>

      {/* Pending Verification Alert Strip for Staff / Finance */}
      {canWrite && pendingVerificationPayments.length > 0 && tab !== 'payments' && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/20 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs text-amber-900 dark:text-amber-200">
            <ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <span>
              <strong>{pendingVerificationPayments.length}</strong> client payment submission
              {pendingVerificationPayments.length === 1 ? '' : 's'} waiting for verification.
            </span>
          </div>
          <button
            type="button"
            onClick={() => selectTab('payments')}
            className="px-4 py-2 min-h-[36px] rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold self-start sm:self-auto whitespace-nowrap"
          >
            Review Proofs
          </button>
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 p-1 bg-slate-200/70 dark:bg-slate-800/80 rounded-full overflow-x-auto no-scrollbar">
          <button
            type="button"
            onClick={() => selectTab('invoices')}
            className={`px-4 py-2 min-h-[38px] text-xs font-semibold rounded-full whitespace-nowrap transition-colors ${tab === 'invoices' ? 'bg-white dark:bg-slate-900 shadow-2xs text-slate-900 dark:text-slate-100' : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'}`}
          >
            Invoices ({invoices.length})
          </button>
          <button
            type="button"
            onClick={() => selectTab('payments')}
            className={`px-4 py-2 min-h-[38px] text-xs font-semibold rounded-full whitespace-nowrap transition-colors inline-flex items-center ${tab === 'payments' ? 'bg-white dark:bg-slate-900 shadow-2xs text-slate-900 dark:text-slate-100' : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'}`}
          >
            Payments ({payments.length})
            {pendingVerificationPayments.length > 0 && (
              <span className="ml-1.5 px-1.5 py-0.5 rounded-full bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-300 text-[10px] font-bold">
                {pendingVerificationPayments.length}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => selectTab('methods')}
            className={`px-4 py-2 min-h-[38px] text-xs font-semibold rounded-full whitespace-nowrap transition-colors ${tab === 'methods' ? 'bg-white dark:bg-slate-900 shadow-2xs text-slate-900 dark:text-slate-100' : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'}`}
          >
            Payment Methods &amp; Rules
          </button>
          {canExpenses && (
            <button
              type="button"
              onClick={() => selectTab('expenses')}
              className={`px-4 py-2 min-h-[38px] text-xs font-semibold rounded-full whitespace-nowrap transition-colors ${tab === 'expenses' ? 'bg-white dark:bg-slate-900 shadow-2xs text-slate-900 dark:text-slate-100' : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'}`}
            >
              Expenses ({expenses.length})
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          {isClient && unpaidInvoices.length > 0 && (
            <button
              type="button"
              onClick={() => openClientPayModal()}
              className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
            >
              <Wallet className="w-4 h-4" />
              Pay Invoice
            </button>
          )}
          {isOwnerOrAdmin && tab === 'methods' && (
            <button
              type="button"
              onClick={() => setEditingRules((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Settings2 className="w-3.5 h-3.5" />
              {editingRules ? 'Back to Preview' : 'Edit Payment Setup'}
            </button>
          )}
          {(tab === 'expenses' ? canExpenses : canWrite && tab !== 'methods') && (
            tab === 'expenses' ? (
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
                  const dueMs = Date.now() + (paymentConfig.rules.defaultDueDays || 7) * 86400000;
                  setInvForm((f) => ({
                    ...f,
                    invoiceNumber: `IGD-${new Date().getFullYear()}-${nextNum}`,
                    clientId: clients[0]?.id || '',
                    currency: clients[0]?.currency || 'USD',
                    issueDate: new Date().toISOString().slice(0, 10),
                    dueDate: new Date(dueMs).toISOString().slice(0, 10),
                  }));
                  setInvoiceModal(true);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg bg-blue-600 text-white text-xs font-medium"
              >
                <Plus className="w-4 h-4" />
                New Invoice
              </button>
            )
          )}
        </div>
      </div>

      {tab === 'invoices' && (
        <>
          <PaymentMethodsRulesCard
            config={paymentConfig}
            compact
            isOwnerOrAdmin={isOwnerOrAdmin}
            onEditSettings={() => {
              selectTab('methods');
              setEditingRules(true);
            }}
          />
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
            {(['All', ...INVOICE_STATUSES] as const).map((st) => {
              const count = st === 'All' ? invoices.length : invoices.filter((i) => i.status === st).length;
              const active = invoiceStatusFilter === st;
              return (
                <button
                  key={st}
                  type="button"
                  onClick={() => setInvoiceStatusFilter(st)}
                  className={`px-4 py-2 min-h-[36px] rounded-full text-xs font-semibold border whitespace-nowrap shrink-0 transition-colors ${
                    active
                      ? 'bg-slate-900 dark:bg-accent border-slate-900 dark:border-accent text-white shadow-2xs'
                      : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  {st} ({count})
                </button>
              );
            })}
          </div>
          <DataTable
            columns={invColumns}
            data={filteredInvoices}
            loading={loading}
            emptyTitle="No invoices yet"
            emptyDescription="Generate multi-currency invoices with dynamic line items and print-ready PDF views."
          />
        </>
      )}

      {tab === 'payments' && (
        <DataTable
          columns={payColumns}
          data={payments}
          loading={loading}
          emptyTitle="No payments recorded"
          emptyDescription="Verified payments and client-submitted Payoneer, Bank Transfer, or Visa proofs appear here."
        />
      )}

      {tab === 'methods' && (
        editingRules && isOwnerOrAdmin ? (
          <PaymentSettingsPanel
            onSaved={(saved) => {
              setPaymentConfig(saved);
              setEditingRules(false);
            }}
          />
        ) : (
          <PaymentMethodsRulesCard
            config={paymentConfig}
            isOwnerOrAdmin={isOwnerOrAdmin}
            onEditSettings={() => setEditingRules(true)}
            onPayWithMethod={
              isClient && unpaidInvoices.length > 0
                ? (method) => openClientPayModal(unpaidInvoices[0], method)
                : undefined
            }
          />
        )
      )}

      {tab === 'expenses' && canExpenses && (
        <DataTable
          columns={expColumns}
          data={expenses}
          loading={loading}
          emptyTitle="No expenses logged"
          emptyDescription="Track agency subscriptions, contractors, and ad spend tools."
        />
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
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.primaryEmail ? `${c.name} (${c.primaryEmail})` : c.name}
                  </option>
                ))}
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
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Due Date (Rule: Net {paymentConfig.rules.defaultDueDays}d)
              </label>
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

      {/* Staff Direct Record Payment Modal */}
      <Modal
        open={payModal}
        onClose={() => setPayModal(false)}
        title="Record Verified Payment"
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

      {/* Client "Pay Now / Submit Payment Proof" Modal */}
      <Modal
        open={clientPayModal}
        onClose={() => setClientPayModal(false)}
        size="lg"
        title="Pay Invoice & Submit Proof"
        description="Choose an enabled payment method, transfer funds, and submit your reference for verification."
        footer={
          <>
            <button type="button" onClick={() => setClientPayModal(false)} className="px-4 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700">
              Cancel
            </button>
            <button
              type="submit"
              form="client-pay-form"
              disabled={clientPaySubmitting}
              className="px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50"
            >
              {clientPaySubmitting ? 'Submitting...' : 'Submit Payment Proof'}
            </button>
          </>
        }
      >
        <form id="client-pay-form" onSubmit={(e) => void handleSubmitClientProof(e)} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Invoice
              </label>
              <select
                required
                value={clientPayForm.invoiceId}
                onChange={(e) => {
                  const inv = invoices.find((x) => x.id === e.target.value);
                  const remaining = inv ? Math.max(0.01, inv.total - (verifiedPaidByInvoice.get(inv.id) || 0)) : 0;
                  setClientPayForm((f) => ({
                    ...f,
                    invoiceId: e.target.value,
                    amount: remaining ? String(Math.round(remaining * 100) / 100) : f.amount,
                  }));
                }}
                className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                {unpaidInvoices.map((inv) => (
                  <option key={inv.id} value={inv.id}>
                    {inv.invoiceNumber} — {formatMoney(inv.total, inv.currency)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Payment Method
              </label>
              <select
                value={clientPayForm.method}
                onChange={(e) => setClientPayForm({ ...clientPayForm, method: e.target.value as PaymentMethod })}
                className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                {enabledMethods.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {renderSelectedMethodDetails(clientPayForm.method)}

          {selectedClientPayInvoice && paymentConfig.rules.depositPercent > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-400 bg-slate-50 dark:bg-slate-950/60 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800">
              <span>
                Rule: <strong>{paymentConfig.rules.milestonePlan}</strong> ({paymentConfig.rules.depositPercent}% deposit ={' '}
                <strong className="font-mono">
                  {formatMoney(
                    (selectedClientPayInvoice.total * paymentConfig.rules.depositPercent) / 100,
                    selectedClientPayInvoice.currency,
                  )}
                </strong>
                )
              </span>
              {paymentConfig.rules.depositPercent < 100 && (
                <button
                  type="button"
                  onClick={() =>
                    setClientPayForm((f) => ({
                      ...f,
                      amount: String(
                        Math.round(
                          ((selectedClientPayInvoice.total * paymentConfig.rules.depositPercent) / 100) * 100,
                        ) / 100,
                      ),
                    }))
                  }
                  className="text-accent font-semibold hover:underline"
                >
                  Use {paymentConfig.rules.depositPercent}% Deposit Amount
                </button>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Amount Sent ({selectedClientPayInvoice?.currency || 'USD'})
              </label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={clientPayForm.amount}
                onChange={(e) => setClientPayForm({ ...clientPayForm, amount: e.target.value })}
                className="w-full h-10 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Transfer Date
              </label>
              <input
                type="date"
                required
                value={clientPayForm.paidAt}
                onChange={(e) => setClientPayForm({ ...clientPayForm, paidAt: e.target.value })}
                className="w-full h-10 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Transaction / Reference ID *
              </label>
              <input
                required
                maxLength={140}
                placeholder="e.g. TXN-9482710 / Wire Ref #"
                value={clientPayForm.reference}
                onChange={(e) => setClientPayForm({ ...clientPayForm, reference: e.target.value })}
                className="w-full h-10 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Sender / Payer Email
              </label>
              <input
                type="email"
                maxLength={200}
                value={clientPayForm.payerEmail}
                onChange={(e) => setClientPayForm({ ...clientPayForm, payerEmail: e.target.value })}
                className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Receipt / Screenshot Link (Optional HTTPS URL)
              </label>
              <input
                type="url"
                maxLength={1000}
                placeholder="https://drive.google.com/..."
                value={clientPayForm.receiptUrl}
                onChange={(e) => setClientPayForm({ ...clientPayForm, receiptUrl: e.target.value })}
                className="w-full h-10 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Note for Finance Team (Optional)
              </label>
              <textarea
                rows={2}
                maxLength={600}
                placeholder="Sender name, bank name, or transfer details..."
                value={clientPayForm.proofNote}
                onChange={(e) => setClientPayForm({ ...clientPayForm, proofNote: e.target.value })}
                className="w-full p-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
          </div>
        </form>
      </Modal>

      {/* Reject Payment Proof Modal */}
      <Modal
        open={Boolean(rejectTarget)}
        onClose={() => setRejectTarget(null)}
        size="sm"
        title="Reject Payment Proof"
        footer={
          <>
            <button type="button" onClick={() => setRejectTarget(null)} className="px-4 h-9 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium">
              Cancel
            </button>
            <button
              type="button"
              disabled={verifyingId === rejectTarget?.id}
              onClick={() => void handleRejectPayment()}
              className="px-4 h-9 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold disabled:opacity-50"
            >
              Confirm Reject
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <p className="text-xs text-slate-600 dark:text-slate-300">
            Provide a brief note so the client knows why this {rejectTarget?.method} payment proof could not be verified:
          </p>
          <textarea
            rows={3}
            maxLength={500}
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
            placeholder="e.g. Transaction ID not found yet or amount mismatch..."
            className="w-full p-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
        </div>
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
              onClick={() => triggerNativePrint(`Invoice ${printInvoice?.invoiceNumber || 'iClient'}`)}
              className="no-print inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] text-xs font-medium rounded-lg bg-slate-900 dark:bg-blue-600 text-white"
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
              <div className="flex items-center gap-3">
                <img
                  src="/assets/aistudio/Glossy-Multicolor-Ribbon-Logo-1024x683_a1a24a51.png"
                  alt="IGDMA Agency"
                  className="h-10 w-auto max-w-[60px] object-contain shrink-0"
                />
                <div>
                  <h3 className="font-display text-lg font-bold">IGDMA Agency</h3>
                  <p className="text-xs text-slate-500">International Growth &amp; Digital Marketing Agency</p>
                </div>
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
                {clientEmail(printInvoice.clientId) && (
                  <p className="text-xs text-slate-500 mt-0.5">{clientEmail(printInvoice.clientId)}</p>
                )}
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

            {/* Payment Instructions & Rules Footer */}
            <div className="border-t border-slate-200 dark:border-slate-800 pt-4 space-y-2 text-[11px] text-slate-600 dark:text-slate-300">
              <p className="font-semibold text-slate-900 dark:text-slate-100">
                Accepted Payment Methods &amp; Rules ({paymentConfig.rules.milestonePlan})
              </p>
              <p>{paymentConfig.rules.policySummary}</p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                {paymentConfig.payoneer.enabled && isMethodConfigured(paymentConfig, 'Payoneer') && (
                  <div className="rounded border border-slate-200 dark:border-slate-800 p-2">
                    <p className="font-semibold text-slate-900 dark:text-slate-100">Payoneer</p>
                    {paymentConfig.payoneer.accountEmail && <p className="font-mono">{paymentConfig.payoneer.accountEmail}</p>}
                    {paymentConfig.payoneer.accountHolderName && <p>{paymentConfig.payoneer.accountHolderName}</p>}
                  </div>
                )}
                {paymentConfig.bankTransfer.enabled && isMethodConfigured(paymentConfig, 'Bank Transfer') && (
                  <div className="rounded border border-slate-200 dark:border-slate-800 p-2">
                    <p className="font-semibold text-slate-900 dark:text-slate-100">Bank Transfer</p>
                    <p>{paymentConfig.bankTransfer.bankName}</p>
                    {paymentConfig.bankTransfer.accountNumberOrIban && <p className="font-mono">{paymentConfig.bankTransfer.accountNumberOrIban}</p>}
                    {paymentConfig.bankTransfer.swiftBic && <p className="font-mono">SWIFT: {paymentConfig.bankTransfer.swiftBic}</p>}
                  </div>
                )}
                {paymentConfig.visaTransfer.enabled && isMethodConfigured(paymentConfig, 'Visa Card Transfer') && (
                  <div className="rounded border border-slate-200 dark:border-slate-800 p-2">
                    <p className="font-semibold text-slate-900 dark:text-slate-100">Visa Card Transfer</p>
                    {paymentConfig.visaTransfer.recipientName && <p>{paymentConfig.visaTransfer.recipientName}</p>}
                    {paymentConfig.visaTransfer.cardMaskOrTag && <p className="font-mono">{paymentConfig.visaTransfer.cardMaskOrTag}</p>}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
