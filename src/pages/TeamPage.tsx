import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Eye, Mail, Plus, Search, Send, Shield, Trash2 } from 'lucide-react';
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
import { KpiCard } from '../components/ui/KpiCard';
import { Modal } from '../components/ui/Modal';
import { StatusBadge } from '../components/ui/StatusBadge';
import { UserDetailDrawer } from '../components/team/UserDetailDrawer';
import { useToast } from '../components/ui/Toast';
import { notifyActivity, sendUserInvitationEmail } from '../services/notificationService';
import { getSmtpStatus, type SmtpStatusResponse } from '../services/smtpService';
import { useUrlQueryState } from '../utils/urlQuery';
import {
  ALL_ROLES,
  isOwnerOrAdminRole,
  isStaffRole,
  type CrmAuditLog,
  type CrmClient,
  type CrmRoleRequest,
  type CrmStaffPublic,
  type CrmUser,
  type EmailRole,
  type UserRole,
} from '../types/crm';

export type TeamTab = 'roles' | 'requests' | 'directory' | 'audit';

interface TeamPageProps {
  searchQuery?: string;
  initialTab?: TeamTab;
  onTabChange?: (tab: TeamTab) => void;
  initialUserUid?: string | null;
  onConsumeInitialUser?: () => void;
  onOpenClient?: (clientId: string) => void;
}

export const TeamPage: React.FC<TeamPageProps> = ({
  searchQuery = '',
  initialTab,
  onTabChange,
  initialUserUid,
  onConsumeInitialUser,
  onOpenClient,
}) => {
  const { profile } = useAuth();
  const { formatDate } = useTheme();
  const { showToast } = useToast();

  const isAdmin = profile ? isOwnerOrAdminRole(profile.role) : false;
  const isStaff = profile ? isStaffRole(profile.role) : false;
  const resolveTeamTab = (candidate?: TeamTab): TeamTab => {
    if (!isAdmin) return 'directory';
    return candidate || 'roles';
  };
  const [tab, setTab] = useState<TeamTab>(() => resolveTeamTab(initialTab));
  const [roleFilter, setRoleFilter] = useUrlQueryState<'All' | UserRole>('trole', 'All');

  useEffect(() => {
    if (initialTab) {
      const next = resolveTeamTab(initialTab);
      if (next !== tab) setTab(next);
    }
  }, [initialTab, isAdmin]); // eslint-disable-line react-hooks/exhaustive-deps

  const selectTab = (next: TeamTab) => {
    const allowed = resolveTeamTab(next);
    setTab(allowed);
    onTabChange?.(allowed);
  };
  const [localSearch, setLocalSearch] = useState('');

  const [staffPublic, setStaffPublic] = useState<CrmStaffPublic[]>([]);
  const [users, setUsers] = useState<CrmUser[]>([]);
  const [emailRoles, setEmailRoles] = useState<EmailRole[]>([]);
  const [roleRequests, setRoleRequests] = useState<CrmRoleRequest[]>([]);
  const [auditLogs, setAuditLogs] = useState<CrmAuditLog[]>([]);
  const [clients, setClients] = useState<CrmClient[]>([]);
  const [loading, setLoading] = useState(true);
  const [processingReqId, setProcessingReqId] = useState<string | null>(null);

  const [selectedUserUid, setSelectedUserUid] = useState<string | null>(null);
  const [smtpStatus, setSmtpStatus] = useState<SmtpStatusResponse | null>(null);
  const [resendingEmail, setResendingEmail] = useState<string | null>(null);

  const [inviteModal, setInviteModal] = useState(false);
  const [inviteSending, setInviteSending] = useState(false);
  const [inviteForm, setInviteForm] = useState({
    email: '',
    role: 'Team Member' as UserRole,
    clientIds: [] as string[],
    sendInviteEmail: true,
    personalNote: '',
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const staffRes = await listCollectionPage<CrmStaffPublic>('crm_staff_public', [], 100);
      setStaffPublic(staffRes.items);

      if (isAdmin) {
        const [uRes, eRes, reqRes, aRes, cRes, smtpRes] = await Promise.all([
          listCollectionPage<CrmUser>('crm_users', [], 150),
          listCollectionPage<EmailRole>('email_roles', [], 100).catch(() => ({ items: [] as EmailRole[] })),
          listCollectionPage<CrmRoleRequest>('crm_role_requests', [], 100).catch(() => ({ items: [] as CrmRoleRequest[] })),
          listCollectionPage<CrmAuditLog>('crm_audit_log', [], 150),
          listCollectionPage<CrmClient>('crm_clients', [], 120),
          getSmtpStatus().catch(() => null),
        ]);
        setUsers(uRes.items);
        setEmailRoles(eRes.items);
        setRoleRequests(
          [...reqRes.items].sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0))
        );
        setAuditLogs(
          [...aRes.items].sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0))
        );
        setClients(cRes.items);
        setSmtpStatus(smtpRes);
      } else if (isStaff) {
        const uRes = await listCollectionPage<CrmUser>('crm_users', [], 150).catch(() => ({ items: [] as CrmUser[] }));
        setUsers(uRes.items);
      }
    } catch (err) {
      showToast('Failed to load team data', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [isAdmin, isStaff, showToast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (!initialUserUid || loading || users.length === 0) return;
    if (users.some((u) => u.uid === initialUserUid)) {
      selectTab('roles');
      setSelectedUserUid(initialUserUid);
      onConsumeInitialUser?.();
    }
  }, [initialUserUid, loading, users, onConsumeInitialUser]);

  const pendingRoleRequestsCount = roleRequests.filter((r) => r.status === 'Pending').length;

  const handleReviewRoleRequest = async (req: CrmRoleRequest, decision: 'Approved' | 'Rejected') => {
    if (!profile || !isAdmin) return;
    setProcessingReqId(req.id);
    try {
      const emailLower = req.email.trim().toLowerCase();
      if (decision === 'Approved') {
        await createDocumentWithId('email_roles', emailLower, {
          email: emailLower,
          role: req.requestedRole,
          clientIds: [],
          assignedBy: profile.uid,
          updatedAt: serverTimestamp(),
        });
        const existingUser = users.find((u) => u.uid === req.uid);
        if (existingUser) {
          await updateDocumentFields('crm_users', req.uid, {
            role: req.requestedRole,
            active: true,
            updatedAt: serverTimestamp(),
          });
        }
        await createDocumentWithId('crm_staff_public', req.uid, {
          uid: req.uid,
          displayName: clampStr(req.displayName || emailLower, 120),
          role: req.requestedRole,
        });
      }
      await updateDocumentFields('crm_role_requests', req.id, {
        status: decision,
        reviewedByUid: profile.uid,
        reviewedByName: clampStr(profile.displayName || profile.email, 120),
        reviewNote:
          decision === 'Approved'
            ? `Approved as ${req.requestedRole}`
            : 'Request declined by administrator',
        updatedAt: serverTimestamp(),
      });
      void writeAuditLog({
        action: decision === 'Approved' ? 'APPROVE_ROLE_REQUEST' : 'REJECT_ROLE_REQUEST',
        entityType: 'crm_role_requests',
        entityId: req.id,
        summary: `${decision} tracker role request for ${emailLower} (${req.requestedRole}).`,
      });
      void notifyActivity({
        eventType: 'approval_update',
        category: 'team',
        priority: 'important',
        title: `Role Request ${decision}: ${req.requestedRole}`,
        body:
          decision === 'Approved'
            ? `Your request for the ${req.requestedRole} role was approved by ${profile.displayName}. You can now sign in and track time in the IGDMA Desktop Tracker.`
            : `Your team role request for ${req.requestedRole} was declined by ${profile.displayName}.`,
        linkTab: 'workdiary',
        actorUid: profile.uid,
        actorName: profile.displayName,
        recipientEmails: [emailLower],
        notifyAgencyLeadership: false,
      });
      showToast(
        decision === 'Approved' ? `Approved as ${req.requestedRole}` : 'Request rejected',
        'success',
      );
      await loadData();
    } catch (err) {
      showToast('Could not update role request', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setProcessingReqId(null);
    }
  };

  const handleAssignEmailRole = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !isAdmin) return;
    const emailLower = inviteForm.email.trim().toLowerCase();
    const selectedClientIds = inviteForm.role === 'Client' ? inviteForm.clientIds : [];
    const clientNames = clients
      .filter((c) => selectedClientIds.includes(c.id))
      .map((c) => c.name);

    setInviteSending(true);
    try {
      await createDocumentWithId('email_roles', emailLower, {
        email: emailLower,
        role: inviteForm.role,
        clientIds: selectedClientIds,
        assignedBy: profile.uid,
        updatedAt: serverTimestamp(),
      });
      await writeAuditLog({
        action: 'ASSIGN_EMAIL_ROLE',
        entityType: 'email_roles',
        entityId: emailLower,
        summary: `Pre-assigned ${inviteForm.role} to ${emailLower}`,
      });

      let emailDesc = `${emailLower} will receive the ${inviteForm.role} role upon login.`;
      if (inviteForm.sendInviteEmail) {
        const mailRes = await sendUserInvitationEmail({
          email: emailLower,
          role: inviteForm.role,
          clientNames,
          inviterName: profile.displayName || profile.email,
          personalNote: inviteForm.personalNote,
        });
        if (mailRes.ok && !mailRes.skipped) {
          emailDesc = `Welcome & login email sent to ${emailLower} (${mailRes.loginUrl || 'https://igdma-agency-crm.ai.studio/'}).`;
        } else if (mailRes.skipped) {
          emailDesc = `Role saved (${mailRes.reason || 'SMTP not configured'} — email skipped).`;
        } else if (!mailRes.ok) {
          emailDesc = `Role saved, but welcome email failed: ${mailRes.error || 'SMTP error'}`;
        }
      }

      setInviteModal(false);
      setInviteForm({
        email: '',
        role: 'Team Member',
        clientIds: [],
        sendInviteEmail: true,
        personalNote: '',
      });
      showToast('User added & role saved', 'success', emailDesc);
      await loadData();
    } catch (err) {
      showToast('Could not assign role', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setInviteSending(false);
    }
  };

  const handleResendWelcomeEmail = async (opts: {
    email: string;
    role: UserRole;
    clientIds?: string[];
    recipientName?: string;
  }) => {
    if (!profile || !isAdmin) return;
    const emailLower = opts.email.trim().toLowerCase();
    setResendingEmail(emailLower);
    try {
      const clientNames = clients
        .filter((c) => (opts.clientIds || []).includes(c.id))
        .map((c) => c.name);
      const res = await sendUserInvitationEmail({
        email: emailLower,
        role: opts.role,
        recipientName: opts.recipientName,
        clientNames,
        inviterName: profile.displayName || profile.email,
      });
      if (res.ok && !res.skipped) {
        showToast(
          'Welcome & login email sent',
          'success',
          `Sent to ${emailLower} with login URL ${res.loginUrl || 'https://igdma-agency-crm.ai.studio/'}.`
        );
      } else if (res.skipped) {
        showToast('Email skipped', 'info', res.reason || 'Configure Gmail SMTP in Admin Control → Email & SMTP.');
      } else {
        showToast('Could not send welcome email', 'error', res.error);
      }
    } finally {
      setResendingEmail(null);
    }
  };

  const changeUserRole = async (user: CrmUser, role: UserRole) => {
    if (!isAdmin || !profile || user.role === role) return;
    try {
      await updateDocumentFields('crm_users', user.uid, {
        role,
        updatedAt: serverTimestamp(),
      });
      await writeAuditLog({
        action: 'UPDATE_USER_ROLE',
        entityType: 'crm_users',
        entityId: user.uid,
        summary: `Changed ${user.email} role from ${user.role} to ${role}`,
      });
      void notifyActivity({
        eventType: 'user_invited',
        category: 'team',
        priority: 'important',
        title: `Your workspace role is now ${role}`,
        body: `${profile.displayName} updated your account role from ${user.role} to ${role}. Sign in at https://igdma-agency-crm.ai.studio/ to use your updated permissions.`,
        linkTab: 'dashboard',
        actorUid: profile.uid,
        actorName: profile.displayName,
        recipientUids: [user.uid],
        recipientEmails: [user.email],
      });
      showToast('Role updated & user notified', 'success');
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

  const effectiveQuery = (localSearch || searchQuery).trim().toLowerCase();

  const auditCountMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const log of auditLogs) {
      map.set(log.actorUid, (map.get(log.actorUid) || 0) + 1);
    }
    return map;
  }, [auditLogs]);

  const filteredUsers = useMemo(() => {
    return users
      .filter((u) => {
        if (roleFilter !== 'All' && u.role !== roleFilter) return false;
        if (!effectiveQuery) return true;
        return (
          u.displayName.toLowerCase().includes(effectiveQuery) ||
          u.email.toLowerCase().includes(effectiveQuery) ||
          u.role.toLowerCase().includes(effectiveQuery) ||
          (u.companyName || '').toLowerCase().includes(effectiveQuery) ||
          (u.department || '').toLowerCase().includes(effectiveQuery)
        );
      })
      .map((u) => ({ ...u, id: u.uid }));
  }, [users, roleFilter, effectiveQuery]);

  const selectedUser = useMemo(
    () => users.find((u) => u.uid === selectedUserUid) || null,
    [users, selectedUserUid]
  );

  const rosterSummary = useMemo(() => {
    const staffCount = users.filter((u) => isStaffRole(u.role)).length;
    const clientCount = users.filter((u) => u.role === 'Client').length;
    const activeCount = users.filter((u) => u.active !== false).length;
    return { staffCount, clientCount, activeCount };
  }, [users]);

  const staffEmailMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const u of users) {
      if (u.uid && u.email) map.set(u.uid, u.email);
    }
    return map;
  }, [users]);

  const dirColumns: ColumnDef<CrmStaffPublic & { id: string }>[] = [
    {
      key: 'name',
      header: 'Team Member',
      render: (r) => {
        const email = isStaff ? staffEmailMap.get(r.uid) : undefined;
        return (
          <div className="min-w-0">
            <p className="font-medium text-slate-900 dark:text-slate-100 truncate">{r.displayName}</p>
            {email && <p className="text-xs text-slate-500 truncate">{email}</p>}
          </div>
        );
      },
    },
    {
      key: 'role',
      header: 'Role',
      render: (r) => <span className="text-xs font-medium text-blue-700 dark:text-blue-400">{r.role}</span>,
    },
    {
      key: 'dept',
      header: 'Department',
      render: (r) => <span className="text-xs text-slate-500">{r.department || 'Agency'}</span>,
    },
  ];

  const userColumns: ColumnDef<CrmUser & { id: string }>[] = [
    {
      key: 'email',
      header: 'User & Profile',
      render: (r) => (
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <p className="font-medium text-slate-900 dark:text-slate-100 truncate">{r.displayName}</p>
            <StatusBadge status={r.active ? 'Active' : 'Paused'} />
          </div>
          <p className="text-xs text-slate-500 truncate">
            {r.email}
            {r.jobTitle ? ` · ${r.jobTitle}` : r.companyName ? ` · ${r.companyName}` : ''}
          </p>
        </div>
      ),
    },
    {
      key: 'role',
      header: 'Role',
      render: (r) => (
        <div onClick={(e) => e.stopPropagation()}>
          <select
            value={r.role}
            disabled={r.email.toLowerCase() === 'info.igdma@gmail.com'}
            onChange={(e) => void changeUserRole(r, e.target.value as UserRole)}
            className="h-8 px-2 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 disabled:opacity-60"
          >
            {ALL_ROLES.map((role) => (
              <option key={role} value={role}>
                {role}
              </option>
            ))}
          </select>
        </div>
      ),
    },
    {
      key: 'clients',
      header: 'Workspace Scope',
      render: (r) =>
        r.role === 'Client' ? (
          <div className="flex flex-wrap gap-1.5" onClick={(e) => e.stopPropagation()}>
            {clients.slice(0, 3).map((c) => {
              const linked = r.clientIds.includes(c.id);
              return (
                <button
                  key={c.id}
                  type="button"
                  title={c.primaryEmail ? `${c.name} (${c.primaryEmail})` : c.name}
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
            {r.clientIds.length > 3 && (
              <span className="text-[11px] text-slate-400">+{r.clientIds.length - 3}</span>
            )}
            {clients.length === 0 && <span className="text-xs text-slate-400">No clients yet</span>}
          </div>
        ) : (
          <span className="text-xs text-slate-500">{r.department || 'Agency staff'}</span>
        ),
    },
    {
      key: 'actionsCount',
      header: 'Activity',
      align: 'right',
      render: (r) => (
        <span className="font-mono tabular-nums text-xs text-slate-600 dark:text-slate-300">
          {auditCountMap.get(r.uid) || 0} actions
        </span>
      ),
    },
    {
      key: 'inspect',
      header: '',
      align: 'right',
      render: (r) => (
        <div onClick={(e) => e.stopPropagation()} className="flex items-center justify-end gap-1.5">
          <button
            type="button"
            disabled={resendingEmail === r.email.toLowerCase()}
            onClick={() =>
              void handleResendWelcomeEmail({
                email: r.email,
                role: r.role,
                clientIds: r.clientIds,
                recipientName: r.displayName,
              })
            }
            title="Send Welcome & Login Email"
            className="inline-flex items-center gap-1 px-2.5 h-8 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap disabled:opacity-50"
          >
            <Send className="w-3.5 h-3.5" />
            {resendingEmail === r.email.toLowerCase() ? 'Sending...' : 'Login Email'}
          </button>
          <button
            type="button"
            onClick={() => setSelectedUserUid(r.uid)}
            className="inline-flex items-center gap-1 px-2.5 h-8 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-accent hover:bg-accent-soft whitespace-nowrap"
          >
            <Eye className="w-3.5 h-3.5" />
            360° Activity
          </button>
        </div>
      ),
    },
  ];

  const auditColumns: ColumnDef<CrmAuditLog>[] = [
    {
      key: 'action',
      header: 'Action',
      render: (r) => <span className="font-mono text-xs font-semibold">{r.action}</span>,
    },
    {
      key: 'actor',
      header: 'Actor',
      render: (r) => (
        <button
          type="button"
          onClick={() => {
            if (users.some((u) => u.uid === r.actorUid)) setSelectedUserUid(r.actorUid);
          }}
          className="text-xs text-accent hover:underline text-left"
        >
          {r.actorEmail}
        </button>
      ),
    },
    {
      key: 'summary',
      header: 'Summary',
      render: (r) => <span className="text-xs text-slate-700 dark:text-slate-300">{r.summary}</span>,
    },
    {
      key: 'time',
      header: 'Date',
      render: (r) => <span className="font-mono text-xs text-slate-500">{formatDate(r.createdAt)}</span>,
    },
  ];

  return (
    <div className="space-y-5">
      {/* Executive KPI Strip for Owner / Admin */}
      {isAdmin && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
          <KpiCard
            label="Registered Users"
            value={loading ? '—' : users.length}
            helper={`${rosterSummary.activeCount} active accounts`}
          />
          <KpiCard
            label="Agency Staff"
            value={loading ? '—' : rosterSummary.staffCount}
            helper="Owner, Admin, Manager, Sales, Team & Finance"
          />
          <KpiCard
            label="Client Portal Users"
            value={loading ? '—' : rosterSummary.clientCount}
            helper={`${clients.length} client workspaces`}
          />
          <KpiCard
            label="Recorded User Actions"
            value={loading ? '—' : auditLogs.length}
            helper="Click any user for individual 360° log"
          />
        </div>
      )}

      {/* Navigation & Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 p-1 bg-slate-200/70 dark:bg-slate-800/80 rounded-full overflow-x-auto max-w-full no-scrollbar">
          {isAdmin && (
            <>
              <button
                type="button"
                onClick={() => selectTab('roles')}
                className={`px-4 py-2 min-h-[38px] text-xs font-semibold rounded-full whitespace-nowrap transition-colors ${
                  tab === 'roles'
                    ? 'bg-white dark:bg-slate-900 shadow-2xs text-slate-900 dark:text-slate-100'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                All Users &amp; Roles ({users.length})
              </button>
              <button
                type="button"
                onClick={() => selectTab('requests')}
                className={`px-4 py-2 min-h-[38px] text-xs font-semibold rounded-full whitespace-nowrap transition-colors ${
                  tab === 'requests'
                    ? 'bg-white dark:bg-slate-900 shadow-2xs text-slate-900 dark:text-slate-100'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Role Requests ({pendingRoleRequestsCount})
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => selectTab('directory')}
            className={`px-4 py-2 min-h-[38px] text-xs font-semibold rounded-full whitespace-nowrap transition-colors ${
              tab === 'directory'
                ? 'bg-white dark:bg-slate-900 shadow-2xs text-slate-900 dark:text-slate-100'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Staff Directory ({staffPublic.length})
          </button>
          {isAdmin && (
            <button
              type="button"
              onClick={() => selectTab('audit')}
              className={`px-4 py-2 min-h-[38px] text-xs font-semibold rounded-full whitespace-nowrap transition-colors ${
                tab === 'audit'
                  ? 'bg-white dark:bg-slate-900 shadow-2xs text-slate-900 dark:text-slate-100'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Audit Log ({auditLogs.length})
            </button>
          )}
        </div>

        {isAdmin && (
          <button
            type="button"
            onClick={() => setInviteModal(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-medium whitespace-nowrap self-start sm:self-auto"
          >
            <Plus className="w-4 h-4" />
            Invite &amp; Assign Role
          </button>
        )}
      </div>

      {tab === 'directory' && (
        <DataTable
          columns={dirColumns}
          data={staffPublic.map((s) => ({ ...s, id: s.uid }))}
          loading={loading}
          onRowClick={
            isAdmin
              ? (r) => {
                  if (users.some((u) => u.uid === r.uid)) setSelectedUserUid(r.uid);
                }
              : undefined
          }
          emptyTitle="No staff profiles yet"
          emptyDescription="Staff members appear automatically after signing in with a verified email."
        />
      )}

      {tab === 'roles' && isAdmin && (
        <div className="space-y-4">
          {/* Role Filter & Search */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-1 rounded-full bg-slate-100 dark:bg-slate-800/80 overflow-x-auto max-w-full no-scrollbar">
              {(['All', ...ALL_ROLES] as const).map((r) => {
                const count = r === 'All' ? users.length : users.filter((u) => u.role === r).length;
                return (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setRoleFilter(r)}
                    className={`px-3.5 py-1.5 min-h-[34px] rounded-full text-xs font-semibold whitespace-nowrap transition-colors ${
                      roleFilter === r
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    {r} ({count})
                  </button>
                );
              })}
            </div>
            <div className="relative w-full md:w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                value={localSearch}
                onChange={(e) => setLocalSearch(e.target.value)}
                placeholder="Search user name, email, role..."
                className="w-full h-9 pl-8 pr-3 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
          </div>

          <DataTable
            columns={userColumns}
            data={filteredUsers}
            loading={loading}
            onRowClick={(r) => setSelectedUserUid(r.uid)}
            emptyTitle="No matching registered users"
            emptyDescription="Verified users appear here once they sign in, or switch the role filter."
          />

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2 mb-3">
              <Shield className="w-4 h-4 text-accent" />
              Pre-Assigned Email Roles
            </h3>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {emailRoles.map((er) => (
                <div key={er.email} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <p className="font-medium text-slate-900 dark:text-slate-100 truncate">{er.email}</p>
                    <p className="text-slate-500">
                      Role: {er.role}
                      {er.clientIds.length > 0 ? ` · ${er.clientIds.length} client(s)` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={resendingEmail === er.email.toLowerCase()}
                      onClick={() =>
                        void handleResendWelcomeEmail({
                          email: er.email,
                          role: er.role,
                          clientIds: er.clientIds,
                        })
                      }
                      className="inline-flex items-center gap-1 px-2.5 h-8 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                    >
                      <Mail className="w-3.5 h-3.5" />
                      {resendingEmail === er.email.toLowerCase() ? 'Sending...' : 'Send Welcome'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void deleteDocumentById('email_roles', er.email).then(() => loadData())}
                      className="p-2 text-slate-400 hover:text-rose-600"
                      aria-label="Remove pre-assigned role"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
              {emailRoles.length === 0 && (
                <p className="py-4 text-xs text-slate-500">No pre-assigned roles configured yet.</p>
              )}
            </div>
          </div>
        </div>
      )}

      {tab === 'requests' && isAdmin && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Desktop Tracker &amp; Team Role Requests
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Users without an approved team role submit requests here before they can run the Windows Time Tracker.
            </p>
          </div>
          {roleRequests.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500 dark:text-slate-400">
              No role requests yet. When a user signs into the tracker without a team role, their request appears here.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {roleRequests.map((req) => (
                <div
                  key={req.id}
                  className="p-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {req.displayName}
                      </p>
                      <StatusBadge status={req.status} />
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {req.email} · Requested role:{' '}
                      <span className="font-medium text-slate-800 dark:text-slate-200">
                        {req.requestedRole}
                      </span>
                      {req.source ? ` · via ${req.source === 'desktop_tracker' ? 'Desktop Tracker' : 'Web App'}` : ''}
                    </p>
                    <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-2.5">
                      {req.message}
                    </p>
                  </div>
                  {req.status === 'Pending' && (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={processingReqId === req.id}
                        onClick={() => void handleReviewRoleRequest(req, 'Approved')}
                        className="px-3.5 h-8 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium disabled:opacity-50"
                      >
                        Approve as {req.requestedRole}
                      </button>
                      <button
                        type="button"
                        disabled={processingReqId === req.id}
                        onClick={() => void handleReviewRoleRequest(req, 'Rejected')}
                        className="px-3 h-8 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-50"
                      >
                        Reject
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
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

      {/* Owner Individual User 360° Inspector Drawer */}
      {profile && isAdmin && (
        <UserDetailDrawer
          open={Boolean(selectedUser)}
          user={selectedUser}
          clients={clients}
          auditLogs={auditLogs}
          currentUser={profile}
          onClose={() => setSelectedUserUid(null)}
          onRefreshTeam={loadData}
          onOpenClient={(cid) => {
            setSelectedUserUid(null);
            onOpenClient?.(cid);
          }}
        />
      )}

      <Modal
        open={inviteModal}
        onClose={() => setInviteModal(false)}
        title="Invite User & Assign Email Role"
        footer={
          <>
            <button
              type="button"
              onClick={() => setInviteModal(false)}
              className="px-4 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="invite-form"
              disabled={inviteSending}
              className="px-4 py-2 text-xs font-medium rounded-lg bg-accent text-white disabled:opacity-50"
            >
              {inviteSending
                ? 'Saving & Sending...'
                : inviteForm.sendInviteEmail
                ? 'Add & Send Welcome Email'
                : 'Save Role Only'}
            </button>
          </>
        }
      >
        <form id="invite-form" onSubmit={(e) => void handleAssignEmailRole(e)} className="space-y-3.5">
          {smtpStatus && (
            <div
              className={`rounded-lg border px-3 py-2 text-[11px] leading-relaxed ${
                smtpStatus.configured
                  ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-200'
                  : 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-200'
              }`}
            >
              {smtpStatus.configured ? (
                <>
                  Gmail SMTP ready ({smtpStatus.fromEmail}) · Login URL sent:{' '}
                  <span className="font-mono font-semibold">https://igdma-agency-crm.ai.studio/</span>
                </>
              ) : (
                <>
                  SMTP not configured yet ({smtpStatus.missingFields.join(', ') || 'SMTP_PASS'}). Role saves now; configure Gmail App Password in Admin Control → Email &amp; SMTP to send welcome emails.
                </>
              )}
            </div>
          )}
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Email Address
            </label>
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
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Role
            </label>
            <select
              value={inviteForm.role}
              onChange={(e) => setInviteForm({ ...inviteForm, role: e.target.value as UserRole })}
              className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              {ALL_ROLES.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </div>
          {inviteForm.role === 'Client' && clients.length > 0 && (
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Assign Client Accounts
              </label>
              <div className="space-y-1.5 max-h-36 overflow-y-auto">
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
                    <span className="truncate">
                      {c.name}
                      {c.primaryEmail ? (
                        <span className="text-slate-500"> ({c.primaryEmail})</span>
                      ) : null}
                    </span>
                  </label>
                ))}
              </div>
            </div>
          )}
          <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
            <label className="flex items-center gap-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={inviteForm.sendInviteEmail}
                onChange={(e) =>
                  setInviteForm((f) => ({ ...f, sendInviteEmail: e.target.checked }))
                }
                className="w-4 h-4 rounded accent-blue-600"
              />
              <span>Send Welcome &amp; Login Gmail now (https://igdma-agency-crm.ai.studio/)</span>
            </label>
            {inviteForm.sendInviteEmail && (
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Personal Welcome Note (optional)
                </label>
                <textarea
                  rows={2}
                  maxLength={500}
                  value={inviteForm.personalNote}
                  onChange={(e) => setInviteForm({ ...inviteForm, personalNote: e.target.value })}
                  placeholder="Welcome aboard! Click Sign In to Workspace to get started."
                  className="w-full p-2.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
            )}
          </div>
        </form>
      </Modal>
    </div>
  );
};
