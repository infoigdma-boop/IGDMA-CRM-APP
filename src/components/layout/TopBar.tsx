import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Bell,
  Briefcase,
  Camera,
  CheckCheck,
  CheckCircle2,
  CheckSquare,
  FolderOpen,
  LogOut,
  Megaphone,
  Menu,
  MessageSquare,
  Moon,
  Receipt,
  Search,
  ShoppingBag,
  Smartphone,
  Sun,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { collection, limit, onSnapshot, query, where } from 'firebase/firestore';
import { db } from '../../config/firebase';
import { useAuth } from '../../context/AuthContext';
import { useSiteConfig } from '../../context/SiteConfigContext';
import { useTheme } from '../../context/ThemeContext';
import { useToast } from '../ui/Toast';
import { ProfilePhotoActionModal } from '../profile/ProfilePhotoActionModal';
import { deleteDocumentById, updateDocumentFields } from '../../services/firestoreService';
import {
  getBrowserNotificationPermission,
  getLocalAlertPrefs,
  playNotificationChime,
  requestBrowserNotificationPermission,
  showBrowserNotification,
} from '../../services/notificationService';
import {
  areAndroidNotificationsEnabled,
  isAndroidNativeShell,
  notifyAndroidAppAlert,
  requestAndroidNotificationPermission,
} from '../../utils/androidBridge';
import { requestOpenMobileApkPreview, useIsClientApk } from '../../config/appMode';
import { DEFAULT_LOGO_URL, isOwnerOrAdminRole, type AppTab, type CrmNotification, type NotificationCategory } from '../../types/crm';

interface TopBarProps {
  pageTitle: string;
  subPageTitle?: string;
  sectionLabel: string;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onNavigate: (tab: AppTab, subPage?: string) => void;
  onBackToParent?: () => void;
  onOpenMobileMenu: () => void;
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

function categoryMeta(category?: NotificationCategory) {
  switch (category) {
    case 'order':
      return { Icon: ShoppingBag, cls: 'bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400' };
    case 'team':
      return { Icon: UserPlus, cls: 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400' };
    case 'announcement':
      return { Icon: Megaphone, cls: 'bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400' };
    case 'chat':
      return { Icon: MessageSquare, cls: 'bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400' };
    case 'task':
      return { Icon: CheckSquare, cls: 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400' };
    case 'approval':
      return { Icon: CheckCircle2, cls: 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400' };
    case 'project':
      return { Icon: Briefcase, cls: 'bg-teal-50 dark:bg-teal-950/60 text-teal-600 dark:text-teal-400' };
    case 'finance':
      return { Icon: Receipt, cls: 'bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400' };
    case 'file':
      return { Icon: FolderOpen, cls: 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300' };
    default:
      return { Icon: Bell, cls: 'bg-accent-soft text-accent' };
  }
}

export const TopBar: React.FC<TopBarProps> = ({
  pageTitle,
  subPageTitle,
  sectionLabel,
  searchQuery,
  onSearchChange,
  onNavigate,
  onBackToParent,
  onOpenMobileMenu,
}) => {
  const { profile, authReady, signOut } = useAuth();
  const { isClientApk } = useIsClientApk();
  const { config } = useSiteConfig();
  const { theme, toggleTheme, formatDate } = useTheme();
  const { showToast } = useToast();

  const [notifOpen, setNotifOpen] = useState(false);
  const [notifFilter, setNotifFilter] = useState<'all' | 'unread'>('all');
  const [userOpen, setUserOpen] = useState(false);
  const [photoMenuOpen, setPhotoMenuOpen] = useState(false);
  const [logoBroken, setLogoBroken] = useState(false);
  const [notifications, setNotifications] = useState<CrmNotification[]>([]);
  const [browserPerm, setBrowserPerm] = useState<NotificationPermission | 'unsupported'>(() =>
    getBrowserNotificationPermission(),
  );
  const [androidNotifEnabled, setAndroidNotifEnabled] = useState<boolean | null>(() =>
    areAndroidNotificationsEnabled(),
  );

  const notifRef = useRef<HTMLDivElement>(null);
  const notifPanelRef = useRef<HTMLDivElement>(null);
  const userRef = useRef<HTMLDivElement>(null);
  const initializedIdsRef = useRef<boolean>(false);
  const knownIdsRef = useRef<Set<string>>(new Set());

  const uid = profile?.uid;
  useEffect(() => {
    initializedIdsRef.current = false;
    knownIdsRef.current = new Set();
    if (!authReady || !uid) return;

    const q = query(
      collection(db, 'crm_notifications'),
      where('recipientUid', '==', uid),
      limit(30)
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

        if (!initializedIdsRef.current) {
          knownIdsRef.current = new Set(list.map((n) => n.id));
          initializedIdsRef.current = true;
        } else {
          const prefs = getLocalAlertPrefs();
          const fresh = list.filter((n) => !n.read && !knownIdsRef.current.has(n.id));
          for (const n of list) knownIdsRef.current.add(n.id);

          if (fresh.length > 0) {
            const latest = fresh[0];
            if (prefs.toastEnabled) {
              showToast(latest.title, 'info', latest.body);
            }
            if (prefs.soundEnabled) {
              playNotificationChime();
            }
            if (prefs.browserPushEnabled) {
              if (isAndroidNativeShell()) {
                fresh.slice(0, 3).forEach((item) => {
                  notifyAndroidAppAlert({
                    id: item.id,
                    title: item.title,
                    body: item.body,
                    linkTab: item.linkTab || 'notifications',
                    priority: item.priority || 'normal',
                  });
                });
              } else {
                showBrowserNotification(latest.title, latest.body, () => {
                  if (latest.linkTab) onNavigate(latest.linkTab);
                });
              }
            }
          }
        }

        setNotifications(list);
      },
      (err) => {
        console.warn('Notifications listener error:', err);
      }
    );
    return unsub;
  }, [authReady, uid, showToast, onNavigate]);

  useEffect(() => {
    if (!isAndroidNativeShell()) return;
    window.__iClientNotificationPermCallback = (granted: boolean) => {
      setAndroidNotifEnabled(Boolean(granted));
      if (granted) {
        showToast('Mobile alerts enabled', 'success', 'Notifications will now appear in your phone notification bar.');
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        setAndroidNotifEnabled(areAndroidNotificationsEnabled());
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.__iClientNotificationPermCallback = undefined;
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [showToast]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        notifRef.current &&
        !notifRef.current.contains(target) &&
        (!notifPanelRef.current || !notifPanelRef.current.contains(target))
      ) {
        setNotifOpen(false);
      }
      if (userRef.current && !userRef.current.contains(target)) setUserOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setNotifOpen(false);
        setUserOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const unreadCount = useMemo(
    () => notifications.filter((n) => !n.read).length,
    [notifications],
  );

  const visibleNotifications = useMemo(
    () => (notifFilter === 'unread' ? notifications.filter((n) => !n.read) : notifications),
    [notifications, notifFilter],
  );

  const markRead = async (n: CrmNotification) => {
    if (!n.read) {
      await updateDocumentFields('crm_notifications', n.id, { read: true }).catch(() => {});
    }
    if (n.linkTab) onNavigate(n.linkTab);
    setNotifOpen(false);
  };

  const markAllRead = async () => {
    const unread = notifications.filter((n) => !n.read);
    await Promise.allSettled(
      unread.map((n) => updateDocumentFields('crm_notifications', n.id, { read: true })),
    );
  };

  const dismissNotif = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    await deleteDocumentById('crm_notifications', id).catch(() => {});
  };

  const enableBrowserAlerts = async () => {
    const res = await requestBrowserNotificationPermission();
    setBrowserPerm(res);
    if (res === 'granted') {
      showToast('Browser alerts enabled', 'success', 'You will receive real-time activity notifications.');
    }
  };

  const logoSrc = (config.branding.logoUrl || '').trim() || DEFAULT_LOGO_URL;

  const goHome = () => {
    onNavigate('feed');
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('iclient:go-feed-home'));
    }
  };

  const openProfileSettings = () => {
    setUserOpen(false);
    onNavigate('settings', 'profile');
  };

  return (
    <>
    <header
      className={`no-print sticky top-0 z-30 h-[52px] md:h-14 safe-top bg-white/95 dark:bg-slate-900/95 backdrop-blur-md px-3 md:px-6 flex items-center justify-between gap-2 ${
        pageTitle === 'Feed' && !subPageTitle
          ? 'border-b border-slate-100 dark:border-slate-800/70'
          : 'border-b border-slate-200 dark:border-slate-800'
      }`}
    >
      <div className="flex items-center gap-2 min-w-0">
        {!isClientApk && (
          <button
            type="button"
            onClick={onOpenMobileMenu}
            className="md:hidden min-w-[40px] min-h-[40px] -ml-1.5 flex items-center justify-center rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
            aria-label="Open navigation menu"
          >
            <Menu className="w-5 h-5" />
          </button>
        )}
        <button
          type="button"
          onClick={goHome}
          aria-label="Go to Feed Home"
          className="flex items-center gap-2 min-w-0 min-h-[40px] text-left rounded-lg hover:opacity-85 transition-opacity shrink-0"
        >
          {!logoBroken ? (
            <img
              src={logoSrc}
              alt="iClient"
              onError={() => setLogoBroken(true)}
              className="h-7 w-auto max-w-[34px] object-contain shrink-0"
            />
          ) : (
            <span className="w-7 h-7 rounded-lg bg-slate-900 dark:bg-blue-600 text-white font-display font-bold text-[11px] flex items-center justify-center shrink-0">
              iC
            </span>
          )}
          <span className="font-display font-bold text-sm tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap">
            iClient
          </span>
        </button>
        <span className="text-slate-300 dark:text-slate-700 shrink-0">/</span>
        {subPageTitle && onBackToParent ? (
          <div className="flex items-center gap-1.5 min-w-0">
            <button
              type="button"
              onClick={onBackToParent}
              title={`${sectionLabel} / ${pageTitle}`}
              className="font-display font-medium text-sm text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 truncate shrink-0 transition-colors"
            >
              {pageTitle}
            </button>
            <span className="text-slate-300 dark:text-slate-700 shrink-0">/</span>
            <h1 className="font-display font-semibold text-sm text-slate-800 dark:text-slate-100 truncate min-w-0">
              {subPageTitle}
            </h1>
          </div>
        ) : (
          <h1
            title={`${sectionLabel} / ${pageTitle}`}
            className="font-display font-semibold text-sm text-slate-600 dark:text-slate-300 truncate min-w-0"
          >
            {pageTitle}
          </h1>
        )}
      </div>

      <div className="flex items-center gap-1 sm:gap-2 shrink-0">
        <div className="relative hidden lg:block w-56">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Filter current view..."
            className="w-full h-9 pl-8 pr-3 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent"
          />
        </div>

        {!isClientApk && profile && isOwnerOrAdminRole(profile.role) && (
          <button
            type="button"
            onClick={() => requestOpenMobileApkPreview()}
            title="Preview iClient Mobile APK"
            className="hidden sm:inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors shrink-0 whitespace-nowrap"
          >
            <Smartphone className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            <span>Mobile APK</span>
          </button>
        )}

        <button
          type="button"
          onClick={toggleTheme}
          className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          aria-label="Toggle color theme"
        >
          {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </button>

        <div ref={notifRef} className="relative">
          <button
            type="button"
            onClick={() => setNotifOpen((prev) => !prev)}
            className="relative min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            aria-label="Notifications"
          >
            <Bell className="w-4 h-4" />
            {unreadCount > 0 && (
              <span className="absolute top-1.5 right-1.5 min-w-[16px] h-4 px-1 rounded-full bg-accent text-white text-[10px] font-mono tabular-nums font-semibold flex items-center justify-center">
                {unreadCount > 9 ? '9+' : unreadCount}
              </span>
            )}
          </button>
          {notifOpen && typeof document !== 'undefined' && createPortal(
            <div className="no-print">
              <div
                aria-hidden="true"
                onClick={() => setNotifOpen(false)}
                className="sm:hidden fixed inset-0 bg-slate-950/35 backdrop-blur-[1px] z-[90]"
              />
              <div
                ref={notifPanelRef}
                role="dialog"
                aria-label="Notifications"
                className="fixed inset-x-3 top-[calc(58px+env(safe-area-inset-top,0px))] max-h-[calc(100dvh-134px-env(safe-area-inset-top,0px)-env(safe-area-inset-bottom,0px))] sm:inset-x-auto sm:right-6 sm:top-[62px] sm:w-[376px] sm:max-h-[560px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden z-[100] flex flex-col"
              >
                <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 space-y-2.5 shrink-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Notifications
                    </span>
                    <div className="flex items-center gap-2">
                      {unreadCount > 0 && (
                        <button
                          type="button"
                          onClick={() => void markAllRead()}
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-accent hover:underline"
                        >
                          <CheckCheck className="w-3.5 h-3.5" />
                          Mark all read
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setNotifOpen(false)}
                        aria-label="Close notifications"
                        className="sm:hidden w-7 h-7 -mr-1 rounded-full flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="inline-flex items-center rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5">
                      <button
                        type="button"
                        onClick={() => setNotifFilter('all')}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-medium ${
                          notifFilter === 'all'
                            ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                            : 'text-slate-500'
                        }`}
                      >
                        All ({notifications.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setNotifFilter('unread')}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-medium ${
                          notifFilter === 'unread'
                            ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                            : 'text-slate-500'
                        }`}
                      >
                        Unread ({unreadCount})
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setNotifOpen(false);
                        onNavigate('settings', 'notifications');
                      }}
                      className="text-[11px] text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
                    >
                      Preferences
                    </button>
                  </div>
                </div>

                {androidNotifEnabled === false && (
                  <div className="px-4 py-2.5 bg-accent-soft border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
                    <span className="text-[11px] text-slate-700 dark:text-slate-200">
                      Show alerts in your mobile notification bar?
                    </span>
                    <button
                      type="button"
                      onClick={() => requestAndroidNotificationPermission()}
                      className="px-2.5 py-1 rounded-md bg-accent text-white text-[11px] font-medium shrink-0"
                    >
                      Enable
                    </button>
                  </div>
                )}

                {androidNotifEnabled === null && browserPerm === 'default' && (
                  <div className="px-4 py-2.5 bg-accent-soft border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
                    <span className="text-[11px] text-slate-700 dark:text-slate-200">
                      Enable instant browser alerts?
                    </span>
                    <button
                      type="button"
                      onClick={() => void enableBrowserAlerts()}
                      className="px-2.5 py-1 rounded-md bg-accent text-white text-[11px] font-medium shrink-0"
                    >
                      Enable
                    </button>
                  </div>
                )}

                <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                  {visibleNotifications.length === 0 ? (
                    <p className="px-4 py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                      {notifFilter === 'unread' ? 'You are all caught up!' : 'No notifications yet.'}
                    </p>
                  ) : (
                    visibleNotifications.map((n) => {
                      const { Icon, cls } = categoryMeta(n.category);
                      return (
                        <div
                          key={n.id}
                          role="button"
                          tabIndex={0}
                          onClick={() => void markRead(n)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') void markRead(n);
                          }}
                          className={`group w-full text-left px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors cursor-pointer flex items-start gap-3 ${
                            !n.read ? 'bg-accent-soft/45' : ''
                          }`}
                        >
                          <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${cls}`}>
                            <Icon className="w-4 h-4" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-start justify-between gap-2">
                              <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                                {n.priority === 'urgent' && (
                                  <span className="text-rose-600 dark:text-rose-400 mr-1">[Urgent]</span>
                                )}
                                {n.priority === 'important' && (
                                  <span className="text-amber-600 dark:text-amber-400 mr-1">[Important]</span>
                                )}
                                {n.title}
                              </p>
                              {!n.read && (
                                <span className="w-2 h-2 rounded-full bg-accent shrink-0 mt-1" aria-label="Unread" />
                              )}
                            </div>
                            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2 leading-relaxed">
                              {n.body}
                            </p>
                            <div className="flex items-center justify-between gap-2 mt-1.5">
                              <span className="text-[11px] font-mono tabular-nums text-slate-400">
                                {formatRelativeTime(n.createdAt, formatDate)}
                              </span>
                              <button
                                type="button"
                                onClick={(e) => void dismissNotif(e, n.id)}
                                className="opacity-100 sm:opacity-0 sm:group-hover:opacity-100 p-1 text-slate-400 hover:text-rose-600 rounded transition-opacity"
                                aria-label="Remove notification"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
                <div className="px-4 py-2.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 flex items-center justify-between shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setNotifOpen(false);
                      onNavigate('notifications');
                    }}
                    className="w-full py-1 text-center text-xs font-semibold text-accent hover:underline"
                  >
                    View All Notifications &amp; Activity
                  </button>
                </div>
              </div>
            </div>,
            document.body,
          )}
        </div>

        <div ref={userRef} className="relative">
          <button
            type="button"
            onClick={() => setUserOpen((prev) => !prev)}
            className="flex items-center gap-2 pl-1 pr-1.5 min-w-[44px] min-h-[44px] justify-center rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            aria-label="User menu"
          >
            {profile?.photoURL ? (
              <img
                src={profile.photoURL}
                alt={profile.displayName}
                referrerPolicy="no-referrer"
                className="w-8 h-8 rounded-full object-cover border border-slate-200 dark:border-slate-700"
              />
            ) : (
              <div className="w-8 h-8 rounded-full bg-slate-900 dark:bg-accent text-white text-xs font-semibold flex items-center justify-center">
                {(profile?.displayName || 'U').slice(0, 1).toUpperCase()}
              </div>
            )}
            <span className="hidden sm:flex flex-col items-start leading-tight max-w-[140px]">
              <span className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate w-full text-left">
                {profile?.displayName}
              </span>
              <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate w-full text-left">
                {profile?.jobTitle || profile?.role}
              </span>
            </span>
          </button>
          {userOpen && (
            <div className="absolute right-0 mt-2 w-60 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-xl py-1.5 z-50">
              <div className="px-3.5 py-2.5 border-b border-slate-100 dark:border-slate-800 flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setUserOpen(false);
                    setPhotoMenuOpen(true);
                  }}
                  aria-label="See, upload, or edit profile picture"
                  className="relative shrink-0 rounded-full group"
                >
                  {profile?.photoURL ? (
                    <img
                      src={profile.photoURL}
                      alt={profile.displayName}
                      referrerPolicy="no-referrer"
                      className="w-10 h-10 rounded-full object-cover border border-slate-200 dark:border-slate-700"
                    />
                  ) : (
                    <div className="w-10 h-10 rounded-full bg-slate-900 dark:bg-accent text-white text-xs font-semibold flex items-center justify-center">
                      {(profile?.displayName || 'U').slice(0, 1).toUpperCase()}
                    </div>
                  )}
                  <span className="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full bg-blue-600 text-white border border-white dark:border-slate-900 flex items-center justify-center">
                    <Camera className="w-2.5 h-2.5" />
                  </span>
                </button>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {profile?.displayName}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {profile?.email}
                  </p>
                  <p className="text-[11px] text-accent font-medium mt-0.5">
                    {isClientApk ? 'iClient Account' : `Role: ${profile?.role}`}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setUserOpen(false);
                  setPhotoMenuOpen(true);
                }}
                className="w-full text-left px-3.5 min-h-[44px] text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2"
              >
                <Camera className="w-3.5 h-3.5 text-accent" />
                <span>Photo: See · Upload · Edit</span>
              </button>
              <button
                type="button"
                onClick={openProfileSettings}
                className="w-full text-left px-3.5 min-h-[44px] text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                My Profile &amp; Preferences
              </button>
              {!isClientApk && profile && isOwnerOrAdminRole(profile.role) && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setUserOpen(false);
                      requestOpenMobileApkPreview();
                    }}
                    className="w-full text-left px-3.5 min-h-[44px] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2"
                  >
                    <Smartphone className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                    <span>Open Mobile APK Preview</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setUserOpen(false);
                      onNavigate('settings', 'workspace');
                    }}
                    className="w-full text-left px-3.5 min-h-[44px] text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    Workspace Settings
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => void signOut()}
                className="w-full text-left px-3.5 min-h-[44px] text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 flex items-center gap-2"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign Out
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
    <ProfilePhotoActionModal
      open={photoMenuOpen}
      onClose={() => setPhotoMenuOpen(false)}
      onEditProfile={openProfileSettings}
    />
    </>
  );
};
