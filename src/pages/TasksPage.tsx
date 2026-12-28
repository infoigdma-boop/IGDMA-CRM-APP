import React, { useCallback, useEffect, useState } from 'react';
import { Check, MessageSquareWarning, Plus, Trash2 } from 'lucide-react';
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
} from '../services/firestoreService';
import { DataTable, type ColumnDef } from '../components/ui/DataTable';
import { Modal } from '../components/ui/Modal';
import { StatusBadge } from '../components/ui/StatusBadge';
import { useToast } from '../components/ui/Toast';
import {
  isSalesOrManagerRole,
  isStaffRole,
  PRIORITIES,
  TASK_STATUSES,
  type CrmProject,
  type CrmStaffPublic,
  type CrmTask,
  type Priority,
  type TaskStatus,
} from '../types/crm';

interface TasksPageProps {
  searchQuery: string;
}

export const TasksPage: React.FC<TasksPageProps> = ({ searchQuery }) => {
  const { profile } = useAuth();
  const { formatDate } = useTheme();
  const { showToast } = useToast();

  const [tasks, setTasks] = useState<CrmTask[]>([]);
  const [projects, setProjects] = useState<CrmProject[]>([]);
  const [staff, setStaff] = useState<CrmStaffPublic[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<'All' | TaskStatus>('All');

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
  const canDelete = profile ? isSalesOrManagerRole(profile.role) : false;

  const loadData = useCallback(async () => {
    if (!profile) return;
    setLoading(true);
    try {
      const staffRes = await listCollectionPage<CrmStaffPublic>('crm_staff_public', [], 50);
      setStaff(staffRes.items);

      if (isStaffRole(profile.role)) {
        const [tRes, pRes] = await Promise.all([
          listCollectionPage<CrmTask>('crm_tasks', [], 50),
          listCollectionPage<CrmProject>('crm_projects', [], 50),
        ]);
        setTasks(tRes.items);
        setProjects(pRes.items);
      } else if (profile.clientIds.length > 0) {
        const ids = profile.clientIds.slice(0, 10);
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
    } catch (err) {
      showToast('Failed to load tasks', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [profile, showToast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isStaff || !form.projectId) return;
    const project = projects.find((p) => p.id === form.projectId);
    if (!project) return;
    try {
      if (editing) {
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
        showToast('Task updated', 'success');
      } else {
        const id = makeId('tsk');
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
          updatedAt: serverTimestamp(),
        });
        showToast('Task created', 'success');
      }
      setModalOpen(false);
      await loadData();
    } catch (err) {
      showToast('Save failed', 'error', err instanceof Error ? err.message : undefined);
    }
  };

  const submitClientReview = async (decision: 'Approved' | 'Changes Requested') => {
    if (!reviewTask) return;
    try {
      await updateDocumentFields('crm_tasks', reviewTask.id, {
        clientApprovalStatus: decision,
        clientFeedback: feedback.trim() ? clampStr(feedback, 2000) : undefined,
        status: decision === 'Approved' ? 'Done' : 'In Progress',
        updatedAt: serverTimestamp(),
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
  const staffName = (uid?: string) =>
    uid ? staff.find((s) => s.uid === uid)?.displayName || 'Staff' : 'Unassigned';

  const filtered = tasks.filter((t) => {
    if (statusFilter !== 'All' && t.status !== statusFilter) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      return t.title.toLowerCase().includes(q) || projectName(t.projectId).toLowerCase().includes(q);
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
            {projectName(r.projectId)} · {staffName(r.assigneeUid)}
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
            className="px-2.5 py-1.5 text-xs font-medium rounded-md text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/40 whitespace-nowrap"
          >
            {isStaff ? 'Approval' : 'Review'}
          </button>
          {canDelete && (
            <button
              type="button"
              onClick={() => void deleteDocumentById('crm_tasks', r.id).then(() => loadData())}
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
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-200/60 dark:bg-slate-800/70 rounded-lg overflow-x-auto max-w-full">
          {(['All', ...TASK_STATUSES] as const).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setStatusFilter(s)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
                statusFilter === s
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {s}
            </button>
          ))}
        </div>

        {isStaff && (
          <button
            type="button"
            onClick={() => {
              setEditing(null);
              setForm({
                projectId: projects[0]?.id || '',
                title: '',
                description: '',
                assigneeUid: profile?.uid || '',
                priority: 'Medium',
                status: 'To Do',
                estimatedHours: '2',
                actualHours: '0',
                dueDate: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
              });
              setModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            New Task
          </button>
        )}
      </div>

      <DataTable
        columns={columns}
        data={filtered}
        loading={loading}
        onRowClick={
          isStaff
            ? (row) => {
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
              }
            : undefined
        }
        emptyTitle="No tasks found"
        emptyDescription="Tasks track execution hours, statuses, and client approvals."
      />

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Edit Task' : 'New Task'}
        footer={
          <>
            <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700">
              Cancel
            </button>
            <button type="submit" form="task-form" className="px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 text-white">
              Save Task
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
                {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </div>
          )}
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Title</label>
            <input
              required
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Assignee</label>
            <select
              value={form.assigneeUid}
              onChange={(e) => setForm({ ...form, assigneeUid: e.target.value })}
              className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              <option value="">Unassigned</option>
              {staff.map((s) => <option key={s.uid} value={s.uid}>{s.displayName}</option>)}
            </select>
          </div>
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
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Due Date</label>
            <input
              type="date"
              required
              value={form.dueDate}
              onChange={(e) => setForm({ ...form, dueDate: e.target.value })}
              className="w-full h-10 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>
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
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Description</label>
            <textarea
              rows={3}
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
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
