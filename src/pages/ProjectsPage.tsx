import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Briefcase,
  Calendar,
  Camera,
  Check,
  CheckSquare,
  Clock,
  DollarSign,
  Edit3,
  Plus,
  RotateCcw,
  Trash2,
  Users,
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
import { Modal } from '../components/ui/Modal';
import { StatusBadge } from '../components/ui/StatusBadge';
import { useToast } from '../components/ui/Toast';
import { APP_REFRESH_EVENT } from '../components/ui/PullToRefresh';
import { getEffectiveClientIds } from '../utils/clientScope';
import { useUrlQueryState } from '../utils/urlQuery';
import {
  isOwnerOrAdminRole,
  isSalesOrManagerRole,
  isStaffRole,
  PRIORITIES,
  PROJECT_STATUSES,
  TASK_STATUSES,
  type AppTab,
  type CrmClient,
  type CrmProject,
  type CrmService,
  type CrmServiceTemplate,
  type CrmStaffPublic,
  type CrmTask,
  type CrmUser,
  type Priority,
  type ProjectBillingType,
  type ProjectStatus,
  type TaskStatus,
} from '../types/crm';

interface ProjectsPageProps {
  searchQuery: string;
  onAddTaskForProject?: (projectId: string) => void;
  onNavigate?: (tab: AppTab, subPage?: string, queryParams?: Record<string, string | null | undefined>) => void;
}

const PRIORITY_BADGE_CLASSES: Record<Priority, string> = {
  Low: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
  Medium: 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300',
  High: 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300',
  Urgent: 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300',
};

const AVATAR_TONES = [
  'bg-blue-600 text-white',
  'bg-emerald-600 text-white',
  'bg-indigo-600 text-white',
  'bg-amber-600 text-white',
  'bg-slate-700 text-white',
];

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'TM';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function getCreatedDisplay(
  project: CrmProject,
  formatDateFn: (iso?: string) => string,
): string {
  const ts = project.createdAt as { toDate?: () => Date } | null | undefined;
  if (ts && typeof ts.toDate === 'function') {
    try {
      return formatDateFn(ts.toDate().toISOString().slice(0, 10));
    } catch {
      // fall back to startDate
    }
  }
  return formatDateFn(project.startDate);
}

const ProjectsSkeleton: React.FC = () => (
  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
    {[1, 2, 3, 4, 5, 6].map((n) => (
      <div
        key={n}
        className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-2 flex-1">
            <div className="h-4 w-3/4 rounded fb-shimmer" />
            <div className="h-3 w-1/2 rounded fb-shimmer" />
          </div>
          <div className="h-6 w-16 rounded-full fb-shimmer" />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="h-8 rounded-lg fb-shimmer" />
          <div className="h-8 rounded-lg fb-shimmer" />
        </div>
        <div className="h-2 w-full rounded-full fb-shimmer" />
        <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800">
          <div className="h-6 w-20 rounded-full fb-shimmer" />
          <div className="h-4 w-16 rounded fb-shimmer" />
        </div>
      </div>
    ))}
  </div>
);

export const ProjectsPage: React.FC<ProjectsPageProps> = ({
  searchQuery,
  onNavigate,
}) => {
  const { profile, ensureClientWorkspace } = useAuth();
  const { formatMoney, formatDate } = useTheme();
  const { hasCapability } = useSiteConfig();
  const { showToast } = useToast();

  const [selectedProjectId, setSelectedProjectId] = useUrlQueryState<string>('project', '');
  const [statusFilter, setStatusFilter] = useUrlQueryState<string>('pstatus', 'All');
  const [taskStatusFilter, setTaskStatusFilter] = useState<'All' | TaskStatus>('All');

  const [projects, setProjects] = useState<CrmProject[]>([]);
  const [tasks, setTasks] = useState<CrmTask[]>([]);
  const [clients, setClients] = useState<CrmClient[]>([]);
  const [services, setServices] = useState<CrmService[]>([]);
  const [staffDirectory, setStaffDirectory] = useState<CrmStaffPublic[]>([]);
  const [staffEmailMap, setStaffEmailMap] = useState<Map<string, string>>(new Map());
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

  // Inline Task composer inside Project Profile
  const [showTaskComposer, setShowTaskComposer] = useState(false);
  const [savingTask, setSavingTask] = useState(false);
  const [updatingTaskId, setUpdatingTaskId] = useState<string | null>(null);
  const [taskForm, setTaskForm] = useState({
    title: '',
    description: '',
    priority: 'Medium' as Priority,
    dueDate: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
    assigneeUid: '',
  });

  const isStaff = profile ? isStaffRole(profile.role) : false;
  const isOwnerOrAdmin = profile ? isOwnerOrAdminRole(profile.role) : false;
  const canManageAllProjects = profile
    ? isSalesOrManagerRole(profile.role) && hasCapability('manage_projects', profile.role)
    : false;
  const canClientCreateProject = Boolean(profile && !isStaff);
  const canCreateProject = canManageAllProjects || canClientCreateProject;
  const canCreateTask = Boolean(profile && (!isStaff || hasCapability('create_tasks', profile.role)));

  const canEditProject = useCallback(
    (project: CrmProject) => {
      if (canManageAllProjects) return true;
      return Boolean(
        canClientCreateProject &&
          profile &&
          project.managerUid === profile.uid &&
          (profile.clientIds.includes(project.clientId) || project.clientId === `cli_${profile.uid}`),
      );
    },
    [canManageAllProjects, canClientCreateProject, profile],
  );

  const loadData = useCallback(async () => {
    if (!profile) return;
    setLoading(true);
    try {
      const svcsPromise = listCollectionPage<CrmService>('crm_services', [], 30)
        .then((r) => setServices(r.items))
        .catch(() => setServices([]));

      const staffPubPromise = listCollectionPage<CrmStaffPublic>('crm_staff_public', [], 100)
        .then((r) => setStaffDirectory(r.items.filter((s) => isStaffRole(s.role))))
        .catch(() => setStaffDirectory([]));

      if (isStaffRole(profile.role)) {
        const [pRes, cRes, tRes, uRes] = await Promise.all([
          listCollectionPage<CrmProject>('crm_projects', [], 80),
          listCollectionPage<CrmClient>('crm_clients', [], 80).catch(() => ({ items: [] as CrmClient[] })),
          listCollectionPage<CrmTask>('crm_tasks', [], 200).catch(() => ({ items: [] as CrmTask[] })),
          listCollectionPage<CrmUser>('crm_users', [], 150).catch(() => ({ items: [] as CrmUser[] })),
          svcsPromise,
          staffPubPromise,
        ]);
        setProjects(pRes.items);
        setClients(cRes.items);
        setTasks(tRes.items);
        const emailMap = new Map<string, string>();
        for (const u of uRes.items) {
          if (u.uid && u.email) emailMap.set(u.uid, u.email);
        }
        setStaffEmailMap(emailMap);
      } else {
        const ids = getEffectiveClientIds(profile);
        if (ids.length > 0) {
          const [pRes, cRes, tRes] = await Promise.all([
            listCollectionPage<CrmProject>('crm_projects', [where('clientId', 'in', ids)], 40),
            listCollectionPage<CrmClient>('crm_clients', [where('id', 'in', ids)], 25).catch(() => ({
              items: [] as CrmClient[],
            })),
            listCollectionPage<CrmTask>('crm_tasks', [where('clientId', 'in', ids)], 180).catch(() => ({
              items: [] as CrmTask[],
            })),
            svcsPromise,
            staffPubPromise,
          ]);
          setProjects(pRes.items);
          setClients(cRes.items);
          setTasks(tRes.items);
        } else {
          await Promise.all([svcsPromise, staffPubPromise]);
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

  useEffect(() => {
    const onRefresh = () => void loadData();
    window.addEventListener(APP_REFRESH_EVENT, onRefresh);
    return () => window.removeEventListener(APP_REFRESH_EVENT, onRefresh);
  }, [loadData]);

  const staffByUid = useMemo(() => {
    const map = new Map<string, CrmStaffPublic>();
    for (const m of staffDirectory) map.set(m.uid, m);
    return map;
  }, [staffDirectory]);

  const tasksByProject = useMemo(() => {
    const map = new Map<string, CrmTask[]>();
    for (const t of tasks) {
      const list = map.get(t.projectId) ?? [];
      list.push(t);
      map.set(t.projectId, list);
    }
    return map;
  }, [tasks]);

  const openCreateModal = () => {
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
  };

  const openEditModal = (row: CrmProject) => {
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
  };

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
            showToast('Major changes queued for approval', 'info');
          } else {
            showToast('Project updated', 'success');
          }
        } else {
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
            showToast('Changes submitted for Owner/Admin approval', 'info');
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
        if (form.serviceId) payload.serviceId = form.serviceId;
        await createDocumentWithId('crm_projects', id, payload);

        let spawned = 0;
        if (isStaff && form.spawnTemplate && form.serviceId) {
          const tpls = await listCollectionPage<CrmServiceTemplate>(
            'crm_service_templates',
            [where('serviceId', '==', form.serviceId)],
            5,
          );
          const tpl = tpls.items[0];
          if (tpl) {
            for (const task of tpl.tasks) {
              const tId = makeId('tsk');
              const due = new Date(new Date(form.startDate).getTime() + (task.dayOffset || 7) * 86400000)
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
            body: `${profile.displayName} created "${clampStr(form.name, 120)}"${targetClient ? ` for ${targetClient.name}` : ''}.`,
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
          spawned > 0 ? `Spawned ${spawned} starter tasks.` : 'Open the project to add tasks anytime.',
        );
        setSelectedProjectId(id);
      }
      setModalOpen(false);
      await loadData();
    } catch (err) {
      showToast('Save failed', 'error', err instanceof Error ? err.message : undefined);
    }
  };

  const handleQuickStatusChange = async (project: CrmProject, nextStatus: ProjectStatus) => {
    if (!profile || !isOwnerOrAdmin || nextStatus === project.status) return;
    try {
      await updateDocumentFields('crm_projects', project.id, { status: nextStatus });
      setProjects((prev) => prev.map((p) => (p.id === project.id ? { ...p, status: nextStatus } : p)));
      showToast(`Working status updated to ${nextStatus}`, 'success');
    } catch (err) {
      showToast('Could not update status', 'error', err instanceof Error ? err.message : undefined);
    }
  };

  const handleQuickAddTask = async (e: React.FormEvent, project: CrmProject) => {
    e.preventDefault();
    if (!profile || !canCreateTask || !taskForm.title.trim()) return;
    setSavingTask(true);
    try {
      const id = makeId('tsk');
      const taskPayload: Record<string, unknown> = {
        id,
        projectId: project.id,
        clientId: project.clientId,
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
      if (isStaff && taskForm.assigneeUid) {
        taskPayload.assigneeUid = taskForm.assigneeUid;
      }
      await createDocumentWithId('crm_tasks', id, taskPayload);
      await writeAuditLog({
        action: isStaff ? 'CREATE_TASK' : 'CLIENT_ADD_TASK',
        entityType: 'crm_tasks',
        entityId: id,
        summary: `${isStaff ? 'Created' : 'Client added'} task "${clampStr(taskForm.title, 120)}" under ${project.name}.`,
      });
      void notifyActivity({
        eventType: 'task_created',
        category: 'task',
        title: isStaff
          ? `New task: ${clampStr(taskForm.title, 80)}`
          : `Client task: ${clampStr(taskForm.title, 80)}`,
        body: `${profile.displayName} added "${clampStr(taskForm.title, 140)}" under ${project.name}.`,
        linkTab: 'projects',
        actorUid: profile.uid,
        actorName: profile.displayName,
        notifyAgencyLeadership: !isStaff,
        projectName: project.name,
        dueDate: taskForm.dueDate,
      });
      setTaskForm({
        title: '',
        description: '',
        priority: 'Medium',
        dueDate: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
        assigneeUid: '',
      });
      setShowTaskComposer(false);
      showToast('Task added to project', 'success');
      await loadData();
    } catch (err) {
      showToast('Could not add task', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingTask(false);
    }
  };

  const handleTaskStatusUpdate = async (task: CrmTask, nextStatus: TaskStatus) => {
    if (!profile || task.status === nextStatus) return;
    setUpdatingTaskId(task.id);
    try {
      await updateDocumentFields('crm_tasks', task.id, {
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
      setTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, status: nextStatus } : t)));
      showToast(`Task moved to ${nextStatus}`, 'success');
    } catch (err) {
      showToast('Could not update task', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setUpdatingTaskId(null);
    }
  };

  const handleClientTaskApproval = async (
    task: CrmTask,
    decision: 'Approved' | 'Changes Requested',
  ) => {
    if (!profile) return;
    setUpdatingTaskId(task.id);
    try {
      const nextStatus: TaskStatus = decision === 'Approved' ? 'Done' : 'In Progress';
      await updateDocumentFields('crm_tasks', task.id, {
        clientApprovalStatus: decision,
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
      setTasks((prev) =>
        prev.map((t) =>
          t.id === task.id ? { ...t, clientApprovalStatus: decision, status: nextStatus } : t,
        ),
      );
      showToast(decision === 'Approved' ? 'Task approved & marked Done' : 'Revision requested', 'success');
    } catch (err) {
      showToast('Could not submit decision', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setUpdatingTaskId(null);
    }
  };

  const handleDeleteProject = (r: CrmProject) => {
    if (!profile) return;
    if (isOwnerOrAdmin) {
      void deleteDocumentById('crm_projects', r.id).then(() => {
        if (selectedProjectId === r.id) setSelectedProjectId('');
        showToast('Project deleted', 'success');
        void loadData();
      });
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
  };

  const clientName = (id: string) => clients.find((c) => c.id === id)?.name || (id.startsWith('cli_') ? 'Client Workspace' : id);
  const serviceName = (id?: string) => services.find((s) => s.id === id)?.name || 'Custom Service';

  const activeProject = useMemo(
    () => (selectedProjectId ? projects.find((p) => p.id === selectedProjectId) || null : null),
    [projects, selectedProjectId],
  );

  const filteredProjects = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return projects.filter((p) => {
      if (statusFilter !== 'All' && p.status !== statusFilter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        clientName(p.clientId).toLowerCase().includes(q) ||
        serviceName(p.serviceId).toLowerCase().includes(q)
      );
    });
  }, [projects, searchQuery, statusFilter, clients, services]);

  const statusCounts = useMemo(() => {
    const counts: Record<string, number> = { All: projects.length };
    for (const st of PROJECT_STATUSES) counts[st] = 0;
    for (const p of projects) counts[p.status] = (counts[p.status] || 0) + 1;
    return counts;
  }, [projects]);

  const projectModalNode = (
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
          <button
            type="button"
            onClick={() => setModalOpen(false)}
            className="px-4 py-2 text-xs font-medium rounded-full border border-slate-300 dark:border-slate-700"
          >
            Cancel
          </button>
          <button
            type="submit"
            form="proj-form"
            className="px-5 py-2 text-xs font-semibold rounded-full bg-accent hover:bg-accent-hover text-white"
          >
            {editing ? 'Save Changes' : 'Create Project'}
          </button>
        </>
      }
    >
      <form id="proj-form" onSubmit={(e) => void handleSave(e)} className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
        <div>
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Client Account</label>
          {!isStaff && clients.length === 0 ? (
            <div className="h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 flex items-center text-xs text-slate-600 dark:text-slate-300">
              Your personal workspace (auto-created on save)
            </div>
          ) : (
            <select
              required
              disabled={Boolean(editing && !isStaff)}
              value={form.clientId}
              onChange={(e) => setForm({ ...form, clientId: e.target.value })}
              className="w-full h-10 px-3 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 disabled:opacity-60"
            >
              <option value="">Select client...</option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.primaryEmail ? `${c.name} (${c.primaryEmail})` : c.name}
                </option>
              ))}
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
            className="w-full h-10 px-3 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
          >
            <option value="">Custom</option>
            {services.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
        <div className="sm:col-span-2">
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Project Name</label>
          <input
            required
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            placeholder="Technical SEO Sprint — Q1"
            className="w-full h-10 px-3 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
          />
        </div>
        {isStaff && (
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Working Status</label>
            <select
              value={form.status}
              onChange={(e) => setForm({ ...form, status: e.target.value as ProjectStatus })}
              className="w-full h-10 px-3 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              {PROJECT_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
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
            className="w-full h-10 px-3 text-sm font-mono rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Start Date</label>
          <input
            type="date"
            required
            value={form.startDate}
            onChange={(e) => setForm({ ...form, startDate: e.target.value })}
            className="w-full h-10 px-3 text-sm font-mono rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Due Date</label>
          <input
            type="date"
            required
            value={form.dueDate}
            onChange={(e) => setForm({ ...form, dueDate: e.target.value })}
            className="w-full h-10 px-3 text-sm font-mono rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
          />
        </div>
        {isStaff && (
          <div className="sm:col-span-2 pt-3 mt-1 border-t border-slate-200 dark:border-slate-800 space-y-3">
            <div>
              <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Billing Model &amp; Assigned Team
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Assign team members and configure Work Diary screenshot tracking.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Billing Type</label>
                <select
                  value={form.billingType}
                  onChange={(e) => setForm({ ...form, billingType: e.target.value as ProjectBillingType })}
                  className="w-full h-10 px-3 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                >
                  <option value="fixed">Fixed Price</option>
                  <option value="monthly">Monthly Retainer</option>
                  <option value="hourly">Hourly (Tracked)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Hourly Rate (USD)</label>
                <input
                  type="number"
                  min="0"
                  max="10000"
                  step="0.5"
                  value={form.hourlyRateUsd}
                  onChange={(e) => setForm({ ...form, hourlyRateUsd: e.target.value })}
                  className="w-full h-10 px-3 text-sm font-mono rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Weekly Hour Cap</label>
                <input
                  type="number"
                  min="0"
                  max="168"
                  value={form.weeklyHourLimit}
                  onChange={(e) => setForm({ ...form, weeklyHourLimit: e.target.value })}
                  className="w-full h-10 px-3 text-sm font-mono rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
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
                <div className="max-h-36 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-700 divide-y divide-slate-100 dark:divide-slate-800">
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
                            onChange={() =>
                              setForm((prev) => ({
                                ...prev,
                                assignedMemberUids: checked
                                  ? prev.assignedMemberUids.filter((u) => u !== member.uid)
                                  : [...prev.assignedMemberUids, member.uid],
                              }))
                            }
                            className="rounded border-slate-300"
                          />
                          <span className="truncate text-slate-800 dark:text-slate-200">
                            {member.displayName}
                            {staffEmailMap.get(member.uid) ? (
                              <span className="text-slate-500 font-normal"> ({staffEmailMap.get(member.uid)})</span>
                            ) : null}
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
  );

  // =========================================================================
  // UNIFIED PROJECT PROFILE VIEW (Combines Project Details + Inline Tasks)
  // =========================================================================
  if (activeProject) {
    const projectTasks = (tasksByProject.get(activeProject.id) ?? []).slice().sort((a, b) => {
      const order: Record<TaskStatus, number> = {
        'Client Review': 0,
        'In Progress': 1,
        'To Do': 2,
        Done: 3,
      };
      return (order[a.status] ?? 9) - (order[b.status] ?? 9);
    });
    const doneCount = projectTasks.filter((t) => t.status === 'Done').length;
    const progressPct =
      projectTasks.length > 0 ? Math.round((doneCount / projectTasks.length) * 100) : 0;
    const visibleTasks =
      taskStatusFilter === 'All'
        ? projectTasks
        : projectTasks.filter((t) => t.status === taskStatusFilter);
    const assignedMembers = (activeProject.assignedMemberUids || [])
      .map((uid) => staffByUid.get(uid))
      .filter((m): m is CrmStaffPublic => Boolean(m));

    return (
      <div className="space-y-4 feed-fade-in">
        {/* Top Action Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <button
            type="button"
            onClick={() => {
              setSelectedProjectId('');
              setTaskStatusFilter('All');
              setShowTaskComposer(false);
            }}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 rounded-full border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            All Projects
          </button>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => onNavigate?.('workdiary', undefined, { project: activeProject.id })}
              className="inline-flex items-center gap-1.5 min-h-[40px] px-4 rounded-full border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors"
            >
              <Camera className="w-3.5 h-3.5 text-accent" />
              See Full Activity
            </button>
            {canEditProject(activeProject) && (
              <button
                type="button"
                onClick={() => openEditModal(activeProject)}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-4 rounded-full bg-accent hover:bg-accent-hover text-white text-xs font-semibold transition-colors"
              >
                <Edit3 className="w-3.5 h-3.5" />
                Edit Project
              </button>
            )}
          </div>
        </div>

        {/* Project Profile Hero Card */}
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="p-5 sm:p-6 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
              <div className="flex items-start gap-3.5 min-w-0">
                <div className="w-12 h-12 rounded-2xl bg-accent-soft text-accent flex items-center justify-center shrink-0">
                  <Briefcase className="w-6 h-6" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100 leading-tight">
                      {activeProject.name}
                    </h1>
                    {(activeProject.approvalStatus === 'Pending Approval' ||
                      activeProject.approvalStatus === 'Rejected') && (
                      <StatusBadge status={activeProject.approvalStatus} />
                    )}
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    {clientName(activeProject.clientId)} · {serviceName(activeProject.serviceId)}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {isOwnerOrAdmin ? (
                  <select
                    value={activeProject.status}
                    aria-label="Working status"
                    onChange={(e) =>
                      void handleQuickStatusChange(activeProject, e.target.value as ProjectStatus)
                    }
                    className="h-9 px-3.5 rounded-full border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-100 max-w-full min-w-0"
                  >
                    {PROJECT_STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                ) : (
                  <StatusBadge status={activeProject.status} />
                )}
              </div>
            </div>

            {/* Key Project Metrics Row */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-100 dark:border-slate-800/80 p-3.5">
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5" />
                  Created Date
                </p>
                <p className="font-mono text-sm font-semibold text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
                  {getCreatedDisplay(activeProject, formatDate)}
                </p>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-100 dark:border-slate-800/80 p-3.5">
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5" />
                  Due Date
                </p>
                <p className="font-mono text-sm font-semibold text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
                  {formatDate(activeProject.dueDate)}
                </p>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-100 dark:border-slate-800/80 p-3.5">
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                  <DollarSign className="w-3.5 h-3.5" />
                  {activeProject.billingType === 'hourly' ? 'Hourly Rate' : 'Budget'}
                </p>
                <p className="font-mono text-sm font-semibold text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
                  {activeProject.billingType === 'hourly'
                    ? `${formatMoney(activeProject.hourlyRateUsd || 0, 'USD')}/hr`
                    : formatMoney(activeProject.budgetUsd, 'USD')}
                </p>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-100 dark:border-slate-800/80 p-3.5">
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                  <CheckSquare className="w-3.5 h-3.5" />
                  Task Progress
                </p>
                <p className="font-mono text-sm font-semibold text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
                  {doneCount}/{projectTasks.length} ({progressPct}%)
                </p>
              </div>
            </div>

            {/* Progress Bar */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                <span>Delivery Completion</span>
                <span className="font-mono tabular-nums font-semibold text-slate-700 dark:text-slate-200">
                  {progressPct}%
                </span>
              </div>
              <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full rounded-full bg-accent transition-all duration-300"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>

            {/* Assigned Team Row */}
            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0 flex-wrap">
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <Users className="w-3.5 h-3.5" />
                  Assigned Team:
                </span>
                {assignedMembers.length > 0 ? (
                  <div className="flex items-center gap-2 flex-wrap">
                    {assignedMembers.map((member, idx) => (
                      <span
                        key={member.uid}
                        className="inline-flex items-center gap-1.5 pr-2.5 pl-1 py-0.5 rounded-full border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-xs text-slate-700 dark:text-slate-200"
                      >
                        <span
                          className={`w-5 h-5 rounded-full text-[9px] font-bold flex items-center justify-center ${
                            AVATAR_TONES[idx % AVATAR_TONES.length]
                          }`}
                        >
                          {getInitials(member.displayName)}
                        </span>
                        <span className="font-medium">{member.displayName}</span>
                      </span>
                    ))}
                  </div>
                ) : (
                  <span className="text-xs text-slate-400">
                    {(activeProject.assignedMemberUids?.length || 0) > 0
                      ? `${activeProject.assignedMemberUids!.length} team member${activeProject.assignedMemberUids!.length === 1 ? '' : 's'} assigned`
                      : 'Agency delivery team'}
                  </span>
                )}
              </div>

              {canManageAllProjects && (
                <button
                  type="button"
                  onClick={() => handleDeleteProject(activeProject)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  {isOwnerOrAdmin ? 'Delete Project' : 'Request Delete'}
                </button>
              )}
            </div>
          </div>
        </section>

        {/* Combined Project Tasks Workspace */}
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <CheckSquare className="w-4 h-4 text-accent" />
                Project Tasks ({projectTasks.length})
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Add, track, and approve all deliverables right inside this project.
              </p>
            </div>
            {canCreateTask && (
              <button
                type="button"
                onClick={() => setShowTaskComposer((prev) => !prev)}
                className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-4 rounded-full bg-accent hover:bg-accent-hover text-white text-xs font-semibold transition-colors shrink-0"
              >
                <Plus className="w-4 h-4" />
                {showTaskComposer ? 'Close Form' : 'Add Task'}
              </button>
            )}
          </div>

          {/* Inline Add Task Form */}
          {canCreateTask && showTaskComposer && (
            <form
              onSubmit={(e) => void handleQuickAddTask(e, activeProject)}
              className="px-5 py-4 bg-slate-50/80 dark:bg-slate-950/50 border-b border-slate-100 dark:border-slate-800 space-y-3"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                <input
                  required
                  value={taskForm.title}
                  onChange={(e) => setTaskForm({ ...taskForm, title: e.target.value })}
                  placeholder="What needs to get done?"
                  className="sm:col-span-2 lg:col-span-4 h-10 px-3.5 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
                <input
                  value={taskForm.description}
                  onChange={(e) => setTaskForm({ ...taskForm, description: e.target.value })}
                  placeholder="Notes, links, or acceptance criteria (optional)"
                  className="sm:col-span-2 lg:col-span-4 h-10 px-3.5 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
                <select
                  value={taskForm.priority}
                  onChange={(e) => setTaskForm({ ...taskForm, priority: e.target.value as Priority })}
                  className="w-full min-w-0 max-w-full h-10 px-3 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  {PRIORITIES.map((p) => (
                    <option key={p} value={p}>
                      {p} Priority
                    </option>
                  ))}
                </select>
                <input
                  type="date"
                  required
                  value={taskForm.dueDate}
                  onChange={(e) => setTaskForm({ ...taskForm, dueDate: e.target.value })}
                  className="w-full min-w-0 h-10 px-3 text-xs font-mono rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
                {isStaff && (
                  <select
                    value={taskForm.assigneeUid}
                    onChange={(e) => setTaskForm({ ...taskForm, assigneeUid: e.target.value })}
                    className="w-full min-w-0 max-w-full h-10 px-3 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  >
                    <option value="">Unassigned</option>
                    {staffDirectory.map((m) => (
                      <option key={m.uid} value={m.uid}>
                        {m.displayName}
                      </option>
                    ))}
                  </select>
                )}
                <button
                  type="submit"
                  disabled={savingTask}
                  className={`inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-full bg-accent hover:bg-accent-hover text-white text-xs font-semibold disabled:opacity-50 ${
                    isStaff ? '' : 'sm:col-span-2 lg:col-span-2'
                  }`}
                >
                  <Plus className="w-4 h-4" />
                  {savingTask ? 'Adding...' : 'Save Task'}
                </button>
              </div>
            </form>
          )}

          {/* Task Filter Strip */}
          <div className="px-5 py-2.5 border-b border-slate-100 dark:border-slate-800 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            {(['All', ...TASK_STATUSES] as const).map((tab) => {
              const count =
                tab === 'All'
                  ? projectTasks.length
                  : projectTasks.filter((t) => t.status === tab).length;
              const active = taskStatusFilter === tab;
              return (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setTaskStatusFilter(tab)}
                  className={`px-3.5 h-8 rounded-full text-xs font-semibold whitespace-nowrap transition-colors shrink-0 ${
                    active
                      ? 'bg-accent text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {tab} ({count})
                </button>
              );
            })}
          </div>

          {/* Task List */}
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {visibleTasks.length === 0 ? (
              <div className="px-5 py-10 text-center space-y-2.5">
                <CheckSquare className="w-7 h-7 text-slate-300 dark:text-slate-600 mx-auto" />
                <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
                  {taskStatusFilter === 'All'
                    ? 'No tasks added under this project yet.'
                    : `No tasks in "${taskStatusFilter}" right now.`}
                </p>
                {canCreateTask && taskStatusFilter === 'All' && !showTaskComposer && (
                  <button
                    type="button"
                    onClick={() => setShowTaskComposer(true)}
                    className="inline-flex items-center gap-1.5 px-4 h-9 rounded-full bg-accent-soft text-accent text-xs font-semibold hover:opacity-90"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add First Task
                  </button>
                )}
              </div>
            ) : (
              visibleTasks.map((t) => {
                const assignee = t.assigneeUid ? staffByUid.get(t.assigneeUid) : undefined;
                const isUpdating = updatingTaskId === t.id;
                return (
                  <div
                    key={t.id}
                    className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p
                          className={`text-sm font-medium leading-snug ${
                            t.status === 'Done'
                              ? 'line-through text-slate-400 dark:text-slate-500'
                              : 'text-slate-900 dark:text-slate-100'
                          }`}
                        >
                          {t.title}
                        </p>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${PRIORITY_BADGE_CLASSES[t.priority]}`}
                        >
                          {t.priority}
                        </span>
                      </div>
                      {t.description && (
                        <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2">
                          {t.description}
                        </p>
                      )}
                      <div className="flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400 flex-wrap font-mono tabular-nums">
                        <span>Due {formatDate(t.dueDate)}</span>
                        {assignee && <span className="font-sans">Assigned: {assignee.displayName}</span>}
                        {t.clientApprovalStatus === 'Approved' && (
                          <span className="font-sans text-emerald-600 dark:text-emerald-400 font-medium">
                            Client Approved
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0 flex-wrap">
                      {!isStaff && t.status === 'Client Review' ? (
                        <>
                          <button
                            type="button"
                            disabled={isUpdating}
                            onClick={() => void handleClientTaskApproval(t, 'Approved')}
                            className="inline-flex items-center gap-1 px-3 h-8 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-50"
                          >
                            <Check className="w-3.5 h-3.5" />
                            Approve
                          </button>
                          <button
                            type="button"
                            disabled={isUpdating}
                            onClick={() => void handleClientTaskApproval(t, 'Changes Requested')}
                            className="inline-flex items-center gap-1 px-3 h-8 rounded-full border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            Revise
                          </button>
                        </>
                      ) : isStaff ? (
                        <select
                          disabled={isUpdating}
                          value={t.status}
                          aria-label={`Status for ${t.title}`}
                          onChange={(e) => void handleTaskStatusUpdate(t, e.target.value as TaskStatus)}
                          className="h-8 px-3 rounded-full border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-50 max-w-full min-w-0"
                        >
                          {TASK_STATUSES.map((s) => (
                            <option key={s} value={s}>
                              {s}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <StatusBadge status={t.status} />
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* Clean pointer to Work Diary for Full Activity (no daily recent activity clutter here) */}
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center shrink-0 text-accent">
              <Camera className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Full Project Activity &amp; Time Proof
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                View all tracked sessions, daily timestamps, and verified screenshots in Work Diary.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate?.('workdiary', undefined, { project: activeProject.id })}
            className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-4 rounded-full bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:border-accent text-xs font-semibold text-slate-800 dark:text-slate-100 transition-colors shrink-0"
          >
            See Full Activity
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </section>

        {projectModalNode}
      </div>
    );
  }

  // =========================================================================
  // PROJECTS OVERVIEW (Modern Cards Grid — Assigned, Created Date, Status)
  // =========================================================================
  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
            Projects
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {filteredProjects.length} project{filteredProjects.length === 1 ? '' : 's'} · Tap any project to open its profile &amp; tasks
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate?.('workdiary')}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-4 rounded-full border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors"
          >
            <Camera className="w-3.5 h-3.5 text-accent" />
            Work Diary
          </button>
          {canCreateProject && (
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 min-h-[40px] px-4 rounded-full bg-accent hover:bg-accent-hover text-white text-xs font-semibold transition-colors"
            >
              <Plus className="w-4 h-4" />
              New Project
            </button>
          )}
        </div>
      </div>

      {/* Status Filter Pills */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
        {(['All', ...PROJECT_STATUSES] as const).map((status) => {
          const active = statusFilter === status;
          return (
            <button
              key={status}
              type="button"
              onClick={() => setStatusFilter(status)}
              className={`px-3.5 h-9 rounded-full text-xs font-semibold whitespace-nowrap border transition-colors shrink-0 ${
                active
                  ? 'bg-accent text-white border-accent'
                  : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              {status} ({statusCounts[status] || 0})
            </button>
          );
        })}
      </div>

      {!isStaff && profile && profile.clientIds.length === 0 && !loading && (
        <div className="bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-blue-900 dark:text-blue-200">
          <span>
            Activate your personal client workspace to create projects and add tasks directly.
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
                  showToast('Could not activate workspace', 'error', err instanceof Error ? err.message : undefined),
                )
            }
            className="px-4 h-9 rounded-full bg-accent hover:bg-accent-hover text-white text-xs font-semibold shrink-0"
          >
            Activate My Workspace
          </button>
        </div>
      )}

      {loading ? (
        <ProjectsSkeleton />
      ) : filteredProjects.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-6 py-14 text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center mx-auto text-slate-400">
            <Briefcase className="w-6 h-6" />
          </div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {searchQuery.trim() || statusFilter !== 'All' ? 'No matching projects' : 'No projects yet'}
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
            {searchQuery.trim() || statusFilter !== 'All'
              ? 'Try clearing your search or switching the working status filter.'
              : canCreateProject
                ? 'Create your first project to organize milestones, assigned team members, and deliverable tasks.'
                : 'Active projects assigned to your account will appear here.'}
          </p>
          {canCreateProject && !searchQuery.trim() && statusFilter === 'All' && (
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 px-5 min-h-[40px] rounded-full bg-accent hover:bg-accent-hover text-white text-xs font-semibold"
            >
              <Plus className="w-4 h-4" />
              New Project
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 feed-fade-in">
          {filteredProjects.map((project) => {
            const pTasks = tasksByProject.get(project.id) ?? [];
            const doneCount = pTasks.filter((t) => t.status === 'Done').length;
            const pct = pTasks.length > 0 ? Math.round((doneCount / pTasks.length) * 100) : 0;
            const memberUids = project.assignedMemberUids || [];
            const members = memberUids
              .map((uid) => staffByUid.get(uid))
              .filter((m): m is CrmStaffPublic => Boolean(m));

            return (
              <article
                key={project.id}
                onClick={() => setSelectedProjectId(project.id)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSelectedProjectId(project.id);
                  }
                }}
                className="group rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col justify-between gap-4 hover:border-accent/60 hover:shadow-sm transition-all cursor-pointer text-left"
              >
                <div className="space-y-3">
                  {/* Top Row: Name + Working Status */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <h2 className="font-display text-[15px] font-bold text-slate-900 dark:text-slate-100 leading-snug group-hover:text-accent transition-colors line-clamp-2">
                        {project.name}
                      </h2>
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                        {clientName(project.clientId)} · {serviceName(project.serviceId)}
                      </p>
                    </div>
                    <div className="shrink-0 flex flex-col items-end gap-1">
                      <StatusBadge status={project.status} />
                      {(project.approvalStatus === 'Pending Approval' ||
                        project.approvalStatus === 'Rejected') && (
                        <StatusBadge status={project.approvalStatus} />
                      )}
                    </div>
                  </div>

                  {/* Assigned & Created Date Grid */}
                  <div className="grid grid-cols-2 gap-2.5 text-xs">
                    <div className="rounded-xl bg-slate-50 dark:bg-slate-950/60 px-3 py-2">
                      <span className="text-[10px] font-medium uppercase tracking-wider text-slate-400">
                        Created
                      </span>
                      <p className="font-mono text-[12px] font-medium text-slate-800 dark:text-slate-200 mt-0.5 tabular-nums">
                        {getCreatedDisplay(project, formatDate)}
                      </p>
                    </div>
                    <div className="rounded-xl bg-slate-50 dark:bg-slate-950/60 px-3 py-2">
                      <span className="text-[10px] font-medium uppercase tracking-wider text-slate-400">
                        Due Date
                      </span>
                      <p className="font-mono text-[12px] font-medium text-slate-800 dark:text-slate-200 mt-0.5 tabular-nums">
                        {formatDate(project.dueDate)}
                      </p>
                    </div>
                  </div>

                  {/* Task Progress Meter */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-500 dark:text-slate-400 inline-flex items-center gap-1">
                        <CheckSquare className="w-3.5 h-3.5 text-accent" />
                        {doneCount}/{pTasks.length} tasks done
                      </span>
                      <span className="font-mono font-semibold text-slate-700 dark:text-slate-200 tabular-nums">
                        {pct}%
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-accent transition-all duration-300"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                </div>

                {/* Footer: Assigned Team + Open Action */}
                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    {members.length > 0 ? (
                      <div className="flex -space-x-1.5 shrink-0">
                        {members.slice(0, 3).map((m, i) => (
                          <span
                            key={m.uid}
                            title={m.displayName}
                            className={`w-6 h-6 rounded-full text-[9px] font-bold flex items-center justify-center ring-2 ring-white dark:ring-slate-900 ${
                              AVATAR_TONES[i % AVATAR_TONES.length]
                            }`}
                          >
                            {getInitials(m.displayName)}
                          </span>
                        ))}
                        {members.length > 3 && (
                          <span className="w-6 h-6 rounded-full bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 text-[9px] font-bold flex items-center justify-center ring-2 ring-white dark:ring-slate-900">
                            +{members.length - 3}
                          </span>
                        )}
                      </div>
                    ) : (
                      <Users className="w-4 h-4 text-slate-400 shrink-0" />
                    )}
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {members.length > 0
                        ? members.length === 1
                          ? members[0].displayName
                          : `${members.length} assigned`
                        : memberUids.length > 0
                          ? `${memberUids.length} assigned`
                          : 'Agency team'}
                    </span>
                  </div>

                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-accent shrink-0 group-hover:translate-x-0.5 transition-transform">
                    Open
                    <ArrowRight className="w-3.5 h-3.5" />
                  </span>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {projectModalNode}
    </div>
  );
};
