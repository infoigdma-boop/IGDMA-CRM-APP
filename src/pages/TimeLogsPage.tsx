import React, { useCallback, useEffect, useState } from 'react';
import { Clock, Plus, Trash2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import {
  clampStr,
  createDocumentWithId,
  deleteDocumentById,
  listCollectionPage,
  makeId,
  serverTimestamp,
  where,
} from '../services/firestoreService';
import { DataTable, type ColumnDef } from '../components/ui/DataTable';
import { KpiCard } from '../components/ui/KpiCard';
import { Modal } from '../components/ui/Modal';
import { useToast } from '../components/ui/Toast';
import { getEffectiveClientIds } from '../utils/clientScope';
import {
  isStaffRole,
  type CrmClient,
  type CrmProject,
  type CrmStaffPublic,
  type CrmTask,
  type CrmTimeLog,
  type CrmUser,
} from '../types/crm';

export const TimeLogsPage: React.FC = () => {
  const { profile } = useAuth();
  const { formatDate } = useTheme();
  const { showToast } = useToast();

  const [logs, setLogs] = useState<CrmTimeLog[]>([]);
  const [tasks, setTasks] = useState<CrmTask[]>([]);
  const [projects, setProjects] = useState<CrmProject[]>([]);
  const [clients, setClients] = useState<CrmClient[]>([]);
  const [staff, setStaff] = useState<CrmStaffPublic[]>([]);
  const [staffEmailMap, setStaffEmailMap] = useState<Map<string, string>>(new Map());
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);

  const [form, setForm] = useState({
    taskId: '',
    hours: '1.5',
    date: new Date().toISOString().slice(0, 10),
    billable: true,
    note: '',
  });

  const isStaff = profile ? isStaffRole(profile.role) : false;

  const loadData = useCallback(async () => {
    if (!profile) return;
    setLoading(true);
    try {
      const staffView = isStaffRole(profile.role);
      const clientIds = staffView ? [] : getEffectiveClientIds(profile);
      const [lRes, tRes, sRes, pRes, cRes, uRes] = await Promise.all([
        listCollectionPage<CrmTimeLog>('crm_time_logs', [], 50),
        listCollectionPage<CrmTask>('crm_tasks', [], 50),
        listCollectionPage<CrmStaffPublic>('crm_staff_public', [], 50),
        staffView
          ? listCollectionPage<CrmProject>('crm_projects', [], 50).catch(() => ({ items: [] as CrmProject[] }))
          : clientIds.length > 0
            ? listCollectionPage<CrmProject>('crm_projects', [where('clientId', 'in', clientIds)], 25).catch(() => ({ items: [] as CrmProject[] }))
            : Promise.resolve({ items: [] as CrmProject[] }),
        staffView
          ? listCollectionPage<CrmClient>('crm_clients', [], 50).catch(() => ({ items: [] as CrmClient[] }))
          : clientIds.length > 0
            ? listCollectionPage<CrmClient>('crm_clients', [where('id', 'in', clientIds)], 25).catch(() => ({ items: [] as CrmClient[] }))
            : Promise.resolve({ items: [] as CrmClient[] }),
        staffView
          ? listCollectionPage<CrmUser>('crm_users', [], 150).catch(() => ({ items: [] as CrmUser[] }))
          : Promise.resolve({ items: [] as CrmUser[] }),
      ]);
      setLogs(lRes.items);
      setTasks(tRes.items);
      setStaff(sRes.items);
      setProjects(pRes.items);
      setClients(cRes.items);
      const emailMap = new Map<string, string>();
      for (const u of uRes.items) {
        if (u.uid && u.email) emailMap.set(u.uid, u.email);
      }
      setStaffEmailMap(emailMap);
    } catch (err) {
      showToast('Failed to load time logs', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [profile, showToast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !form.taskId) return;
    const task = tasks.find((t) => t.id === form.taskId);
    if (!task) return;
    const hours = Math.min(24, Math.max(0.1, Number(form.hours) || 0));
    const id = makeId('tlog');
    try {
      await createDocumentWithId('crm_time_logs', id, {
        id,
        taskId: task.id,
        projectId: task.projectId,
        clientId: task.clientId,
        userUid: profile.uid,
        hours,
        date: form.date,
        billable: form.billable,
        note: clampStr(form.note || 'Work logged', 1000),
        createdAt: serverTimestamp(),
      });
      setModalOpen(false);
      showToast('Time entry saved', 'success');
      await loadData();
    } catch (err) {
      showToast('Could not log time', 'error', err instanceof Error ? err.message : undefined);
    }
  };

  const totalHours = logs.reduce((s, l) => s + (Number(l.hours) || 0), 0);
  const billableHours = logs.filter((l) => l.billable).reduce((s, l) => s + (Number(l.hours) || 0), 0);

  const taskTitle = (id: string) => tasks.find((t) => t.id === id)?.title || id;
  const projectAndClientLabel = (projectId: string, clientId: string) => {
    const p = projects.find((x) => x.id === projectId);
    const c = clients.find((x) => x.id === clientId);
    const clientPart = c ? (c.primaryEmail ? `${c.name} (${c.primaryEmail})` : c.name) : '';
    if (p && clientPart) return `${p.name} · ${clientPart}`;
    return p?.name || clientPart;
  };
  const userName = (uid: string) => {
    const name = staff.find((s) => s.uid === uid)?.displayName || uid.slice(0, 8);
    const email = isStaff ? staffEmailMap.get(uid) : undefined;
    return email ? `${name} (${email})` : name;
  };

  const columns: ColumnDef<CrmTimeLog>[] = [
    {
      key: 'task',
      header: 'Task & Note',
      render: (r) => {
        const ctx = projectAndClientLabel(r.projectId, r.clientId);
        return (
          <div>
            <p className="font-medium text-slate-900 dark:text-slate-100">{taskTitle(r.taskId)}</p>
            {ctx && <p className="text-[11px] text-slate-500">{ctx}</p>}
            <p className="text-xs text-slate-500">{r.note}</p>
          </div>
        );
      },
    },
    { key: 'user', header: 'Member', render: (r) => <span className="text-xs">{userName(r.userUid)}</span> },
    {
      key: 'hours',
      header: 'Hours',
      align: 'right',
      render: (r) => <span className="font-mono tabular-nums text-xs font-semibold">{r.hours.toFixed(1)}h</span>,
    },
    {
      key: 'billable',
      header: 'Type',
      render: (r) => (
        <span className={`text-xs font-medium ${r.billable ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-500'}`}>
          {r.billable ? 'Billable' : 'Non-billable'}
        </span>
      ),
    },
    { key: 'date', header: 'Date', render: (r) => <span className="font-mono text-xs text-slate-500">{formatDate(r.date)}</span> },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (r) =>
        profile && (r.userUid === profile.uid || profile.role === 'Owner' || profile.role === 'Admin') ? (
          <button
            type="button"
            onClick={() => void deleteDocumentById('crm_time_logs', r.id).then(() => loadData())}
            className="p-2 text-slate-400 hover:text-rose-600"
            aria-label="Delete time log"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        ) : null,
    },
  ];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
        <KpiCard label="Total Logged Hours" value={`${totalHours.toFixed(1)}h`} icon={<Clock className="w-4 h-4" />} />
        <KpiCard label="Billable Hours" value={`${billableHours.toFixed(1)}h`} />
        <KpiCard
          label="Utilization"
          value={totalHours > 0 ? `${Math.round((billableHours / totalHours) * 100)}%` : '0%'}
        />
      </div>

      <div className="flex justify-end">
        <button
          type="button"
          onClick={() => {
            setForm({
              taskId: tasks[0]?.id || '',
              hours: '1.5',
              date: new Date().toISOString().slice(0, 10),
              billable: true,
              note: '',
            });
            setModalOpen(true);
          }}
          className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium"
        >
          <Plus className="w-4 h-4" />
          Log Time
        </button>
      </div>

      <DataTable
        columns={columns}
        data={logs}
        loading={loading}
        emptyTitle="No time logged yet"
        emptyDescription="Track billable and internal hours directly against delivery tasks."
      />

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Log Work Hours"
        footer={
          <>
            <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700">
              Cancel
            </button>
            <button type="submit" form="tlog-form" className="px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 text-white">
              Save Entry
            </button>
          </>
        }
      >
        <form id="tlog-form" onSubmit={(e) => void handleSave(e)} className="space-y-3.5">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Task</label>
            <select
              required
              value={form.taskId}
              onChange={(e) => setForm({ ...form, taskId: e.target.value })}
              className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              <option value="">Select task...</option>
              {tasks.map((t) => {
                const ctx = projectAndClientLabel(t.projectId, t.clientId);
                return (
                  <option key={t.id} value={t.id}>
                    {ctx ? `${t.title} — ${ctx}` : t.title}
                  </option>
                );
              })}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Hours (0.1–24)</label>
              <input
                type="number"
                step="0.25"
                min="0.1"
                max="24"
                required
                value={form.hours}
                onChange={(e) => setForm({ ...form, hours: e.target.value })}
                className="w-full h-10 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Date</label>
              <input
                type="date"
                required
                value={form.date}
                onChange={(e) => setForm({ ...form, date: e.target.value })}
                className="w-full h-10 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
            </div>
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
            <input
              type="checkbox"
              checked={form.billable}
              onChange={(e) => setForm({ ...form, billable: e.target.checked })}
            />
            Billable hours
          </label>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Note</label>
            <textarea
              rows={2}
              required
              value={form.note}
              onChange={(e) => setForm({ ...form, note: e.target.value })}
              placeholder="Completed technical crawl and prioritized redirects"
              className="w-full p-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>
        </form>
      </Modal>
    </div>
  );
};
