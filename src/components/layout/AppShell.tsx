import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpCircle,
  Bell,
  Briefcase,
  Building2,
  Camera,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileBarChart2,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Globe,
  Home,
  LayoutDashboard,
  LayoutGrid,
  LifeBuoy,
  LogOut,
  Megaphone,
  MessageSquare,
  Receipt,
  RefreshCw,
  Settings,
  ShieldCheck,
  ShoppingBag,
  SlidersHorizontal,
  Sparkles,
  Store,
  Target,
  UserCircle,
  UserPlus,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import { collection, limit, onSnapshot, query } from 'firebase/firestore';
import { db } from '../../config/firebase';
import { useAuth } from '../../context/AuthContext';
import { useSiteConfig } from '../../context/SiteConfigContext';
import { getCollectionCount, where } from '../../services/firestoreService';
import {
  APK_UPDATE_STATE_EVENT,
  CURRENT_APK_VERSION,
  getLastApkUpdateSummary,
  requestOpenApkUpdateModal,
  type ApkUpdateSummary,
} from '../../services/apkUpdateService';
import {
  CLIENT_APK_ALLOWED_TABS,
  ICLIENT_BOTTOM_TAB_IDS,
  IS_CLIENT_APK,
} from '../../config/appMode';
import {
  getNativeAppVersion,
  getNativeNetworkStatus,
  openSafeExternalUrl,
} from '../../utils/androidBridge';
import { TopBar } from './TopBar';
import { ProfilePhotoActionModal } from '../profile/ProfilePhotoActionModal';
import {
  DEFAULT_MENU_ITEMS,
  isOwnerOrAdminRole,
  type AnnouncementTone,
  type AppTab,
  type UserRole,
} from '../../types/crm';

interface NavItem {
  id: AppTab;
  label: string;
  section: string;
  icon: React.ComponentType<{ className?: string }>;
  roles: UserRole[];
}

export const NAV_ITEMS: NavItem[] = [
  {
    id: 'feed',
    label: 'Feed',
    section: 'Core',
    icon: Home,
    roles: ['Owner', 'Admin', 'Manager', 'Sales', 'Team Member', 'Finance', 'Client'],
  },
  {
    id: 'dashboard',
    label: 'Dashboard',
    section: 'Core',
    icon: LayoutDashboard,
    roles: ['Owner', 'Admin', 'Manager', 'Sales', 'Team Member', 'Finance', 'Client'],
  },
  {
    id: 'client_ai',
    label: 'AI Assistant',
    section: 'Core',
    icon: Sparkles,
    roles: ['Owner', 'Admin', 'Manager', 'Sales', 'Team Member', 'Finance', 'Client'],
  },
  {
    id: 'ichat',
    label: 'iChat',
    section: 'Core',
    icon: MessageSquare,
    roles: ['Owner', 'Admin', 'Manager', 'Sales', 'Team Member', 'Finance', 'Client'],
  },
  {
    id: 'notifications',
    label: 'Notifications',
    section: 'Core',
    icon: Bell,
    roles: ['Owner', 'Admin', 'Manager', 'Sales', 'Team Member', 'Finance', 'Client'],
  },
  {
    id: 'leads',
    label: 'Leads',
    section: 'Sales',
    icon: UserPlus,
    roles: ['Owner', 'Admin', 'Manager', 'Sales'],
  },
  {
    id: 'audits',
    label: 'Website Audits',
    section: 'Sales',
    icon: Globe,
    roles: ['Owner', 'Admin', 'Manager', 'Sales'],
  },
  {
    id: 'proposals',
    label: 'Proposals',
    section: 'Sales',
    icon: FileText,
    roles: ['Owner', 'Admin', 'Manager', 'Sales'],
  },
  {
    id: 'deals',
    label: 'Deals',
    section: 'Sales',
    icon: Target,
    roles: ['Owner', 'Admin', 'Manager', 'Sales'],
  },
  {
    id: 'services',
    label: 'Services',
    section: 'Sales',
    icon: Store,
    roles: ['Owner', 'Admin', 'Manager', 'Sales', 'Team Member', 'Finance', 'Client'],
  },
  {
    id: 'orders',
    label: 'Orders',
    section: 'Sales',
    icon: ShoppingBag,
    roles: ['Owner', 'Admin', 'Manager', 'Sales', 'Team Member', 'Finance', 'Client'],
  },
  {
    id: 'clients',
    label: 'Clients',
    section: 'Delivery',
    icon: Building2,
    roles: ['Owner', 'Admin', 'Manager', 'Sales', 'Team Member', 'Finance', 'Client'],
  },
  {
    id: 'projects',
    label: 'Projects',
    section: 'Delivery',
    icon: Briefcase,
    roles: ['Owner', 'Admin', 'Manager', 'Sales', 'Team Member', 'Finance', 'Client'],
  },
  {
    id: 'tasks',
    label: 'Tasks',
    section: 'Delivery',
    icon: CheckSquare,
    roles: ['Owner', 'Admin', 'Manager', 'Sales', 'Team Member', 'Finance', 'Client'],
  },
  {
    id: 'reports',
    label: 'Work Reports',
    section: 'Delivery',
    icon: FileBarChart2,
    roles: ['Owner', 'Admin', 'Manager', 'Sales', 'Team Member', 'Finance', 'Client'],
  },
  {
    id: 'timelogs',
    label: 'Time Logs',
    section: 'Delivery',
    icon: Clock,
    roles: ['Owner', 'Admin', 'Manager', 'Sales', 'Team Member', 'Finance'],
  },
  {
    id: 'workdiary',
    label: 'Work Diary',
    section: 'Delivery',
    icon: Camera,
    roles: ['Owner', 'Admin', 'Manager', 'Sales', 'Team Member', 'Finance', 'Client'],
  },
  {
    id: 'files',
    label: 'Files',
    section: 'Delivery',
    icon: FolderOpen,
    roles: ['Owner', 'Admin', 'Manager', 'Sales', 'Team Member', 'Finance', 'Client'],
  },
  {
    id: 'finance',
    label: 'Finance',
    section: 'Operations',
    icon: Receipt,
    roles: ['Owner', 'Admin', 'Manager', 'Finance', 'Client'],
  },
  {
    id: 'approvals',
    label: 'Approvals',
    section: 'Operations',
    icon: ShieldCheck,
    roles: ['Owner', 'Admin', 'Manager', 'Sales', 'Team Member', 'Finance', 'Client'],
  },
  {
    id: 'team',
    label: 'Team & Audit',
    section: 'Operations',
    icon: Users,
    roles: ['Owner', 'Admin'],
  },
  {
    id: 'sheets',
    label: 'Sheets Studio',
    section: 'Operations',
    icon: FileSpreadsheet,
    roles: ['Owner', 'Admin'],
  },
  {
    id: 'admin',
    label: 'Admin Control',
    section: 'Administration',
    icon: SlidersHorizontal,
    roles: ['Owner', 'Admin'],
  },
  {
    id: 'settings',
    label: 'Settings',
    section: 'Administration',
    icon: Settings,
    roles: ['Owner', 'Admin', 'Manager', 'Sales', 'Team Member', 'Finance', 'Client'],
  },
];

const NAV_ICON_MAP = new Map<AppTab, React.ComponentType<{ className?: string }>>(
  NAV_ITEMS.map((item) => [item.id, item.icon]),
);

const KNOWN_TABS = new Set<AppTab>(DEFAULT_MENU_ITEMS.map((m) => m.id));

const BANNER_STYLES: Record<AnnouncementTone, string> = {
  info: 'bg-blue-50 dark:bg-blue-950/50 border-blue-200 dark:border-blue-800 text-blue-900 dark:text-blue-200',
  success: 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200',
  warning: 'bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200',
};

interface AppShellProps {
  activeTab: AppTab;
  onNavigate: (tab: AppTab) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  children: React.ReactNode;
}

export const AppShell: React.FC<AppShellProps> = ({
  activeTab,
  onNavigate,
  searchQuery,
  onSearchChange,
  children,
}) => {
  const { profile, signOut } = useAuth();
  const { config, getMenuItemsForRole, getMobileTabsForRole } = useSiteConfig();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [moreSheetOpen, setMoreSheetOpen] = useState(false);
  const [photoMenuOpen, setPhotoMenuOpen] = useState(false);
  const [logoBroken, setLogoBroken] = useState(false);
  const [pendingApprovalsCount, setPendingApprovalsCount] = useState(0);
  const [pendingOrdersCount, setPendingOrdersCount] = useState(0);
  const [unreadNotifsCount, setUnreadNotifsCount] = useState(0);
  const [apkUpdate, setApkUpdate] = useState<ApkUpdateSummary | null>(() => getLastApkUpdateSummary());
  const [isOffline, setIsOffline] = useState<boolean>(() => {
    const nativeOnline = getNativeNetworkStatus();
    if (nativeOnline !== null) return !nativeOnline;
    return typeof navigator !== 'undefined' ? !navigator.onLine : false;
  });

  useEffect(() => {
    const latest = getLastApkUpdateSummary();
    if (latest) setApkUpdate(latest);
    const onUpdateState = (evt: Event) => {
      const custom = evt as CustomEvent<ApkUpdateSummary>;
      if (custom.detail) setApkUpdate(custom.detail);
    };
    window.addEventListener(APK_UPDATE_STATE_EVENT, onUpdateState);
    return () => window.removeEventListener(APK_UPDATE_STATE_EVENT, onUpdateState);
  }, []);

  useEffect(() => {
    const handleOnline = () => setIsOffline(false);
    const handleOffline = () => setIsOffline(true);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  useEffect(() => {
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMoreSheetOpen(false);
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, []);

  useEffect(() => {
    window.__iClientBack = () => {
      if (moreSheetOpen) {
        setMoreSheetOpen(false);
        return 'handled';
      }
      if (mobileMenuOpen) {
        setMobileMenuOpen(false);
        return 'handled';
      }
      if (document.querySelector('[role="dialog"], [aria-modal="true"]')) {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        return 'handled';
      }
      if (activeTab !== 'feed') {
        onNavigate('feed');
        return 'handled';
      }
      return 'pass';
    };
    return () => {
      delete window.__iClientBack;
    };
  }, [moreSheetOpen, mobileMenuOpen, activeTab, onNavigate]);

  useEffect(() => {
    setLogoBroken(false);
  }, [config.branding.logoUrl]);

  useEffect(() => {
    if (!profile?.uid) {
      setUnreadNotifsCount(0);
      return;
    }
    const q = query(
      collection(db, 'crm_notifications'),
      where('recipientUid', '==', profile.uid),
      where('read', '==', false),
      limit(50),
    );
    const unsub = onSnapshot(
      q,
      (snap) => setUnreadNotifsCount(snap.size),
      () => {},
    );
    return unsub;
  }, [profile?.uid]);

  useEffect(() => {
    if (!profile || !isOwnerOrAdminRole(profile.role)) {
      setPendingApprovalsCount(0);
      setPendingOrdersCount(0);
      return;
    }
    let cancelled = false;
    void Promise.all([
      getCollectionCount('crm_approvals', [where('status', '==', 'Pending')]),
      getCollectionCount('crm_orders', [where('status', '==', 'Pending Approval')]),
    ]).then(([approvalsCount, ordersCount]) => {
      if (!cancelled) {
        setPendingApprovalsCount(approvalsCount);
        setPendingOrdersCount(ordersCount);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [profile, activeTab]);

  const visibleItems = useMemo(() => {
    if (!profile) return [];
    return getMenuItemsForRole(profile.role)
      .filter((m) => !IS_CLIENT_APK || CLIENT_APK_ALLOWED_TABS.has(m.id))
      .map((m) => ({
        ...m,
        icon: NAV_ICON_MAP.get(m.id) ?? LayoutDashboard,
      }));
  }, [profile, getMenuItemsForRole]);

  const activeItem =
    visibleItems.find((i) => i.id === activeTab) ||
    NAV_ITEMS.find((i) => i.id === activeTab) ||
    NAV_ITEMS[0];

  const groups = Array.from(new Set(visibleItems.map((i) => i.section)));

  const mobileBottomTabs = useMemo(() => {
    if (!profile) return [];
    if (IS_CLIENT_APK) {
      return ICLIENT_BOTTOM_TAB_IDS.map((id) => {
        const match = visibleItems.find((item) => item.id === id) || NAV_ITEMS.find((item) => item.id === id);
        if (!match) return null;
        return {
          id: match.id,
          label: match.id === 'workdiary' ? 'Diary' : match.label.split(' ')[0],
          icon: match.icon,
        };
      }).filter((x): x is { id: AppTab; label: string; icon: React.ComponentType<{ className?: string }> } => x !== null);
    }
    return getMobileTabsForRole(profile.role).map((m) => ({
      id: m.id,
      label: m.label.split(' ')[0],
      icon: NAV_ICON_MAP.get(m.id) ?? LayoutDashboard,
    }));
  }, [profile, visibleItems, getMobileTabsForRole]);

  const bottomTabIdSet = useMemo(
    () => new Set<AppTab>(mobileBottomTabs.map((t) => t.id)),
    [mobileBottomTabs],
  );

  const moreSheetItems = useMemo(
    () => visibleItems.filter((item) => !bottomTabIdSet.has(item.id)),
    [visibleItems, bottomTabIdSet],
  );

  const moreSheetGroups = useMemo(
    () => Array.from(new Set(moreSheetItems.map((i) => i.section))),
    [moreSheetItems],
  );

  const isMoreTabActive = IS_CLIENT_APK && !bottomTabIdSet.has(activeTab);

  const handleBannerAction = () => {
    const target = (config.announcement.ctaTarget || '').trim();
    if (!target) return;
    if (KNOWN_TABS.has(target as AppTab)) {
      onNavigate(target as AppTab);
      return;
    }
    if (target.startsWith('https://')) {
      openSafeExternalUrl(target);
    }
  };

  const openProfileSettings = () => {
    try {
      sessionStorage.setItem('igdma_settings_tab', 'profile');
    } catch {
      // Ignore storage errors
    }
    setMoreSheetOpen(false);
    setMobileMenuOpen(false);
    onNavigate('settings');
  };

  const openHelpSupport = () => {
    setMoreSheetOpen(false);
    setMobileMenuOpen(false);
    openSafeExternalUrl('mailto:info.igdma@gmail.com?subject=iClient%20Support%20Request');
  };

  const goFeedHome = () => {
    setMoreSheetOpen(false);
    setMobileMenuOpen(false);
    onNavigate('feed');
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('iclient:go-feed-home'));
    }
  };

  const wordmark = config.branding.wordmark || 'IGDMA';
  const showLogoImg = Boolean(config.branding.logoUrl) && !logoBroken;

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Desktop Sidebar */}
      <aside
        className={`no-print hidden md:flex flex-col shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 transition-all duration-200 sticky top-0 h-screen ${
          collapsed ? 'w-[72px]' : 'w-[244px]'
        }`}
      >
        <div className="h-14 px-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          {!collapsed ? (
            <button
              type="button"
              onClick={goFeedHome}
              aria-label="Go to Feed Home"
              className="flex items-center gap-2.5 min-w-0 text-left rounded-lg hover:opacity-85 transition-opacity"
            >
              {showLogoImg ? (
                <img
                  src={config.branding.logoUrl}
                  alt={wordmark}
                  onError={() => setLogoBroken(true)}
                  className="h-8 w-auto max-w-[44px] object-contain shrink-0"
                />
              ) : (
                <span className="w-7 h-7 rounded-lg bg-accent text-white font-display font-bold text-[11px] flex items-center justify-center shrink-0">
                  {wordmark.slice(0, 2).toUpperCase()}
                </span>
              )}
              <span className="font-display font-bold text-base tracking-tight text-slate-900 dark:text-slate-100 truncate">
                {wordmark}
              </span>
            </button>
          ) : (
            showLogoImg && (
              <button
                type="button"
                onClick={goFeedHome}
                aria-label="Go to Feed Home"
                className="mx-auto flex items-center justify-center rounded-lg hover:opacity-85 transition-opacity"
                title={wordmark}
              >
                <img
                  src={config.branding.logoUrl}
                  alt={wordmark}
                  onError={() => setLogoBroken(true)}
                  className="h-7 w-auto max-w-[38px] object-contain shrink-0"
                />
              </button>
            )
          )}
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            className={`w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors ${
              collapsed ? 'mx-auto' : ''
            }`}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto py-3 px-2.5 space-y-4">
          {groups.map((section) => {
            const items = visibleItems.filter((i) => i.section === section);
            return (
              <div key={section}>
                {!collapsed && (
                  <p className="px-2.5 mb-1.5 text-[11px] font-medium text-slate-400 dark:text-slate-500">
                    {section}
                  </p>
                )}
                <div className="space-y-0.5">
                  {items.map((item) => {
                    const Icon = item.icon;
                    const isActive = activeTab === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => onNavigate(item.id)}
                        title={collapsed ? item.label : undefined}
                        className={`w-full flex items-center gap-2.5 h-9 rounded-lg text-sm transition-colors whitespace-nowrap ${
                          collapsed ? 'justify-center px-0' : 'px-2.5'
                        } ${
                          isActive
                            ? 'bg-accent-soft text-accent font-medium'
                            : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100'
                        }`}
                      >
                        <Icon className="w-4 h-4 shrink-0" />
                        {!collapsed && <span className="truncate flex-1 text-left">{item.label}</span>}
                        {!collapsed && item.id === 'notifications' && unreadNotifsCount > 0 && (
                          <span className="ml-auto px-1.5 py-0.5 rounded bg-accent/15 text-accent font-mono text-[10px] font-semibold tabular-nums">
                            {unreadNotifsCount > 49 ? '49+' : unreadNotifsCount}
                          </span>
                        )}
                        {!collapsed && item.id === 'approvals' && pendingApprovalsCount > 0 && (
                          <span className="ml-auto px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 font-mono text-[10px] font-semibold tabular-nums">
                            {pendingApprovalsCount}
                          </span>
                        )}
                        {!collapsed && item.id === 'orders' && pendingOrdersCount > 0 && (
                          <span className="ml-auto px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-700 dark:text-blue-300 font-mono text-[10px] font-semibold tabular-nums">
                            {pendingOrdersCount}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </nav>

        {!collapsed && (
          <div className="px-3 py-3 border-t border-slate-200 dark:border-slate-800 space-y-1">
            <button
              type="button"
              onClick={openProfileSettings}
              className="w-full flex items-center gap-2.5 h-9 px-2.5 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <UserCircle className="w-4 h-4 shrink-0" />
              <span>Profile Settings</span>
            </button>
            <button
              type="button"
              onClick={openHelpSupport}
              className="w-full flex items-center gap-2.5 h-9 px-2.5 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <LifeBuoy className="w-4 h-4 shrink-0" />
              <span>Help &amp; Support</span>
            </button>
            {config.branding.footerNote && (
              <p className="px-2.5 pt-1 text-[11px] text-slate-400 dark:text-slate-500 truncate">
                {config.branding.footerNote}
              </p>
            )}
            <button
              type="button"
              onClick={() => void signOut()}
              className="w-full flex items-center gap-2.5 h-9 px-2.5 rounded-lg text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
            >
              <LogOut className="w-4 h-4 shrink-0" />
              <span>Sign Out</span>
            </button>
          </div>
        )}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div
          className="no-print fixed inset-0 z-50 md:hidden bg-slate-950/50 backdrop-blur-[2px]"
          onClick={() => setMobileMenuOpen(false)}
        >
          <aside
            className="w-[272px] max-w-[82vw] h-full bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 flex flex-col safe-top safe-bottom"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="h-14 px-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={goFeedHome}
                aria-label="Go to Feed Home"
                className="flex items-center gap-2 min-w-0 text-left rounded-lg hover:opacity-85 transition-opacity"
              >
                {showLogoImg ? (
                  <img
                    src={config.branding.logoUrl}
                    alt={wordmark}
                    onError={() => setLogoBroken(true)}
                    className="h-8 w-auto max-w-[44px] object-contain shrink-0"
                  />
                ) : (
                  <span className="w-7 h-7 rounded-lg bg-accent text-white font-display font-bold text-[11px] flex items-center justify-center shrink-0">
                    {wordmark.slice(0, 2).toUpperCase()}
                  </span>
                )}
                <span className="font-display font-bold text-base text-slate-900 dark:text-slate-100 truncate">
                  {wordmark}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="min-w-[44px] min-h-[44px] -mr-2 flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Close navigation menu"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto py-3 px-3 space-y-4">
              {groups.map((section) => (
                <div key={section}>
                  <p className="px-2.5 mb-1.5 text-[11px] font-medium text-slate-400 dark:text-slate-500">
                    {section}
                  </p>
                  <div className="space-y-0.5">
                    {visibleItems
                      .filter((i) => i.section === section)
                      .map((item) => {
                        const Icon = item.icon;
                        const isActive = activeTab === item.id;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => {
                              onNavigate(item.id);
                              setMobileMenuOpen(false);
                            }}
                            className={`w-full flex items-center gap-3 min-h-[44px] px-3 rounded-lg text-sm transition-colors ${
                              isActive
                                ? 'bg-accent-soft text-accent font-medium'
                                : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                            }`}
                          >
                            <Icon className="w-4 h-4 shrink-0" />
                            <span className="flex-1 text-left">{item.label}</span>
                            {item.id === 'notifications' && unreadNotifsCount > 0 && (
                              <span className="px-1.5 py-0.5 rounded bg-accent/15 text-accent font-mono text-[10px] font-semibold tabular-nums">
                                {unreadNotifsCount > 49 ? '49+' : unreadNotifsCount}
                              </span>
                            )}
                          </button>
                        );
                      })}
                  </div>
                </div>
              ))}
            </nav>
            <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 space-y-1">
              <button
                type="button"
                onClick={openProfileSettings}
                className="w-full flex items-center gap-2.5 min-h-[44px] px-3 rounded-lg text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                <UserCircle className="w-4 h-4 shrink-0" />
                <span>Profile Settings</span>
              </button>
              <button
                type="button"
                onClick={openHelpSupport}
                className="w-full flex items-center gap-2.5 min-h-[44px] px-3 rounded-lg text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                <LifeBuoy className="w-4 h-4 shrink-0" />
                <span>Help &amp; Support</span>
              </button>
              {config.branding.footerNote && (
                <p className="px-3 pt-1 text-[11px] text-slate-400 dark:text-slate-500 truncate">
                  {config.branding.footerNote}
                </p>
              )}
              <button
                type="button"
                onClick={() => void signOut()}
                className="w-full flex items-center gap-2.5 min-h-[44px] px-3 rounded-lg text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
              >
                <LogOut className="w-4 h-4 shrink-0" />
                <span>Sign Out</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        <TopBar
          pageTitle={activeItem.label}
          sectionLabel={activeItem.section}
          searchQuery={searchQuery}
          onSearchChange={onSearchChange}
          onNavigate={onNavigate}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
        />
        <main className="flex-1 px-0 md:px-6 pt-0 pb-[60px] md:py-5 md:pb-8 min-w-0 max-w-[1440px] w-full mx-auto space-y-0 md:space-y-5">
          {isOffline && (
            <div
              role="status"
              aria-live="polite"
              className="no-print mx-3 mt-2 md:mx-0 md:mt-0 rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/50 px-4 py-2.5 flex items-center gap-2.5 text-xs text-amber-900 dark:text-amber-200"
            >
              <WifiOff className="w-4 h-4 shrink-0" />
              <p className="leading-snug">
                You are offline. Showing cached data until your connection returns.
              </p>
            </div>
          )}
          {config.announcement.enabled && config.announcement.message.trim() && (
            <div
              className={`no-print mx-3 mt-2 md:mx-0 md:mt-0 rounded-xl border px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs ${
                BANNER_STYLES[config.announcement.tone]
              }`}
            >
              <div className="flex items-start sm:items-center gap-2 min-w-0">
                <Megaphone className="w-4 h-4 shrink-0 mt-0.5 sm:mt-0" />
                <p className="leading-relaxed">{config.announcement.message}</p>
              </div>
              {config.announcement.ctaLabel.trim() && (
                <button
                  type="button"
                  onClick={handleBannerAction}
                  className="font-semibold underline underline-offset-2 shrink-0 text-left sm:text-right hover:opacity-80"
                >
                  {config.announcement.ctaLabel}
                </button>
              )}
            </div>
          )}
          <div className={activeTab === 'feed' ? '' : 'px-3.5 py-3 md:p-0'}>
            {children}
          </div>
        </main>
      </div>

      {/* Mobile Bottom Navigation Bar */}
      {IS_CLIENT_APK ? (
        <>
          <nav
            aria-label="iClient bottom navigation"
            className="no-print md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 safe-bottom"
          >
            <div className="grid grid-cols-5 h-[60px]">
              {mobileBottomTabs.map((t) => {
                const Icon = t.icon;
                const isActive = activeTab === t.id && !moreSheetOpen;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      setMoreSheetOpen(false);
                      onNavigate(t.id);
                    }}
                    className={`min-h-[48px] flex flex-col items-center justify-center gap-0.5 transition-colors ${
                      isActive
                        ? 'text-slate-900 dark:text-sky-400 font-semibold'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                    }`}
                  >
                    <span
                      className={`px-3 py-0.5 rounded-full transition-colors ${
                        isActive ? 'bg-blue-50 dark:bg-sky-950/60 text-blue-600 dark:text-sky-400' : ''
                      }`}
                    >
                      <Icon className="w-[20px] h-[20px]" />
                    </span>
                    <span className="text-[11px] leading-tight whitespace-nowrap truncate max-w-[68px]">
                      {t.label}
                    </span>
                  </button>
                );
              })}

              <button
                type="button"
                onClick={() => setMoreSheetOpen((prev) => !prev)}
                aria-expanded={moreSheetOpen}
                className={`relative min-h-[48px] flex flex-col items-center justify-center gap-0.5 transition-colors ${
                  moreSheetOpen || isMoreTabActive
                    ? 'text-slate-900 dark:text-sky-400 font-semibold'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                <span
                  className={`relative px-3 py-0.5 rounded-full transition-colors ${
                    moreSheetOpen || isMoreTabActive
                      ? 'bg-blue-50 dark:bg-sky-950/60 text-blue-600 dark:text-sky-400'
                      : ''
                  }`}
                >
                  <LayoutGrid className="w-[20px] h-[20px]" />
                  {(unreadNotifsCount > 0 || apkUpdate?.hasUpdate) && (
                    <span className="absolute -top-1 right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-blue-600 text-white font-mono text-[9px] font-semibold tabular-nums flex items-center justify-center">
                      {unreadNotifsCount > 0
                        ? unreadNotifsCount > 9
                          ? '9+'
                          : unreadNotifsCount
                        : '↑'}
                    </span>
                  )}
                </span>
                <span className="text-[11px] leading-tight whitespace-nowrap">
                  More
                </span>
              </button>
            </div>
          </nav>

          {/* Expanded Slide-Up More Action Sheet */}
          {moreSheetOpen && (
            <div
              role="dialog"
              aria-modal="true"
              aria-label="More workspace modules"
              className="no-print md:hidden fixed inset-0 z-50 flex items-end bg-slate-950/50 backdrop-blur-[2px]"
              onClick={() => setMoreSheetOpen(false)}
            >
              <div
                className="w-full max-h-[92dvh] bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 rounded-t-3xl shadow-2xl flex flex-col safe-bottom"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="pt-3 pb-3 px-5 border-b border-slate-100 dark:border-slate-800 shrink-0">
                  <div className="w-10 h-1.5 bg-slate-300 dark:bg-slate-700 rounded-full mx-auto mb-3" />
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() => {
                          setMoreSheetOpen(false);
                          setPhotoMenuOpen(true);
                        }}
                        aria-label="See, upload, or edit profile picture"
                        className="relative shrink-0 rounded-full"
                      >
                        {profile?.photoURL ? (
                          <img
                            src={profile.photoURL}
                            alt={profile.displayName || 'Profile'}
                            referrerPolicy="no-referrer"
                            className="w-12 h-12 rounded-full object-cover border-2 border-slate-200 dark:border-slate-700"
                          />
                        ) : (
                          <div className="w-12 h-12 rounded-full bg-slate-900 dark:bg-blue-600 text-white text-base font-semibold flex items-center justify-center">
                            {(profile?.displayName || 'C').slice(0, 1).toUpperCase()}
                          </div>
                        )}
                        <span className="absolute -bottom-0.5 -right-0.5 w-5 h-5 rounded-full bg-blue-600 text-white border-2 border-white dark:border-slate-900 flex items-center justify-center">
                          <Camera className="w-3 h-3" />
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={openProfileSettings}
                        className="min-w-0 flex-1 text-left rounded-xl py-1 px-1 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors"
                      >
                        <p className="font-display text-base font-bold text-slate-900 dark:text-slate-100 truncate">
                          {profile?.displayName || 'Client Portal'}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          {profile?.companyName || profile?.email}
                        </p>
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => setMoreSheetOpen(false)}
                      aria-label="Close menu sheet"
                      className="min-w-[44px] min-h-[44px] -mr-2 rounded-xl flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <X className="w-5 h-5" />
                    </button>
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
                  {moreSheetGroups.map((section) => {
                    const items = moreSheetItems.filter((i) => i.section === section);
                    return (
                      <div key={section} className="space-y-2.5">
                        <p className="px-1 text-xs font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                          {section}
                        </p>
                        <div className="grid grid-cols-2 gap-2.5">
                          {items.map((item) => {
                            const Icon = item.icon;
                            const isActive = activeTab === item.id;
                            return (
                              <button
                                key={item.id}
                                type="button"
                                onClick={() => {
                                  setMoreSheetOpen(false);
                                  onNavigate(item.id);
                                }}
                                className={`min-h-[56px] px-4 py-3 rounded-2xl border text-left flex items-center gap-3 transition-colors ${
                                  isActive
                                    ? 'bg-slate-900 dark:bg-sky-950/60 border-slate-900 dark:border-sky-700 text-white dark:text-sky-200'
                                    : 'bg-slate-50/80 dark:bg-slate-800/50 border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                                }`}
                              >
                                <Icon className="w-5 h-5 shrink-0" />
                                <span className="text-[13px] font-semibold truncate flex-1">{item.label}</span>
                                {item.id === 'notifications' && unreadNotifsCount > 0 && (
                                  <span className="px-1.5 py-0.5 rounded-full bg-blue-600 text-white font-mono text-[10px] font-semibold tabular-nums">
                                    {unreadNotifsCount > 49 ? '49+' : unreadNotifsCount}
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="px-5 py-4 border-t border-slate-100 dark:border-slate-800 shrink-0 space-y-3">
                  <button
                    type="button"
                    onClick={() => {
                      setMoreSheetOpen(false);
                      requestOpenApkUpdateModal(true, true);
                    }}
                    className={`w-full min-h-[60px] px-4 py-3 rounded-2xl border text-left flex items-center justify-between gap-3 transition-colors ${
                      apkUpdate?.hasUpdate
                        ? 'border-blue-300 dark:border-blue-800 bg-blue-50/80 dark:bg-blue-950/40 text-slate-900 dark:text-slate-100 hover:bg-blue-100/70 dark:hover:bg-blue-950/60'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/50 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                          apkUpdate?.hasUpdate
                            ? 'bg-blue-600 text-white'
                            : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {apkUpdate?.hasUpdate ? (
                          <ArrowUpCircle className="w-5 h-5" />
                        ) : (
                          <RefreshCw className="w-5 h-5" />
                        )}
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold truncate">
                          {apkUpdate?.hasUpdate && apkUpdate.bestUpdate
                            ? `App Update Ready · v${apkUpdate.bestUpdate.version}`
                            : 'App Updates'}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 truncate tabular-nums">
                          {apkUpdate?.hasUpdate && apkUpdate.bestUpdate
                            ? `${apkUpdate.bestUpdate.source === 'github' ? 'GitHub Release' : 'Firebase'} · Tap to update`
                            : `v${apkUpdate?.installedVersion || getNativeAppVersion()?.versionName || CURRENT_APK_VERSION} · Check GitHub & Firebase`}
                        </p>
                      </div>
                    </div>
                    <span
                      className={`shrink-0 text-xs font-semibold whitespace-nowrap ${
                        apkUpdate?.hasUpdate
                          ? 'text-blue-600 dark:text-blue-400'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {apkUpdate?.hasUpdate ? 'Update' : 'Check'}
                    </span>
                  </button>

                  <div className="grid grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={openProfileSettings}
                      className="min-h-[48px] px-4 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-slate-800 dark:text-slate-200 text-sm font-semibold flex items-center justify-center gap-2 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                    >
                      <UserCircle className="w-4 h-4 shrink-0" />
                      <span>Profile</span>
                    </button>
                    <button
                      type="button"
                      onClick={openHelpSupport}
                      className="min-h-[48px] px-4 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-slate-800 dark:text-slate-200 text-sm font-semibold flex items-center justify-center gap-2 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                    >
                      <LifeBuoy className="w-4 h-4 shrink-0" />
                      <span>Help</span>
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setMoreSheetOpen(false);
                      void signOut();
                    }}
                    className="w-full min-h-[48px] px-4 rounded-2xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/70 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 text-sm font-semibold flex items-center justify-center gap-2 hover:bg-rose-100 dark:hover:bg-rose-950/50 transition-colors"
                  >
                    <LogOut className="w-4 h-4 shrink-0" />
                    <span>Sign Out of iClient</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </>
      ) : (
        mobileBottomTabs.length > 0 && (
          <nav
            aria-label="Primary mobile navigation"
            className="no-print md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 safe-bottom"
          >
            <div
              className="grid h-14"
              style={{ gridTemplateColumns: `repeat(${mobileBottomTabs.length}, minmax(0, 1fr))` }}
            >
              {mobileBottomTabs.map((t) => {
                const Icon = t.icon;
                const isActive = activeTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => onNavigate(t.id)}
                    className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 transition-colors ${
                      isActive ? 'text-accent' : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    <Icon className="w-5 h-5" />
                    <span className="text-[10px] font-medium whitespace-nowrap truncate max-w-[68px]">
                      {t.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </nav>
        )
      )}
      <ProfilePhotoActionModal
        open={photoMenuOpen}
        onClose={() => setPhotoMenuOpen(false)}
        onEditProfile={openProfileSettings}
      />
    </div>
  );
};

