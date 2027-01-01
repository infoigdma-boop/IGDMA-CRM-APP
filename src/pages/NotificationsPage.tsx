import React, { useEffect, useMemo, useState } from 'react';
import {
  Bell,
  Briefcase,
  CheckCheck,
  CheckCircle2,
  CheckSquare,
  FolderOpen,
  Mail,
  Megaphone,
  MessageSquare,
  Receipt,
  Search,
  Send,
  ShoppingBag,
  SlidersHorizontal,
  Smartphone,
  Trash2,
  UserPlus,
  Volume2,
} from 'lucide-react';
import { collection, limit, onSnapshot, query, where } from 'firebase/firestore';
import { db } from '../config/firebase';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../components/ui/Toast';
import { AdminNotificationComposer } from '../components/notifications/AdminNotificationComposer';
import { deleteDocumentById, updateDocumentFields } from '../services/firestoreService';
import { useUrlQueryState } from '../utils/urlQuery';
import {
  getBrowserNotificationPermission,
  getLocalAlertPrefs,
  loadNotificationSettings,
  playNotificationChime,
  requestBrowserNotificationPermission,
  saveLocalAlertPrefs,
  saveNotificationSettings,
  showBrowserNotification,
  type LocalAlertPrefs,
} from '../services/notificationService';
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  isOwnerOrAdminRole,
  type AppTab,
  type CrmNotification,
  type NotificationCategory,
  type NotificationEventKey,
  type NotificationSettings,
} from '../types/crm';

export type NotificationsTab = 'inbox' | 'broadcast' | 'rules';

interface NotificationsPageProps {
  searchQuery?: string;
  initialTab?: NotificationsTab;
  onTabChange?: (tab: NotificationsTab) => void;
  onNavigate: (tab: AppTab, subPage?: string) => void;
}

type CategoryFilterKey =
  | 'all'
  | 'unread'
  | 'order'
  | 'work'
  | 'approval'
  | 'finance'
  | 'team'
  | 'announcement'
  | 'collab';

const CATEGORY_FILTERS: {
  key: CategoryFilterKey;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { key: 'all', label: 'All Activity', icon: Bell },
  { key: 'unread', label: 'Unread', icon: CheckCheck },
  { key: 'order', label: 'Orders', icon: ShoppingBag },
  { key: 'work', label: 'Projects & Tasks', icon: Briefcase },
  { key: 'approval', label: 'Approvals', icon: CheckCircle2 },
  { key: 'finance', label: 'Finance', icon: Receipt },
  { key: 'team', label: 'Team & Invites', icon: UserPlus },
  { key: 'announcement', label: 'Announcements', icon: Megaphone },
  { key: 'collab', label: 'iChat & Files', icon: MessageSquare },
];

const EVENT_RULE_OPTIONS: { key: NotificationEventKey; label: string; description: string }[] = [
  { key: 'user_invited', label: 'User Invited & Joined', description: 'Email invites and verified account activations' },
  { key: 'order_placed', label: 'New Service Orders', description: 'Client or staff service marketplace orders placed' },
  { key: 'order_updated', label: 'Order Status & Deliveries', description: 'Accepted, delivered, revision requested & completed' },
  { key: 'project_created', label: 'New Projects', description: 'Client & staff project kickoffs' },
  { key: 'task_created', label: 'New Project Tasks', description: 'Tasks assigned or submitted to projects' },
  { key: 'task_approval', label: 'Deliverable Reviews', description: 'Client deliverable feedback & sign-offs' },
  { key: 'approval_update', label: 'Governance Approvals', description: 'Owner/Admin major change reviews & decisions' },
  { key: 'invoice_sent', label: 'Invoices Issued', description: 'New and sent client invoices' },
  { key: 'payment_recorded', label: 'Payments Recorded', description: 'Payment confirmations & receipts' },
  { key: 'file_shared', label: 'Shared Files & Assets', description: 'New deliverables or asset links uploaded' },
  { key: 'chat_message', label: 'iChat Messages', description: 'Direct messages and client channel updates' },
  { key: 'feed_published', label: 'Feed Posts Published', description: 'App, Web & Email alerts whenever a Feed post is published' },
  { key: 'admin_broadcast', label: 'Admin Broadcasts', description: 'Role-targeted workspace announcements' },
];

function categoryStyle(category?: NotificationCategory) {
  switch (category) {
    case 'order':
      return { Icon: ShoppingBag, label: 'Order', cls: 'bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400' };
    case 'team':
      return { Icon: UserPlus, label: 'Team', cls: 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400' };
    case 'announcement':
      return { Icon: Megaphone, label: 'Announcement', cls: 'bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400' };
    case 'chat':
      return { Icon: MessageSquare, label: 'iChat', cls: 'bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400' };
    case 'task':
      return { Icon: CheckSquare, label: 'Task', cls: 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400' };
    case 'approval':
      return { Icon: CheckCircle2, label: 'Approval', cls: 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400' };
    case 'project':
      return { Icon: Briefcase, label: 'Project', cls: 'bg-teal-50 dark:bg-teal-950/60 text-teal-600 dark:text-teal-400' };
    case 'finance':
      return { Icon: Receipt, label: 'Finance', cls: 'bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400' };
    case 'file':
      return { Icon: FolderOpen, label: 'Files', cls: 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300' };
    default:
      return { Icon: Bell, label: 'System', cls: 'bg-accent-soft text-accent' };
  }
}

function matchesCategory(n: CrmNotification, key: CategoryFilterKey): boolean {
  if (key === 'all') return true;
  if (key === 'unread') return !n.read;
  if (key === 'order') return n.category === 'order';
  if (key === 'work') return n.category === 'project' || n.category === 'task';
  if (key === 'approval') return n.category === 'approval';
  if (key === 'finance') return n.category === 'finance';
  if (key === 'team') return n.category === 'team';
  if (key === 'announcement') return n.category === 'announcement' || n.category === 'system';
  if (key === 'collab') return n.category === 'chat' || n.category === 'file';
  return true;
}

function formatRelativeTime(val: unknown, fallbackDate: (v: unknown) => string): string {
  if (!val || typeof val !== 'object' || !('toMillis' in val)) return 'Just now';
  const diffSec = Math.max(0, Math.floor((Date.now() - (val as { toMillis: () => number }).toMillis()) / 1000));
  if (diffSec < 45) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  if (diffSec < 86400 * 6) return `${Math.floor(diffSec / 86400)}d ago`;
  return fallbackDate(val);
}

function groupByDateBucket(items: CrmNotification[]) {
  const now = Date.now();
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const todayMs = startOfToday.getTime();
  const weekMs = now - 7 * 86400 * 1000;

  const today: CrmNotification[] = [];
  const week: CrmNotification[] = [];
  const older: CrmNotification[] = [];

  for (const item of items) {
    const ms = item.createdAt?.toMillis?.() ?? now;
    if (ms >= todayMs) today.push(item);
    else if (ms >= weekMs) week.push(item);
    else older.push(item);
  }
  return [
    { label: 'Today', items: today },
    { label: 'Earlier This Week', items: week },
    { label: 'Older', items: older },
  ].filter((g) => g.items.length > 0);
}

export const NotificationsPage: React.FC<NotificationsPageProps> = ({
  searchQuery = '',
  initialTab,
  onTabChange,
  onNavigate,
}) => {
  const { profile, authReady } = useAuth();
  const { formatDate } = useTheme();
  const { showToast } = useToast();

  const isAdmin = profile ? isOwnerOrAdminRole(profile.role) : false;

  const resolveNotifTab = (candidate?: NotificationsTab): NotificationsTab => {
    if (candidate === 'broadcast' && !isAdmin) return 'inbox';
    return candidate || 'inbox';
  };
  const [viewTab, setViewTab] = useState<NotificationsTab>(() => resolveNotifTab(initialTab));

  useEffect(() => {
    if (initialTab) {
      const next = resolveNotifTab(initialTab);
      if (next !== viewTab) setViewTab(next);
    }
  }, [initialTab, isAdmin]); // eslint-disable-line react-hooks/exhaustive-deps

  const selectViewTab = (next: NotificationsTab) => {
    const allowed = resolveNotifTab(next);
    setViewTab(allowed);
    onTabChange?.(allowed);
  };
  const [categoryFilter, setCategoryFilter] = useUrlQueryState<CategoryFilterKey>('ncat', 'all');
  const [localSearch, setLocalSearch] = useState('');
  const [notifications, setNotifications] = useState<CrmNotification[]>([]);
  const [loading, setLoading] = useState(true);

  const [localPrefs, setLocalPrefs] = useState<LocalAlertPrefs>(() => getLocalAlertPrefs());
  const [browserPerm, setBrowserPerm] = useState<NotificationPermission | 'unsupported'>(() =>
    getBrowserNotificationPermission(),
  );
  const [cloudSettings, setCloudSettings] = useState<NotificationSettings>(DEFAULT_NOTIFICATION_SETTINGS);
  const [savingRules, setSavingRules] = useState(false);

  const uid = profile?.uid;

  useEffect(() => {
    if (!authReady || !uid) return;
    setLoading(true);
    const q = query(
      collection(db, 'crm_notifications'),
      where('recipientUid', '==', uid),
      limit(120),
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }) as CrmNotification)
          .sort((a, b) => {
            const at = a.createdAt?.toMillis?.() ?? 0;
            const bt = b.createdAt?.toMillis?.() ?? 0;
            return bt - at;
          });
        setNotifications(list);
        setLoading(false);
      },
      (err) => {
        console.warn('Notifications page listener error:', err);
        setLoading(false);
      },
    );
    return unsub;
  }, [authReady, uid]);

  useEffect(() => {
    if (isAdmin) {
      void loadNotificationSettings(true).then((s) => setCloudSettings(s));
    }
  }, [isAdmin]);

  const effectiveQuery = (localSearch || searchQuery).trim().toLowerCase();

  const unreadCount = useMemo(
    () => notifications.filter((n) => !n.read).length,
    [notifications],
  );

  const categoryCounts = useMemo(() => {
    const out: Record<CategoryFilterKey, number> = {
      all: notifications.length,
      unread: 0,
      order: 0,
      work: 0,
      approval: 0,
      finance: 0,
      team: 0,
      announcement: 0,
      collab: 0,
    };
    for (const n of notifications) {
      for (const f of CATEGORY_FILTERS) {
        if (f.key !== 'all' && matchesCategory(n, f.key)) {
          out[f.key] += 1;
        }
      }
    }
    return out;
  }, [notifications]);

  const filteredNotifications = useMemo(() => {
    return notifications.filter((n) => {
      if (!matchesCategory(n, categoryFilter)) return false;
      if (!effectiveQuery) return true;
      return (
        n.title.toLowerCase().includes(effectiveQuery) ||
        n.body.toLowerCase().includes(effectiveQuery) ||
        (n.actorName || '').toLowerCase().includes(effectiveQuery)
      );
    });
  }, [notifications, categoryFilter, effectiveQuery]);

  const groupedSections = useMemo(
    () => groupByDateBucket(filteredNotifications),
    [filteredNotifications],
  );

  const handleMarkRead = async (n: CrmNotification, navigateAfter = false) => {
    if (!n.read) {
      await updateDocumentFields('crm_notifications', n.id, { read: true }).catch(() => {});
    }
    if (navigateAfter && n.linkTab && n.linkTab !== 'notifications') {
      onNavigate(n.linkTab);
    }
  };

  const handleMarkAllRead = async () => {
    const unread = notifications.filter((n) => !n.read);
    if (unread.length === 0) return;
    await Promise.allSettled(
      unread.map((n) => updateDocumentFields('crm_notifications', n.id, { read: true })),
    );
    showToast('All caught up', 'success', `Marked ${unread.length} notification(s) as read.`);
  };

  const handleClearRead = async () => {
    const readItems = notifications.filter((n) => n.read);
    if (readItems.length === 0) return;
    await Promise.allSettled(
      readItems.map((n) => deleteDocumentById('crm_notifications', n.id)),
    );
    showToast('Cleared read alerts', 'info', `Removed ${readItems.length} read notification(s).`);
  };

  const handleDeleteOne = async (id: string) => {
    await deleteDocumentById('crm_notifications', id).catch(() => {});
  };

  const updateLocalPref = (patch: Partial<LocalAlertPrefs>) => {
    const next = { ...localPrefs, ...patch };
    setLocalPrefs(next);
    saveLocalAlertPrefs(next);
  };

  const handleEnableBrowserPush = async () => {
    const res = await requestBrowserNotificationPermission();
    setBrowserPerm(res);
    if (res === 'granted') {
      updateLocalPref({ browserPushEnabled: true });
      showBrowserNotification('Workspace Push Enabled', 'Real-time updates will appear automatically.');
      showToast('Browser alerts enabled', 'success');
    } else if (res === 'denied') {
      showToast('Blocked by browser', 'info', 'Allow notifications for this site in your browser settings.');
    }
  };

  const handleSaveCloudRules = async () => {
    if (!isAdmin || !profile) return;
    setSavingRules(true);
    try {
      await saveNotificationSettings(
        { emailEnabled: cloudSettings.emailEnabled, events: cloudSettings.events },
        profile.email || profile.uid,
      );
      showToast('Email notification rules saved', 'success');
    } catch (err) {
      showToast('Could not save rules', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingRules(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-display font-bold text-slate-900 dark:text-slate-100">
            Notification Center
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {isAdmin
              ? 'Monitor workspace alerts, dispatch role-targeted broadcasts, and control email triggers.'
              : 'Stay updated on orders, project approvals, tasks, invoices, and workspace announcements.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center rounded-full bg-slate-100 dark:bg-slate-800 p-1 gap-1">
            <button
              type="button"
              onClick={() => selectViewTab('inbox')}
              className={`inline-flex items-center gap-1.5 px-4 py-2 min-h-[38px] rounded-full text-xs font-semibold whitespace-nowrap transition-colors ${
                viewTab === 'inbox'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-2xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Bell className="w-3.5 h-3.5" />
              <span>Inbox</span>
              {unreadCount > 0 && (
                <span className="font-mono tabular-nums text-[11px] font-semibold text-accent">
                  {unreadCount}
                </span>
              )}
            </button>

            {isAdmin && (
              <button
                type="button"
                onClick={() => selectViewTab('broadcast')}
                className={`inline-flex items-center gap-1.5 px-4 py-2 min-h-[38px] rounded-full text-xs font-semibold whitespace-nowrap transition-colors ${
                  viewTab === 'broadcast'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-2xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Send className="w-3.5 h-3.5" />
                <span>Broadcast &amp; Roles</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => selectViewTab('rules')}
              className={`inline-flex items-center gap-1.5 px-4 py-2 min-h-[38px] rounded-full text-xs font-semibold whitespace-nowrap transition-colors ${
                viewTab === 'rules'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-2xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>{isAdmin ? 'Alert Rules' : 'Preferences'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* INBOX VIEW */}
      {viewTab === 'inbox' && (
        <div className="grid grid-cols-1 lg:grid-cols-[240px_1fr] gap-5 items-start">
          {/* Category Filter Rail / Horizontal Strip */}
          <aside className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-2 flex lg:flex-col gap-1.5 lg:gap-1 overflow-x-auto no-scrollbar">
            {CATEGORY_FILTERS.map((cat) => {
              const Icon = cat.icon;
              const active = categoryFilter === cat.key;
              const count = categoryCounts[cat.key];
              return (
                <button
                  key={cat.key}
                  type="button"
                  onClick={() => setCategoryFilter(cat.key)}
                  className={`shrink-0 lg:w-full flex items-center justify-between gap-2 px-4 py-2 min-h-[36px] rounded-full text-xs font-semibold whitespace-nowrap transition-colors ${
                    active
                      ? 'bg-accent-soft text-accent'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <span className="flex items-center gap-2 truncate">
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{cat.label}</span>
                  </span>
                  {count > 0 && (
                    <span className="font-mono tabular-nums text-[11px] opacity-75">
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </aside>

          {/* Feed Panel */}
          <div className="space-y-4 min-w-0">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="relative w-full sm:w-auto flex-1 min-w-0 sm:min-w-[200px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={localSearch}
                  onChange={(e) => setLocalSearch(e.target.value)}
                  placeholder="Search notifications by title, person, or message..."
                  className="w-full h-9 pl-8 pr-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-accent"
                />
              </div>
              <div className="flex items-center gap-2">
                {unreadCount > 0 && (
                  <button
                    type="button"
                    onClick={() => void handleMarkAllRead()}
                    className="inline-flex items-center gap-1.5 px-3 h-9 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    <CheckCheck className="w-3.5 h-3.5 text-accent" />
                    Mark all read
                  </button>
                )}
                {notifications.some((n) => n.read) && (
                  <button
                    type="button"
                    onClick={() => void handleClearRead()}
                    className="inline-flex items-center gap-1.5 px-3 h-9 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Clear read
                  </button>
                )}
              </div>
            </div>

            {loading ? (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center text-xs text-slate-500">
                Loading activity feed...
              </div>
            ) : groupedSections.length === 0 ? (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-12 text-center space-y-2">
                <Bell className="w-7 h-7 mx-auto text-slate-300 dark:text-slate-600" />
                <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                  No matching notifications
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {categoryFilter === 'unread'
                    ? 'You are completely caught up.'
                    : 'New orders, approvals, team invites, and updates will appear here in real time.'}
                </p>
              </div>
            ) : (
              groupedSections.map((group) => (
                <section key={group.label} className="space-y-2">
                  <h3 className="px-1 text-xs font-semibold text-slate-500 dark:text-slate-400">
                    {group.label}
                  </h3>
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
                    {group.items.map((n) => {
                      const { Icon, label: catLabel, cls } = categoryStyle(n.category);
                      return (
                        <div
                          key={n.id}
                          className={`p-4 flex items-start gap-3.5 transition-colors ${
                            !n.read
                              ? 'bg-accent-soft/35 hover:bg-accent-soft/50'
                              : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/40'
                          }`}
                        >
                          <div className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${cls}`}>
                            <Icon className="w-4 h-4" />
                          </div>
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-2 min-w-0">
                                <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                                  {n.title}
                                </p>
                                {n.priority === 'urgent' && (
                                  <span className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                                    Urgent
                                  </span>
                                )}
                                {n.priority === 'important' && (
                                  <span className="text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                                    Important
                                  </span>
                                )}
                                {!n.read && (
                                  <span className="w-2 h-2 rounded-full bg-accent shrink-0" aria-label="Unread" />
                                )}
                              </div>
                              <span className="text-[11px] font-mono tabular-nums text-slate-400 shrink-0">
                                {formatRelativeTime(n.createdAt, formatDate)}
                              </span>
                            </div>

                            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
                              {n.body}
                            </p>

                            <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5">
                              <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                                <span>{catLabel}</span>
                                {n.actorName && (
                                  <>
                                    <span>·</span>
                                    <span>By {n.actorName}</span>
                                  </>
                                )}
                                {n.targetRole && (
                                  <>
                                    <span>·</span>
                                    <span>Audience: {n.targetRole}</span>
                                  </>
                                )}
                              </div>

                              <div className="flex items-center gap-2">
                                {n.linkTab && n.linkTab !== 'notifications' && (
                                  <button
                                    type="button"
                                    onClick={() => void handleMarkRead(n, true)}
                                    className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                                  >
                                    Open {n.linkTab}
                                  </button>
                                )}
                                {!n.read && (
                                  <button
                                    type="button"
                                    onClick={() => void handleMarkRead(n, false)}
                                    className="px-2.5 py-1 rounded-md text-[11px] font-medium text-accent hover:bg-accent-soft whitespace-nowrap"
                                  >
                                    Mark read
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteOne(n.id)}
                                  className="p-1.5 rounded-md text-slate-400 hover:text-rose-600"
                                  aria-label="Remove notification"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              ))
            )}
          </div>
        </div>
      )}

      {/* ADMIN BROADCAST VIEW */}
      {viewTab === 'broadcast' && isAdmin && (
        <AdminNotificationComposer onNavigate={onNavigate} />
      )}

      {/* DELIVERY RULES & PREFERENCES VIEW */}
      {viewTab === 'rules' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
          {/* Personal Device Preferences */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Your Browser &amp; Sound Alerts
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Control how real-time notifications appear on this device.
              </p>
            </div>

            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-3 p-3.5 rounded-lg border border-slate-200 dark:border-slate-800">
                <div className="flex items-center gap-2.5">
                  <Smartphone className="w-4 h-4 text-slate-500" />
                  <div>
                    <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Desktop Browser Push
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Status: {browserPerm}
                    </p>
                  </div>
                </div>
                {browserPerm === 'granted' ? (
                  <input
                    type="checkbox"
                    checked={localPrefs.browserPushEnabled}
                    onChange={(e) => updateLocalPref({ browserPushEnabled: e.target.checked })}
                    className="w-4 h-4 rounded accent-blue-600 cursor-pointer"
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleEnableBrowserPush()}
                    className="px-3 h-8 rounded-lg bg-accent text-white text-xs font-medium whitespace-nowrap"
                  >
                    Allow Push
                  </button>
                )}
              </div>

              <label className="flex items-center justify-between gap-3 p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 cursor-pointer">
                <div className="flex items-center gap-2.5">
                  <Bell className="w-4 h-4 text-slate-500" />
                  <div>
                    <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      In-App Pop-up Toasts
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Show floating banner when new activity arrives
                    </p>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={localPrefs.toastEnabled}
                  onChange={(e) => updateLocalPref({ toastEnabled: e.target.checked })}
                  className="w-4 h-4 rounded accent-blue-600"
                />
              </label>

              <label className="flex items-center justify-between gap-3 p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 cursor-pointer">
                <div className="flex items-center gap-2.5">
                  <Volume2 className="w-4 h-4 text-slate-500" />
                  <div>
                    <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Subtle Alert Chime
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Play chime when new unread alert arrives
                    </p>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={localPrefs.soundEnabled}
                  onChange={(e) => updateLocalPref({ soundEnabled: e.target.checked })}
                  className="w-4 h-4 rounded accent-blue-600"
                />
              </label>
            </div>

            <button
              type="button"
              onClick={() => {
                playNotificationChime();
                showToast('Test notification', 'info', 'Real-time chime & toast alerts are active.');
              }}
              className="px-3.5 h-9 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              Test Sound &amp; Toast
            </button>
          </div>

          {/* Admin Company SMTP Event Rules */}
          {isAdmin && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Workspace Email Trigger Rules
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Choose which events automatically send SMTP email alerts.
                  </p>
                </div>
                <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={cloudSettings.emailEnabled}
                    onChange={(e) =>
                      setCloudSettings((s) => ({ ...s, emailEnabled: e.target.checked }))
                    }
                    className="w-4 h-4 rounded accent-blue-600"
                  />
                  <span>Master Email ON</span>
                </label>
              </div>

              <div className="max-h-96 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                {EVENT_RULE_OPTIONS.map((ev) => (
                  <label
                    key={ev.key}
                    className="flex items-center justify-between gap-3 px-3.5 py-2.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {ev.label}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {ev.description}
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      disabled={!cloudSettings.emailEnabled}
                      checked={cloudSettings.events[ev.key] !== false}
                      onChange={(e) =>
                        setCloudSettings((s) => ({
                          ...s,
                          events: { ...s.events, [ev.key]: e.target.checked },
                        }))
                      }
                      className="w-4 h-4 rounded accent-blue-600 shrink-0"
                    />
                  </label>
                ))}
              </div>

              <div className="flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => onNavigate('admin', 'smtp')}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-accent hover:underline"
                >
                  <Mail className="w-3.5 h-3.5" />
                  Configure SMTP Server
                </button>
                <button
                  type="button"
                  disabled={savingRules}
                  onClick={() => void handleSaveCloudRules()}
                  className="px-4 h-9 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-semibold disabled:opacity-50"
                >
                  {savingRules ? 'Saving...' : 'Save Trigger Rules'}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
