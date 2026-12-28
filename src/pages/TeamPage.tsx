import React, { useCallback, useEffect, useState } from 'react';
import { Plus, Shield, Trash2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import {
  clampStr,
  createDocumentWithId,
  deleteDocumentById,
  listCollectionPage,
  serverTimestamp,
  updateDocumentFields,
  writeAuditLog,
} from '../services/firestoreService';
import { DataTable, type ColumnDef } from '../components/ui/DataTable';
import { Modal } from '../components/ui/Modal';
import { useToast } from '../components/ui/Toast';
import {
  ALL_ROLES,
  isOwnerOrAdminRole,
  type CrmAuditLog,
  type CrmClient,
  type CrmStaffPublic,
  type CrmUser,
  type EmailRole,
  type UserRole,
} from '../types/crm';

export const TeamPage: React.FC = () => {
  const { profile } = useAuth();
  const { formatDate } = useTheme();
  const { showToast } = useToast();

  const isAdmin = profile ? isOwnerOrAdminRole(profile.role) : false;
  const [tab, setTab] = useState<'directory' | 'roles' | 'audit'>('directory');

  const [staffPublic, setStaffPublic] = useState<CrmStaffPublic[]>([]);
  const [users, setUsers] = useState<CrmUser[]>([]);
  const [emailRoles, setEmailRoles] = useState<EmailRole[]>([]);
  const [auditLogs, setAuditLogs] = useState<CrmAuditLog[]>([]);
  const [clients, setClients] = useState<CrmClient[]>([]);
  const [loading, setLoading] = useState(true);

  const [inviteModal, setInviteModal] = useState(false);
  const [inviteForm, setInviteForm] = useState({
    email: '',
    role: 'Team Member' as UserRole,
    clientIds: [] as string[],
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const staffRes = await listCollectionPage<CrmStaffPublic>('crm_staff_public', [], 50);
      setStaffPublic(staffRes.items);

      if (isAdmin) {
        const [uRes, eRes, aRes, cRes] = await Promise.all([
          listCollectionPage<CrmUser>('crm_users', [], 50),
          listCollectionPage<EmailRole>('email_roles', [], 50).catch(() => ({ items: [] as EmailRole[] })),
          listCollectionPage<CrmAuditLog>('crm_audit_log', [], 50),
          listCollectionPage<CrmClient>('crm_clients', [], 50),
        ]);
        setUsers(uRes.items);
        setEmailRoles(eRes.items);
        setAuditLogs(
          [...aRes.items].sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0))
        );
        setClients(cRes.items);
      }
    } catch (err) {
      showToast('Failed to load team data', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [isAdmin, showToast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleAssignEmailRole = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !isAdmin) return;
    const emailLower = inviteForm.email.trim().toLowerCase();
    try {
      await createDocumentWithId('email_roles', emailLower, {
        email: emailLower,
        role: inviteForm.role,
        clientIds: inviteForm.role === 'Client' ? inviteForm.clientIds : [],
        assignedBy: profile.uid,
        updatedAt: serverTimestamp(),
      });
      await writeAuditLog({
        action: 'ASSIGN_EMAIL_ROLE',
        entityType: 'email_roles',
        entityId: emailLower,
        summary: `Pre-assigned ${inviteForm.role} to ${emailLower}`,
      });
      setInviteModal(false);
      setInviteForm({ email: '', role: 'Team Member', clientIds: [] });
      showToast('Role pre-assigned', 'success', `${emailLower} will receive ${inviteForm.role} on login.`);
      await loadData();
    } catch (err) {
      showToast('Could not assign role', 'error', err instanceof Error ? err.message : undefined);
    }
  };

  const changeUserRole = async (user: CrmUser, role: UserRole) => {
    if (!isAdmin) return;
    try {
      await updateDocumentFields('crm_users', user.uid, {
        role,
        updatedAt: serverTimestamp(),
      });
      await writeAuditLog({
        action: 'UPDATE_USER_ROLE',
        entityType: 'crm_users',
        entityId: user.uid,
        summary: `Changed ${user.email} role to ${role}`,
      });
      showToast('Role updated', 'success');
      await loadData();
    } catch (err) {
      showToast('Role update failed', 'error', err instanceof Error ? err.message : undefined);
    }
  };

  const toggleClientLink = async (user: CrmUser, clientId: string) => {
    if (!isAdmin) return;
    const exists = user.clientIds.includes(clientId);
    const next = exists ? user.clientIds.filter((c) => c !== clientId) : [...user.clientIds, clientId];
    await updateDocumentFields('crm_users', user.uid, { clientIds: next, updatedAt: serverTimestamp() });
    await loadData();
  };

  const dirColumns: ColumnDef<CrmStaffPublic & { id: string }>[] = [
    {
      key: 'name',
      header: 'Team Member',
      render: (r) => <span className="font-medium text-slate-900 dark:text-slate-100">{r.displayName}</span>,
    },
    { key: 'role', header: 'Role', render: (r) => <span className="text-xs font-medium text-blue-700 dark:text-blue-400">{r.role}</span> },
    { key: 'dept', header: 'Department', render: (r) => <span className="text-xs text-slate-500">{r.department || 'Agency'}</span> },
  ];

  const userColumns: ColumnDef<CrmUser & { id: string }>[] = [
    {
      key: 'email',
      header: 'User',
      render: (r) => (
        <div>
          <p className="font-medium text-slate-900 dark:text-slate-100">{r.displayName}</p>
          <p className="text-xs text-slate-500">{r.email}</p>
        </div>
      ),
    },
    {
      key: 'role',
      header: 'Role',
      render: (r) => (
        <select
          value={r.role}
          onChange={(e) => void changeUserRole(r, e.target.value as UserRole)}
          className="h-8 px-2 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
        >
          {ALL_ROLES.map((role) => <option key={role} value={role}>{role}</option>)}
        </select>
      ),
    },
    {
      key: 'clients',
      header: 'Client Scope',
      render: (r) =>
        r.role === 'Client' ? (
          <div className="flex flex-wrap gap-1.5">
            {clients.slice(0, 4).map((c) => {
              const linked = r.clientIds.includes(c.id);
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => void toggleClientLink(r, c.id)}
                  className={`px-2 py-0.5 text-[11px] rounded border ${
                    linked
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'border-slate-300 dark:border-slate-700 text-slate-500'
                  }`}
                >
                  {clampStr(c.name, 16)}
                </button>
              );
            })}
            {clients.length === 0 && <span className="text-xs text-slate-400">No clients yet</span>}
          </div>
        ) : (
          <span className="text-xs text-slate-400">All staff access</span>
        ),
    },
  ];

  const auditColumns: ColumnDef<CrmAuditLog>[] = [
    { key: 'action', header: 'Action', render: (r) => <span className="font-mono text-xs font-semibold">{r.action}</span> },
    { key: 'actor', header: 'Actor', render: (r) => <span className="text-xs text-slate-600 dark:text-slate-300">{r.actorEmail}</span> },
    { key: 'summary', header: 'Summary', render: (r) => <span className="text-xs text-slate-700 dark:text-slate-300">{r.summary}</span> },
    { key: 'time', header: 'Date', render: (r) => <span className="font-mono text-xs text-slate-500">{formatDate(r.createdAt)}</span> },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-200/60 dark:bg-slate-800/70 rounded-lg">
          <button
            type="button"
            onClick={() => setTab('directory')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md ${tab === 'directory' ? 'bg-white dark:bg-slate-900 shadow-sm text-slate-900 dark:text-slate-100' : 'text-slate-600 dark:text-slate-400'}`}
          >
            Staff Directory ({staffPublic.length})
          </button>
          {isAdmin && (
            <>
              <button
                type="button"
                onClick={() => setTab('roles')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md ${tab === 'roles' ? 'bg-white dark:bg-slate-900 shadow-sm text-slate-900 dark:text-slate-100' : 'text-slate-600 dark:text-slate-400'}`}
              >
                Roles &amp; Access
              </button>
              <button
                type="button"
                onClick={() => setTab('audit')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md ${tab === 'audit' ? 'bg-white dark:bg-slate-900 shadow-sm text-slate-900 dark:text-slate-100' : 'text-slate-600 dark:text-slate-400'}`}
              >
                Audit Log ({auditLogs.length})
              </button>
            </>
          )}
        </div>

        {isAdmin && (
          <button
            type="button"
            onClick={() => setInviteModal(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium"
          >
            <Plus className="w-4 h-4" />
            Pre-Assign Email Role
          </button>
        )}
      </div>

      {tab === 'directory' && (
        <DataTable
          columns={dirColumns}
          data={staffPublic.map((s) => ({ ...s, id: s.uid }))}
          loading={loading}
          emptyTitle="No staff profiles yet"
          emptyDescription="Staff members appear automatically after signing in with a verified email."
        />
      )}

      {tab === 'roles' && isAdmin && (
        <div className="space-y-5">
          <DataTable
            columns={userColumns}
            data={users.map((u) => ({ ...u, id: u.uid }))}
            loading={loading}
            emptyTitle="No registered users"
            emptyDescription="Verified users appear here once they sign in."
          />

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2 mb-3">
              <Shield className="w-4 h-4 text-blue-600" />
              Pre-Assigned Email Roles
            </h3>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {emailRoles.map((er) => (
                <div key={er.email} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                  <div>
                    <p className="font-medium text-slate-900 dark:text-slate-100">{er.email}</p>
                    <p className="text-slate-500">
                      Role: {er.role}
                      {er.clientIds.length > 0 ? ` · ${er.clientIds.length} client(s)` : ''}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void deleteDocumentById('email_roles', er.email).then(() => loadData())}
                    className="p-2 text-slate-400 hover:text-rose-600"
                    aria-label="Remove pre-assigned role"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
              {emailRoles.length === 0 && (
                <p className="py-4 text-xs text-slate-500">No pre-assigned roles configured yet.</p>
              )}
            </div>
          </div>
        </div>
      )}

      {tab === 'audit' && isAdmin && (
        <DataTable
          columns={auditColumns}
          data={auditLogs}
          loading={loading}
          emptyTitle="No audit events yet"
          emptyDescription="Security and CRM operations write append-only records here."
        />
      )}

      <Modal
        open={inviteModal}
        onClose={() => setInviteModal(false)}
        title="Pre-Assign Email Role"
        footer={
          <>
            <button type="button" onClick={() => setInviteModal(false)} className="px-4 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700">Cancel</button>
            <button type="submit" form="invite-form" className="px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 text-white">Save Role</button>
          </>
        }
      >
        <form id="invite-form" onSubmit={(e) => void handleAssignEmailRole(e)} className="space-y-3.5">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Email Address</label>
            <input
              type="email"
              required
              value={inviteForm.email}
              onChange={(e) => setInviteForm({ ...inviteForm, email: e.target.value })}
              placeholder="teammate@igdma.com"
              className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Role</label>
            <select
              value={inviteForm.role}
              onChange={(e) => setInviteForm({ ...inviteForm, role: e.target.value as UserRole })}
              className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              {ALL_ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          </div>
          {inviteForm.role === 'Client' && clients.length > 0 && (
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">Assign Client Accounts</label>
              <div className="space-y-1.5 max-h-40 overflow-y-auto">
                {clients.map((c) => (
                  <label key={c.id} className="flex items-center gap-2 text-xs">
                    <input
                      type="checkbox"
                      checked={inviteForm.clientIds.includes(c.id)}
                      onChange={(e) =>
                        setInviteForm((f) => ({
                          ...f,
                          clientIds: e.target.checked
                            ? [...f.clientIds, c.id]
                            : f.clientIds.filter((id) => id !== c.id),
                        }))
                      }
                    />
                    {c.name}
                  </label>
                ))}
              </div>
            </div>
          )}
        </form>
      </Modal>
    </div>
  );
};
