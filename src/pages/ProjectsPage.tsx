import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckSquare, ExternalLink, Plus, Trash2 } from 'lucide-react';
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
import { DataTable, type ColumnDef } from '../components/ui/DataTable';
import { Modal } from '../components/ui/Modal';
import { StatusBadge } from '../components/ui/StatusBadge';
import { useToast } from '../components/ui/Toast';
import {
  isSalesOrManagerRole,
  isStaffRole,
  PRIORITIES,
  PROJECT_STATUSES,
  type CrmClient,
  type CrmProject,
  type CrmService,
  type CrmServiceTemplate,
  type CrmTask,
  type Priority,
  type ProjectStatus,
} from '../types/crm';

interface ProjectsPageProps {
  searchQuery: string;
  onAddTaskForProject?: (projectId: string) => void;
}

export const ProjectsPage: React.FC<ProjectsPageProps> = ({
  searchQuery,
  onAddTaskForProject,
}) => {
  const { profile, ensureClientWorkspace } = useAuth();
  const { formatMoney, formatDate } = useTheme();
  const { hasCapability } = useSiteConfig();
  const { showToast } = useToast();

  const [projects, setProjects] = useState<CrmProject[]>([]);
  const [tasks, setTasks] = useState<CrmTask[]>([]);
  const [clients, setClients] = useState<CrmClient[]>([]);
  const [services, setServices] = useState<CrmService[]>([]);
  const [loading, setLoading] = useState(true);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<CrmProject | null>(null);
  const [form, setForm] = useState({
    clientId: '',
    serviceId: '',
    name: '',
    status: 'Planning' as ProjectStatus,
    startDate: new Date().toISOString().slice(0, 10),
    dueDate: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
    budgetUsd: '2500',
    spawnTemplate: true,
  });

  // Inline Tasks Under Project modal state
  const [tasksProject, setTasksProject] = useState<CrmProject | null>(null);
  const [savingTask, setSavingTask] = useState(false);
  const [taskForm, setTaskForm] = useState({
    title: '',
    description: '',
    priority: 'Medium' as Priority,
    dueDate: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
  });

  const isStaff = profile ? isStaffRole(profile.role) : false;
  const canManageAllProjects = profile
    ? isSalesOrManagerRole(profile.role) && hasCapability('manage_projects', profile.role)
    : false;
  const canClientCreateProject = profile
    ? !isStaff && hasCapability('manage_projects', profile.role)
    : false;
  const canCreateProject = canManageAllProjects || canClientCreateProject;
  const canCreateTask = profile ? hasCapability('create_tasks', profile.role) : false;

  const canEditProject = (project: CrmProject) => {
    if (canManageAllProjects) return true;
    return Boolean(
      canClientCreateProject &&
        profile &&
        project.managerUid === profile.uid &&
        profile.clientIds.includes(project.clientId)
    );
  };

  const loadData = useCallback(async () => {
    if (!profile) return;
    setLoading(true);
    try {
      const svcs = await listCollectionPage<CrmService>('crm_services', [], 30);
      setServices(svcs.items);

      if (isStaffRole(profile.role)) {
        const [pRes, cRes, tRes] = await Promise.all([
          listCollectionPage<CrmProject>('crm_projects', [], 50),
          listCollectionPage<CrmClient>('crm_clients', [], 50),
          listCollectionPage<CrmTask>('crm_tasks', [], 100),
        ]);
        setProjects(pRes.items);
        setClients(cRes.items);
        setTasks(tRes.items);
      } else if (profile.clientIds.length > 0) {
        const ids = profile.clientIds.slice(0, 10);
        const [pRes, cRes, tRes] = await Promise.all([
          listCollectionPage<CrmProject>('crm_projects', [where('clientId', 'in', ids)], 25),
          listCollectionPage<CrmClient>('crm_clients', [where('id', 'in', ids)], 25),
          listCollectionPage<CrmTask>('crm_tasks', [where('clientId', 'in', ids)], 100),
        ]);
        setProjects(pRes.items);
        setClients(cRes.items);
        setTasks(tRes.items);
      } else {
        setProjects([]);
        setClients([]);
        setTasks([]);
      }
    } catch (err) {
      showToast('Could not load projects', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [profile, showToast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const tasksByProject = useMemo(() => {
    const map = new Map<string, CrmTask[]>();
    for (const t of tasks) {
      const list = map.get(t.projectId) ?? [];
      list.push(t);
      map.set(t.projectId, list);
    }
    return map;
  }, [tasks]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    if (editing && !canEditProject(editing)) return;
    if (!editing && !canCreateProject) return;

    try {
      let targetClientId = form.clientId;
      if (!targetClientId && !isStaff) {
        const provisioned = await ensureClientWorkspace();
        if (!provisioned) {
          showToast('Could not activate workspace', 'error', 'Please refresh and try again.');
          return;
        }
        targetClientId = provisioned;
      }
      if (!targetClientId) {
        showToast('Select a client account', 'error');
        return;
      }

      if (editing) {
        if (isStaff && canManageAllProjects) {
          await updateDocumentFields('crm_projects', editing.id, {
            clientId: targetClientId,
            ...(form.serviceId ? { serviceId: form.serviceId } : {}),
            name: clampStr(form.name, 160),
            status: form.status,
            startDate: form.startDate,
            dueDate: form.dueDate,
            budgetUsd: Math.max(0, Number(form.budgetUsd) || 0),
          });
        } else {
          // Client updates only editable fields permitted by Firestore rules
          await updateDocumentFields('crm_projects', editing.id, {
            ...(form.serviceId ? { serviceId: form.serviceId } : {}),
            name: clampStr(form.name, 160),
            startDate: form.startDate,
            dueDate: form.dueDate,
            budgetUsd: Math.max(0, Number(form.budgetUsd) || 0),
          });
        }
        showToast('Project updated', 'success');
      } else {
        const id = makeId('prj');
        const nextStatus: ProjectStatus = isStaff ? form.status : 'Planning';
        const payload: Record<string, unknown> = {
          id,
          clientId: targetClientId,
          name: clampStr(form.name, 160),
          status: nextStatus,
          startDate: form.startDate,
          dueDate: form.dueDate,
          budgetUsd: Math.max(0, Number(form.budgetUsd) || 0),
          managerUid: profile.uid,
          createdAt: serverTimestamp(),
        };
        if (form.serviceId) {
          payload.serviceId = form.serviceId;
        }
        await createDocumentWithId('crm_projects', id, payload);

        let spawned = 0;
        if (isStaff && form.spawnTemplate && form.serviceId) {
          const tpls = await listCollectionPage<CrmServiceTemplate>(
            'crm_service_templates',
            [where('serviceId', '==', form.serviceId)],
            5
          );
          const tpl = tpls.items[0];
          if (tpl) {
            for (const task of tpl.tasks) {
              const tId = makeId('tsk');
              const due = new Date(
                new Date(form.startDate).getTime() + (task.dayOffset || 7) * 86400000
              )
                .toISOString()
                .slice(0, 10);
              await createDocumentWithId('crm_tasks', tId, {
                id: tId,
                projectId: id,
                clientId: targetClientId,
                title: clampStr(task.title, 200),
                priority: task.priority,
                status: 'To Do',
                estimatedHours: task.estimatedHours,
                actualHours: 0,
                dueDate: due,
                clientApprovalStatus: 'Pending',
                createdBy: profile.uid,
                updatedAt: serverTimestamp(),
              });
              spawned++;
            }
          }
        }
        await writeAuditLog({
          action: isStaff ? 'CREATE_PROJECT' : 'CLIENT_CREATE_PROJECT',
          entityType: 'crm_projects',
          entityId: id,
          summary: `${isStaff ? 'Created' : 'Client created'} project "${clampStr(form.name, 120)}"${spawned ? ` with ${spawned} template tasks` : ''}.`,
        });
        const targetClient = clients.find((c) => c.id === targetClientId);
        void notifyActivity({
          eventType: 'project_created',
          category: 'project',
          title: isStaff
            ? `New project: ${clampStr(form.name, 90)}`
            : `Client project request: ${clampStr(form.name, 80)}`,
          body: `${profile.displayName} created "${clampStr(form.name, 120)}"${targetClient ? ` for ${targetClient.name}` : ''}${spawned ? ` (${spawned} starter tasks created)` : ''}.`,
          linkTab: 'projects',
          actorUid: profile.uid,
          actorName: profile.displayName,
          notifyAgencyLeadership: true,
          recipientEmails: isStaff && targetClient?.primaryEmail ? [targetClient.primaryEmail] : undefined,
          clientName: targetClient?.name,
          projectName: form.name,
          dueDate: form.dueDate,
        });
        showToast(
          'Project created',
          'success',
          spawned > 0
            ? `Spawned ${spawned} tasks from service template.`
            : 'Click Tasks on your project to add tasks anytime.'
        );
      }
      setModalOpen(false);
      await loadData();
    } catch (err) {
      showToast('Save failed', 'error', err instanceof Error ? err.message : undefined);
    }
  };

  const handleQuickAddTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !tasksProject || !canCreateTask || !taskForm.title.trim()) return;
    setSavingTask(true);
    try {
      const id = makeId('tsk');
      const taskPayload: Record<string, unknown> = {
        id,
        projectId: tasksProject.id,
        clientId: tasksProject.clientId,
        title: clampStr(taskForm.title, 200),
        priority: taskForm.priority,
        status: 'To Do',
        estimatedHours: 0,
        actualHours: 0,
        dueDate: taskForm.dueDate,
        clientApprovalStatus: 'Pending',
        createdBy: profile.uid,
        updatedAt: serverTimestamp(),
      };
      if (taskForm.description.trim()) {
        taskPayload.description = clampStr(taskForm.description, 2000);
      }
      await createDocumentWithId('crm_tasks', id, taskPayload);
      await writeAuditLog({
        action: isStaff ? 'CREATE_TASK' : 'CLIENT_ADD_TASK',
        entityType: 'crm_tasks',
        entityId: id,
        summary: `${isStaff ? 'Created' : 'Client added'} task "${clampStr(taskForm.title, 120)}" under ${tasksProject.name}.`,
      });
      void notifyActivity({
        eventType: 'task_created',
        category: 'task',
        title: isStaff
          ? `New task: ${clampStr(taskForm.title, 80)}`
          : `Client task request: ${clampStr(taskForm.title, 80)}`,
        body: `${profile.displayName} added "${clampStr(taskForm.title, 140)}" under ${tasksProject.name} (${taskForm.priority} priority).`,
        linkTab: 'tasks',
        actorUid: profile.uid,
        actorName: profile.displayName,
        notifyAgencyLeadership: !isStaff,
        projectName: tasksProject.name,
        dueDate: taskForm.dueDate,
      });
      setTaskForm({
        title: '',
        description: '',
        priority: 'Medium',
        dueDate: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
      });
      showToast('Task added to project', 'success');
      await loadData();
    } catch (err) {
      showToast('Could not add task', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingTask(false);
    }
  };

  const clientName = (id: string) => clients.find((c) => c.id === id)?.name || id;
  const serviceName = (id?: string) => services.find((s) => s.id === id)?.name || 'Custom';

  const filtered = projects.filter((p) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return p.name.toLowerCase().includes(q) || clientName(p.clientId).toLowerCase().includes(q);
  });

  const activeProjectTasks = tasksProject ? tasksByProject.get(tasksProject.id) ?? [] : [];

  const columns: ColumnDef<CrmProject>[] = [
    {
      key: 'name',
      header: 'Project',
      render: (r) => (
        <div>
          <p className="font-medium text-slate-900 dark:text-slate-100">{r.name}</p>
          <p className="text-xs text-slate-500">
            {clientName(r.clientId)} · {serviceName(r.serviceId)}
          </p>
        </div>
      ),
    },
    { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> },
    {
      key: 'budget',
      header: 'Budget',
      align: 'right',
      render: (r) => <span className="font-mono tabular-nums text-xs">{formatMoney(r.budgetUsd, 'USD')}</span>,
    },
    {
      key: 'dates',
      header: 'Timeline',
      render: (r) => (
        <span className="font-mono text-xs text-slate-500 whitespace-nowrap">
          {formatDate(r.startDate)} → {formatDate(r.dueDate)}
        </span>
      ),
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (r) => {
        const count = (tasksByProject.get(r.id) ?? []).length;
        return (
          <div className="flex items-center justify-end gap-1.5" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => {
                setTaskForm({
                  title: '',
                  description: '',
                  priority: 'Medium',
                  dueDate: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
                });
                setTasksProject(r);
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <CheckSquare className="w-3.5 h-3.5 text-accent" />
              Tasks ({count})
            </button>
            {canManageAllProjects && (
              <button
                type="button"
                onClick={() => void deleteDocumentById('crm_projects', r.id).then(() => loadData())}
                className="p-2 text-slate-400 hover:text-rose-600"
                aria-label="Delete project"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
          </div>
        );
      },
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-slate-500 dark:text-slate-400">
          {filtered.length} project{filtered.length === 1 ? '' : 's'}
        </p>
        {canCreateProject && (
          <button
            type="button"
            onClick={() => {
              setEditing(null);
              setForm({
                clientId: clients[0]?.id || profile?.clientIds?.[0] || '',
                serviceId: services[0]?.id || '',
                name: '',
                status: 'Planning',
                startDate: new Date().toISOString().slice(0, 10),
                dueDate: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
                budgetUsd: String(services[0]?.defaultRateUsd || 2500),
                spawnTemplate: isStaff,
              });
              setModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-medium"
          >
            <Plus className="w-4 h-4" />
            New Project
          </button>
        )}
      </div>

      {!isStaff && profile && profile.clientIds.length === 0 && !loading && (
        <div className="bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-blue-900 dark:text-blue-200">
          <span>
            Activate your personal client workspace to start creating projects and adding tasks right away.
          </span>
          <button
            type="button"
            onClick={() =>
              void ensureClientWorkspace()
                .then((id) => {
                  if (id) {
                    showToast('Workspace activated', 'success');
                    void loadData();
                  }
                })
                .catch((err) =>
                  showToast('Could not activate workspace', 'error', err instanceof Error ? err.message : undefined)
                )
            }
            className="px-3.5 h-8 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-medium shrink-0"
          >
            Activate My Workspace
          </button>
        </div>
      )}

      <DataTable
        columns={columns}
        data={filtered}
        loading={loading}
        onRowClick={(row) => {
          if (canEditProject(row)) {
            setEditing(row);
            setForm({
              clientId: row.clientId,
              serviceId: row.serviceId || '',
              name: row.name,
              status: row.status,
              startDate: row.startDate,
              dueDate: row.dueDate,
              budgetUsd: String(row.budgetUsd),
              spawnTemplate: false,
            });
            setModalOpen(true);
          } else {
            setTasksProject(row);
          }
        }}
        emptyTitle="No projects yet"
        emptyDescription={
          canCreateProject
            ? 'Click "New Project" above to start a project, then add tasks right under it.'
            : 'Projects assigned to your account will appear here.'
        }
      />

      {/* Create / Edit Project Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Edit Project' : isStaff ? 'New Project' : 'Create New Project'}
        description={
          !isStaff
            ? 'New projects start in Planning status and notify your agency team immediately.'
            : undefined
        }
        footer={
          <>
            <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700">
              Cancel
            </button>
            <button type="submit" form="proj-form" className="px-4 py-2 text-xs font-medium rounded-lg bg-accent hover:bg-accent-hover text-white">
              {editing ? 'Save Changes' : 'Save Project'}
            </button>
          </>
        }
      >
        <form id="proj-form" onSubmit={(e) => void handleSave(e)} className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Client Account</label>
            {!isStaff && clients.length === 0 ? (
              <div className="h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 flex items-center text-xs text-slate-600 dark:text-slate-300">
                Your personal workspace (auto-created on save)
              </div>
            ) : (
              <select
                required
                disabled={Boolean(editing && !isStaff)}
                value={form.clientId}
                onChange={(e) => setForm({ ...form, clientId: e.target.value })}
                className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 disabled:opacity-60"
              >
                <option value="">Select client...</option>
                {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            )}
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Service Package</label>
            <select
              value={form.serviceId}
              onChange={(e) => {
                const svc = services.find((s) => s.id === e.target.value);
                setForm({
                  ...form,
                  serviceId: e.target.value,
                  budgetUsd: svc ? String(svc.defaultRateUsd) : form.budgetUsd,
                });
              }}
              className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              <option value="">Custom</option>
              {services.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Project Name</label>
            <input
              required
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="Technical SEO Sprint — Q1"
              className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>
          {isStaff && (
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Status</label>
              <select
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value as ProjectStatus })}
                className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              >
                {PROJECT_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
          )}
          <div className={isStaff ? '' : 'sm:col-span-2'}>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Estimated Budget (USD)</label>
            <input
              type="number"
              min="0"
              value={form.budgetUsd}
              onChange={(e) => setForm({ ...form, budgetUsd: e.target.value })}
              className="w-full h-10 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Start Date</label>
            <input
              type="date"
              required
              value={form.startDate}
              onChange={(e) => setForm({ ...form, startDate: e.target.value })}
              className="w-full h-10 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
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
          {!editing && isStaff && (
            <label className="sm:col-span-2 flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={form.spawnTemplate}
                onChange={(e) => setForm({ ...form, spawnTemplate: e.target.checked })}
                className="rounded border-slate-300"
              />
              Auto-generate starter tasks if a service template exists
            </label>
          )}
        </form>
      </Modal>

      {/* Tasks Under Project Modal (Inline Add & List) */}
      <Modal
        open={Boolean(tasksProject)}
        onClose={() => setTasksProject(null)}
        size="lg"
        title={tasksProject ? `Tasks — ${tasksProject.name}` : 'Project Tasks'}
        description={
          tasksProject
            ? `${clientName(tasksProject.clientId)} · ${activeProjectTasks.length} task${activeProjectTasks.length === 1 ? '' : 's'}`
            : undefined
        }
        footer={
          <div className="flex items-center justify-between w-full gap-2">
            {onAddTaskForProject && tasksProject ? (
              <button
                type="button"
                onClick={() => {
                  const pid = tasksProject.id;
                  setTasksProject(null);
                  onAddTaskForProject(pid);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg text-accent hover:bg-accent-soft"
              >
                Open Full Task Board
                <ExternalLink className="w-3.5 h-3.5" />
              </button>
            ) : (
              <span />
            )}
            <button
              type="button"
              onClick={() => setTasksProject(null)}
              className="px-4 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700"
            >
              Close
            </button>
          </div>
        }
      >
        <div className="space-y-4">
          {canCreateTask && (
            <form
              onSubmit={(e) => void handleQuickAddTask(e)}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3.5 space-y-3"
            >
              <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                Add a Task Under This Project
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <input
                  required
                  value={taskForm.title}
                  onChange={(e) => setTaskForm({ ...taskForm, title: e.target.value })}
                  placeholder="Task title (e.g. Update homepage banner)"
                  className="sm:col-span-3 h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
                <input
                  value={taskForm.description}
                  onChange={(e) => setTaskForm({ ...taskForm, description: e.target.value })}
                  placeholder="Details, links, or notes (optional)"
                  className="sm:col-span-3 h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
                <select
                  value={taskForm.priority}
                  onChange={(e) => setTaskForm({ ...taskForm, priority: e.target.value as Priority })}
                  className="h-9 px-2.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  {PRIORITIES.map((p) => (
                    <option key={p} value={p}>{p} Priority</option>
                  ))}
                </select>
                <input
                  type="date"
                  required
                  value={taskForm.dueDate}
                  onChange={(e) => setTaskForm({ ...taskForm, dueDate: e.target.value })}
                  className="h-9 px-2.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
                <button
                  type="submit"
                  disabled={savingTask}
                  className="inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-medium disabled:opacity-50"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {savingTask ? 'Adding...' : 'Add Task'}
                </button>
              </div>
            </form>
          )}

          <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
            {activeProjectTasks.length === 0 ? (
              <p className="px-4 py-8 text-center text-xs text-slate-500">
                No tasks under this project yet.{canCreateTask ? ' Use the form above to add one.' : ''}
              </p>
            ) : (
              activeProjectTasks.map((t) => (
                <div key={t.id} className="px-4 py-3 flex items-center justify-between gap-3 bg-white dark:bg-slate-900">
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                      {t.title}
                    </p>
                    <p className="text-[11px] text-slate-500 truncate mt-0.5">
                      {t.priority} · Due {formatDate(t.dueDate)}
                      {t.description ? ` · ${t.description}` : ''}
                    </p>
                  </div>
                  <div className="shrink-0">
                    <StatusBadge status={t.status} />
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </Modal>
    </div>
  );
};
