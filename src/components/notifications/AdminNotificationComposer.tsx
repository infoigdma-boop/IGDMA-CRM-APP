import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  Mail,
  Megaphone,
  Search,
  Send,
  Sparkles,
  Trash2,
  Users,
} from 'lucide-react';
import { collection, limit, onSnapshot, orderBy, query } from 'firebase/firestore';
import { db } from '../../config/firebase';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { useToast } from '../ui/Toast';
import { deleteDocumentById, listCollectionPage } from '../../services/firestoreService';
import { sendRoleBroadcast } from '../../services/notificationService';
import {
  ALL_ROLES,
  type AppTab,
  type BroadcastTone,
  type CrmBroadcast,
  type CrmUser,
  type UserRole,
} from '../../types/crm';

interface AdminNotificationComposerProps {
  onNavigate?: (tab: AppTab, subPage?: string) => void;
}

const TONE_OPTIONS: {
  id: BroadcastTone;
  label: string;
  hint: string;
  textCls: string;
  surfaceCls: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  {
    id: 'update',
    label: 'Update',
    hint: 'Routine workspace news',
    textCls: 'text-blue-700 dark:text-blue-300',
    surfaceCls: 'border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/30',
    icon: Bell,
  },
  {
    id: 'important',
    label: 'Important',
    hint: 'Highlight at top of feed',
    textCls: 'text-amber-700 dark:text-amber-300',
    surfaceCls: 'border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30',
    icon: Megaphone,
  },
  {
    id: 'urgent',
    label: 'Urgent',
    hint: 'Immediate action needed',
    textCls: 'text-rose-700 dark:text-rose-300',
    surfaceCls: 'border-rose-200 dark:border-rose-800 bg-rose-50/70 dark:bg-rose-950/30',
    icon: AlertTriangle,
  },
  {
    id: 'celebration',
    label: 'Milestone',
    hint: 'Wins & launches',
    textCls: 'text-emerald-700 dark:text-emerald-300',
    surfaceCls: 'border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30',
    icon: Sparkles,
  },
];

const LINK_TAB_OPTIONS: { value: AppTab; label: string }[] = [
  { value: 'notifications', label: 'Notification Center' },
  { value: 'dashboard', label: 'Main Dashboard' },
  { value: 'orders', label: 'Orders Queue' },
  { value: 'projects', label: 'Projects' },
  { value: 'services', label: 'Services Marketplace' },
  { value: 'tasks', label: 'Tasks & Deliverables' },
  { value: 'approvals', label: 'Approvals Queue' },
  { value: 'finance', label: 'Finance & Invoices' },
  { value: 'ichat', label: 'iChat Messages' },
];

export const AdminNotificationComposer: React.FC<AdminNotificationComposerProps> = ({
  onNavigate,
}) => {
  const { profile, authReady } = useAuth();
  const { formatDate } = useTheme();
  const { showToast } = useToast();

  const [users, setUsers] = useState<CrmUser[]>([]);
  const [broadcasts, setBroadcasts] = useState<CrmBroadcast[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(true);

  const [selectedRoles, setSelectedRoles] = useState<UserRole[]>(['Team Member', 'Manager', 'Sales', 'Finance']);
  const [selectedUserUids, setSelectedUserUids] = useState<string[]>([]);
  const [showUserPicker, setShowUserPicker] = useState(false);
  const [userFilter, setUserFilter] = useState('');

  const [tone, setTone] = useState<BroadcastTone>('update');
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [linkTab, setLinkTab] = useState<AppTab>('notifications');
  const [sendInApp, setSendInApp] = useState(true);
  const [sendEmail, setSendEmail] = useState(true);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!authReady) return;
    let active = true;
    setLoadingUsers(true);
    void listCollectionPage<CrmUser>('crm_users', [], 100)
      .then((res) => {
        if (active) setUsers(res.items.filter((u) => u.active));
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingUsers(false);
      });
    return () => {
      active = false;
    };
  }, [authReady]);

  useEffect(() => {
    if (!authReady) return;
    const q = query(
      collection(db, 'crm_broadcasts'),
      orderBy('createdAt', 'desc'),
      limit(20),
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Record<string, unknown>),
        })) as CrmBroadcast[];
        setBroadcasts(list);
      },
      (err) => {
        console.warn('Broadcast history listener error:', err);
      },
    );
    return unsub;
  }, [authReady]);

  const roleCounts = useMemo(() => {
    const counts: Record<UserRole, number> = {
      Owner: 0,
      Admin: 0,
      Manager: 0,
      Sales: 0,
      'Team Member': 0,
      Finance: 0,
      Client: 0,
    };
    for (const u of users) {
      if (u.role in counts) counts[u.role] += 1;
    }
    return counts;
  }, [users]);

  const matchedRecipients = useMemo(() => {
    const roleSet = new Set<UserRole>(selectedRoles);
    const uidSet = new Set<string>(selectedUserUids);
    return users.filter((u) => roleSet.has(u.role) || uidSet.has(u.uid));
  }, [users, selectedRoles, selectedUserUids]);

  const filteredUserList = useMemo(() => {
    const q = userFilter.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        u.displayName.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.role.toLowerCase().includes(q),
    );
  }, [users, userFilter]);

  const toggleRole = (role: UserRole) => {
    setSelectedRoles((prev) =>
      prev.includes(role) ? prev.filter((r) => r !== role) : [...prev, role],
    );
  };

  const toggleSpecificUser = (uid: string) => {
    setSelectedUserUids((prev) =>
      prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid],
    );
  };

  const applyPreset = (preset: 'all' | 'staff' | 'clients' | 'leadership' | 'clear') => {
    setSelectedUserUids([]);
    if (preset === 'all') setSelectedRoles([...ALL_ROLES]);
    else if (preset === 'staff') setSelectedRoles(['Owner', 'Admin', 'Manager', 'Sales', 'Team Member', 'Finance']);
    else if (preset === 'clients') setSelectedRoles(['Client']);
    else if (preset === 'leadership') setSelectedRoles(['Owner', 'Admin', 'Manager', 'Sales']);
    else setSelectedRoles([]);
  };

  const activeToneMeta = TONE_OPTIONS.find((t) => t.id === tone) || TONE_OPTIONS[0];
  const ToneIcon = activeToneMeta.icon;

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    if (!title.trim() || !message.trim()) {
      showToast('Missing content', 'error', 'Enter both a headline and message body.');
      return;
    }
    if (selectedRoles.length === 0 && selectedUserUids.length === 0) {
      showToast('Select recipients', 'error', 'Pick at least one role or individual recipient.');
      return;
    }
    if (!sendInApp && !sendEmail) {
      showToast('Select delivery channel', 'error', 'Enable In-App notification or Email delivery.');
      return;
    }
    if (matchedRecipients.length === 0) {
      showToast('No matching users', 'info', 'No active workspace accounts match your target filters yet.');
      return;
    }

    setSending(true);
    try {
      const res = await sendRoleBroadcast({
        title: title.trim(),
        message: message.trim(),
        tone,
        targetRoles: selectedRoles,
        targetUserUids: selectedUserUids,
        linkTab,
        sendInApp,
        sendEmail,
        sender: {
          uid: profile.uid,
          displayName: profile.displayName || profile.email,
          email: profile.email,
        },
        users,
      });

      const parts = [];
      if (sendInApp) parts.push(`${res.inAppCount} in-app`);
      if (sendEmail) {
        parts.push(
          res.emailSentCount > 0
            ? `${res.emailSentCount} email(s)`
            : `email skipped (${res.emailSkippedReason || 'SMTP not set'})`,
        );
      }
      showToast('Update sent to workspace', 'success', parts.join(' · '));
      setTitle('');
      setMessage('');
    } catch (err) {
      showToast(
        'Could not send update',
        'error',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setSending(false);
    }
  };

  const handleDeleteBroadcast = async (id: string) => {
    try {
      await deleteDocumentById('crm_broadcasts', id);
      showToast('Broadcast log deleted', 'info');
    } catch {
      showToast('Could not remove log', 'error');
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 xl:grid-cols-[1.25fr_0.9fr] gap-5 items-start">
        {/* Composer Card */}
        <form
          onSubmit={(e) => void handleSend(e)}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-5"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Role-Targeted Broadcast Composer
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Write important updates, policy changes, or milestones for specific team roles or clients.
              </p>
            </div>
            <div className="text-right">
              <span className="text-xs font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                {loadingUsers ? 'Loading...' : `${matchedRecipients.length} recipient${matchedRecipients.length === 1 ? '' : 's'}`}
              </span>
              <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                Active accounts matched
              </span>
            </div>
          </div>

          {/* Target Audience Roles */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Target Roles
              </label>
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    ['all', 'All Users'],
                    ['staff', 'Agency Staff'],
                    ['clients', 'Clients Only'],
                    ['leadership', 'Leadership'],
                    ['clear', 'Clear'],
                  ] as const
                ).map(([presetKey, label]) => (
                  <button
                    key={presetKey}
                    type="button"
                    onClick={() => applyPreset(presetKey)}
                    className="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {ALL_ROLES.map((role) => {
                const active = selectedRoles.includes(role);
                return (
                  <button
                    key={role}
                    type="button"
                    onClick={() => toggleRole(role)}
                    className={`px-3 py-2 rounded-lg border text-left transition-colors ${
                      active
                        ? 'border-accent bg-accent-soft text-slate-900 dark:text-slate-100'
                        : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-medium truncate">{role}</span>
                      <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {roleCounts[role]}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Optional Specific Users */}
            <div className="pt-1">
              <button
                type="button"
                onClick={() => setShowUserPicker((v) => !v)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-accent hover:underline"
              >
                <Users className="w-3.5 h-3.5" />
                {showUserPicker ? 'Hide individual picker' : 'Or include specific individuals'}
                {selectedUserUids.length > 0 && (
                  <span className="font-mono tabular-nums">({selectedUserUids.length} pinned)</span>
                )}
              </button>

              {showUserPicker && (
                <div className="mt-2.5 p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-2">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={userFilter}
                      onChange={(e) => setUserFilter(e.target.value)}
                      placeholder="Filter members or clients..."
                      className="w-full h-8 pl-8 pr-2.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                    />
                  </div>
                  <div className="max-h-36 overflow-y-auto divide-y divide-slate-200/70 dark:divide-slate-800">
                    {filteredUserList.map((u) => {
                      const checked = selectedUserUids.includes(u.uid);
                      return (
                        <label
                          key={u.uid}
                          className="flex items-center justify-between gap-2 py-1.5 px-1 cursor-pointer text-xs"
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleSpecificUser(u.uid)}
                              className="w-3.5 h-3.5 rounded accent-blue-600"
                            />
                            <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                              {u.displayName}
                            </span>
                            <span className="truncate text-[11px] text-slate-400">{u.email}</span>
                          </span>
                          <span className="text-[11px] text-slate-500 shrink-0">{u.role}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Urgency Tone */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
              Priority &amp; Tone
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {TONE_OPTIONS.map((t) => {
                const TIcon = t.icon;
                const active = tone === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTone(t.id)}
                    className={`p-2.5 rounded-lg border text-left transition-colors ${
                      active
                        ? `${t.surfaceCls} ring-1 ring-current ${t.textCls}`
                        : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 text-xs font-semibold">
                      <TIcon className="w-3.5 h-3.5 shrink-0" />
                      <span>{t.label}</span>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                      {t.hint}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Title & Message */}
          <div className="space-y-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Headline
              </label>
              <input
                required
                type="text"
                maxLength={150}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Q2 Campaign Reporting Schedule & Approval SLA"
                className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-accent"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Message Details
              </label>
              <textarea
                required
                rows={4}
                maxLength={2000}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Share clear instructions, dates, or action items for the selected roles..."
                className="w-full p-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-accent"
              />
              <div className="flex justify-end mt-1">
                <span className="text-[11px] font-mono tabular-nums text-slate-400">
                  {message.length}/2000
                </span>
              </div>
            </div>
          </div>

          {/* Destination & Delivery */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-200 dark:border-slate-800">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Action Destination
              </label>
              <select
                value={linkTab}
                onChange={(e) => setLinkTab(e.target.value as AppTab)}
                className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
              >
                {LINK_TAB_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-2 flex flex-col justify-center">
              <label className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={sendInApp}
                  onChange={(e) => setSendInApp(e.target.checked)}
                  className="w-4 h-4 rounded accent-blue-600"
                />
                <span className="font-medium">In-App Feed &amp; Browser Push</span>
              </label>
              <label className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={sendEmail}
                  onChange={(e) => setSendEmail(e.target.checked)}
                  className="w-4 h-4 rounded accent-blue-600"
                />
                <span className="font-medium">Send Branded SMTP Email</span>
              </label>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Deliveries are logged in Team &amp; Audit and Sent Broadcasts history.
            </p>
            <button
              type="submit"
              disabled={sending}
              className="inline-flex items-center gap-2 px-4 min-h-[40px] rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-semibold disabled:opacity-50 whitespace-nowrap"
            >
              <Send className="w-3.5 h-3.5" />
              {sending
                ? 'Dispatching...'
                : `Send Update (${matchedRecipients.length})`}
            </button>
          </div>
        </form>

        {/* Live Preview & Channel Guide */}
        <div className="space-y-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Notification Preview
              </span>
              <span className={`text-[11px] font-semibold ${activeToneMeta.textCls}`}>
                {activeToneMeta.label}
              </span>
            </div>

            <div className={`rounded-lg border p-3.5 space-y-2 ${activeToneMeta.surfaceCls}`}>
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center justify-center shrink-0">
                  <ToneIcon className={`w-4 h-4 ${activeToneMeta.textCls}`} />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                    {title.trim() || 'Headline appears here'}
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 whitespace-pre-wrap leading-relaxed">
                    {message.trim() ||
                      'Write your update on the left to preview how team members and clients will see it in real time.'}
                  </p>
                  <div className="flex flex-wrap items-center gap-2 mt-2 text-[11px] text-slate-500 dark:text-slate-400">
                    <span>From {profile?.displayName || 'Admin'}</span>
                    <span>·</span>
                    <span>
                      Audience:{' '}
                      {selectedRoles.length > 0
                        ? selectedRoles.join(', ')
                        : `${selectedUserUids.length} individual(s)`}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <Mail className="w-3.5 h-3.5" />
                Emails sent via BCC batching
              </span>
              {onNavigate && (
                <button
                  type="button"
                  onClick={() => onNavigate('admin', 'smtp')}
                  className="text-accent hover:underline font-medium"
                >
                  Check SMTP Setup
                </button>
              )}
            </div>
          </div>

          {/* Audience Snapshot */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-2.5">
            <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              Matched Recipients Snapshot
            </h4>
            {matchedRecipients.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Select one or more roles above to preview matched workspace users.
              </p>
            ) : (
              <div className="max-h-44 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                {matchedRecipients.slice(0, 15).map((u) => (
                  <div key={u.uid} className="py-1.5 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <span className="font-medium text-slate-800 dark:text-slate-200 truncate block">
                        {u.displayName}
                      </span>
                      <span className="text-[11px] text-slate-400 truncate block">{u.email}</span>
                    </div>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                      {u.role}
                    </span>
                  </div>
                ))}
                {matchedRecipients.length > 15 && (
                  <p className="pt-2 text-[11px] text-slate-500 font-mono tabular-nums">
                    + {matchedRecipients.length - 15} more recipient(s)
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Sent Broadcasts History */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Sent Role Broadcasts
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Recent targeted announcements dispatched by Owners and Admins
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-500">
            {broadcasts.length} sent
          </span>
        </div>

        {broadcasts.length === 0 ? (
          <div className="px-5 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
            No role broadcasts sent yet. Use the composer above to notify teams or clients.
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {broadcasts.map((b) => {
              const tMeta = TONE_OPTIONS.find((t) => t.id === b.tone) || TONE_OPTIONS[0];
              return (
                <div
                  key={b.id}
                  className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`text-[11px] font-semibold ${tMeta.textCls}`}>
                        {tMeta.label}
                      </span>
                      <span className="text-slate-300 dark:text-slate-700">·</span>
                      <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {b.title}
                      </p>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2">
                      {b.message}
                    </p>
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                      <span>Target: {b.targetRoles.join(', ') || 'Specific users'}</span>
                      <span>·</span>
                      <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                        <CheckCircle2 className="w-3 h-3 text-emerald-500" />
                        {b.recipientCount} matched · {b.emailSentCount} emailed
                      </span>
                      <span>·</span>
                      <span className="font-mono tabular-nums">{formatDate(b.createdAt)}</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleDeleteBroadcast(b.id)}
                    className="self-start sm:self-center p-2 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors"
                    aria-label="Delete broadcast record"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
