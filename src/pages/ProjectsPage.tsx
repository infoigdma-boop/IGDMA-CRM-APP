import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Briefcase, CheckSquare, ExternalLink, Plus, Trash2 } from 'lucide-react';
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
import {
  isOwnerOrAdminRole,
  isSalesOrManagerRole,
  isStaffRole,
  PRIORITIES,
  PROJECT_STATUSES,
  type CrmClient,
  type CrmProject,
  type CrmService,
  type CrmServiceTemplate,
  type CrmStaffPublic,
  type CrmTask,
  type Priority,
  type ProjectBillingType,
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
  const [staffDirectory, setStaffDirectory] = useState<CrmStaffPublic[]>([]);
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
    billingType: 'fixed' as ProjectBillingType,
    hourlyRateUsd: '40',
    weeklyHourLimit: '40',
    assignedMemberUids: [] as string[],
    screenshotsVisibleToClient: true,
    screenshotFrequencyMin: '6',
    screenshotFrequencyMax: '9',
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
  const isOwnerOrAdmin = profile ? isOwnerOrAdminRole(profile.role) : false;
  const canManageAllProjects = profile
    ? isSalesOrManagerRole(profile.role) && hasCapability('manage_projects', profile.role)
    : false;
  const canClientCreateProject = Boolean(profile && !isStaff);
  const canCreateProject = canManageAllProjects || canClientCreateProject;
  const canCreateTask = Boolean(profile && (!isStaff || hasCapability('create_tasks', profile.role)));

  const canEditProject = (project: CrmProject) => {
    if (canManageAllProjects) return true;
    return Boolean(
      canClientCreateProject &&
        profile &&
        project.managerUid === profile.uid &&
        (profile.clientIds.includes(project.clientId) || project.clientId === `cli_${profile.uid}`)
    );
  };

  const loadData = useCallback(async () => {
    if (!profile) return;
    setLoading(true);
    try {
      const svcsPromise = listCollectionPage<CrmService>('crm_services', [], 30)
        .then((r) => setServices(r.items))
        .catch(() => setServices([]));

      if (isStaffRole(profile.role)) {
        const [pRes, cRes, tRes, sRes] = await Promise.all([
          listCollectionPage<CrmProject>('crm_projects', [], 50),
          listCollectionPage<CrmClient>('crm_clients', [], 50).catch(() => ({ items: [] as CrmClient[] })),
          listCollectionPage<CrmTask>('crm_tasks', [], 100).catch(() => ({ items: [] as CrmTask[] })),
          listCollectionPage<CrmStaffPublic>('crm_staff_public', [], 100).catch(() => ({ items: [] as CrmStaffPublic[] })),
          svcsPromise,
        ]);
        setProjects(pRes.items);
        setClients(cRes.items);
        setTasks(tRes.items);
        setStaffDirectory(sRes.items.filter((s) => isStaffRole(s.role)));
      } else {
        const ids = getEffectiveClientIds(profile);
        if (ids.length > 0) {
          const [pRes, cRes, tRes] = await Promise.all([
            listCollectionPage<CrmProject>('crm_projects', [where('clientId', 'in', ids)], 25),
            listCollectionPage<CrmClient>('crm_clients', [where('id', 'in', ids)], 25).catch(() => ({
              items: [] as CrmClient[],
            })),
            listCollectionPage<CrmTask>('crm_tasks', [where('clientId', 'in', ids)], 100).catch(() => ({
              items: [] as CrmTask[],
            })),
            svcsPromise,
          ]);
          setProjects(pRes.items);
          setClients(cRes.items);
          setTasks(tRes.items);
        } else {
          await svcsPromise;
          setProjects([]);
          setClients([]);
          setTasks([]);
        }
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
        const nextBudget = Math.max(0, Number(form.budgetUsd) || 0);
        const targetClient = clients.find((c) => c.id === targetClientId);

        if (isOwnerOrAdmin) {
          const minShots = Math.max(1, Math.min(30, Math.round(Number(form.screenshotFrequencyMin) || 6)));
          const maxShots = Math.max(minShots, Math.min(30, Math.round(Number(form.screenshotFrequencyMax) || 9)));
          await updateDocumentFields('crm_projects', editing.id, {
            clientId: targetClientId,
            ...(form.serviceId ? { serviceId: form.serviceId } : {}),
            name: clampStr(form.name, 160),
            status: form.status,
            startDate: form.startDate,
            dueDate: form.dueDate,
            budgetUsd: nextBudget,
            billingType: form.billingType,
            hourlyRateUsd: Math.max(0, Math.min(10000, Number(form.hourlyRateUsd) || 0)),
            weeklyHourLimit: Math.max(0, Math.min(168, Number(form.weeklyHourLimit) || 0)),
            assignedMemberUids: form.assignedMemberUids.slice(0, 50),
            screenshotsVisibleToClient: Boolean(form.screenshotsVisibleToClient),
            screenshotFrequencyMin: minShots,
            screenshotFrequencyMax: maxShots,
          });
          if (form.status !== editing.status) {
            void notifyActivity({
              eventType: 'project_created',
              category: 'project',
              priority: form.status === 'Completed' ? 'important' : 'normal',
              title: `Project ${form.status}: ${clampStr(form.name, 90)}`,
              body: `${profile.displayName} updated "${clampStr(form.name, 120)}" status from ${editing.status} to ${form.status}.`,
              linkTab: 'projects',
              actorUid: profile.uid,
              actorName: profile.displayName,
              notifyAgencyLeadership: true,
              recipientEmails: targetClient?.primaryEmail ? [targetClient.primaryEmail] : undefined,
              clientName: targetClient?.name,
              projectName: form.name,
              dueDate: form.dueDate,
            });
          }
          showToast('Project updated', 'success');
        } else if (isStaff && canManageAllProjects) {
          const majorChanges: Record<string, unknown> = {};
          const prevMajor: Record<string, unknown> = {};

          if (targetClientId !== editing.clientId) {
            majorChanges.clientId = targetClientId;
            prevMajor.clientId = editing.clientId;
          }
          if (nextBudget !== editing.budgetUsd) {
            majorChanges.budgetUsd = nextBudget;
            prevMajor.budgetUsd = editing.budgetUsd;
          }
          if (form.dueDate !== editing.dueDate) {
            majorChanges.dueDate = form.dueDate;
            prevMajor.dueDate = editing.dueDate;
          }
          if ((form.status === 'Completed' || form.status === 'On Hold') && form.status !== editing.status) {
            majorChanges.status = form.status;
            prevMajor.status = editing.status;
          }

          const minorPatch: Record<string, unknown> = {};
          if (clampStr(form.name, 160) !== editing.name) minorPatch.name = clampStr(form.name, 160);
          if (form.startDate !== editing.startDate) minorPatch.startDate = form.startDate;
          if (form.serviceId && form.serviceId !== (editing.serviceId || '')) minorPatch.serviceId = form.serviceId;
          const minShots = Math.max(1, Math.min(30, Math.round(Number(form.screenshotFrequencyMin) || 6)));
          const maxShots = Math.max(minShots, Math.min(30, Math.round(Number(form.screenshotFrequencyMax) || 9)));
          if (form.billingType !== (editing.billingType || 'fixed')) minorPatch.billingType = form.billingType;
          if ((Number(form.hourlyRateUsd) || 0) !== (editing.hourlyRateUsd || 0)) {
            minorPatch.hourlyRateUsd = Math.max(0, Math.min(10000, Number(form.hourlyRateUsd) || 0));
          }
          if ((Number(form.weeklyHourLimit) || 0) !== (editing.weeklyHourLimit || 0)) {
            minorPatch.weeklyHourLimit = Math.max(0, Math.min(168, Number(form.weeklyHourLimit) || 0));
          }
          minorPatch.assignedMemberUids = form.assignedMemberUids.slice(0, 50);
          minorPatch.screenshotsVisibleToClient = Boolean(form.screenshotsVisibleToClient);
          minorPatch.screenshotFrequencyMin = minShots;
          minorPatch.screenshotFrequencyMax = maxShots;
          if (
            form.status !== editing.status &&
            form.status !== 'Completed' &&
            form.status !== 'On Hold'
          ) {
            minorPatch.status = form.status;
          }

          if (Object.keys(minorPatch).length > 0) {
            await updateDocumentFields('crm_projects', editing.id, minorPatch);
            if (minorPatch.status) {
              void notifyActivity({
                eventType: 'project_created',
                category: 'project',
                title: `Project ${String(minorPatch.status)}: ${editing.name}`,
                body: `${profile.displayName} moved "${editing.name}" from ${editing.status} to ${String(minorPatch.status)}.`,
                linkTab: 'projects',
                actorUid: profile.uid,
                actorName: profile.displayName,
                notifyAgencyLeadership: true,
                recipientEmails: targetClient?.primaryEmail ? [targetClient.primaryEmail] : undefined,
                clientName: targetClient?.name,
                projectName: editing.name,
                dueDate: form.dueDate,
              });
            }
          }

          if (Object.keys(majorChanges).length > 0) {
            await submitApprovalRequest({
              type: 'project_major_change',
              action: 'update',
              entityType: 'crm_projects',
              entityId: editing.id,
              clientId: editing.clientId,
              title: `Major update: ${editing.name}`,
              summary: `${profile.displayName} proposed major changes (${Object.keys(majorChanges).join(', ')}) on project "${editing.name}".`,
              previousValues: prevMajor,
              proposedValues: majorChanges,
              requester: profile,
              projectName: editing.name,
              clientName: targetClient?.name,
              dueDate: form.dueDate,
            });
            showToast(
              'Major changes queued for approval',
              'info',
              'Owner/Admin must approve budget, deadline, client, or completion updates.'
            );
          } else {
            showToast('Project updated', 'success');
          }
        } else {
          // Client updates: name, startDate, serviceId apply directly; budget/dueDate wait for Owner/Admin approval
          const minorPatch: Record<string, unknown> = {};
          if (clampStr(form.name, 160) !== editing.name) minorPatch.name = clampStr(form.name, 160);
          if (form.startDate !== editing.startDate) minorPatch.startDate = form.startDate;
          if (form.serviceId && form.serviceId !== (editing.serviceId || '')) minorPatch.serviceId = form.serviceId;
          if (Object.keys(minorPatch).length > 0) {
            await updateDocumentFields('crm_projects', editing.id, minorPatch);
          }

          const majorChanges: Record<string, unknown> = {};
          const prevMajor: Record<string, unknown> = {};
          if (nextBudget !== editing.budgetUsd) {
            majorChanges.budgetUsd = nextBudget;
            prevMajor.budgetUsd = editing.budgetUsd;
          }
          if (form.dueDate !== editing.dueDate) {
            majorChanges.dueDate = form.dueDate;
            prevMajor.dueDate = editing.dueDate;
          }

          if (Object.keys(majorChanges).length > 0) {
            await submitApprovalRequest({
              type: 'project_major_change',
              action: 'update',
              entityType: 'crm_projects',
              entityId: editing.id,
              clientId: editing.clientId,
              title: `Client edit request: ${editing.name}`,
              summary: `${profile.displayName} requested changes (${Object.keys(majorChanges).join(', ')}) on project "${editing.name}".`,
              previousValues: prevMajor,
              proposedValues: majorChanges,
              requester: profile,
              projectName: editing.name,
              dueDate: form.dueDate,
            });
            showToast(
              'Changes submitted for Owner/Admin approval',
              'info',
              'Budget and deadline edits take effect once approved.'
            );
          } else {
            showToast('Project updated', 'success');
          }
        }
      } else {
        const id = makeId('prj');
        const nextStatus: ProjectStatus = isStaff ? form.status : 'Planning';
        const approvalId = !isStaff ? makeId('apr') : undefined;
        const cleanName = clampStr(form.name, 160);
        const budgetNum = Math.max(0, Number(form.budgetUsd) || 0);

        const minShots = Math.max(1, Math.min(30, Math.round(Number(form.screenshotFrequencyMin) || 6)));
        const maxShots = Math.max(minShots, Math.min(30, Math.round(Number(form.screenshotFrequencyMax) || 9)));
        const payload: Record<string, unknown> = {
          id,
          clientId: targetClientId,
          name: cleanName,
          status: nextStatus,
          approvalStatus: isStaff ? 'Approved' : 'Pending Approval',
          ...(approvalId ? { approvalId } : {}),
          startDate: form.startDate,
          dueDate: form.dueDate,
          budgetUsd: budgetNum,
          ...(isStaff
            ? {
                billingType: form.billingType,
                hourlyRateUsd: Math.max(0, Math.min(10000, Number(form.hourlyRateUsd) || 0)),
                weeklyHourLimit: Math.max(0, Math.min(168, Number(form.weeklyHourLimit) || 0)),
                assignedMemberUids: form.assignedMemberUids.slice(0, 50),
                screenshotsVisibleToClient: Boolean(form.screenshotsVisibleToClient),
                screenshotFrequencyMin: minShots,
                screenshotFrequencyMax: maxShots,
              }
            : {}),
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

        const targetClient = clients.find((c) => c.id === targetClientId);

        if (!isStaff && approvalId) {
          await submitApprovalRequest({
            id: approvalId,
            type: 'client_project',
            action: 'create_project',
            entityType: 'crm_projects',
            entityId: id,
            clientId: targetClientId,
            title: `Client project: ${cleanName}`,
            summary: `${profile.displayName} submitted new project "${cleanName}" ($${budgetNum.toLocaleString()}, due ${form.dueDate}) for Owner/Admin approval.`,
            proposedValues: {
              name: cleanName,
              clientId: targetClientId,
              budgetUsd: budgetNum,
              startDate: form.startDate,
              dueDate: form.dueDate,
              status: 'Planning',
            },
            requester: profile,
            projectName: cleanName,
            clientName: targetClient?.name,
            dueDate: form.dueDate,
          });
        } else {
          await writeAuditLog({
            action: 'CREATE_PROJECT',
            entityType: 'crm_projects',
            entityId: id,
            summary: `Created project "${clampStr(form.name, 120)}"${spawned ? ` with ${spawned} template tasks` : ''}.`,
          });
          void notifyActivity({
            eventType: 'project_created',
            category: 'project',
            title: `New project: ${clampStr(form.name, 90)}`,
            body: `${profile.displayName} created "${clampStr(form.name, 120)}"${targetClient ? ` for ${targetClient.name}` : ''}${spawned ? ` (${spawned} starter tasks created)` : ''}.`,
            linkTab: 'projects',
            actorUid: profile.uid,
            actorName: profile.displayName,
            notifyAgencyLeadership: true,
            recipientEmails: targetClient?.primaryEmail ? [targetClient.primaryEmail] : undefined,
            clientName: targetClient?.name,
            projectName: form.name,
            dueDate: form.dueDate,
          });
        }

        showToast(
          !isStaff ? 'Submitted for Owner/Admin approval' : 'Project created',
          'success',
          !isStaff
            ? 'Your project is in Planning & waiting for Owner/Admin review.'
            : spawned > 0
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
          <div className="flex items-center gap-2 flex-wrap">
            <p className="font-medium text-slate-900 dark:text-slate-100">{r.name}</p>
            {(r.approvalStatus === 'Pending Approval' || r.approvalStatus === 'Rejected') && (
              <StatusBadge status={r.approvalStatus} />
            )}
          </div>
          <p className="text-xs text-slate-500">
            {clientName(r.clientId)} · {serviceName(r.serviceId)}
            {r.billingType === 'hourly' && (
              <>
                {' '}· Hourly ({formatMoney(r.hourlyRateUsd || 0, 'USD')}/hr
                {r.weeklyHourLimit ? `, ${r.weeklyHourLimit}h/wk cap` : ''})
              </>
            )}
            {r.assignedMemberUids && r.assignedMemberUids.length > 0 && (
              <> · {r.assignedMemberUids.length} assigned</>
            )}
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
                onClick={() => {
                  if (!profile) return;
                  if (isOwnerOrAdmin) {
                    void deleteDocumentById('crm_projects', r.id).then(() => loadData());
                  } else {
                    void submitApprovalRequest({
                      type: 'delete_request',
                      action: 'delete',
                      entityType: 'crm_projects',
                      entityId: r.id,
                      clientId: r.clientId,
                      title: `Delete project: ${r.name}`,
                      summary: `${profile.displayName} requested permanent deletion of project "${r.name}".`,
                      previousValues: { name: r.name, budgetUsd: r.budgetUsd, status: r.status },
                      requester: profile,
                      projectName: r.name,
                    }).then(() => {
                      showToast('Deletion submitted for Owner/Admin approval', 'info');
                    });
                  }
                }}
                className="p-2 text-slate-400 hover:text-rose-600"
                aria-label="Delete project"
                title={isOwnerOrAdmin ? 'Delete project' : 'Request project deletion'}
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
                clientId: clients[0]?.id || getEffectiveClientIds(profile)[0] || '',
                serviceId: services[0]?.id || '',
                name: '',
                status: 'Planning',
                startDate: new Date().toISOString().slice(0, 10),
                dueDate: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
                budgetUsd: String(services[0]?.defaultRateUsd || 2500),
                billingType: 'fixed',
                hourlyRateUsd: '40',
                weeklyHourLimit: '40',
                assignedMemberUids: profile ? [profile.uid] : [],
                screenshotsVisibleToClient: true,
                screenshotFrequencyMin: '6',
                screenshotFrequencyMax: '9',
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
              billingType: row.billingType || 'fixed',
              hourlyRateUsd: String(row.hourlyRateUsd ?? 40),
              weeklyHourLimit: String(row.weeklyHourLimit ?? 40),
              assignedMemberUids: row.assignedMemberUids ? [...row.assignedMemberUids] : [],
              screenshotsVisibleToClient: row.screenshotsVisibleToClient !== false,
              screenshotFrequencyMin: String(row.screenshotFrequencyMin ?? 6),
              screenshotFrequencyMax: String(row.screenshotFrequencyMax ?? 9),
              spawnTemplate: false,
            });
            setModalOpen(true);
          } else {
            setTasksProject(row);
          }
        }}
        emptyIcon={<Briefcase className="w-6 h-6" />}
        emptyTitle={searchQuery.trim() ? 'No matching projects' : 'No projects yet'}
        emptyDescription={
          searchQuery.trim()
            ? 'Try a different project name or clear your search filter.'
            : canCreateProject
            ? 'Create your first project to track milestones, deadlines, and deliverable tasks in one place.'
            : 'Active agency projects linked to your account will appear here.'
        }
        emptyActionLabel={!searchQuery.trim() && canCreateProject ? 'New Project' : undefined}
        onEmptyAction={
          canCreateProject
            ? () => {
                setEditing(null);
                setForm({
                  clientId: clients[0]?.id || getEffectiveClientIds(profile)[0] || '',
                  serviceId: services[0]?.id || '',
                  name: '',
                  status: 'Planning',
                  startDate: new Date().toISOString().slice(0, 10),
                  dueDate: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
                  budgetUsd: String(services[0]?.defaultRateUsd || 2500),
                  billingType: 'fixed',
                  hourlyRateUsd: '40',
                  weeklyHourLimit: '40',
                  assignedMemberUids: profile ? [profile.uid] : [],
                  screenshotsVisibleToClient: true,
                  screenshotFrequencyMin: '6',
                  screenshotFrequencyMax: '9',
                  spawnTemplate: isStaff,
                });
                setModalOpen(true);
              }
            : undefined
        }
      />

      {/* Create / Edit Project Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Edit Project' : isStaff ? 'New Project' : 'Create New Project'}
        description={
          editing && !isOwnerOrAdmin
            ? 'Changes to budget, deadline, client, or holding/completing a project wait for Owner/Admin approval.'
            : !isStaff
            ? 'New client projects start in Planning status and wait for Owner/Admin approval.'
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
          {isStaff && (
            <div className="sm:col-span-2 pt-3 mt-1 border-t border-slate-200 dark:border-slate-800 space-y-3">
              <div>
                <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Billing Model &amp; Desktop Time Tracker
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Assign team members who can track this project in the Windows Desktop Tracker.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Billing Type
                  </label>
                  <select
                    value={form.billingType}
                    onChange={(e) => setForm({ ...form, billingType: e.target.value as ProjectBillingType })}
                    className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  >
                    <option value="fixed">Fixed Price</option>
                    <option value="monthly">Monthly Retainer</option>
                    <option value="hourly">Hourly (Tracked)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Hourly Rate (USD)
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="10000"
                    step="0.5"
                    value={form.hourlyRateUsd}
                    onChange={(e) => setForm({ ...form, hourlyRateUsd: e.target.value })}
                    className="w-full h-10 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Weekly Hour Cap
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="168"
                    value={form.weeklyHourLimit}
                    onChange={(e) => setForm({ ...form, weeklyHourLimit: e.target.value })}
                    className="w-full h-10 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Min Screenshots / hr
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="30"
                    value={form.screenshotFrequencyMin}
                    onChange={(e) => setForm({ ...form, screenshotFrequencyMin: e.target.value })}
                    className="w-full h-9 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Max Screenshots / hr
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="30"
                    value={form.screenshotFrequencyMax}
                    onChange={(e) => setForm({ ...form, screenshotFrequencyMax: e.target.value })}
                    className="w-full h-9 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={form.screenshotsVisibleToClient}
                  onChange={(e) => setForm({ ...form, screenshotsVisibleToClient: e.target.checked })}
                  className="rounded border-slate-300"
                />
                Allow client to view Work Diary screenshots &amp; activity for this project
              </label>
              {staffDirectory.length > 0 && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Assigned Team Members ({form.assignedMemberUids.length})
                  </label>
                  <div className="max-h-32 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-700 divide-y divide-slate-100 dark:divide-slate-800">
                    {staffDirectory.map((member) => {
                      const checked = form.assignedMemberUids.includes(member.uid);
                      return (
                        <label
                          key={member.uid}
                          className="flex items-center justify-between gap-2 px-3 py-2 text-xs hover:bg-slate-50 dark:hover:bg-slate-800/60 cursor-pointer"
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => {
                                setForm((prev) => ({
                                  ...prev,
                                  assignedMemberUids: checked
                                    ? prev.assignedMemberUids.filter((u) => u !== member.uid)
                                    : [...prev.assignedMemberUids, member.uid],
                                }));
                              }}
                              className="rounded border-slate-300"
                            />
                            <span className="truncate text-slate-800 dark:text-slate-200">
                              {member.displayName}
                            </span>
                          </span>
                          <span className="text-[11px] text-slate-500 shrink-0">{member.role}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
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
