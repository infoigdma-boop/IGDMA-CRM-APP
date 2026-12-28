import React, { useCallback, useEffect, useState } from 'react';
import { CheckSquare, MessageSquarePlus, Plus, Square, Trash2 } from 'lucide-react';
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
import { createChatRoom } from '../services/ichatService';
import { submitApprovalRequest } from '../services/approvalService';
import { DataTable, type ColumnDef } from '../components/ui/DataTable';
import { Modal } from '../components/ui/Modal';
import { StatusBadge } from '../components/ui/StatusBadge';
import { useToast } from '../components/ui/Toast';
import {
  ALL_CURRENCIES,
  isOwnerOrAdminRole,
  isSalesOrManagerRole,
  isStaffRole,
  type ClientStatus,
  type CrmClient,
  type CrmOnboarding,
  type Currency,
} from '../types/crm';

interface ClientsPageProps {
  searchQuery: string;
}

const CLIENT_STATUSES: ClientStatus[] = ['Onboarding', 'Active', 'Paused', 'Churned'];

export const ClientsPage: React.FC<ClientsPageProps> = ({ searchQuery }) => {
  const { profile } = useAuth();
  const { formatMoney } = useTheme();
  const { hasCapability } = useSiteConfig();
  const { showToast } = useToast();

  const [clients, setClients] = useState<CrmClient[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<CrmClient | null>(null);
  const [form, setForm] = useState({
    name: '',
    primaryEmail: '',
    country: 'United States',
    currency: 'USD' as Currency,
    status: 'Onboarding' as ClientStatus,
    totalRetainerUsd: '2500',
    createRoom: true,
  });

  const [onboardingClient, setOnboardingClient] = useState<CrmClient | null>(null);
  const [checklist, setChecklist] = useState<CrmOnboarding[]>([]);
  const [newStep, setNewStep] = useState('');

  const isOwnerOrAdmin = profile ? isOwnerOrAdminRole(profile.role) : false;
  const canWrite = profile
    ? isSalesOrManagerRole(profile.role) && hasCapability('manage_clients', profile.role)
    : false;

  const loadClients = useCallback(async () => {
    if (!profile) return;
    setLoading(true);
    try {
      const isStaff = isStaffRole(profile.role);
      if (isStaff) {
        const res = await listCollectionPage<CrmClient>('crm_clients', [], 50);
        setClients(res.items);
      } else if (profile.clientIds.length > 0) {
        const res = await listCollectionPage<CrmClient>(
          'crm_clients',
          [where('id', 'in', profile.clientIds.slice(0, 10))],
          25
        );
        setClients(res.items);
      } else {
        setClients([]);
      }
    } catch (err) {
      showToast('Failed to load clients', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [profile, showToast]);

  useEffect(() => {
    void loadClients();
  }, [loadClients]);

  const openOnboarding = async (client: CrmClient) => {
    setOnboardingClient(client);
    try {
      const res = await listCollectionPage<CrmOnboarding>(
        'crm_onboarding',
        [where('clientId', '==', client.id)],
        50
      );
      setChecklist(res.items);
    } catch {
      setChecklist([]);
    }
  };

  const toggleStep = async (step: CrmOnboarding) => {
    try {
      await updateDocumentFields('crm_onboarding', step.id, {
        completed: !step.completed,
        updatedAt: serverTimestamp(),
      });
      setChecklist((prev) =>
        prev.map((s) => (s.id === step.id ? { ...s, completed: !s.completed } : s))
      );
    } catch (err) {
      showToast('Update failed', 'error', err instanceof Error ? err.message : undefined);
    }
  };

  const addOnboardingStep = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onboardingClient || !newStep.trim() || !profile) return;
    const id = makeId('onb');
    try {
      await createDocumentWithId('crm_onboarding', id, {
        id,
        clientId: onboardingClient.id,
        title: clampStr(newStep, 200),
        completed: false,
        ownerUid: profile.uid,
        updatedAt: serverTimestamp(),
      });
      setNewStep('');
      await openOnboarding(onboardingClient);
    } catch (err) {
      showToast('Could not add step', 'error', err instanceof Error ? err.message : undefined);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !canWrite) return;
    try {
      if (editing) {
        const nextRetainer = Math.max(0, Number(form.totalRetainerUsd) || 0);
        const nextPayload = {
          name: clampStr(form.name, 140),
          primaryEmail: clampStr(form.primaryEmail, 200),
          country: clampStr(form.country, 80),
          currency: form.currency,
          status: form.status,
          totalRetainerUsd: nextRetainer,
        };
        const isMajorChange =
          !isOwnerOrAdmin &&
          (nextRetainer !== editing.totalRetainerUsd ||
            ((form.status === 'Paused' || form.status === 'Churned') && form.status !== editing.status));

        if (isMajorChange) {
          await submitApprovalRequest({
            type: 'client_major_change',
            action: 'update',
            entityType: 'crm_clients',
            entityId: editing.id,
            clientId: editing.id,
            title: `Client update: ${editing.name}`,
            summary: `${profile.displayName} proposed major changes for "${editing.name}" (retainer $${editing.totalRetainerUsd.toLocaleString()} → $${nextRetainer.toLocaleString()}, status ${editing.status} → ${form.status}).`,
            previousValues: {
              status: editing.status,
              totalRetainerUsd: editing.totalRetainerUsd,
            },
            proposedValues: nextPayload,
            requester: profile,
            clientName: editing.name,
          });
          showToast(
            'Submitted for Owner/Admin approval',
            'info',
            'Retainer changes and Paused/Churned statuses require Owner/Admin sign-off.'
          );
        } else {
          await updateDocumentFields('crm_clients', editing.id, nextPayload);
          await writeAuditLog({
            action: 'UPDATE_CLIENT',
            entityType: 'crm_clients',
            entityId: editing.id,
            summary: `Updated client ${form.name}`,
          });
          showToast('Client updated', 'success');
        }
      } else {
        const id = makeId('cli');
        await createDocumentWithId('crm_clients', id, {
          id,
          name: clampStr(form.name, 140),
          primaryEmail: clampStr(form.primaryEmail, 200),
          country: clampStr(form.country, 80),
          currency: form.currency,
          status: form.status,
          totalRetainerUsd: Math.max(0, Number(form.totalRetainerUsd) || 0),
          createdAt: serverTimestamp(),
        });
        // Starter onboarding steps
        const defaults = [
          'Sign MSA / Service Agreement',
          'Grant GA4, GTM & Ad Account Access',
          'Complete Brand & Goals Intake Form',
        ];
        for (const title of defaults) {
          const onbId = makeId('onb');
          await createDocumentWithId('crm_onboarding', onbId, {
            id: onbId,
            clientId: id,
            title,
            completed: false,
            ownerUid: profile.uid,
            updatedAt: serverTimestamp(),
          });
        }
        if (form.createRoom) {
          await createChatRoom({
            name: `${form.name} (Client)`,
            type: 'client',
            clientId: id,
            memberUids: [profile.uid],
            createdBy: profile.uid,
          });
        }
        await writeAuditLog({
          action: 'CREATE_CLIENT',
          entityType: 'crm_clients',
          entityId: id,
          summary: `Onboarded client ${form.name}`,
        });
        showToast('Client created', 'success', form.createRoom ? 'Private client iChat room created.' : undefined);
      }
      setModalOpen(false);
      await loadClients();
    } catch (err) {
      showToast('Save failed', 'error', err instanceof Error ? err.message : undefined);
    }
  };

  const filtered = clients.filter((c) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      c.name.toLowerCase().includes(q) ||
      c.primaryEmail.toLowerCase().includes(q) ||
      c.country.toLowerCase().includes(q)
    );
  });

  const columns: ColumnDef<CrmClient>[] = [
    {
      key: 'name',
      header: 'Client Account',
      render: (r) => (
        <div>
          <p className="font-medium text-slate-900 dark:text-slate-100">{r.name}</p>
          <p className="text-xs text-slate-500">{r.primaryEmail} · {r.country}</p>
        </div>
      ),
    },
    {
      key: 'retainer',
      header: 'Monthly Retainer',
      align: 'right',
      render: (r) => (
        <span className="font-mono tabular-nums text-xs font-medium">
          {formatMoney(r.totalRetainerUsd, r.currency)}
        </span>
      ),
    },
    { key: 'currency', header: 'Currency', render: (r) => <span className="font-mono text-xs">{r.currency}</span> },
    { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (r) => (
        <div className="flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            onClick={() => void openOnboarding(r)}
            className="px-2.5 py-1.5 text-xs font-medium rounded-md text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/40 whitespace-nowrap"
          >
            Onboarding
          </button>
          {canWrite && (
            <button
              type="button"
              onClick={async () => {
                if (!profile) return;
                await createChatRoom({
                  name: `${r.name} (Client)`,
                  type: 'client',
                  clientId: r.id,
                  memberUids: [profile.uid],
                  createdBy: profile.uid,
                });
                showToast('Client room created in iChat', 'success');
              }}
              title="Create Client iChat Room"
              className="p-2 text-slate-400 hover:text-blue-600"
            >
              <MessageSquarePlus className="w-4 h-4" />
            </button>
          )}
          {canWrite && (
            <button
              type="button"
              onClick={() => {
                if (!profile) return;
                if (isOwnerOrAdmin) {
                  void deleteDocumentById('crm_clients', r.id).then(() => loadClients());
                } else {
                  void submitApprovalRequest({
                    type: 'delete_request',
                    action: 'delete',
                    entityType: 'crm_clients',
                    entityId: r.id,
                    clientId: r.id,
                    title: `Delete client: ${r.name}`,
                    summary: `${profile.displayName} requested permanent deletion of client "${r.name}".`,
                    previousValues: { name: r.name, totalRetainerUsd: r.totalRetainerUsd, status: r.status },
                    requester: profile,
                    clientName: r.name,
                  }).then(() => showToast('Deletion submitted for Owner/Admin approval', 'info'));
                }
              }}
              title={isOwnerOrAdmin ? 'Delete Client' : 'Request Client Deletion'}
              className="p-2 text-slate-400 hover:text-rose-600"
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
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-slate-500 dark:text-slate-400">
          {filtered.length} client account{filtered.length === 1 ? '' : 's'}
        </p>
        {canWrite && (
          <button
            type="button"
            onClick={() => {
              setEditing(null);
              setForm({
                name: '',
                primaryEmail: '',
                country: 'United States',
                currency: 'USD',
                status: 'Onboarding',
                totalRetainerUsd: '2500',
                createRoom: true,
              });
              setModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium"
          >
            <Plus className="w-4 h-4" />
            Add Client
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
                  name: row.name,
                  primaryEmail: row.primaryEmail,
                  country: row.country,
                  currency: row.currency,
                  status: row.status,
                  totalRetainerUsd: String(row.totalRetainerUsd),
                  createRoom: false,
                });
                setModalOpen(true);
              }
            : undefined
        }
        emptyTitle="No clients yet"
        emptyDescription="Onboard your first client to launch checklists, projects, invoices, and private iChat rooms."
      />

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Edit Client' : 'New Client'}
        footer={
          <>
            <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700">
              Cancel
            </button>
            <button type="submit" form="client-form" className="px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 text-white">
              Save Client
            </button>
          </>
        }
      >
        <form id="client-form" onSubmit={(e) => void handleSave(e)} className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Client Name</label>
            <input
              required
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Primary Email</label>
            <input
              type="email"
              required
              value={form.primaryEmail}
              onChange={(e) => setForm({ ...form, primaryEmail: e.target.value })}
              className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Country</label>
            <input
              required
              value={form.country}
              onChange={(e) => setForm({ ...form, country: e.target.value })}
              className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Currency</label>
            <select
              value={form.currency}
              onChange={(e) => setForm({ ...form, currency: e.target.value as Currency })}
              className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              {ALL_CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Status</label>
            <select
              value={form.status}
              onChange={(e) => setForm({ ...form, status: e.target.value as ClientStatus })}
              className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              {CLIENT_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Monthly Retainer (USD)</label>
            <input
              type="number"
              min="0"
              value={form.totalRetainerUsd}
              onChange={(e) => setForm({ ...form, totalRetainerUsd: e.target.value })}
              className="w-full h-10 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>
          {!editing && (
            <label className="sm:col-span-2 flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={form.createRoom}
                onChange={(e) => setForm({ ...form, createRoom: e.target.checked })}
                className="rounded border-slate-300"
              />
              Automatically create a private iChat client room
            </label>
          )}
        </form>
      </Modal>

      <Modal
        open={Boolean(onboardingClient)}
        onClose={() => setOnboardingClient(null)}
        title={`Onboarding · ${onboardingClient?.name || ''}`}
      >
        <div className="space-y-2.5">
          {checklist.map((step) => (
            <button
              key={step.id}
              type="button"
              onClick={() => void toggleStep(step)}
              className="w-full flex items-center gap-3 p-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50 text-left transition-colors"
            >
              {step.completed ? (
                <CheckSquare className="w-4 h-4 text-emerald-600 shrink-0" />
              ) : (
                <Square className="w-4 h-4 text-slate-400 shrink-0" />
              )}
              <span
                className={`text-sm ${
                  step.completed
                    ? 'line-through text-slate-400'
                    : 'text-slate-800 dark:text-slate-200'
                }`}
              >
                {step.title}
              </span>
            </button>
          ))}
          {checklist.length === 0 && (
            <p className="text-xs text-slate-500 text-center py-4">No onboarding steps yet.</p>
          )}
          {canWrite && (
            <form onSubmit={(e) => void addOnboardingStep(e)} className="flex gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
              <input
                value={newStep}
                onChange={(e) => setNewStep(e.target.value)}
                placeholder="Add checklist item..."
                className="flex-1 h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
              <button
                type="submit"
                className="px-3.5 h-9 rounded-lg bg-blue-600 text-white text-xs font-medium"
              >
                Add
              </button>
            </form>
          )}
        </div>
      </Modal>
    </div>
  );
};
