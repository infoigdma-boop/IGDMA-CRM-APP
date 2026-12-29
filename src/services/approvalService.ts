import {
  clampStr,
  createDocumentWithId,
  deleteDocumentById,
  getDocumentById,
  listCollectionPage,
  makeId,
  serverTimestamp,
  updateDocumentFields,
  where,
  writeAuditLog,
} from './firestoreService';
import { notifyActivity } from './notificationService';
import {
  isOwnerOrAdminRole,
  type ApprovalEntityType,
  type ApprovalRequestType,
  type CrmApprovalRequest,
  type CrmOrder,
  type CrmProject,
  type CrmServiceTemplate,
  type CrmUser,
} from '../types/crm';

const ENTITY_ALLOWED_UPDATE_KEYS: Record<ApprovalEntityType, Set<string>> = {
  crm_projects: new Set([
    'clientId',
    'name',
    'serviceId',
    'status',
    'approvalStatus',
    'approvalId',
    'approvalNote',
    'startDate',
    'dueDate',
    'budgetUsd',
    'managerUid',
  ]),
  crm_deals: new Set([
    'title',
    'companyId',
    'contactId',
    'leadId',
    'valueUsd',
    'currency',
    'stage',
    'probability',
    'expectedCloseDate',
    'ownerUid',
  ]),
  crm_clients: new Set([
    'name',
    'companyId',
    'primaryEmail',
    'country',
    'currency',
    'status',
    'totalRetainerUsd',
  ]),
  crm_invoices: new Set([
    'invoiceNumber',
    'clientId',
    'projectId',
    'currency',
    'lineItems',
    'subtotal',
    'taxRate',
    'taxAmount',
    'total',
    'status',
    'issueDate',
    'dueDate',
  ]),
  crm_expenses: new Set(['category', 'vendor', 'amount', 'currency', 'date', 'description', 'recordedBy']),
  crm_tasks: new Set([
    'projectId',
    'clientId',
    'title',
    'description',
    'assigneeUid',
    'priority',
    'status',
    'estimatedHours',
    'actualHours',
    'dueDate',
    'clientApprovalStatus',
    'clientFeedback',
  ]),
};

function sanitizeEntityFields(
  entityType: ApprovalEntityType,
  values: Record<string, unknown> | undefined
): Record<string, unknown> {
  const allowed = ENTITY_ALLOWED_UPDATE_KEYS[entityType];
  const out: Record<string, unknown> = {};
  if (!values || !allowed) return out;
  for (const [k, v] of Object.entries(values)) {
    if (v !== undefined && allowed.has(k)) {
      out[k] = v;
    }
  }
  return out;
}

export interface SubmitApprovalParams {
  id?: string;
  type: ApprovalRequestType;
  action: 'create_project' | 'create' | 'update' | 'delete';
  entityType: ApprovalEntityType;
  entityId: string;
  clientId?: string;
  title: string;
  summary: string;
  previousValues?: Record<string, unknown>;
  proposedValues?: Record<string, unknown>;
  requester: CrmUser;
  projectName?: string;
  clientName?: string;
  dueDate?: string;
}

export async function submitApprovalRequest(params: SubmitApprovalParams): Promise<string> {
  const id = params.id ? clampStr(params.id, 128) : makeId('apr');

  const payload: Record<string, unknown> = {
    id,
    type: params.type,
    action: params.action,
    entityType: params.entityType,
    entityId: clampStr(params.entityId, 128),
    ...(params.clientId ? { clientId: clampStr(params.clientId, 128) } : {}),
    title: clampStr(params.title, 180),
    summary: clampStr(params.summary, 600),
    ...(params.previousValues ? { previousValues: params.previousValues } : {}),
    ...(params.proposedValues ? { proposedValues: params.proposedValues } : {}),
    requestedByUid: params.requester.uid,
    requestedByName: clampStr(params.requester.displayName || params.requester.email, 120),
    requestedByEmail: clampStr(params.requester.email, 200),
    requestedByRole: params.requester.role,
    status: 'Pending',
    createdAt: serverTimestamp(),
  };

  await createDocumentWithId('crm_approvals', id, payload);

  await writeAuditLog({
    action: 'SUBMIT_APPROVAL_REQUEST',
    entityType: params.entityType,
    entityId: params.entityId,
    summary: `${params.requester.displayName} (${params.requester.role}) requested approval: ${clampStr(params.title, 160)}`,
  });

  const isOrder = params.type === 'service_order';
  void notifyActivity({
    eventType: isOrder
      ? 'order_placed'
      : params.type === 'client_project'
      ? 'project_created'
      : 'approval_update',
    category: isOrder ? 'order' : 'approval',
    priority: 'important',
    title: isOrder ? clampStr(params.title, 110) : `Approval needed: ${clampStr(params.title, 90)}`,
    body: `${params.requester.displayName} (${params.requester.role}) submitted a request waiting for Owner/Admin approval: ${clampStr(params.summary, 280)}`,
    linkTab: isOrder ? 'orders' : 'approvals',
    actorUid: params.requester.uid,
    actorName: params.requester.displayName,
    notifyAgencyLeadership: true,
    clientName: params.clientName,
    projectName: params.projectName,
    dueDate: params.dueDate,
  });

  return id;
}

export async function approveRequest(
  req: CrmApprovalRequest,
  reviewer: CrmUser,
  reviewNote?: string
): Promise<{ spawnedTasks: number }> {
  if (!isOwnerOrAdminRole(reviewer.role)) {
    throw new Error('Only Owner or Admin can approve requests.');
  }

  let spawnedTasks = 0;
  const cleanNote = reviewNote?.trim() ? clampStr(reviewNote, 500) : undefined;

  if (req.type === 'client_project' || req.type === 'service_order') {
    const project = await getDocumentById<CrmProject>('crm_projects', req.entityId);
    const updatePatch: Record<string, unknown> = {
      approvalStatus: 'Approved',
      ...(cleanNote ? { approvalNote: cleanNote } : {}),
    };
    if (project && project.status === 'On Hold') {
      updatePatch.status = 'Planning';
    }
    await updateDocumentFields('crm_projects', req.entityId, updatePatch);

    // Sync matching service order when a service_order approval is approved
    if (req.type === 'service_order') {
      try {
        const orderRes = await listCollectionPage<CrmOrder>(
          'crm_orders',
          [where('projectId', '==', req.entityId)],
          5
        );
        for (const ord of orderRes.items) {
          if (ord.status === 'Pending Approval') {
            await updateDocumentFields('crm_orders', ord.id, {
              status: 'Accepted',
              updatedAt: serverTimestamp(),
            });
          }
        }
      } catch {
        // Non-blocking sync
      }
    }

    // Auto-spawn starter tasks from service blueprint upon Owner/Admin approval
    if (project?.serviceId) {
      const tplRes = await listCollectionPage<CrmServiceTemplate>(
        'crm_service_templates',
        [where('serviceId', '==', project.serviceId)],
        5
      );
      const tpl = tplRes.items[0];
      if (tpl && Array.isArray(tpl.tasks) && tpl.tasks.length > 0) {
        const existingTasks = await listCollectionPage('crm_tasks', [where('projectId', '==', project.id)], 5);
        if (existingTasks.items.length === 0) {
          const baseMs = project.startDate ? new Date(project.startDate).getTime() || Date.now() : Date.now();
          for (const task of tpl.tasks) {
            const tId = makeId('tsk');
            const due = new Date(baseMs + (task.dayOffset || 7) * 86400000).toISOString().slice(0, 10);
            await createDocumentWithId('crm_tasks', tId, {
              id: tId,
              projectId: project.id,
              clientId: project.clientId,
              title: clampStr(task.title, 200),
              priority: task.priority,
              status: 'To Do',
              estimatedHours: task.estimatedHours,
              actualHours: 0,
              dueDate: due,
              clientApprovalStatus: 'Pending',
              createdBy: reviewer.uid,
              updatedAt: serverTimestamp(),
            });
            spawnedTasks++;
          }
        }
      }
    }
  } else if (req.action === 'delete') {
    await deleteDocumentById(req.entityType, req.entityId);
  } else if (req.action === 'create') {
    const cleanCreate = sanitizeEntityFields(req.entityType, req.proposedValues);
    await createDocumentWithId(req.entityType, req.entityId, {
      id: req.entityId,
      ...cleanCreate,
      createdAt: serverTimestamp(),
    });
  } else if (req.action === 'update') {
    const cleanUpdate = sanitizeEntityFields(req.entityType, req.proposedValues);
    if (req.entityType === 'crm_tasks') {
      cleanUpdate.updatedAt = serverTimestamp();
    }
    if (Object.keys(cleanUpdate).length > 0) {
      await updateDocumentFields(req.entityType, req.entityId, cleanUpdate);
    }

    // If marking an invoice Paid from an approved payment request, also record payment if requested
    if (
      req.entityType === 'crm_invoices' &&
      req.proposedValues?.status === 'Paid' &&
      req.proposedValues?._recordPayment &&
      typeof req.proposedValues._recordPayment === 'object'
    ) {
      const p = req.proposedValues._recordPayment as Record<string, unknown>;
      const payId = makeId('pay');
      await createDocumentWithId('crm_payments', payId, {
        id: payId,
        invoiceId: req.entityId,
        clientId: String(p.clientId || req.clientId || ''),
        amount: Math.max(0.01, Number(p.amount) || 0),
        currency: String(p.currency || 'USD'),
        method: String(p.method || 'Bank Transfer'),
        ...(p.reference ? { reference: clampStr(String(p.reference), 140) } : {}),
        paidAt: String(p.paidAt || new Date().toISOString().slice(0, 10)),
        createdAt: serverTimestamp(),
      });
    }
  }

  await updateDocumentFields('crm_approvals', req.id, {
    status: 'Approved',
    reviewedByUid: reviewer.uid,
    reviewedByName: clampStr(reviewer.displayName || reviewer.email, 120),
    ...(cleanNote ? { reviewNote: cleanNote } : {}),
    reviewedAt: serverTimestamp(),
  });

  await writeAuditLog({
    action: 'APPROVE_REQUEST',
    entityType: req.entityType,
    entityId: req.entityId,
    summary: `Approved "${clampStr(req.title, 120)}" requested by ${req.requestedByName}${spawnedTasks ? ` (${spawnedTasks} starter tasks created)` : ''}.`,
  });

  void notifyActivity({
    eventType: req.type === 'service_order' ? 'order_updated' : 'approval_update',
    category: req.type === 'service_order' ? 'order' : 'approval',
    priority: 'important',
    title: `Approved: ${clampStr(req.title, 95)}`,
    body: `${reviewer.displayName} (${reviewer.role}) approved your request "${req.title}".${cleanNote ? ` Note: ${cleanNote}` : ''}`,
    linkTab: req.type === 'service_order' ? 'orders' : req.type === 'client_project' ? 'projects' : 'approvals',
    actorUid: reviewer.uid,
    actorName: reviewer.displayName,
    recipientUids: [req.requestedByUid],
    recipientEmails: req.requestedByEmail ? [req.requestedByEmail] : undefined,
  });

  return { spawnedTasks };
}

export async function rejectRequest(
  req: CrmApprovalRequest,
  reviewer: CrmUser,
  reviewNote: string
): Promise<void> {
  if (!isOwnerOrAdminRole(reviewer.role)) {
    throw new Error('Only Owner or Admin can reject requests.');
  }
  const cleanNote = clampStr(reviewNote || 'Declined by agency leadership', 500);

  if (req.type === 'client_project' || req.type === 'service_order') {
    await updateDocumentFields('crm_projects', req.entityId, {
      approvalStatus: 'Rejected',
      status: 'On Hold',
      approvalNote: cleanNote,
    });
    if (req.type === 'service_order') {
      try {
        const orderRes = await listCollectionPage<CrmOrder>(
          'crm_orders',
          [where('projectId', '==', req.entityId)],
          5
        );
        for (const ord of orderRes.items) {
          if (ord.status === 'Pending Approval') {
            await updateDocumentFields('crm_orders', ord.id, {
              status: 'Cancelled',
              updatedAt: serverTimestamp(),
            });
          }
        }
      } catch {
        // Non-blocking sync
      }
    }
  }

  await updateDocumentFields('crm_approvals', req.id, {
    status: 'Rejected',
    reviewedByUid: reviewer.uid,
    reviewedByName: clampStr(reviewer.displayName || reviewer.email, 120),
    reviewNote: cleanNote,
    reviewedAt: serverTimestamp(),
  });

  await writeAuditLog({
    action: 'REJECT_REQUEST',
    entityType: req.entityType,
    entityId: req.entityId,
    summary: `Rejected "${clampStr(req.title, 120)}" requested by ${req.requestedByName}: ${cleanNote}`,
  });

  void notifyActivity({
    eventType: req.type === 'service_order' ? 'order_updated' : 'approval_update',
    category: req.type === 'service_order' ? 'order' : 'approval',
    priority: 'urgent',
    title: `Not approved: ${clampStr(req.title, 90)}`,
    body: `${reviewer.displayName} (${reviewer.role}) declined "${req.title}". Reason: ${cleanNote}`,
    linkTab: req.type === 'service_order' ? 'orders' : req.type === 'client_project' ? 'projects' : 'approvals',
    actorUid: reviewer.uid,
    actorName: reviewer.displayName,
    recipientUids: [req.requestedByUid],
    recipientEmails: req.requestedByEmail ? [req.requestedByEmail] : undefined,
  });
}

export async function cancelApprovalRequest(req: CrmApprovalRequest, actor: CrmUser): Promise<void> {
  if (req.requestedByUid !== actor.uid) {
    throw new Error('You can only withdraw your own pending requests.');
  }
  await updateDocumentFields('crm_approvals', req.id, {
    status: 'Cancelled',
    reviewedAt: serverTimestamp(),
  });
  await writeAuditLog({
    action: 'CANCEL_APPROVAL_REQUEST',
    entityType: req.entityType,
    entityId: req.entityId,
    summary: `${actor.displayName} withdrew approval request "${clampStr(req.title, 120)}".`,
  });
}
