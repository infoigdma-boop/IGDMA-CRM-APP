import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  Clock,
  Eye,
  EyeOff,
  Layers,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Store,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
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
import { calculateOrderDeposit, loadPaymentConfig } from '../services/paymentConfigService';
import { createOrderKickoffChat } from '../services/ichatService';
import { ServiceDetailModal } from '../components/services/ServiceDetailModal';
import { ServiceEditorModal } from '../components/services/ServiceEditorModal';
import { OrderKickoffModal } from '../components/services/OrderKickoffModal';
import { Modal } from '../components/ui/Modal';
import { useToast } from '../components/ui/Toast';
import { getEffectiveClientIds } from '../utils/clientScope';
import { useUrlQueryState } from '../utils/urlQuery';
import {
  getCategoryVisual,
  SERVICE_INSPIRATION_PACKS,
  type MarketplaceInspirationPack,
} from '../config/serviceMarketplace';
import {
  DEFAULT_PAYMENT_CONFIG,
  isOwnerOrAdminRole,
  isSalesOrManagerRole,
  isStaffRole,
  PRIORITIES,
  type CrmClient,
  type CrmOrder,
  type CrmService,
  type CrmServiceTemplate,
  type PaymentConfig,
  type Priority,
  type ServicePackageTier,
  type ServiceTemplateTask,
} from '../types/crm';

export type ServicesView = 'marketplace' | 'manage' | 'inspiration';

interface ServicesPageProps {
  searchQuery?: string;
  initialView?: ServicesView;
  onViewChange?: (view: ServicesView) => void;
  onNavigateToProjects?: () => void;
  onNavigateToOrders?: () => void;
  onNavigateToFinance?: () => void;
  onOpenChatRoom?: (roomId: string) => void;
}

const BILLING_SHORT: Record<string, string> = {
  'one-time': 'fixed',
  monthly: '/ mo',
  quarterly: '/ qtr',
};

export const ServicesPage: React.FC<ServicesPageProps> = ({
  searchQuery = '',
  initialView,
  onViewChange,
  onNavigateToProjects,
  onNavigateToOrders,
  onNavigateToFinance,
  onOpenChatRoom,
}) => {
  const { profile, ensureClientWorkspace } = useAuth();
  const { hasCapability } = useSiteConfig();
  const { showToast } = useToast();

  const isStaff = profile ? isStaffRole(profile.role) : false;
  const canManage = profile
    ? isOwnerOrAdminRole(profile.role) && hasCapability('manage_services', profile.role)
    : false;
  const canOrderProject = profile
    ? !isStaff || (isSalesOrManagerRole(profile.role) && hasCapability('manage_projects', profile.role))
    : false;

  const resolveView = (candidate?: ServicesView): ServicesView => {
    if (!canManage) return 'marketplace';
    return candidate || 'marketplace';
  };
  const [view, setView] = useState<ServicesView>(() => resolveView(initialView));

  useEffect(() => {
    if (initialView) {
      const next = resolveView(initialView);
      if (next !== view) setView(next);
    }
  }, [initialView, canManage]); // eslint-disable-line react-hooks/exhaustive-deps

  const selectView = (next: ServicesView) => {
    const allowed = resolveView(next);
    setView(allowed);
    onViewChange?.(allowed);
  };
  const [services, setServices] = useState<CrmService[]>([]);
  const [templates, setTemplates] = useState<CrmServiceTemplate[]>([]);
  const [clients, setClients] = useState<CrmClient[]>([]);
  const [paymentConfig, setPaymentConfig] = useState<PaymentConfig>(DEFAULT_PAYMENT_CONFIG);
  const [loading, setLoading] = useState(true);

  const [localSearch, setLocalSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useUrlQueryState<string>('scat', 'All');
  const [billingFilter, setBillingFilter] = useUrlQueryState<'all' | 'one-time' | 'monthly' | 'quarterly'>('sbill', 'all');
  const [sortBy, setSortBy] = useUrlQueryState<'featured' | 'price_asc' | 'price_desc'>('ssort', 'featured');

  const [detailService, setDetailService] = useState<CrmService | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingService, setEditingService] = useState<CrmService | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CrmService | null>(null);
  const [installingPackKey, setInstallingPackKey] = useState<string | null>(null);

  // Task blueprint modal
  const [tplService, setTplService] = useState<CrmService | null>(null);
  const [tplTasks, setTplTasks] = useState<ServiceTemplateTask[]>([]);
  const [tplSaving, setTplSaving] = useState(false);

  // Fiverr-style Order Kickoff & Talk First Modal
  const [kickoffOrder, setKickoffOrder] = useState<{
    order: CrmOrder;
    invoiceId?: string | null;
    chatRoomId?: string | null;
    depositAmount: number;
    depositPercent: number;
  } | null>(null);

  const loadData = useCallback(async () => {
    if (!profile) return;
    setLoading(true);
    try {
      const jobs: Promise<unknown>[] = [
        listCollectionPage<CrmService>('crm_services', [], 100).then((res) =>
          setServices(res.items)
        ),
        loadPaymentConfig().then((cfg) => setPaymentConfig(cfg)),
      ];
      if (isStaffRole(profile.role)) {
        jobs.push(
          listCollectionPage<CrmServiceTemplate>('crm_service_templates', [], 100).then((res) =>
            setTemplates(res.items)
          ),
          listCollectionPage<CrmClient>('crm_clients', [], 50).then((res) => setClients(res.items))
        );
      } else {
        const ids = getEffectiveClientIds(profile);
        if (ids.length > 0) {
          jobs.push(
            listCollectionPage<CrmClient>(
              'crm_clients',
              [where('id', 'in', ids)],
              25
            ).then((res) => setClients(res.items))
          );
        } else {
          setClients([]);
        }
        setTemplates([]);
      }
      await Promise.all(jobs);
    } catch (err) {
      showToast('Could not load services', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [profile, showToast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (loading || services.length === 0) return;
    try {
      const pendingId = sessionStorage.getItem('igdma_pending_service_id');
      if (!pendingId) return;
      const found = services.find((s) => s.id === pendingId && s.active);
      sessionStorage.removeItem('igdma_pending_service_id');
      if (found) {
        setDetailService(found);
      }
    } catch {
      // ignore storage errors
    }
  }, [loading, services]);

  const categories = useMemo(() => {
    const visible = canManage ? services : services.filter((s) => s.active);
    const set = new Set<string>();
    for (const s of visible) set.add(s.category);
    return ['All', ...Array.from(set).sort()];
  }, [services, canManage]);

  const combinedQuery = (localSearch || searchQuery).trim().toLowerCase();

  const marketplaceServices = useMemo(() => {
    const base = services.filter((s) => s.active);
    const filtered = base.filter((s) => {
      if (categoryFilter !== 'All' && s.category !== categoryFilter) return false;
      if (billingFilter !== 'all' && s.billingCycle !== billingFilter) return false;
      if (!combinedQuery) return true;
      return (
        s.name.toLowerCase().includes(combinedQuery) ||
        s.category.toLowerCase().includes(combinedQuery) ||
        (s.tagline || '').toLowerCase().includes(combinedQuery) ||
        s.description.toLowerCase().includes(combinedQuery) ||
        (s.tags || []).some((t) => t.toLowerCase().includes(combinedQuery))
      );
    });
    return filtered.sort((a, b) => {
      if (sortBy === 'price_asc') return a.defaultRateUsd - b.defaultRateUsd;
      if (sortBy === 'price_desc') return b.defaultRateUsd - a.defaultRateUsd;
      if (Boolean(b.featured) !== Boolean(a.featured)) return b.featured ? 1 : -1;
      return a.name.localeCompare(b.name);
    });
  }, [services, categoryFilter, billingFilter, combinedQuery, sortBy]);

  const existingNameSet = useMemo(
    () => new Set(services.map((s) => s.name.trim().toLowerCase())),
    [services]
  );

  const openNewService = () => {
    setEditingService({
      id: makeId('svc'),
      name: '',
      category: 'SEO',
      defaultRateUsd: 950,
      billingCycle: 'one-time',
      description: '',
      active: true,
      deliveryDays: 7,
      revisions: '2 revisions',
      featured: false,
      deliverables: [],
      tags: [],
    });
    setEditorOpen(true);
  };

  const handleSaveService = async (svc: CrmService) => {
    if (!canManage) return;
    try {
      await createDocumentWithId('crm_services', svc.id, svc as unknown as Record<string, unknown>);
      await writeAuditLog({
        action: 'UPSERT_SERVICE',
        entityType: 'crm_services',
        entityId: svc.id,
        summary: `Saved marketplace service "${svc.name}" ($${svc.defaultRateUsd} ${svc.billingCycle}).`,
      });
      showToast('Service published', 'success');
      await loadData();
    } catch (err) {
      showToast('Failed to save service', 'error', err instanceof Error ? err.message : undefined);
      throw err;
    }
  };

  const handleToggleActive = async (svc: CrmService) => {
    if (!canManage) return;
    try {
      await updateDocumentFields('crm_services', svc.id, { active: !svc.active });
      await loadData();
      showToast(`${svc.name} ${!svc.active ? 'published' : 'hidden'}`, 'success');
    } catch {
      showToast('Could not update service visibility', 'error');
    }
  };

  const handleToggleFeatured = async (svc: CrmService) => {
    if (!canManage) return;
    try {
      await updateDocumentFields('crm_services', svc.id, { featured: !svc.featured });
      await loadData();
      showToast(`${svc.name} ${!svc.featured ? 'featured' : 'unfeatured'}`, 'success');
    } catch {
      showToast('Could not update featured state', 'error');
    }
  };

  const handleDeleteService = async () => {
    if (!canManage || !deleteTarget) return;
    try {
      await deleteDocumentById('crm_services', deleteTarget.id);
      await writeAuditLog({
        action: 'DELETE_SERVICE',
        entityType: 'crm_services',
        entityId: deleteTarget.id,
        summary: `Deleted service "${deleteTarget.name}".`,
      });
      setDeleteTarget(null);
      await loadData();
      showToast('Service removed', 'success');
    } catch {
      showToast('Could not delete service', 'error');
    }
  };

  const handleInstallPack = async (pack: MarketplaceInspirationPack) => {
    if (!canManage) return;
    setInstallingPackKey(pack.key);
    try {
      const id = `svc_${pack.key}`;
      const svcPayload: Record<string, unknown> = {
        id,
        name: pack.name,
        category: pack.category,
        defaultRateUsd: pack.defaultRateUsd,
        billingCycle: pack.billingCycle,
        description: pack.description,
        active: true,
        tagline: pack.tagline,
        deliveryDays: pack.deliveryDays,
        revisions: pack.revisions,
        featured: pack.featured,
        deliverables: pack.deliverables,
        tags: pack.tags,
        packages: pack.packages,
      };
      await createDocumentWithId('crm_services', id, svcPayload);
      if (pack.starterTasks.length > 0) {
        await createDocumentWithId('crm_service_templates', `tpl_${id}`.slice(0, 120), {
          id: `tpl_${id}`.slice(0, 120),
          serviceId: id,
          tasks: pack.starterTasks,
        });
      }
      await writeAuditLog({
        action: 'INSTALL_SERVICE_PACK',
        entityType: 'crm_services',
        entityId: id,
        summary: `Added inspiration service "${pack.name}" with 3 pricing tiers & ${pack.starterTasks.length} starter tasks.`,
      });
      await loadData();
      showToast(`Added "${pack.name}"`, 'success', 'Now live in your Services Marketplace.');
    } catch (err) {
      showToast('Could not add service pack', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setInstallingPackKey(null);
    }
  };

  const handleOrderService = async (payload: {
    service: CrmService;
    selectedPackage?: ServicePackageTier;
    clientId: string;
    projectName: string;
    requirements?: string;
    priceUsd: number;
    deliveryDays: number;
    spawnTemplate: boolean;
  }) => {
    if (!profile) return;
    let resolvedClientId = payload.clientId;
    if (!resolvedClientId && !isStaff) {
      const provisioned = await ensureClientWorkspace();
      if (!provisioned) {
        showToast('Could not activate workspace', 'error', 'Please refresh and try again.');
        return;
      }
      resolvedClientId = provisioned;
    }
    if (!resolvedClientId) {
      showToast('Select a client account', 'error');
      return;
    }

    const projectId = makeId('prj');
    const orderId = makeId('ord');
    const orderNumber = `ORD-${Date.now().toString().slice(-6)}`;
    const approvalId = !isStaff ? makeId('apr') : undefined;
    const startDate = new Date().toISOString().slice(0, 10);
    const dueDays = payload.deliveryDays > 0 ? payload.deliveryDays : 30;
    const dueDate = new Date(Date.now() + dueDays * 86400000).toISOString().slice(0, 10);
    const finalName = payload.selectedPackage
      ? `${payload.projectName} (${payload.selectedPackage.tier})`
      : payload.projectName;

    const depositCalc = calculateOrderDeposit(
      payload.service.billingCycle,
      payload.priceUsd,
      payload.requirements?.includes('Milestone Payment') ? 'milestone' : 'full',
      paymentConfig.rules,
    );

    const invId = makeId('inv');
    const invoiceNumber = `INV-${orderNumber.replace('ORD-', '')}`;
    const defaultDueDays = Math.max(1, paymentConfig.rules.defaultDueDays || 7);
    const invoiceDueDate = new Date(Date.now() + defaultDueDays * 86400000).toISOString().slice(0, 10);
    const invoiceTotal = depositCalc.depositAmount;
    const isMonthly = payload.service.billingCycle === 'monthly';
    const lineDesc = isMonthly
      ? `${payload.service.name} (Month 1: 50% Kickoff Deposit) — Order ${orderNumber}`
      : depositCalc.depositPercent < 100
        ? `${payload.service.name} (${depositCalc.depositPercent}% Milestone Kickoff Deposit) — Order ${orderNumber}`
        : `${payload.service.name} (Full 100% Upfront Payment) — Order ${orderNumber}`;

    await createDocumentWithId('crm_projects', projectId, {
      id: projectId,
      clientId: resolvedClientId,
      serviceId: payload.service.id,
      name: clampStr(finalName, 160),
      status: 'Planning',
      approvalStatus: isStaff ? 'Approved' : 'Pending Approval',
      ...(approvalId ? { approvalId } : {}),
      startDate,
      dueDate,
      budgetUsd: Math.max(0, payload.priceUsd),
      managerUid: profile.uid,
      createdAt: serverTimestamp(),
    });

    await createDocumentWithId('crm_invoices', invId, {
      id: invId,
      invoiceNumber,
      clientId: resolvedClientId,
      projectId,
      currency: 'USD',
      lineItems: [
        {
          id: makeId('li'),
          description: clampStr(lineDesc, 160),
          quantity: 1,
          unitPrice: invoiceTotal,
          total: invoiceTotal,
        },
      ],
      subtotal: invoiceTotal,
      taxRate: 0,
      taxAmount: 0,
      total: invoiceTotal,
      status: 'Sent',
      issueDate: startDate,
      dueDate: invoiceDueDate,
      createdAt: serverTimestamp(),
    });

    await createDocumentWithId('crm_orders', orderId, {
      id: orderId,
      orderNumber,
      serviceId: payload.service.id,
      serviceName: clampStr(payload.service.name, 140),
      ...(payload.selectedPackage ? { packageTier: payload.selectedPackage.tier } : {}),
      billingCycle: payload.service.billingCycle,
      clientId: resolvedClientId,
      projectId,
      invoiceId: invId,
      orderedByUid: profile.uid,
      orderedByName: clampStr(profile.displayName || profile.email, 120),
      orderedByEmail: clampStr(profile.email, 200),
      ...(isStaff ? { assignedManagerUid: profile.uid } : {}),
      priceUsd: Math.max(0, payload.priceUsd),
      deliveryDays: dueDays,
      dueDate,
      ...(payload.requirements ? { requirements: clampStr(payload.requirements, 2000) } : {}),
      revisionsUsed: 0,
      status: isStaff ? 'Accepted' : 'Pending Approval',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    let spawned = 0;
    if (payload.spawnTemplate && isStaff) {
      const tpl = templates.find((t) => t.serviceId === payload.service.id);
      if (tpl) {
        for (const task of tpl.tasks) {
          const tId = makeId('tsk');
          const taskDue = new Date(Date.now() + (task.dayOffset || 7) * 86400000)
            .toISOString()
            .slice(0, 10);
          await createDocumentWithId('crm_tasks', tId, {
            id: tId,
            projectId,
            clientId: resolvedClientId,
            title: clampStr(task.title, 200),
            priority: task.priority,
            status: 'To Do',
            estimatedHours: task.estimatedHours,
            actualHours: 0,
            dueDate: taskDue,
            clientApprovalStatus: 'Pending',
            createdBy: profile.uid,
            updatedAt: serverTimestamp(),
          });
          spawned++;
        }
      }
    }

    // If no template tasks spawned, auto-populate starter workflow tasks so the client immediately sees progress in dashboard
    if (spawned === 0) {
      const defaultTasks = [
        { title: `Requirements & Scope Alignment (Talk First)`, offsetDays: 1, est: isStaff ? 4 : 0 },
        { title: `Creative Strategy & Planning`, offsetDays: 3, est: isStaff ? 8 : 0 },
        { title: `Execution & Initial Deliverable Production`, offsetDays: Math.max(4, dueDays - 2), est: isStaff ? 16 : 0 },
        { title: `Review, QA & Deliverable Sign-Off`, offsetDays: dueDays, est: isStaff ? 4 : 0 },
      ];
      for (const dt of defaultTasks) {
        const tId = makeId('tsk');
        const taskDue = new Date(Date.now() + dt.offsetDays * 86400000).toISOString().slice(0, 10);
        await createDocumentWithId('crm_tasks', tId, {
          id: tId,
          projectId,
          clientId: resolvedClientId,
          title: clampStr(dt.title, 200),
          priority: 'Medium',
          status: 'To Do',
          estimatedHours: dt.est,
          actualHours: 0,
          dueDate: taskDue,
          clientApprovalStatus: 'Pending',
          createdBy: profile.uid,
          updatedAt: serverTimestamp(),
        });
        spawned++;
      }
    }

    const targetClient = clients.find((c) => c.id === resolvedClientId);

    let chatRoomId: string | null = null;
    try {
      chatRoomId = await createOrderKickoffChat({
        orderId,
        orderNumber,
        serviceName: payload.service.name,
        packageTier: payload.selectedPackage?.tier,
        projectName: finalName,
        priceUsd: payload.priceUsd,
        depositAmount: depositCalc.depositAmount,
        depositPercent: depositCalc.depositPercent,
        deliveryDays: dueDays,
        requirements: payload.requirements,
        billingCycle: payload.service.billingCycle,
        clientId: resolvedClientId,
        clientName: targetClient?.name,
        actorUid: profile.uid,
        actorName: profile.displayName || profile.email,
      });
    } catch (chatErr) {
      console.warn('Could not auto-create chat room for order:', chatErr);
    }

    if (!isStaff && approvalId) {
      await submitApprovalRequest({
        id: approvalId,
        type: 'service_order',
        action: 'create_project',
        entityType: 'crm_projects',
        entityId: projectId,
        clientId: resolvedClientId,
        title: `Service order ${orderNumber}: ${clampStr(finalName, 110)}`,
        summary: `${profile.displayName} placed order ${orderNumber} for "${finalName}" ($${payload.priceUsd.toLocaleString()}, ${dueDays}d delivery) — invoice ${invoiceNumber} created.`,
        proposedValues: {
          name: clampStr(finalName, 160),
          clientId: resolvedClientId,
          budgetUsd: Math.max(0, payload.priceUsd),
          startDate,
          dueDate,
          status: 'Planning',
        },
        requester: profile,
        projectName: finalName,
        clientName: targetClient?.name,
        dueDate,
      });
    } else {
      await writeAuditLog({
        action: 'CREATE_SERVICE_ORDER',
        entityType: 'crm_orders',
        entityId: orderId,
        summary: `Placed service order ${orderNumber} ("${finalName}", $${payload.priceUsd}) with invoice ${invoiceNumber}.`,
      });
      void notifyActivity({
        eventType: 'order_placed',
        category: 'order',
        priority: 'important',
        title: `Order ${orderNumber}: ${clampStr(finalName, 70)}`,
        body: `${profile.displayName} created service order ${orderNumber} for "${finalName}" ($${payload.priceUsd.toLocaleString()}) with invoice ${invoiceNumber} and ${spawned} tasks.`,
        linkTab: 'orders',
        actorUid: profile.uid,
        actorName: profile.displayName,
        notifyAgencyLeadership: true,
        recipientEmails: targetClient?.primaryEmail ? [targetClient.primaryEmail] : undefined,
        clientName: targetClient?.name,
        projectName: finalName,
        dueDate,
      });
    }

    showToast(
      isStaff ? `Order ${orderNumber} created` : `Order ${orderNumber} submitted`,
      'success',
      `Invoice ${invoiceNumber} generated ($${depositCalc.depositAmount.toLocaleString()}) · Project & chat room ready.`,
    );

    const createdOrderObj: CrmOrder = {
      id: orderId,
      orderNumber,
      serviceId: payload.service.id,
      serviceName: payload.service.name,
      packageTier: payload.selectedPackage?.tier,
      billingCycle: payload.service.billingCycle,
      clientId: resolvedClientId,
      projectId,
      invoiceId: invId,
      orderedByUid: profile.uid,
      orderedByName: profile.displayName || profile.email,
      orderedByEmail: profile.email,
      priceUsd: payload.priceUsd,
      deliveryDays: dueDays,
      dueDate,
      requirements: payload.requirements,
      revisionsUsed: 0,
      status: isStaff ? 'Accepted' : 'Pending Approval',
      createdAt: null,
      updatedAt: null,
    };

    setKickoffOrder({
      order: createdOrderObj,
      invoiceId: invId,
      chatRoomId,
      depositAmount: depositCalc.depositAmount,
      depositPercent: depositCalc.depositPercent,
    });
  };

  const openTemplateModal = (svc: CrmService) => {
    const existing = templates.find((t) => t.serviceId === svc.id);
    setTplService(svc);
    setTplTasks(existing ? [...existing.tasks] : []);
  };

  const handleSaveTemplate = async () => {
    if (!tplService || !canManage) return;
    setTplSaving(true);
    try {
      const existing = templates.find((t) => t.serviceId === tplService.id);
      const id = existing ? existing.id : `tpl_${tplService.id}`.slice(0, 120);
      const cleaned = tplTasks
        .filter((t) => t.title.trim())
        .slice(0, 30)
        .map((t) => ({
          title: clampStr(t.title, 160),
          estimatedHours: Math.max(0.5, Number(t.estimatedHours) || 1),
          priority: t.priority,
          dayOffset: Math.max(1, Number(t.dayOffset) || 1),
        }));
      await createDocumentWithId('crm_service_templates', id, {
        id,
        serviceId: tplService.id,
        tasks: cleaned,
      });
      await loadData();
      setTplService(null);
      showToast('Task blueprint saved', 'success');
    } catch {
      showToast('Failed to save blueprint', 'error');
    } finally {
      setTplSaving(false);
    }
  };

  const activeTemplate = detailService
    ? templates.find((t) => t.serviceId === detailService.id) || null
    : null;

  return (
    <div className="space-y-5">
      {/* Header & Mode Switcher */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <Store className="w-5 h-5 text-accent" />
            Services Marketplace
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {isStaff
              ? 'Browse packaged agency services, add Upwork/Fiverr-style listings, and launch client projects in one click.'
              : 'Explore packaged growth services, compare Basic / Standard / Pro tiers, and order directly into your workspace.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {canManage && (
            <div className="inline-flex p-1 rounded-full bg-slate-200/70 dark:bg-slate-800/80 gap-1">
              <button
                type="button"
                onClick={() => selectView('marketplace')}
                className={`px-4 py-2 min-h-[38px] rounded-full text-xs font-semibold whitespace-nowrap transition-colors ${
                  view === 'marketplace'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-2xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Marketplace
              </button>
              <button
                type="button"
                onClick={() => selectView('manage')}
                className={`px-4 py-2 min-h-[38px] rounded-full text-xs font-semibold whitespace-nowrap transition-colors ${
                  view === 'manage'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-2xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Manage ({services.length})
              </button>
              <button
                type="button"
                onClick={() => selectView('inspiration')}
                className={`inline-flex items-center gap-1.5 px-4 py-2 min-h-[38px] rounded-full text-xs font-semibold whitespace-nowrap transition-colors ${
                  view === 'inspiration'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-2xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" />
                Templates
              </button>
            </div>
          )}

          {canManage && (
            <button
              type="button"
              onClick={openNewService}
              className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[38px] rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-semibold whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              New Service
            </button>
          )}
        </div>
      </div>

      {/* VIEW 1: Marketplace Catalog */}
      {view === 'marketplace' && (
        <div className="space-y-4">
          {/* Filter Bar */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 space-y-3">
            <div className="flex flex-col sm:flex-row gap-2.5">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  value={localSearch}
                  onChange={(e) => setLocalSearch(e.target.value)}
                  placeholder="Search services, deliverables, or tags (e.g. SEO, Ads, Shopify)..."
                  className="w-full h-9 pl-9 pr-3 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                />
              </div>
              <div className="grid grid-cols-2 sm:flex sm:items-center gap-2.5 shrink-0 min-w-0">
                <select
                  value={billingFilter}
                  onChange={(e) => setBillingFilter(e.target.value as typeof billingFilter)}
                  className="h-9 px-3 text-xs rounded-full sm:rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 w-full sm:w-auto min-w-0 max-w-full truncate"
                >
                  <option value="all">All Pricing Models</option>
                  <option value="one-time">Fixed / One-Time</option>
                  <option value="monthly">Monthly Retainer</option>
                  <option value="quarterly">Quarterly</option>
                </select>
                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
                  className="h-9 px-3 text-xs rounded-full sm:rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 w-full sm:w-auto min-w-0 max-w-full truncate"
                >
                  <option value="featured">Sort: Featured</option>
                  <option value="price_asc">Price: Low to High</option>
                  <option value="price_desc">Price: High to Low</option>
                </select>
              </div>
            </div>

            <div className="flex items-center gap-2 overflow-x-auto pb-0.5 no-scrollbar">
              {categories.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategoryFilter(cat)}
                  className={`px-4 py-2 min-h-[36px] rounded-full text-xs font-semibold border whitespace-nowrap shrink-0 transition-colors ${
                    categoryFilter === cat
                      ? 'bg-slate-900 dark:bg-accent border-slate-900 dark:border-accent text-white shadow-2xs'
                      : 'bg-slate-50 dark:bg-slate-800/80 border-slate-200 dark:border-slate-700/80 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          {loading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <div
                  key={i}
                  className="h-64 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 animate-pulse"
                />
              ))}
            </div>
          ) : marketplaceServices.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-2">
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                No matching services found
              </p>
              <p className="text-xs text-slate-500">
                {canManage
                  ? 'Try clearing filters, creating a new service, or adding packs from the Templates tab.'
                  : 'Try clearing your search or choosing another category.'}
              </p>
              {canManage && (
                <button
                  type="button"
                  onClick={() => selectView('inspiration')}
                  className="mt-2 inline-flex items-center gap-1.5 px-4 py-2 min-h-[38px] rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-semibold"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Browse Marketplace Templates
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {marketplaceServices.map((svc) => {
                const visual = getCategoryVisual(svc.category);
                const pkgCount = svc.packages?.length || 0;
                const tplCount = templates.find((t) => t.serviceId === svc.id)?.tasks.length || 0;
                return (
                  <div
                    key={svc.id}
                    onClick={() => setDetailService(svc)}
                    className="group cursor-pointer rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden hover:border-accent/60 hover:shadow-md transition-all flex flex-col"
                  >
                    {/* Card Visual Header */}
                    {svc.coverImageUrl ? (
                      <div className="relative h-36 overflow-hidden border-b border-slate-100 dark:border-slate-800">
                        <img
                          src={svc.coverImageUrl}
                          alt={svc.name}
                          className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-300"
                        />
                      </div>
                    ) : (
                      <div className={`h-28 bg-gradient-to-br ${visual.bg} p-4 flex flex-col justify-between border-b border-slate-100 dark:border-slate-800`}>
                        <div className="flex items-center justify-between gap-2">
                          <span className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-medium ${visual.badge}`}>
                            {svc.category}
                          </span>
                          {svc.featured && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                              <Sparkles className="w-3 h-3" />
                              Featured
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-3 text-[11px] text-slate-600 dark:text-slate-300">
                          <span className="inline-flex items-center gap-1">
                            <Clock className="w-3 h-3" />
                            {svc.deliveryDays && svc.deliveryDays > 0 ? `${svc.deliveryDays}d delivery` : 'Ongoing'}
                          </span>
                          {pkgCount > 0 && (
                            <span className="inline-flex items-center gap-1">
                              <Layers className="w-3 h-3" />
                              {pkgCount} tiers
                            </span>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Body */}
                    <div className="p-4 flex-1 flex flex-col gap-2.5">
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 group-hover:text-accent transition-colors line-clamp-2">
                        {svc.name}
                      </h3>
                      <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-2 leading-relaxed">
                        {svc.tagline || svc.description}
                      </p>

                      {svc.deliverables && svc.deliverables.length > 0 && (
                        <ul className="space-y-1 pt-1">
                          {svc.deliverables.slice(0, 2).map((d, i) => (
                            <li key={i} className="flex items-start gap-1.5 text-[11px] text-slate-600 dark:text-slate-300">
                              <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                              <span className="line-clamp-1">{d}</span>
                            </li>
                          ))}
                        </ul>
                      )}

                      <div className="mt-auto pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                        <div>
                          <p className="text-[10px] uppercase tracking-wide text-slate-400">
                            {pkgCount > 0 ? 'Starting at' : 'Package rate'}
                          </p>
                          <p className="text-sm font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                            ${svc.defaultRateUsd.toLocaleString()}
                            <span className="text-[11px] font-normal text-slate-500 ml-1">
                              {BILLING_SHORT[svc.billingCycle] || ''}
                            </span>
                          </p>
                        </div>

                        <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                          {canManage && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingService(svc);
                                setEditorOpen(true);
                              }}
                              aria-label={`Edit ${svc.name}`}
                              className="w-8 h-8 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 flex items-center justify-center"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setDetailService(svc)}
                            className="px-3 h-8 rounded-lg bg-slate-900 dark:bg-accent hover:bg-accent dark:hover:bg-accent-hover text-white text-xs font-medium whitespace-nowrap"
                          >
                            {isStaff ? 'View' : 'Order'}
                          </button>
                        </div>
                      </div>
                      {isStaff && tplCount > 0 && (
                        <p className="text-[10px] text-slate-400 -mt-1">
                          Includes {tplCount} automated starter task{tplCount === 1 ? '' : 's'}
                        </p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* VIEW 2: Manage Catalog (Owner / Admin) */}
      {view === 'manage' && canManage && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                All Service Listings
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Control visibility, featured highlights, 3-tier pricing, and task blueprints.
              </p>
            </div>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {services.map((svc) => {
              const tplCount = templates.find((t) => t.serviceId === svc.id)?.tasks.length || 0;
              return (
                <div
                  key={svc.id}
                  className="px-5 py-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                        {svc.name}
                      </p>
                      {svc.featured && (
                        <Sparkles className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                      )}
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                      {svc.category} · ${svc.defaultRateUsd.toLocaleString()} {svc.billingCycle} ·{' '}
                      {svc.packages?.length ? `${svc.packages.length} tiers` : 'Single rate'} ·{' '}
                      {tplCount} blueprint tasks ·{' '}
                      <span className={svc.active ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'}>
                        {svc.active ? 'Live' : 'Hidden'}
                      </span>
                    </p>
                  </div>

                  <div className="flex items-center gap-1.5 flex-wrap shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleToggleFeatured(svc)}
                      className={`px-2.5 h-8 rounded-lg border text-xs font-medium inline-flex items-center gap-1 ${
                        svc.featured
                          ? 'border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      <Sparkles className="w-3 h-3" />
                      {svc.featured ? 'Featured' : 'Feature'}
                    </button>
                    <button
                      type="button"
                      onClick={() => openTemplateModal(svc)}
                      className="px-2.5 h-8 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      Blueprint
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingService(svc);
                        setEditorOpen(true);
                      }}
                      className="px-2.5 h-8 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleToggleActive(svc)}
                      className="px-2.5 h-8 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1"
                    >
                      {svc.active ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                      {svc.active ? 'Hide' : 'Show'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(svc)}
                      className="w-8 h-8 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 flex items-center justify-center"
                      aria-label={`Delete ${svc.name}`}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
            {services.length === 0 && (
              <p className="px-5 py-8 text-center text-xs text-slate-500">
                No services yet. Add one manually or import from Templates.
              </p>
            )}
          </div>
        </div>
      )}

      {/* VIEW 3: Upwork / Fiverr-Inspired Service Templates Library */}
      {view === 'inspiration' && canManage && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Marketplace Inspiration Library
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Proven Upwork &amp; Fiverr-style digital agency service packages—complete with Basic / Standard / Pro tiers, deliverables, and task blueprints. Click <strong>Add to Catalog</strong> to publish instantly and customize anytime.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {SERVICE_INSPIRATION_PACKS.map((pack) => {
              const alreadyAdded = existingNameSet.has(pack.name.trim().toLowerCase());
              const visual = getCategoryVisual(pack.category);
              return (
                <div
                  key={pack.key}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-col gap-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[10px] font-medium ${visual.badge}`}>
                        {pack.category}
                      </span>
                      <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mt-1.5">
                        {pack.name}
                      </h4>
                    </div>
                    <span className="text-xs font-mono font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap">
                      ${pack.packages[0].priceUsd.toLocaleString()}–${pack.packages[2].priceUsd.toLocaleString()}
                    </span>
                  </div>

                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    {pack.tagline}
                  </p>

                  <div className="grid grid-cols-3 gap-2 pt-1">
                    {pack.packages.map((tier) => (
                      <div
                        key={tier.tier}
                        className="rounded-lg bg-slate-50 dark:bg-slate-950/50 border border-slate-100 dark:border-slate-800 p-2 text-center"
                      >
                        <p className="text-[10px] font-medium text-slate-500">{tier.tier}</p>
                        <p className="text-xs font-bold font-mono text-slate-900 dark:text-slate-100">
                          ${tier.priceUsd.toLocaleString()}
                        </p>
                      </div>
                    ))}
                  </div>

                  <div className="mt-auto pt-2 flex items-center justify-between gap-2 border-t border-slate-100 dark:border-slate-800">
                    <span className="text-[11px] text-slate-500">
                      {pack.deliverables.length} deliverables · {pack.starterTasks.length} starter tasks
                    </span>
                    <button
                      type="button"
                      disabled={installingPackKey === pack.key}
                      onClick={() => void handleInstallPack(pack)}
                      className={`px-3 h-8 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 ${
                        alreadyAdded
                          ? 'border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                          : 'bg-accent hover:bg-accent-hover text-white'
                      }`}
                    >
                      {alreadyAdded ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                          Update Pack
                        </>
                      ) : (
                        <>
                          <Plus className="w-3.5 h-3.5" />
                          {installingPackKey === pack.key ? 'Adding...' : 'Add to Catalog'}
                        </>
                      )}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Detail & Order Modal */}
      <ServiceDetailModal
        open={Boolean(detailService)}
        service={detailService}
        template={activeTemplate}
        clients={clients}
        paymentConfig={paymentConfig}
        isStaff={isStaff}
        canOrderProject={canOrderProject}
        onClose={() => setDetailService(null)}
        onOrder={handleOrderService}
      />

      {/* Fiverr-Style Order Confirmation & Talk First Modal */}
      <OrderKickoffModal
        open={Boolean(kickoffOrder)}
        order={kickoffOrder?.order || null}
        invoiceId={kickoffOrder?.invoiceId}
        chatRoomId={kickoffOrder?.chatRoomId}
        depositAmount={kickoffOrder?.depositAmount || 0}
        depositPercent={kickoffOrder?.depositPercent || 100}
        paymentConfig={paymentConfig}
        onClose={() => setKickoffOrder(null)}
        onGoToChat={(roomId) => {
          setKickoffOrder(null);
          if (onOpenChatRoom) {
            onOpenChatRoom(roomId);
          } else {
            onNavigateToProjects?.();
          }
        }}
        onGoToFinance={() => {
          setKickoffOrder(null);
          if (onNavigateToFinance) {
            onNavigateToFinance();
          } else {
            onNavigateToOrders?.();
          }
        }}
        onGoToDashboard={() => {
          setKickoffOrder(null);
          if (onNavigateToProjects) {
            onNavigateToProjects();
          } else {
            onNavigateToOrders?.();
          }
        }}
      />

      {/* Service Studio Editor Modal */}
      <ServiceEditorModal
        open={editorOpen}
        service={editingService}
        onClose={() => {
          setEditorOpen(false);
          setEditingService(null);
        }}
        onSave={handleSaveService}
      />

      {/* Task Blueprint Modal */}
      <Modal
        open={Boolean(tplService)}
        onClose={() => setTplService(null)}
        size="lg"
        title={tplService ? `Task Blueprint: ${tplService.name}` : 'Task Blueprint'}
        description="Starter tasks auto-generated when staff launch a project from this service."
        footer={
          <>
            <button
              type="button"
              onClick={() => setTplService(null)}
              className="px-4 h-9 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={tplSaving}
              onClick={() => void handleSaveTemplate()}
              className="px-4 h-9 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-medium disabled:opacity-50"
            >
              {tplSaving ? 'Saving...' : 'Save Blueprint'}
            </button>
          </>
        }
      >
        <div className="space-y-3">
          {tplTasks.map((t, i) => (
            <div key={i} className="grid grid-cols-1 sm:grid-cols-[1fr_76px_112px_76px_36px] gap-2 items-center">
              <input
                type="text"
                placeholder="Task title"
                value={t.title}
                onChange={(e) =>
                  setTplTasks((prev) => prev.map((row, idx) => (idx === i ? { ...row, title: e.target.value } : row)))
                }
                className="h-9 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
              />
              <input
                type="number"
                min={0.5}
                step={0.5}
                value={t.estimatedHours}
                onChange={(e) =>
                  setTplTasks((prev) =>
                    prev.map((row, idx) => (idx === i ? { ...row, estimatedHours: Number(e.target.value) || 1 } : row))
                  )
                }
                className="h-9 px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
              />
              <select
                value={t.priority}
                onChange={(e) =>
                  setTplTasks((prev) =>
                    prev.map((row, idx) => (idx === i ? { ...row, priority: e.target.value as Priority } : row))
                  )
                }
                className="h-9 px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
              >
                {PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
              <input
                type="number"
                min={1}
                value={t.dayOffset}
                onChange={(e) =>
                  setTplTasks((prev) =>
                    prev.map((row, idx) => (idx === i ? { ...row, dayOffset: Number(e.target.value) || 1 } : row))
                  )
                }
                className="h-9 px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
              />
              <button
                type="button"
                onClick={() => setTplTasks((prev) => prev.filter((_, idx) => idx !== i))}
                className="w-9 h-9 rounded-lg text-slate-400 hover:text-rose-600 flex items-center justify-center"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          ))}
          <button
            type="button"
            onClick={() =>
              setTplTasks((prev) => [...prev, { title: '', estimatedHours: 2, priority: 'Medium', dayOffset: 3 }])
            }
            className="inline-flex items-center gap-1.5 px-3 h-9 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Task Row
          </button>
        </div>
      </Modal>

      {/* Delete Confirm Modal */}
      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        size="sm"
        title="Delete Service"
        footer={
          <>
            <button type="button" onClick={() => setDeleteTarget(null)} className="px-4 h-9 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium">
              Cancel
            </button>
            <button type="button" onClick={() => void handleDeleteService()} className="px-4 h-9 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-medium">
              Delete
            </button>
          </>
        }
      >
        <p className="text-sm text-slate-600 dark:text-slate-300">
          Remove <strong>{deleteTarget?.name}</strong> from your Services Marketplace? Existing projects linked to it will stay intact.
        </p>
      </Modal>
    </div>
  );
};
