import React, { useCallback, useEffect, useState } from 'react';
import { Check, MessageSquareWarning, Plus, Trash2 } from 'lucide-react';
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
import { Modal } from '../components/ui/Modal';
import { StatusBadge } from '../components/ui/StatusBadge';
import { useToast } from '../components/ui/Toast';
import { getEffectiveClientIds } from '../utils/clientScope';
import { useUrlQueryState } from '../utils/urlQuery';
import {
  isOwnerOrAdminRole,
  isSalesOrManagerRole,
  isStaffRole,
  PRIORITIES,
  TASK_STATUSES,
  type CrmClient,
  type CrmProject,
  type CrmStaffPublic,
  type CrmTask,
  type CrmUser,
  type Priority,
  type TaskStatus,
} from '../types/crm';

interface TasksPageProps {
  searchQuery: string;
  initialProjectId?: string | null;
  onConsumeInitialProject?: () => void;
}

export const TasksPage: React.FC<TasksPageProps> = ({
  searchQuery,
  initialProjectId,
  onConsumeInitialProject,
}) => {
  const { profile } = useAuth();
  const { formatDate } = useTheme();
  const { hasCapability } = useSiteConfig();
  const { showToast } = useToast();

  const [tasks, setTasks] = useState<CrmTask[]>([]);
  const [projects, setProjects] = useState<CrmProject[]>([]);
  const [clients, setClients] = useState<CrmClient[]>([]);
  const [staff, setStaff] = useState<CrmStaffPublic[]>([]);
  const [staffEmailMap, setStaffEmailMap] = useState<Map<string, string>>(new Map());
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useUrlQueryState<'All' | TaskStatus>('tstatus', 'All');
  const [projectFilter, setProjectFilter] = useUrlQueryState<string>('project', 'All');

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<CrmTask | null>(null);
  const [form, setForm] = useState({
    projectId: '',
    title: '',
    description: '',
    assigneeUid: '',
    priority: 'Medium' as Priority,
    status: 'To Do' as TaskStatus,
    estimatedHours: '2',
    actualHours: '0',
    dueDate: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
  });

  const [reviewTask, setReviewTask] = useState<CrmTask | null>(null);
  const [feedback, setFeedback] = useState('');

  const isStaff = profile ? isStaffRole(profile.role) : false;
  const isOwnerOrAdmin = profile ? isOwnerOrAdminRole(profile.role) : false;
  const canDelete = profile
    ? isSalesOrManagerRole(profile.role) && hasCapability('delete_tasks', profile.role)
    : false;
  const canCreateTask = profile
    ? isStaff
      ? hasCapability('create_tasks', profile.role)
      : projects.length > 0
    : false;

  const canEditTask = (task: CrmTask) =>
    isStaff || Boolean(profile && task.createdBy && task.createdBy === profile.uid);

  const loadData = useCallback(async () => {
    if (!profile) return;
    setLoading(true);
    try {
      const staffRes = await listCollectionPage<CrmStaffPublic>('crm_staff_public', [], 50);
      setStaff(staffRes.items);

      if (isStaffRole(profile.role)) {
        const [tRes, pRes, cRes, uRes] = await Promise.all([
          listCollectionPage<CrmTask>('crm_tasks', [], 50),
          listCollectionPage<CrmProject>('crm_projects', [], 50),
          listCollectionPage<CrmClient>('crm_clients', [], 50),
          listCollectionPage<CrmUser>('crm_users', [], 150).catch(() => ({ items: [] as CrmUser[] })),
        ]);
        setTasks(tRes.items);
        setProjects(pRes.items);
        setClients(cRes.items);
        const emailMap = new Map<string, string>();
        for (const u of uRes.items) {
          if (u.uid && u.email) emailMap.set(u.uid, u.email);
        }
        setStaffEmailMap(emailMap);
      } else {
        const ids = getEffectiveClientIds(profile);
        if (ids.length > 0) {
          const [tRes, pRes] = await Promise.all([
            listCollectionPage<CrmTask>('crm_tasks', [where('clientId', 'in', ids)], 50),
            listCollectionPage<CrmProject>('crm_projects', [where('clientId', 'in', ids)], 25),
          ]);
          setTasks(tRes.items);
          setProjects(pRes.items);
        } else {
          setTasks([]);
          setProjects([]);
        }
      }
    } catch (err) {
      showToast('Failed to load tasks', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [profile, showToast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Pre-select project and open New Task modal when navigated from ProjectsPage
  useEffect(() => {
    if (!initialProjectId || loading) return;
    const match = projects.find((p) => p.id === initialProjectId);
    if (match) {
      setProjectFilter(match.id);
      if (canCreateTask) {
        setEditing(null);
        setForm({
          projectId: match.id,
          title: '',
          description: '',
          assigneeUid: isStaff ? profile?.uid || '' : '',
          priority: 'Medium',
          status: 'To Do',
          estimatedHours: isStaff ? '2' : '0',
          actualHours: '0',
          dueDate: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
        });
        setModalOpen(true);
      }
    }
    onConsumeInitialProject?.();
  }, [initialProjectId, loading, projects, isStaff, canCreateTask, profile?.uid, onConsumeInitialProject]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !form.projectId) return;
    const project = projects.find((p) => p.id === form.projectId);
    if (!project) return;

    try {
      if (editing) {
        const targetClient = clients.find((c) => c.id === project.clientId);
        if (isStaff) {
          await updateDocumentFields('crm_tasks', editing.id, {
            title: clampStr(form.title, 200),
            description: form.description.trim() ? clampStr(form.description, 2000) : undefined,
            assigneeUid: form.assigneeUid || undefined,
            priority: form.priority,
            status: form.status,
            estimatedHours: Math.max(0, Number(form.estimatedHours) || 0),
            actualHours: Math.max(0, Number(form.actualHours) || 0),
            dueDate: form.dueDate,
            updatedAt: serverTimestamp(),
          });
          if (form.status !== editing.status && (form.status === 'Client Review' || form.status === 'Done')) {
            void notifyActivity({
              eventType: 'task_approval',
              category: 'approval',
              priority: form.status === 'Client Review' ? 'important' : 'normal',
              title:
                form.status === 'Client Review'
                  ? `Ready for review: ${clampStr(form.title, 85)}`
                  : `Task completed: ${clampStr(form.title, 85)}`,
              body:
                form.status === 'Client Review'
                  ? `${profile.displayName} moved "${clampStr(form.title, 120)}" under ${project.name} to Client Review.`
                  : `${profile.displayName} completed "${clampStr(form.title, 120)}" under ${project.name}.`,
              linkTab: 'tasks',
              actorUid: profile.uid,
              actorName: profile.displayName,
              recipientUids: editing.createdBy ? [editing.createdBy] : [],
              recipientEmails: targetClient?.primaryEmail ? [targetClient.primaryEmail] : undefined,
              notifyAgencyLeadership: true,
              clientName: targetClient?.name,
              projectName: project.name,
              dueDate: form.dueDate,
            });
          } else if (form.assigneeUid && form.assigneeUid !== editing.assigneeUid) {
            void notifyActivity({
              eventType: 'task_created',
              category: 'task',
              title: `Task assigned: ${clampStr(form.title, 85)}`,
              body: `${profile.displayName} assigned you "${clampStr(form.title, 120)}" under ${project.name} (${form.priority} priority).`,
              linkTab: 'tasks',
              actorUid: profile.uid,
              actorName: profile.displayName,
              recipientUids: [form.assigneeUid],
              clientName: targetClient?.name,
              projectName: project.name,
              dueDate: form.dueDate,
              skipEmail: true,
            });
          }
        } else if (editing.createdBy === profile.uid) {
          await updateDocumentFields('crm_tasks', editing.id, {
            title: clampStr(form.title, 200),
            description: form.description.trim() ? clampStr(form.description, 2000) : undefined,
            priority: form.priority,
            dueDate: form.dueDate,
            updatedAt: serverTimestamp(),
          });
        } else {
          return;
        }
        showToast('Task updated', 'success');
      } else {
        const id = makeId('tsk');
        if (isStaff) {
          await createDocumentWithId('crm_tasks', id, {
            id,
            projectId: project.id,
            clientId: project.clientId,
            title: clampStr(form.title, 200),
            description: form.description.trim() ? clampStr(form.description, 2000) : undefined,
            assigneeUid: form.assigneeUid || undefined,
            priority: form.priority,
            status: form.status,
            estimatedHours: Math.max(0, Number(form.estimatedHours) || 0),
            actualHours: Math.max(0, Number(form.actualHours) || 0),
            dueDate: form.dueDate,
            clientApprovalStatus: 'Pending',
            createdBy: profile.uid,
            updatedAt: serverTimestamp(),
          });
        } else {
          // Client task request under their assigned project (strictly scoped by Firestore rules)
          await createDocumentWithId('crm_tasks', id, {
            id,
            projectId: project.id,
            clientId: project.clientId,
            title: clampStr(form.title, 200),
            description: form.description.trim() ? clampStr(form.description, 2000) : undefined,
            priority: form.priority,
            status: 'To Do',
            estimatedHours: 0,
            actualHours: 0,
            dueDate: form.dueDate,
            clientApprovalStatus: 'Pending',
            createdBy: profile.uid,
            updatedAt: serverTimestamp(),
          });
        }
        await writeAuditLog({
          action: isStaff ? 'CREATE_TASK' : 'CLIENT_ADD_TASK',
          entityType: 'crm_tasks',
          entityId: id,
          summary: `${isStaff ? 'Created' : 'Client requested'} task "${clampStr(form.title, 120)}" under ${project.name}.`,
        });
        void notifyActivity({
          eventType: 'task_created',
          category: 'task',
          title: isStaff ? `New task: ${clampStr(form.title, 80)}` : `Client task request: ${clampStr(form.title, 80)}`,
          body: `${profile.displayName} added "${clampStr(form.title, 140)}" under ${project.name} (${form.priority} priority).`,
          linkTab: 'tasks',
          actorUid: profile.uid,
          actorName: profile.displayName,
          recipientUids: form.assigneeUid ? [form.assigneeUid] : [],
          notifyAgencyLeadership: !isStaff,
          projectName: project.name,
          dueDate: form.dueDate,
        });
        showToast(isStaff ? 'Task created' : 'Task added to project', 'success');
      }
      setModalOpen(false);
      await loadData();
    } catch (err) {
      showToast('Save failed', 'error', err instanceof Error ? err.message : undefined);
    }
  };

  const submitClientReview = async (decision: 'Approved' | 'Changes Requested') => {
    if (!reviewTask || !profile) return;
    try {
      await updateDocumentFields('crm_tasks', reviewTask.id, {
        clientApprovalStatus: decision,
        clientFeedback: feedback.trim() ? clampStr(feedback, 2000) : undefined,
        status: decision === 'Approved' ? 'Done' : 'In Progress',
        updatedAt: serverTimestamp(),
      });
      void notifyActivity({
        eventType: 'task_approval',
        category: 'approval',
        title: `Deliverable ${decision}: ${reviewTask.title}`,
        body: feedback.trim()
          ? `${profile.displayName} marked "${reviewTask.title}" as ${decision}. Note: ${feedback.trim().slice(0, 180)}`
          : `${profile.displayName} marked "${reviewTask.title}" as ${decision}.`,
        linkTab: 'tasks',
        actorUid: profile.uid,
        actorName: profile.displayName,
        recipientUids: [reviewTask.assigneeUid, reviewTask.createdBy].filter((x): x is string => Boolean(x)),
        notifyAgencyLeadership: true,
        projectName: projectName(reviewTask.projectId),
      });
      showToast(
        decision === 'Approved' ? 'Deliverable approved' : 'Feedback submitted',
        'success'
      );
      setReviewTask(null);
      setFeedback('');
      await loadData();
    } catch (err) {
      showToast('Review update failed', 'error', err instanceof Error ? err.message : undefined);
    }
  };

  const projectName = (id: string) => projects.find((p) => p.id === id)?.name || id;
  const projectWithClient = (id: string) => {
    const p = projects.find((x) => x.id === id);
    if (!p) return id;
    if (!isStaff) return p.name;
    const c = clients.find((x) => x.id === p.clientId);
    if (!c) return p.name;
    return `${p.name} — ${c.name}${c.primaryEmail ? ` (${c.primaryEmail})` : ''}`;
  };
  const staffLabel = (uid?: string) => {
    if (!uid) return 'Unassigned';
    const name = staff.find((s) => s.uid === uid)?.displayName || 'Staff';
    if (!isStaff) return name;
    const email = staffEmailMap.get(uid);
    return email ? `${name} (${email})` : name;
  };

  const filtered = tasks.filter((t) => {
    if (statusFilter !== 'All' && t.status !== statusFilter) return false;
    if (projectFilter !== 'All' && t.projectId !== projectFilter) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      return (
        t.title.toLowerCase().includes(q) ||
        projectWithClient(t.projectId).toLowerCase().includes(q) ||
        staffLabel(t.assigneeUid).toLowerCase().includes(q)
      );
    }
    return true;
  });

  const columns: ColumnDef<CrmTask>[] = [
    {
      key: 'title',
      header: 'Task & Project',
      render: (r) => (
        <div className="min-w-0">
          <p className="font-medium text-slate-900 dark:text-slate-100 truncate">{r.title}</p>
          <p className="text-xs text-slate-500 truncate">
            {projectWithClient(r.projectId)} · {staffLabel(r.assigneeUid)}
            {profile && r.createdBy === profile.uid && !isStaff ? ' · Added by you' : ''}
          </p>
        </div>
      ),
    },
    { key: 'priority', header: 'Priority', render: (r) => <StatusBadge status={r.priority} /> },
    { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> },
    {
      key: 'hours',
      header: 'Hours',
      align: 'right',
      render: (r) => (
        <span className="font-mono tabular-nums text-xs text-slate-600 dark:text-slate-300">
          {r.actualHours}/{r.estimatedHours}h
        </span>
      ),
    },
    {
      key: 'approval',
      header: 'Client Approval',
      render: (r) => <StatusBadge status={r.clientApprovalStatus} />,
    },
    {
      key: 'due',
      header: 'Due',
      render: (r) => <span className="font-mono text-xs text-slate-500">{formatDate(r.dueDate)}</span>,
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (r) => (
        <div className="flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            onClick={() => {
              setReviewTask(r);
              setFeedback(r.clientFeedback || '');
            }}
            className="px-2.5 py-1.5 text-xs font-medium rounded-md text-accent hover:bg-accent-soft whitespace-nowrap"
          >
            {isStaff ? 'Approval' : 'Review'}
          </button>
          {canDelete && (
            <button
              type="button"
              onClick={() => {
                if (!profile) return;
                if (isOwnerOrAdmin) {
                  void deleteDocumentById('crm_tasks', r.id).then(() => loadData());
                } else {
                  void submitApprovalRequest({
                    type: 'delete_request',
                    action: 'delete',
                    entityType: 'crm_tasks',
                    entityId: r.id,
                    clientId: r.clientId,
                    title: `Delete task: ${r.title}`,
                    summary: `${profile.displayName} requested permanent deletion of task "${r.title}".`,
                    previousValues: { title: r.title, status: r.status, dueDate: r.dueDate },
                    requester: profile,
                    projectName: projectName(r.projectId),
                  }).then(() => showToast('Deletion submitted for Owner/Admin approval', 'info'));
                }
              }}
              className="p-2 text-slate-400 hover:text-rose-600"
              aria-label="Delete task"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 p-1 bg-slate-200/60 dark:bg-slate-800/70 rounded-full overflow-x-auto max-w-full no-scrollbar">
            {(['All', ...TASK_STATUSES] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setStatusFilter(s)}
                className={`px-4 py-2 min-h-[38px] text-xs font-semibold rounded-full whitespace-nowrap transition-colors ${
                  statusFilter === s
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {s}
              </button>
            ))}
          </div>

          {projects.length > 0 && (
            <select
              value={projectFilter}
              onChange={(e) => setProjectFilter(e.target.value)}
              aria-label="Filter by project"
              className="h-9 px-3.5 text-xs rounded-full border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 w-full sm:w-auto min-w-0 max-w-full sm:max-w-[260px] truncate"
            >
              <option value="All">All Projects</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {projectWithClient(p.id)}
                </option>
              ))}
            </select>
          )}
        </div>

        {canCreateTask && (
          <button
            type="button"
            onClick={() => {
              setEditing(null);
              setForm({
                projectId: projectFilter !== 'All' ? projectFilter : projects[0]?.id || '',
                title: '',
                description: '',
                assigneeUid: isStaff ? profile?.uid || '' : '',
                priority: 'Medium',
                status: 'To Do',
                estimatedHours: isStaff ? '2' : '0',
                actualHours: '0',
                dueDate: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
              });
              setModalOpen(true);
            }}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-medium whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            {isStaff ? 'New Task' : 'Add Project Task'}
          </button>
        )}
      </div>

      {!isStaff && projects.length === 0 && !loading && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 text-xs text-slate-600 dark:text-slate-400">
          Once your account manager assigns a project to your account, you can add tasks and approve deliverables right here.
        </div>
      )}

      <DataTable
        columns={columns}
        data={filtered}
        loading={loading}
        onRowClick={(row) => {
          if (canEditTask(row)) {
            setEditing(row);
            setForm({
              projectId: row.projectId,
              title: row.title,
              description: row.description || '',
              assigneeUid: row.assigneeUid || '',
              priority: row.priority,
              status: row.status,
              estimatedHours: String(row.estimatedHours),
              actualHours: String(row.actualHours),
              dueDate: row.dueDate,
            });
            setModalOpen(true);
          } else {
            setReviewTask(row);
            setFeedback(row.clientFeedback || '');
          }
        }}
        emptyTitle="No tasks found"
        emptyDescription={
          isStaff
            ? 'Tasks track execution hours, statuses, and client approvals.'
            : 'Click "Add Project Task" above to submit a new request under one of your projects.'
        }
      />

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Edit Task' : isStaff ? 'New Task' : 'Add Task Under Project'}
        footer={
          <>
            <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700">
              Cancel
            </button>
            <button type="submit" form="task-form" className="px-4 py-2 text-xs font-medium rounded-lg bg-accent hover:bg-accent-hover text-white">
              {editing ? 'Save Changes' : isStaff ? 'Save Task' : 'Add Task'}
            </button>
          </>
        }
      >
        <form id="task-form" onSubmit={(e) => void handleSave(e)} className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          {!editing && (
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Project</label>
              <select
                required
                value={form.projectId}
                onChange={(e) => setForm({ ...form, projectId: e.target.value })}
                className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              >
                <option value="">Select project...</option>
                {projects.map((p) => <option key={p.id} value={p.id}>{projectWithClient(p.id)}</option>)}
              </select>
            </div>
          )}
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Title</label>
            <input
              required
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              placeholder={isStaff ? 'Audit Core Web Vitals' : 'e.g. Update homepage headline & CTA'}
              className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>

          {isStaff && (
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Assignee</label>
              <select
                value={form.assigneeUid}
                onChange={(e) => setForm({ ...form, assigneeUid: e.target.value })}
                className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              >
                <option value="">Unassigned</option>
                {staff.map((s) => (
                  <option key={s.uid} value={s.uid}>
                    {staffEmailMap.get(s.uid) ? `${s.displayName} (${staffEmailMap.get(s.uid)})` : s.displayName}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Priority</label>
            <select
              value={form.priority}
              onChange={(e) => setForm({ ...form, priority: e.target.value as Priority })}
              className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              {PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </div>

          {isStaff && (
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Status</label>
              <select
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value as TaskStatus })}
                className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              >
                {TASK_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              {isStaff ? 'Due Date' : 'Target Date'}
            </label>
            <input
              type="date"
              required
              value={form.dueDate}
              onChange={(e) => setForm({ ...form, dueDate: e.target.value })}
              className="w-full h-10 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>

          {isStaff && (
            <>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Estimated Hours</label>
                <input
                  type="number"
                  min="0"
                  step="0.5"
                  value={form.estimatedHours}
                  onChange={(e) => setForm({ ...form, estimatedHours: e.target.value })}
                  className="w-full h-10 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Actual Hours</label>
                <input
                  type="number"
                  min="0"
                  step="0.5"
                  value={form.actualHours}
                  onChange={(e) => setForm({ ...form, actualHours: e.target.value })}
                  className="w-full h-10 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
            </>
          )}

          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              {isStaff ? 'Description' : 'Details / Instructions'}
            </label>
            <textarea
              rows={3}
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              placeholder={isStaff ? 'Scope, links, acceptance criteria...' : 'Share details, links, or notes for our team...'}
              className="w-full p-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(reviewTask)}
        onClose={() => setReviewTask(null)}
        title={`Deliverable Review · ${reviewTask?.title || ''}`}
      >
        <div className="space-y-4">
          <div className="text-xs text-slate-600 dark:text-slate-400">
            Current Approval: <StatusBadge status={reviewTask?.clientApprovalStatus || 'Pending'} />
          </div>
          {reviewTask?.description && (
            <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
              {reviewTask.description}
            </p>
          )}
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Feedback / Approval Note
            </label>
            <textarea
              rows={3}
              value={feedback}
              onChange={(e) => setFeedback(e.target.value)}
              placeholder="Optional notes or revision requests..."
              className="w-full p-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => void submitClientReview('Approved')}
              className="flex-1 inline-flex items-center justify-center gap-1.5 h-10 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium"
            >
              <Check className="w-4 h-4" />
              Approve Deliverable
            </button>
            <button
              type="button"
              onClick={() => void submitClientReview('Changes Requested')}
              className="flex-1 inline-flex items-center justify-center gap-1.5 h-10 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 text-xs font-medium"
            >
              <MessageSquareWarning className="w-4 h-4" />
              Request Changes
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
