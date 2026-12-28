import React, { useCallback, useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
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
import { DataTable, type ColumnDef } from '../components/ui/DataTable';
import { Modal } from '../components/ui/Modal';
import { StatusBadge } from '../components/ui/StatusBadge';
import { useToast } from '../components/ui/Toast';
import {
  isSalesOrManagerRole,
  isStaffRole,
  PROJECT_STATUSES,
  type CrmClient,
  type CrmProject,
  type CrmService,
  type CrmServiceTemplate,
  type ProjectStatus,
} from '../types/crm';

interface ProjectsPageProps {
  searchQuery: string;
}

export const ProjectsPage: React.FC<ProjectsPageProps> = ({ searchQuery }) => {
  const { profile } = useAuth();
  const { formatMoney, formatDate } = useTheme();
  const { showToast } = useToast();

  const [projects, setProjects] = useState<CrmProject[]>([]);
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

  const canWrite = profile ? isSalesOrManagerRole(profile.role) : false;

  const loadData = useCallback(async () => {
    if (!profile) return;
    setLoading(true);
    try {
      const isStaff = isStaffRole(profile.role);
      const svcs = await listCollectionPage<CrmService>('crm_services', [], 30);
      setServices(svcs.items);

      if (isStaff) {
        const [pRes, cRes] = await Promise.all([
          listCollectionPage<CrmProject>('crm_projects', [], 50),
          listCollectionPage<CrmClient>('crm_clients', [], 50),
        ]);
        setProjects(pRes.items);
        setClients(cRes.items);
      } else if (profile.clientIds.length > 0) {
        const ids = profile.clientIds.slice(0, 10);
        const [pRes, cRes] = await Promise.all([
          listCollectionPage<CrmProject>('crm_projects', [where('clientId', 'in', ids)], 25),
          listCollectionPage<CrmClient>('crm_clients', [where('id', 'in', ids)], 25),
        ]);
        setProjects(pRes.items);
        setClients(cRes.items);
      } else {
        setProjects([]);
        setClients([]);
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

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !canWrite || !form.clientId) return;
    try {
      if (editing) {
        await updateDocumentFields('crm_projects', editing.id, {
          clientId: form.clientId,
          serviceId: form.serviceId || undefined,
          name: clampStr(form.name, 160),
          status: form.status,
          startDate: form.startDate,
          dueDate: form.dueDate,
          budgetUsd: Math.max(0, Number(form.budgetUsd) || 0),
        });
        showToast('Project updated', 'success');
      } else {
        const id = makeId('prj');
        await createDocumentWithId('crm_projects', id, {
          id,
          clientId: form.clientId,
          serviceId: form.serviceId || undefined,
          name: clampStr(form.name, 160),
          status: form.status,
          startDate: form.startDate,
          dueDate: form.dueDate,
          budgetUsd: Math.max(0, Number(form.budgetUsd) || 0),
          managerUid: profile.uid,
          createdAt: serverTimestamp(),
        });

        let spawned = 0;
        if (form.spawnTemplate && form.serviceId) {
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
                clientId: form.clientId,
                title: clampStr(task.title, 200),
                priority: task.priority,
                status: 'To Do',
                estimatedHours: task.estimatedHours,
                actualHours: 0,
                dueDate: due,
                clientApprovalStatus: 'Pending',
                updatedAt: serverTimestamp(),
              });
              spawned++;
            }
          }
        }
        await writeAuditLog({
          action: 'CREATE_PROJECT',
          entityType: 'crm_projects',
          entityId: id,
          summary: `Created project "${form.name}"${spawned ? ` with ${spawned} template tasks` : ''}`,
        });
        showToast(
          'Project created',
          'success',
          spawned > 0 ? `Spawned ${spawned} tasks from service template.` : undefined
        );
      }
      setModalOpen(false);
      await loadData();
    } catch (err) {
      showToast('Save failed', 'error', err instanceof Error ? err.message : undefined);
    }
  };

  const clientName = (id: string) => clients.find((c) => c.id === id)?.name || id;
  const serviceName = (id?: string) => services.find((s) => s.id === id)?.name || 'Custom';

  const filtered = projects.filter((p) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return p.name.toLowerCase().includes(q) || clientName(p.clientId).toLowerCase().includes(q);
  });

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
      render: (r) =>
        canWrite ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void deleteDocumentById('crm_projects', r.id).then(() => loadData());
            }}
            className="p-2 text-slate-400 hover:text-rose-600"
            aria-label="Delete project"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        ) : null,
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-slate-500 dark:text-slate-400">
          {filtered.length} project{filtered.length === 1 ? '' : 's'}
        </p>
        {canWrite && (
          <button
            type="button"
            onClick={() => {
              setEditing(null);
              setForm({
                clientId: clients[0]?.id || '',
                serviceId: services[0]?.id || '',
                name: '',
                status: 'Planning',
                startDate: new Date().toISOString().slice(0, 10),
                dueDate: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
                budgetUsd: String(services[0]?.defaultRateUsd || 2500),
                spawnTemplate: true,
              });
              setModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium"
          >
            <Plus className="w-4 h-4" />
            New Project
          </button>
        )}
      </div>

      <DataTable
        columns={columns}
        data={filtered}
        loading={loading}
        onRowClick={
          canWrite
            ? (row) => {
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
              }
            : undefined
        }
        emptyTitle="No projects yet"
        emptyDescription="Create a client project and optionally auto-generate tasks from our 19 starter agency services."
      />

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Edit Project' : 'New Project'}
        footer={
          <>
            <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700">
              Cancel
            </button>
            <button type="submit" form="proj-form" className="px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 text-white">
              Save Project
            </button>
          </>
        }
      >
        <form id="proj-form" onSubmit={(e) => void handleSave(e)} className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Client</label>
            <select
              required
              value={form.clientId}
              onChange={(e) => setForm({ ...form, clientId: e.target.value })}
              className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              <option value="">Select client...</option>
              {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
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
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Budget (USD)</label>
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
          {!editing && (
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
    </div>
  );
};
