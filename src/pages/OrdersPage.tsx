import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  FileText,
  PackageCheck,
  Receipt,
  RefreshCw,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Trash2,
  XCircle,
} from 'lucide-react';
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
  where,
  writeAuditLog,
} from '../services/firestoreService';
import { notifyActivity } from '../services/notificationService';
import { getEnabledAgencyMethods, loadPaymentConfig } from '../services/paymentConfigService';
import { DataTable, type ColumnDef } from '../components/ui/DataTable';
import { Modal } from '../components/ui/Modal';
import { StatusBadge } from '../components/ui/StatusBadge';
import { useToast } from '../components/ui/Toast';
import { getEffectiveClientIds } from '../utils/clientScope';
import { useUrlQueryState } from '../utils/urlQuery';
import {
  DEFAULT_PAYMENT_CONFIG,
  isFinanceOrAdminRole,
  isOwnerOrAdminRole,
  isStaffRole,
  ORDER_STATUSES,
  type AppTab,
  type CrmApprovalRequest,
  type CrmClient,
  type CrmOrder,
  type CrmStaffPublic,
  type CrmUser,
  type OrderStatus,
  type PaymentConfig,
} from '../types/crm';

interface OrdersPageProps {
  searchQuery?: string;
  onNavigate?: (tab: AppTab) => void;
  onOpenClient?: (clientId: string) => void;
}

export const OrdersPage: React.FC<OrdersPageProps> = ({
  searchQuery = '',
  onNavigate,
  onOpenClient,
}) => {
  const { profile } = useAuth();
  const { formatDate, formatMoney } = useTheme();
  const { showToast } = useToast();

  const isStaff = profile ? isStaffRole(profile.role) : false;
  const isOwnerOrAdmin = profile ? isOwnerOrAdminRole(profile.role) : false;
  const isFinanceOrAdmin = profile ? isFinanceOrAdminRole(profile.role) : false;

  const [orders, setOrders] = useState<CrmOrder[]>([]);
  const [clients, setClients] = useState<CrmClient[]>([]);
  const [staff, setStaff] = useState<CrmStaffPublic[]>([]);
  const [staffEmailMap, setStaffEmailMap] = useState<Map<string, string>>(new Map());
  const [paymentConfig, setPaymentConfig] = useState<PaymentConfig>(DEFAULT_PAYMENT_CONFIG);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useUrlQueryState<'All' | OrderStatus>('ostatus', 'All');

  const [selectedOrder, setSelectedOrder] = useState<CrmOrder | null>(null);
  const [saving, setSaving] = useState(false);

  // Delivery / revision / requirements editing inside inspector
  const [deliveryUrlDraft, setDeliveryUrlDraft] = useState('');
  const [deliveryNoteDraft, setDeliveryNoteDraft] = useState('');
  const [revisionNoteDraft, setRevisionNoteDraft] = useState('');
  const [requirementsDraft, setRequirementsDraft] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<CrmOrder | null>(null);

  const loadOrders = useCallback(async () => {
    if (!profile) return;
    setLoading(true);
    try {
      const jobs: Promise<unknown>[] = [
        listCollectionPage<CrmStaffPublic>('crm_staff_public', [], 50).then((r) => setStaff(r.items)),
        loadPaymentConfig().then((cfg) => setPaymentConfig(cfg)),
      ];

      if (isStaffRole(profile.role)) {
        jobs.push(
          listCollectionPage<CrmOrder>('crm_orders', [], 100).then((r) => {
            const sorted = [...r.items].sort(
              (a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0)
            );
            setOrders(sorted);
          }),
          listCollectionPage<CrmClient>('crm_clients', [], 100).then((r) => setClients(r.items)),
          listCollectionPage<CrmUser>('crm_users', [], 150)
            .then((r) => {
              const map = new Map<string, string>();
              for (const u of r.items) {
                if (u.uid && u.email) map.set(u.uid, u.email);
              }
              setStaffEmailMap(map);
            })
            .catch(() => setStaffEmailMap(new Map()))
        );
      } else {
        const clientOrderJobs: Promise<CrmOrder[]>[] = [
          listCollectionPage<CrmOrder>(
            'crm_orders',
            [where('orderedByUid', '==', profile.uid)],
            60
          ).then((r) => r.items),
        ];
        const clientIds = getEffectiveClientIds(profile);
        if (clientIds.length > 0) {
          clientOrderJobs.push(
            listCollectionPage<CrmOrder>(
              'crm_orders',
              [where('clientId', 'in', clientIds)],
              60
            ).then((r) => r.items)
          );
          jobs.push(
            listCollectionPage<CrmClient>(
              'crm_clients',
              [where('id', 'in', clientIds)],
              25
            ).then((r) => setClients(r.items))
          );
        } else {
          setClients([]);
        }
        jobs.push(
          Promise.all(clientOrderJobs).then((lists) => {
            const map = new Map<string, CrmOrder>();
            for (const list of lists) {
              for (const item of list) map.set(item.id, item);
            }
            const sorted = Array.from(map.values()).sort(
              (a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0)
            );
            setOrders(sorted);
          })
        );
      }

      await Promise.all(jobs);
    } catch (err) {
      showToast('Failed to load orders', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [profile, showToast]);

  useEffect(() => {
    void loadOrders();
  }, [loadOrders]);

  const openInspector = (order: CrmOrder) => {
    setSelectedOrder(order);
    setDeliveryUrlDraft(order.deliveryUrl || '');
    setDeliveryNoteDraft(order.deliveryNote || '');
    setRevisionNoteDraft('');
    setRequirementsDraft(order.requirements || '');
  };

  const clientMap = useMemo(() => new Map(clients.map((c) => [c.id, c])), [clients]);
  const staffMap = useMemo(() => new Map(staff.map((s) => [s.uid, s])), [staff]);

  const summary = useMemo(() => {
    const pending = orders.filter((o) => o.status === 'Pending Approval').length;
    const active = orders.filter((o) =>
      ['Accepted', 'In Progress', 'Revision Requested'].includes(o.status)
    ).length;
    const deliveredOrDone = orders.filter((o) =>
      ['Delivered', 'Completed'].includes(o.status)
    ).length;
    const totalValue = orders
      .filter((o) => o.status !== 'Cancelled')
      .reduce((acc, o) => acc + (Number(o.priceUsd) || 0), 0);
    return { total: orders.length, pending, active, deliveredOrDone, totalValue };
  }, [orders]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return orders.filter((o) => {
      if (statusFilter !== 'All' && o.status !== statusFilter) return false;
      if (!q) return true;
      const clientName = clientMap.get(o.clientId)?.name || '';
      return (
        o.orderNumber.toLowerCase().includes(q) ||
        o.serviceName.toLowerCase().includes(q) ||
        o.orderedByName.toLowerCase().includes(q) ||
        o.orderedByEmail.toLowerCase().includes(q) ||
        clientName.toLowerCase().includes(q)
      );
    });
  }, [orders, statusFilter, searchQuery, clientMap]);

  const syncSelectedOrder = (patch: Partial<CrmOrder>) => {
    setSelectedOrder((prev) => (prev ? { ...prev, ...patch } : prev));
    setOrders((prev) =>
      prev.map((o) => (selectedOrder && o.id === selectedOrder.id ? { ...o, ...patch } : o))
    );
  };

  const handleUpdateOrderField = async (
    order: CrmOrder,
    patch: Record<string, unknown>,
    summaryText: string
  ) => {
    if (!profile) return;
    setSaving(true);
    try {
      await updateDocumentFields('crm_orders', order.id, {
        ...patch,
        updatedAt: serverTimestamp(),
      });
      await writeAuditLog({
        action: 'UPDATE_ORDER',
        entityType: 'crm_orders',
        entityId: order.id,
        summary: summaryText,
      });
      if (typeof patch.status === 'string' && patch.status !== order.status) {
        void notifyActivity({
          eventType: 'order_updated',
          category: 'order',
          priority: patch.status === 'Cancelled' ? 'urgent' : 'important',
          title: `Order ${order.orderNumber}: ${patch.status}`,
          body: `${profile.displayName} updated order ${order.orderNumber} ("${order.serviceName}") from ${order.status} to ${patch.status}.`,
          linkTab: 'orders',
          actorUid: profile.uid,
          actorName: profile.displayName,
          recipientUids: [order.orderedByUid],
          recipientEmails: [order.orderedByEmail],
          clientName: clientMap.get(order.clientId)?.name,
          projectName: order.serviceName,
          dueDate: order.dueDate,
        });
      } else if (
        typeof patch.assignedManagerUid === 'string' &&
        patch.assignedManagerUid &&
        patch.assignedManagerUid !== order.assignedManagerUid
      ) {
        void notifyActivity({
          eventType: 'order_updated',
          category: 'order',
          title: `Assigned to order ${order.orderNumber}`,
          body: `${profile.displayName} assigned you as manager for order ${order.orderNumber} ("${order.serviceName}").`,
          linkTab: 'orders',
          actorUid: profile.uid,
          actorName: profile.displayName,
          recipientUids: [patch.assignedManagerUid],
          clientName: clientMap.get(order.clientId)?.name,
          projectName: order.serviceName,
          dueDate: order.dueDate,
          skipEmail: true,
        });
      }
      syncSelectedOrder(patch as Partial<CrmOrder>);
      showToast('Order updated', 'success');
    } catch (err) {
      showToast('Could not update order', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleApproveOrder = async (order: CrmOrder) => {
    if (!profile || !isOwnerOrAdmin) return;
    setSaving(true);
    try {
      await updateDocumentFields('crm_orders', order.id, {
        status: 'Accepted',
        updatedAt: serverTimestamp(),
      });

      if (order.projectId) {
        await updateDocumentFields('crm_projects', order.projectId, {
          approvalStatus: 'Approved',
          approvalNote: 'Accepted via Orders',
        }).catch(() => {});

        const aprRes = await listCollectionPage<CrmApprovalRequest>(
          'crm_approvals',
          [where('entityId', '==', order.projectId)],
          5
        ).catch(() => ({ items: [] as CrmApprovalRequest[] }));

        for (const apr of aprRes.items) {
          if (apr.status === 'Pending') {
            await updateDocumentFields('crm_approvals', apr.id, {
              status: 'Approved',
              reviewedByUid: profile.uid,
              reviewedByName: clampStr(profile.displayName || profile.email, 120),
              reviewNote: 'Approved from Orders Desk',
              reviewedAt: serverTimestamp(),
            }).catch(() => {});
          }
        }
      }

      await writeAuditLog({
        action: 'ACCEPT_ORDER',
        entityType: 'crm_orders',
        entityId: order.id,
        summary: `Accepted order ${order.orderNumber} (${order.serviceName}) for ${order.orderedByName}.`,
      });

      void notifyActivity({
        eventType: 'order_updated',
        category: 'order',
        priority: 'important',
        title: `Order ${order.orderNumber} accepted`,
        body: `${profile.displayName} accepted your order for "${order.serviceName}". Delivery is scheduled by ${formatDate(order.dueDate)}.`,
        linkTab: 'orders',
        actorUid: profile.uid,
        actorName: profile.displayName,
        recipientUids: [order.orderedByUid],
        recipientEmails: [order.orderedByEmail],
        projectName: order.serviceName,
        dueDate: order.dueDate,
      });

      syncSelectedOrder({ status: 'Accepted' });
      showToast(`Order ${order.orderNumber} accepted`, 'success');
    } catch (err) {
      showToast('Failed to accept order', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleDeliverOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !selectedOrder || !isStaff) return;
    if (!deliveryUrlDraft.trim() && !deliveryNoteDraft.trim()) {
      showToast('Add a delivery link or delivery summary note', 'error');
      return;
    }
    setSaving(true);
    try {
      const cleanUrl = deliveryUrlDraft.trim() ? clampStr(deliveryUrlDraft.trim(), 1000) : undefined;
      const cleanNote = deliveryNoteDraft.trim() ? clampStr(deliveryNoteDraft.trim(), 1500) : undefined;
      await updateDocumentFields('crm_orders', selectedOrder.id, {
        status: 'Delivered',
        ...(cleanUrl ? { deliveryUrl: cleanUrl } : {}),
        ...(cleanNote ? { deliveryNote: cleanNote } : {}),
        updatedAt: serverTimestamp(),
      });
      await writeAuditLog({
        action: 'DELIVER_ORDER',
        entityType: 'crm_orders',
        entityId: selectedOrder.id,
        summary: `Marked order ${selectedOrder.orderNumber} (${selectedOrder.serviceName}) as Delivered.`,
      });
      void notifyActivity({
        eventType: 'order_updated',
        category: 'order',
        priority: 'important',
        title: `Order ${selectedOrder.orderNumber} delivered`,
        body: `${profile.displayName} delivered "${selectedOrder.serviceName}". Review deliverables in Orders.`,
        linkTab: 'orders',
        actorUid: profile.uid,
        actorName: profile.displayName,
        recipientUids: [selectedOrder.orderedByUid],
        recipientEmails: [selectedOrder.orderedByEmail],
        projectName: selectedOrder.serviceName,
      });
      syncSelectedOrder({ status: 'Delivered', deliveryUrl: cleanUrl, deliveryNote: cleanNote });
      showToast('Order delivered to client', 'success');
    } catch (err) {
      showToast('Delivery update failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleCreateInvoiceFromOrder = async (order: CrmOrder) => {
    if (!profile || !isFinanceOrAdmin || order.invoiceId) return;
    setSaving(true);
    try {
      const invId = makeId('inv');
      const invoiceNumber = `INV-${order.orderNumber.replace('ORD-', '')}`;
      const issueDate = new Date().toISOString().slice(0, 10);
      const dueDays = Math.max(1, paymentConfig.rules.defaultDueDays || 7);
      const dueDate = new Date(Date.now() + dueDays * 86400000).toISOString().slice(0, 10);
      const client = clientMap.get(order.clientId);
      const currency = client?.currency || 'USD';

      const isMonthly = order.billingCycle === 'monthly';
      const hasMilestoneInRequirements = order.requirements?.includes('Milestone Payment');
      const isMilestone =
        hasMilestoneInRequirements ||
        (!isMonthly &&
          paymentConfig.rules.milestonePlan !== 'Full Upfront' &&
          paymentConfig.rules.depositPercent < 100);

      const rawTotal = Math.max(0, Number(order.priceUsd) || 0);
      let desc = `${order.serviceName}${order.packageTier ? ` (${order.packageTier} tier)` : ''} — Order ${order.orderNumber}`;
      let total = rawTotal;

      if (isMonthly) {
        // Agency rule: Month 1 gives 50% before and 50% after work
        desc = `${order.serviceName} (Month 1 Kickoff: 50% Upfront Before Work) — Order ${order.orderNumber}`;
        total = Math.round(rawTotal * 0.5 * 100) / 100;
      } else if (isMilestone) {
        const depPct =
          paymentConfig.rules.depositPercent > 0 && paymentConfig.rules.depositPercent < 100
            ? paymentConfig.rules.depositPercent
            : 50;
        desc = `${order.serviceName} (${depPct}% Kickoff Deposit) — Order ${order.orderNumber}`;
        total = Math.round(rawTotal * (depPct / 100) * 100) / 100;
      } else {
        desc = `${order.serviceName} (Full 100% Upfront Payment) — Order ${order.orderNumber}`;
        total = rawTotal;
      }

      await createDocumentWithId('crm_invoices', invId, {
        id: invId,
        invoiceNumber,
        clientId: order.clientId,
        ...(order.projectId ? { projectId: order.projectId } : {}),
        currency,
        lineItems: [
          {
            id: makeId('li'),
            description: clampStr(desc, 160),
            quantity: 1,
            unitPrice: total,
            total,
          },
        ],
        subtotal: total,
        taxRate: 0,
        taxAmount: 0,
        total,
        status: 'Sent',
        issueDate,
        dueDate,
        createdAt: serverTimestamp(),
      });

      await updateDocumentFields('crm_orders', order.id, {
        invoiceId: invId,
        updatedAt: serverTimestamp(),
      });

      await writeAuditLog({
        action: 'INVOICE_FROM_ORDER',
        entityType: 'crm_invoices',
        entityId: invId,
        summary: `Generated invoice ${invoiceNumber} (${currency} ${total}) from order ${order.orderNumber}.`,
      });

      void notifyActivity({
        eventType: 'invoice_sent',
        category: 'finance',
        title: `Invoice ${invoiceNumber} issued`,
        body: `Invoice ${invoiceNumber} for order ${order.orderNumber} (${currency} ${total.toLocaleString()}) is ready in Finance.`,
        linkTab: 'finance',
        actorUid: profile.uid,
        actorName: profile.displayName,
        recipientUids: [order.orderedByUid],
        recipientEmails: [order.orderedByEmail],
        clientName: client?.name,
        amountLabel: `${currency} ${total.toLocaleString()}`,
        dueDate,
      });

      syncSelectedOrder({ invoiceId: invId });
      showToast(`Invoice ${invoiceNumber} created`, 'success');
    } catch (err) {
      showToast('Failed to generate invoice', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleClientDecision = async (
    order: CrmOrder,
    nextStatus: 'Completed' | 'Revision Requested' | 'Cancelled'
  ) => {
    if (!profile) return;
    if (nextStatus === 'Revision Requested' && !revisionNoteDraft.trim()) {
      showToast('Please describe what needs revision', 'error');
      return;
    }
    setSaving(true);
    try {
      const patch: Record<string, unknown> = {
        status: nextStatus,
        updatedAt: serverTimestamp(),
      };
      if (nextStatus === 'Revision Requested') {
        patch.revisionNotes = clampStr(revisionNoteDraft.trim(), 1500);
        patch.revisionsUsed = (order.revisionsUsed || 0) + 1;
      }
      await updateDocumentFields('crm_orders', order.id, patch);

      await writeAuditLog({
        action: `CLIENT_ORDER_${nextStatus.toUpperCase().replace(/\s+/g, '_')}`,
        entityType: 'crm_orders',
        entityId: order.id,
        summary: `${profile.displayName} marked order ${order.orderNumber} as ${nextStatus}.`,
      });

      void notifyActivity({
        eventType: 'order_updated',
        category: 'order',
        priority: nextStatus === 'Revision Requested' ? 'urgent' : 'important',
        title: `Order ${order.orderNumber}: ${nextStatus}`,
        body:
          nextStatus === 'Revision Requested'
            ? `${profile.displayName} requested a revision on "${order.serviceName}": ${clampStr(revisionNoteDraft.trim(), 200)}`
            : `${profile.displayName} marked order ${order.orderNumber} (${order.serviceName}) as ${nextStatus}.`,
        linkTab: 'orders',
        actorUid: profile.uid,
        actorName: profile.displayName,
        recipientUids: order.assignedManagerUid ? [order.assignedManagerUid] : undefined,
        notifyAgencyLeadership: true,
        projectName: order.serviceName,
      });

      syncSelectedOrder(patch as Partial<CrmOrder>);
      setRevisionNoteDraft('');
      showToast(`Order marked as ${nextStatus}`, 'success');
    } catch (err) {
      showToast('Could not update order', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveRequirements = async () => {
    if (!selectedOrder || !profile) return;
    await handleUpdateOrderField(
      selectedOrder,
      { requirements: clampStr(requirementsDraft.trim(), 2000) },
      `Updated order brief on ${selectedOrder.orderNumber}.`
    );
  };

  const handleDeleteOrder = async () => {
    if (!deleteTarget || !isOwnerOrAdmin) return;
    setSaving(true);
    try {
      await deleteDocumentById('crm_orders', deleteTarget.id);
      await writeAuditLog({
        action: 'DELETE_ORDER',
        entityType: 'crm_orders',
        entityId: deleteTarget.id,
        summary: `Deleted order ${deleteTarget.orderNumber} (${deleteTarget.serviceName}).`,
      });
      setOrders((prev) => prev.filter((o) => o.id !== deleteTarget.id));
      if (selectedOrder?.id === deleteTarget.id) setSelectedOrder(null);
      setDeleteTarget(null);
      showToast('Order deleted', 'success');
    } catch (err) {
      showToast('Could not delete order', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const columns: ColumnDef<CrmOrder>[] = [
    {
      key: 'orderNumber',
      header: 'Order',
      render: (o) => (
        <div>
          <p className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
            {o.orderNumber}
          </p>
          <p className="text-[11px] text-slate-500">{formatDate(o.createdAt)}</p>
        </div>
      ),
    },
    {
      key: 'serviceName',
      header: 'Service & Package',
      render: (o) => (
        <div>
          <p className="text-sm font-medium text-slate-900 dark:text-slate-100">{o.serviceName}</p>
          <p className="text-xs text-slate-500">
            {o.packageTier ? `${o.packageTier} tier · ` : ''}
            {o.billingCycle}
          </p>
        </div>
      ),
    },
    {
      key: 'client',
      header: 'Client / Ordered By',
      render: (o) => {
        const client = clientMap.get(o.clientId);
        return (
          <div>
            {isStaff && onOpenClient && client ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenClient(client.id);
                }}
                className="text-xs font-medium text-accent hover:underline text-left"
              >
                {client.name}
              </button>
            ) : (
              <p className="text-xs font-medium text-slate-800 dark:text-slate-200">
                {client?.name || o.orderedByName}
              </p>
            )}
            <p className="text-[11px] text-slate-500 truncate max-w-[220px]">
              {o.orderedByEmail}
              {client?.primaryEmail &&
              client.primaryEmail.toLowerCase() !== (o.orderedByEmail || '').toLowerCase()
                ? ` · Account: ${client.primaryEmail}`
                : ''}
            </p>
          </div>
        );
      },
    },
    {
      key: 'manager',
      header: 'Assignee',
      render: (o) => {
        if (!o.assignedManagerUid) {
          return <span className="text-xs text-slate-600 dark:text-slate-300">Unassigned</span>;
        }
        const name = staffMap.get(o.assignedManagerUid)?.displayName || 'Staff';
        const email = isStaff ? staffEmailMap.get(o.assignedManagerUid) : undefined;
        return (
          <div className="min-w-0">
            <p className="text-xs text-slate-600 dark:text-slate-300 truncate">{name}</p>
            {email && <p className="text-[11px] text-slate-500 truncate max-w-[180px]">{email}</p>}
          </div>
        );
      },
    },
    {
      key: 'priceUsd',
      header: 'Amount',
      render: (o) => (
        <span className="font-mono tabular-nums text-xs font-semibold text-slate-900 dark:text-slate-100">
          {formatMoney(o.priceUsd, 'USD')}
        </span>
      ),
    },
    {
      key: 'dueDate',
      header: 'Delivery Due',
      render: (o) => <span className="text-xs tabular-nums text-slate-500">{formatDate(o.dueDate)}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      render: (o) => <StatusBadge status={o.status} />,
    },
    {
      key: 'actions',
      header: '',
      render: (o) => (
        <div className="flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            onClick={() => openInspector(o)}
            className="px-2.5 h-8 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            Inspect
          </button>
          {isOwnerOrAdmin && (
            <button
              type="button"
              onClick={() => setDeleteTarget(o)}
              aria-label={`Delete ${o.orderNumber}`}
              className="w-8 h-8 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 flex items-center justify-center"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <ShoppingBag className="w-5 h-5 text-accent" />
            {isStaff ? 'Service Orders Desk' : 'My Service Orders'}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {isStaff
              ? 'Manage incoming client orders, assign owners, post deliverables, review revisions, and generate invoices.'
              : 'Track your service marketplace orders, share briefs, review deliverables, or request revisions.'}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadOrders()}
            className="inline-flex items-center gap-1.5 px-3 h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
          {onNavigate && (
            <button
              type="button"
              onClick={() => onNavigate('services')}
              className="inline-flex items-center gap-1.5 px-3.5 h-9 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-medium whitespace-nowrap"
            >
              <Sparkles className="w-3.5 h-3.5" />
              New Order
            </button>
          )}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <p className="text-xs text-slate-500">Total Orders</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-1">
            {summary.total}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
            {formatMoney(summary.totalValue, 'USD')} order volume
          </p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <p className="text-xs text-slate-500">Pending Approval</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400 mt-1">
            {summary.pending}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">Awaiting leadership acceptance</p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <p className="text-xs text-slate-500">Active Fulfillment</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-blue-600 dark:text-blue-400 mt-1">
            {summary.active}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">Accepted, In Progress &amp; Revisions</p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <p className="text-xs text-slate-500">Delivered &amp; Completed</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400 mt-1">
            {summary.deliveredOrDone}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">Ready for sign-off or closed</p>
        </div>
      </div>

      {/* Status Filter Bar */}
      <div className="flex items-center gap-1 p-1 bg-slate-200/60 dark:bg-slate-800/70 rounded-full overflow-x-auto max-w-full no-scrollbar">
        {(['All', ...ORDER_STATUSES] as const).map((st) => {
          const count = st === 'All' ? orders.length : orders.filter((o) => o.status === st).length;
          return (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-4 py-2 min-h-[36px] rounded-full text-xs font-semibold whitespace-nowrap transition-colors ${
                statusFilter === st
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {st} ({count})
            </button>
          );
        })}
      </div>

      {/* Orders Table */}
      <DataTable
        data={filtered}
        columns={columns}
        loading={loading}
        onRowClick={openInspector}
        emptyTitle="No service orders found"
        emptyDescription="Place an order from the Services Marketplace to start tracking fulfillment and billing here."
      />

      {/* Order Inspector Modal */}
      <Modal
        open={Boolean(selectedOrder)}
        onClose={() => setSelectedOrder(null)}
        size="lg"
        title={
          selectedOrder
            ? `${selectedOrder.orderNumber} · ${selectedOrder.serviceName}`
            : 'Order Details'
        }
        description={
          selectedOrder
            ? `Ordered by ${selectedOrder.orderedByName} (${selectedOrder.orderedByEmail}) · Due ${formatDate(selectedOrder.dueDate)}`
            : undefined
        }
      >
        {selectedOrder && (
          <div className="space-y-5">
            {/* Summary Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5">
              <div>
                <p className="text-[11px] text-slate-500">Status</p>
                <div className="mt-1">
                  <StatusBadge status={selectedOrder.status} />
                </div>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">Package &amp; Cycle</p>
                <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 mt-1">
                  {selectedOrder.packageTier || 'Standard'} · {selectedOrder.billingCycle}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">Amount</p>
                <p className="text-xs font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-1">
                  {formatMoney(selectedOrder.priceUsd, 'USD')}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">Revisions Used</p>
                <p className="text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-1">
                  {selectedOrder.revisionsUsed}
                </p>
              </div>
            </div>

            {/* Links to Client, Project & Invoice */}
            <div className="flex flex-wrap items-center gap-2">
              {selectedOrder.clientId && clientMap.get(selectedOrder.clientId) && (
                <button
                  type="button"
                  disabled={!isStaff || !onOpenClient}
                  onClick={() => {
                    if (isStaff && onOpenClient) {
                      setSelectedOrder(null);
                      onOpenClient(selectedOrder.clientId);
                    }
                  }}
                  className="px-3 h-8 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-75"
                >
                  Client: {clientMap.get(selectedOrder.clientId)?.name}
                  {clientMap.get(selectedOrder.clientId)?.primaryEmail
                    ? ` · ${clientMap.get(selectedOrder.clientId)?.primaryEmail}`
                    : ''}
                </button>
              )}
              {selectedOrder.projectId && onNavigate && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedOrder(null);
                    onNavigate('projects');
                  }}
                  className="inline-flex items-center gap-1.5 px-3 h-8 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <FileText className="w-3.5 h-3.5" />
                  Open Linked Project
                </button>
              )}
              {selectedOrder.invoiceId && onNavigate && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedOrder(null);
                    onNavigate('finance');
                  }}
                  className="inline-flex items-center gap-1.5 px-3 h-8 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 text-xs font-medium text-emerald-700 dark:text-emerald-300"
                >
                  <Receipt className="w-3.5 h-3.5" />
                  Invoice Issued · View Finance
                </button>
              )}
              {!selectedOrder.invoiceId &&
                isFinanceOrAdmin &&
                selectedOrder.status !== 'Cancelled' && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleCreateInvoiceFromOrder(selectedOrder)}
                    className="inline-flex items-center gap-1.5 px-3 h-8 rounded-lg bg-slate-900 dark:bg-accent text-white text-xs font-medium hover:opacity-90 disabled:opacity-50"
                  >
                    <Receipt className="w-3.5 h-3.5" />
                    {selectedOrder.billingCycle === 'monthly'
                      ? `Create Month 1 Kickoff Invoice ($${Math.round(selectedOrder.priceUsd * 0.5).toLocaleString()} — 50%)`
                      : selectedOrder.requirements?.includes('Milestone Payment')
                        ? `Create Milestone Deposit Invoice ($${Math.round(selectedOrder.priceUsd * 0.5).toLocaleString()} — 50%)`
                        : `Create Full Invoice (${formatMoney(selectedOrder.priceUsd, 'USD')})`}
                  </button>
                )}
            </div>

            {/* Active Payment Rules & Accepted Methods */}
            {paymentConfig.rules.autoCreateInvoiceOnOrder && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3 text-xs space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-accent" />
                    {selectedOrder.billingCycle === 'monthly'
                      ? 'Payment Rule: Monthly Retainer (Month 1: 50% Before Work & 50% After Work)'
                      : selectedOrder.requirements?.includes('Milestone Payment')
                        ? 'Payment Rule: Milestone Plan (50% Kickoff Deposit / 50% Delivery)'
                        : 'Payment Rule: Full Payment Focus (100% Upfront Priority Queue)'}
                  </span>
                  <span className="text-[11px] text-slate-500">
                    Accepted: {getEnabledAgencyMethods(paymentConfig).join(' · ')}
                  </span>
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                  {selectedOrder.billingCycle === 'monthly'
                    ? 'Month 1 requires 50% kickoff deposit before work begins, and 50% after work is delivered. Regular monthly retainer billing continues from month 2 onwards.'
                    : selectedOrder.requirements?.includes('Milestone Payment')
                      ? 'Client selected 50% kickoff deposit before work starts, with 50% final balance upon delivery completion.'
                      : 'Client selected 100% Full Payment for prioritized queue scheduling and immediate deliverable releases.'}
                </p>
              </div>
            )}

            {/* Order Brief / Requirements */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Order Brief &amp; Requirements
                </h4>
                {!isStaff && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleSaveRequirements()}
                    className="text-xs font-medium text-accent hover:underline disabled:opacity-50"
                  >
                    Save Brief
                  </button>
                )}
              </div>
              {!isStaff ? (
                <textarea
                  rows={3}
                  maxLength={2000}
                  value={requirementsDraft}
                  onChange={(e) => setRequirementsDraft(e.target.value)}
                  placeholder="Share goals, target URLs, assets, or instructions for your delivery team..."
                  className="w-full p-2.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              ) : (
                <p className="text-xs text-slate-600 dark:text-slate-300 whitespace-pre-line leading-relaxed">
                  {selectedOrder.requirements || 'No special brief notes provided by requester.'}
                </p>
              )}
            </div>

            {/* Existing Delivery / Revision Feedback */}
            {(selectedOrder.deliveryUrl || selectedOrder.deliveryNote || selectedOrder.revisionNotes) && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2.5 bg-slate-50/50 dark:bg-slate-950/40">
                <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Deliverables &amp; Revision History
                </h4>
                {selectedOrder.deliveryUrl && (
                  <a
                    href={selectedOrder.deliveryUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-accent hover:underline break-all"
                  >
                    <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                    {selectedOrder.deliveryUrl}
                  </a>
                )}
                {selectedOrder.deliveryNote && (
                  <p className="text-xs text-slate-700 dark:text-slate-300 whitespace-pre-line">
                    {selectedOrder.deliveryNote}
                  </p>
                )}
                {selectedOrder.revisionNotes && (
                  <div className="rounded-lg border border-amber-200 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/20 p-2.5 text-xs text-amber-900 dark:text-amber-200">
                    <span className="font-semibold">Latest Revision Feedback: </span>
                    {selectedOrder.revisionNotes}
                  </div>
                )}
              </div>
            )}

            {/* Owner / Admin / Staff Management Controls */}
            {isStaff && (
              <div className="space-y-4 pt-2 border-t border-slate-200 dark:border-slate-800">
                {isOwnerOrAdmin && selectedOrder.status === 'Pending Approval' && (
                  <div className="rounded-xl border border-amber-200 dark:border-amber-800/60 bg-amber-50/60 dark:bg-amber-950/20 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        Pending Owner / Admin Approval
                      </p>
                      <p className="text-[11px] text-slate-600 dark:text-slate-300">
                        Accepting activates both this service order and its linked delivery project.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleApproveOrder(selectedOrder)}
                      className="inline-flex items-center gap-1.5 px-3.5 h-9 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium shrink-0 disabled:opacity-50"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      Accept Order
                    </button>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">
                      Order Status
                    </label>
                    <select
                      disabled={saving}
                      value={selectedOrder.status}
                      onChange={(e) =>
                        void handleUpdateOrderField(
                          selectedOrder,
                          { status: e.target.value as OrderStatus },
                          `Changed order ${selectedOrder.orderNumber} status to ${e.target.value}.`
                        )
                      }
                      className="w-full h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    >
                      {ORDER_STATUSES.map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">
                      Assigned Manager
                    </label>
                    <select
                      disabled={saving}
                      value={selectedOrder.assignedManagerUid || ''}
                      onChange={(e) =>
                        void handleUpdateOrderField(
                          selectedOrder,
                          { assignedManagerUid: e.target.value },
                          `Assigned ${
                            staffMap.get(e.target.value)?.displayName || 'manager'
                          } to order ${selectedOrder.orderNumber}.`
                        )
                      }
                      className="w-full h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    >
                      <option value="">Unassigned</option>
                      {staff.map((m) => (
                        <option key={m.uid} value={m.uid}>
                          {m.displayName} ({m.role})
                          {staffEmailMap.get(m.uid) ? ` · ${staffEmailMap.get(m.uid)}` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Deliver Work Form */}
                <form
                  onSubmit={(e) => void handleDeliverOrder(e)}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3"
                >
                  <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                    <PackageCheck className="w-4 h-4 text-accent" />
                    Submit Final Deliverables to Client
                  </h4>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">
                      Deliverable Link (Drive / Figma / Docs / Loom)
                    </label>
                    <input
                      type="url"
                      maxLength={1000}
                      value={deliveryUrlDraft}
                      onChange={(e) => setDeliveryUrlDraft(e.target.value)}
                      placeholder="https://drive.google.com/..."
                      className="w-full h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Delivery Summary</label>
                    <textarea
                      rows={2}
                      maxLength={1500}
                      value={deliveryNoteDraft}
                      onChange={(e) => setDeliveryNoteDraft(e.target.value)}
                      placeholder="Summary of completed deliverables, credentials, or next steps..."
                      className="w-full p-2.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={saving}
                      className="px-4 h-9 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-medium disabled:opacity-50"
                    >
                      {saving ? 'Saving...' : 'Mark Delivered'}
                    </button>
                  </div>
                </form>
              </div>
            )}

            {/* Client Sign-off & Revision Controls */}
            {!isStaff && selectedOrder.status === 'Delivered' && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Review Delivery
                </h4>
                <textarea
                  rows={2}
                  maxLength={1500}
                  value={revisionNoteDraft}
                  onChange={(e) => setRevisionNoteDraft(e.target.value)}
                  placeholder="Optional feedback if requesting a revision..."
                  className="w-full p-2.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleClientDecision(selectedOrder, 'Revision Requested')}
                    className="px-3.5 h-9 rounded-lg border border-amber-300 dark:border-amber-700 text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/30 text-xs font-medium disabled:opacity-50"
                  >
                    Request Revision
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleClientDecision(selectedOrder, 'Completed')}
                    className="inline-flex items-center gap-1.5 px-4 h-9 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium disabled:opacity-50"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    Accept Delivery
                  </button>
                </div>
              </div>
            )}

            {!isStaff && selectedOrder.status === 'Pending Approval' && (
              <div className="flex justify-end pt-2 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleClientDecision(selectedOrder, 'Cancelled')}
                  className="inline-flex items-center gap-1.5 px-3.5 h-9 rounded-lg border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 text-xs font-medium disabled:opacity-50"
                >
                  <XCircle className="w-4 h-4" />
                  Cancel Pending Order
                </button>
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Delete Order Confirm */}
      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        size="sm"
        title="Delete Order"
        footer={
          <>
            <button
              type="button"
              onClick={() => setDeleteTarget(null)}
              className="px-4 h-9 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleDeleteOrder()}
              className="px-4 h-9 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-medium disabled:opacity-50"
            >
              Delete
            </button>
          </>
        }
      >
        <p className="text-sm text-slate-600 dark:text-slate-300">
          Permanently remove order <strong>{deleteTarget?.orderNumber}</strong> ({deleteTarget?.serviceName})?
        </p>
      </Modal>
    </div>
  );
};
