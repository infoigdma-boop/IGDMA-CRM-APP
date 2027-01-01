import React, { useEffect, useState } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { SiteConfigProvider, useSiteConfig } from './context/SiteConfigContext';
import { ToastProvider } from './components/ui/Toast';
import {
  APK_PREVIEW_EVENT,
  CLIENT_APK_ALLOWED_TABS,
  ICLIENT_APP_NAME,
  useIsClientApk,
} from './config/appMode';
import {
  buildIClientAuthDeepLink,
  consumePendingNavTab,
  isAndroidNativeShell,
  openSafeExternalUrl,
} from './utils/androidBridge';
import { DEFAULT_LOGO_URL } from './types/crm';
import { ArrowRight, Mail, Smartphone } from 'lucide-react';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { BrandLogoSplash } from './components/ui/BrandLogoSplash';
import { ClientUpdateBanner } from './components/ui/ClientUpdateBanner';
import { CURRENT_APK_VERSION } from './services/apkUpdateService';
import { AppShell, NAV_ITEMS } from './components/layout/AppShell';
import { MobileApkPreviewModal } from './components/layout/MobileApkPreviewModal';
import { GuestFeedShell } from './components/auth/GuestFeedShell';
import { VerifyEmailPage } from './pages/VerifyEmailPage';
import { FeedPage, type FeedPrimaryTab } from './pages/FeedPage';
import { DashboardPage } from './pages/DashboardPage';
import { LeadsPage } from './pages/LeadsPage';
import { AuditsPage } from './pages/AuditsPage';
import { ProposalsPage } from './pages/ProposalsPage';
import { DealsPage, type DealsTab } from './pages/DealsPage';
import { ClientsPage } from './pages/ClientsPage';
import { ServicesPage, type ServicesView } from './pages/ServicesPage';
import { OrdersPage } from './pages/OrdersPage';
import { ProjectsPage } from './pages/ProjectsPage';
import { TasksPage } from './pages/TasksPage';
import { WorkReportsPage } from './pages/WorkReportsPage';
import { WorkDiaryPage } from './pages/WorkDiaryPage';
import { FinancePage, type FinanceTab } from './pages/FinancePage';
import { TimeLogsPage } from './pages/TimeLogsPage';
import { FilesPage } from './pages/FilesPage';
import { ApprovalsPage } from './pages/ApprovalsPage';
import { TeamPage, type TeamTab } from './pages/TeamPage';
import { IChatPage } from './pages/IChatPage';
import { NotificationsPage, type NotificationsTab } from './pages/NotificationsPage';
import { SheetsStudioPage } from './pages/SheetsStudioPage';
import { SettingsPage, type SettingsTab } from './pages/SettingsPage';
import { AdminControlPage } from './pages/AdminControlPage';
import { ClientAiPage } from './pages/ClientAiPage';
import { buildHashUrl, getSubPageMeta } from './config/navigation';
import {
  getCurrentRouteParts,
  getHashQueryParam,
  getHashQueryParams,
  navigateToRealUrl,
  updateHashQuery,
} from './utils/urlQuery';
import type { AdminCmsTab, AppTab } from './types/crm';

const VALID_TABS = new Set<AppTab>(NAV_ITEMS.map((i) => i.id));

function parseHashRoute(): { tab: AppTab; subPage?: string } {
  if (typeof window === 'undefined') return { tab: 'feed' };
  const { pathPart } = getCurrentRouteParts();
  const cleaned = pathPart.replace(/^\/+|\/+$/g, '').trim().toLowerCase();
  if (!cleaned) return { tab: 'feed' };
  const [rawTab, rawSub] = cleaned.split('/');
  const tab = VALID_TABS.has(rawTab as AppTab) ? (rawTab as AppTab) : 'feed';
  const subPage = rawSub && getSubPageMeta(tab, rawSub) ? rawSub : undefined;
  return { tab, subPage };
}

const EmailLinkHandoffScreen: React.FC<{
  linkUrl: string;
  onContinueInBrowser: () => Promise<void>;
  onCancel: () => void;
}> = ({ linkUrl, onContinueInBrowser, onCancel }) => {
  const deepLinkUrl = buildIClientAuthDeepLink(linkUrl);

  useEffect(() => {
    const isAndroidBrowser = /android/i.test(navigator.userAgent || '');
    if (!isAndroidBrowser) return;
    const timer = window.setTimeout(() => {
      window.location.href = deepLinkUrl;
    }, 300);
    return () => window.clearTimeout(timer);
  }, [deepLinkUrl]);

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-5 safe-top safe-bottom">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-3xl p-6 text-center shadow-sm space-y-5">
        <div className="w-16 h-16 rounded-2xl bg-white border border-slate-200 p-2.5 mx-auto flex items-center justify-center shadow-2xs">
          <img src={DEFAULT_LOGO_URL} alt="iClient" className="w-full h-full object-contain" />
        </div>
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-600 uppercase tracking-wider">
            <Smartphone className="w-3.5 h-3.5" />
            <span>Magic Sign-In Link Ready</span>
          </div>
          <h2 className="font-display text-xl font-bold text-slate-900">
            Open in iClient App
          </h2>
          <p className="text-sm text-slate-500 leading-relaxed">
            Tap below to launch your <strong>iClient</strong> Android app and sign in automatically without a password.
          </p>
        </div>
        <div className="space-y-2.5 pt-1">
          <a
            href={deepLinkUrl}
            className="w-full min-h-[48px] px-5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors"
          >
            <span>Open iClient App &amp; Sign In</span>
            <ArrowRight className="w-4 h-4" />
          </a>
          <button
            type="button"
            onClick={() => void onContinueInBrowser()}
            className="w-full min-h-[44px] px-4 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition-colors"
          >
            Continue in this browser instead
          </button>
          <button
            type="button"
            onClick={onCancel}
            className="w-full min-h-[40px] text-xs font-medium text-slate-500 hover:text-slate-800"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
};

const ConfirmMagicLinkEmailScreen: React.FC<{
  linkUrl: string;
  submitting: boolean;
  error: string | null;
  onConfirm: (email: string) => Promise<void>;
  onCancel: () => void;
}> = ({ submitting, error, onConfirm, onCancel }) => {
  const [confirmEmail, setConfirmEmail] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!confirmEmail.trim()) return;
    void onConfirm(confirmEmail.trim());
  };

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-5 safe-top safe-bottom">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md bg-white border border-slate-200 rounded-3xl p-6 shadow-sm space-y-5"
      >
        <div className="w-14 h-14 rounded-2xl bg-white border border-slate-200 p-2 mx-auto flex items-center justify-center shadow-2xs">
          <img src={DEFAULT_LOGO_URL} alt="iClient" className="w-full h-full object-contain" />
        </div>
        <div className="text-center space-y-1.5">
          <h2 className="font-display text-xl font-bold text-slate-900">
            Confirm your email address
          </h2>
          <p className="text-sm text-slate-500 leading-relaxed">
            For security, re-enter the email address that received this sign-in link to finish logging in.
          </p>
        </div>
        {error && (
          <div className="p-3 rounded-xl border border-rose-200 bg-rose-50 text-xs text-rose-700 leading-relaxed">
            {error}
          </div>
        )}
        <div>
          <label htmlFor="confirm-magic-email" className="block text-xs font-semibold text-slate-700 mb-1.5">
            Client Email
          </label>
          <div className="relative">
            <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              id="confirm-magic-email"
              type="email"
              required
              autoFocus
              autoComplete="email"
              value={confirmEmail}
              onChange={(e) => setConfirmEmail(e.target.value)}
              placeholder="client@company.com"
              className="w-full h-12 pl-10 pr-4 text-sm rounded-xl border border-slate-300 bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
            />
          </div>
        </div>
        <div className="space-y-2">
          <button
            type="submit"
            disabled={submitting}
            className="w-full min-h-[48px] px-5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
          >
            <span>{submitting ? 'Signing in...' : 'Complete Sign In'}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onCancel}
            className="w-full min-h-[40px] text-xs font-medium text-slate-500 hover:text-slate-800"
          >
            Back to Sign In
          </button>
        </div>
      </form>
    </div>
  );
};

const WorkspaceRouter: React.FC = () => {
  const {
    firebaseUser,
    profile,
    loading,
    needsVerification,
    profileError,
    error,
    pendingEmailLinkUrl,
    emailLinkHandoffUrl,
    emailLinkSubmitting,
    completeMagicSignInLink,
    continueMagicLinkInBrowser,
    clearPendingEmailLink,
    retryLoadProfile,
    signOut,
  } = useAuth();
  const { isTabAllowed } = useSiteConfig();
  const [activeTab, setActiveTab] = useState<AppTab>(() => parseHashRoute().tab);
  const [subPages, setSubPages] = useState<Partial<Record<AppTab, string>>>(() => {
    const initial = parseHashRoute();
    return initial.subPage ? { [initial.tab]: initial.subPage } : {};
  });
  const [searchQuery, setSearchQuery] = useState(() => getHashQueryParam('q') || '');
  const [pendingProjectId, setPendingProjectId] = useState<string | null>(null);
  const [pendingClientId, setPendingClientId] = useState<string | null>(null);
  const [pendingUserUid, setPendingUserUid] = useState<string | null>(null);
  const [pendingChatRoomId, setPendingChatRoomId] = useState<string | null>(null);
  const [introSplashDone, setIntroSplashDone] = useState(false);

  const { isClientApk, isStrictApk, isPreviewApk, isApkEmbed, isApkGuest } = useIsClientApk();
  const [apkPreviewState, setApkPreviewState] = useState<{
    open: boolean;
    tab?: AppTab;
    guest?: boolean;
    auth?: 'signin' | 'signup' | null;
  }>(() => ({
    open:
      !isStrictApk &&
      !isApkEmbed &&
      isPreviewApk &&
      typeof window !== 'undefined' &&
      window.innerWidth >= 768,
  }));

  useEffect(() => {
    if (isStrictApk || isApkEmbed) return;
    const onOpenPreview = (evt: Event) => {
      const custom = evt as CustomEvent<{
        tab?: AppTab;
        guest?: boolean;
        auth?: 'signin' | 'signup';
      }>;
      setApkPreviewState({
        open: true,
        tab: custom.detail?.tab,
        guest: custom.detail?.guest,
        auth: custom.detail?.auth ?? null,
      });
    };
    window.addEventListener(APK_PREVIEW_EVENT, onOpenPreview);
    return () => window.removeEventListener(APK_PREVIEW_EVENT, onOpenPreview);
  }, [isStrictApk, isApkEmbed]);

  useEffect(() => {
    if (!isStrictApk && !isApkEmbed && isPreviewApk && typeof window !== 'undefined' && window.innerWidth >= 768) {
      setApkPreviewState((prev) => (prev.open ? prev : { open: true }));
    }
  }, [isStrictApk, isApkEmbed, isPreviewApk]);

  const closeApkPreview = () => {
    setApkPreviewState({ open: false });
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      if (url.searchParams.has('apk')) {
        url.searchParams.delete('apk');
        window.history.replaceState({}, document.title, url.pathname + url.search + url.hash);
        window.dispatchEvent(new CustomEvent('iclient:querychange'));
      }
      updateHashQuery({ apk: null });
    }
  };

  useEffect(() => {
    if (!isClientApk) return;
    const prevTitle = document.title;
    document.title = `${ICLIENT_APP_NAME} — Client Portal`;
    return () => {
      document.title = prevTitle;
    };
  }, [isClientApk]);

  // Upgrade any legacy hash URL (e.g. /#/feed?post=123) to a real clean URL once on load
  useEffect(() => {
    if (typeof window === 'undefined' || window.location.protocol === 'file:') return;
    if (window.location.hash.startsWith('#/')) {
      const { pathPart, queryPart } = getCurrentRouteParts();
      const cleanPath = pathPart.replace(/^\/+/, '') || 'feed';
      const merged = new URLSearchParams(window.location.search || '');
      if (queryPart) {
        new URLSearchParams(queryPart).forEach((v, k) => {
          if (!merged.has(k)) merged.set(k, v);
        });
      }
      const qs = merged.toString();
      window.history.replaceState(null, '', `/${cleanPath}${qs ? `?${qs}` : ''}`);
      window.dispatchEvent(new CustomEvent('iclient:querychange'));
    }
  }, []);

  useEffect(() => {
    const syncRoute = () => {
      const parsed = parseHashRoute();
      setActiveTab(parsed.tab);
      setSubPages((prev) => ({
        ...prev,
        [parsed.tab]: parsed.subPage,
      }));
      const urlQ = getHashQueryParam('q') || '';
      setSearchQuery((prev) => (prev === urlQ ? prev : urlQ));
    };
    window.addEventListener('popstate', syncRoute);
    window.addEventListener('hashchange', syncRoute);
    return () => {
      window.removeEventListener('popstate', syncRoute);
      window.removeEventListener('hashchange', syncRoute);
    };
  }, []);

  useEffect(() => {
    if (!profile) return;
    try {
      const pendingSvcId = sessionStorage.getItem('igdma_pending_service_id');
      if (pendingSvcId) {
        setActiveTab('services');
        navigateToRealUrl('/services', { replace: true });
        return;
      }
      const { pathPart } = getCurrentRouteParts();
      const cleanedPath = pathPart.replace(/^\/+|\/+$/g, '');
      if (!cleanedPath) {
        setActiveTab('feed');
        const qs = typeof window !== 'undefined' ? window.location.search || '' : '';
        navigateToRealUrl(`/feed${qs}`, { replace: true });
      }
    } catch {
      // ignore storage errors
    }
  }, [profile]);

  useEffect(() => {
    if (!profile || !isAndroidNativeShell()) return;

    const applyNavTab = (rawTab: string) => {
      const cleaned = rawTab.trim();
      const qIdx = cleaned.indexOf('?');
      const pathPart = (qIdx >= 0 ? cleaned.slice(0, qIdx) : cleaned).toLowerCase();
      const queryPart = qIdx >= 0 ? cleaned.slice(qIdx + 1) : '';
      const [tabPart, subPart] = pathPart.split('/');
      const candidate = tabPart as AppTab;
      if (!VALID_TABS.has(candidate)) return;
      if (isClientApk && !CLIENT_APK_ALLOWED_TABS.has(candidate)) return;
      const validSub = subPart && getSubPageMeta(candidate, subPart) ? subPart : undefined;
      const parsedQuery: Record<string, string> = {};
      if (queryPart) {
        new URLSearchParams(queryPart).forEach((val, key) => {
          if (/^[a-zA-Z0-9_-]{1,32}$/.test(key) && val.length <= 160) {
            parsedQuery[key] = val;
          }
        });
      }
      setActiveTab(candidate);
      setSubPages((prev) => ({ ...prev, [candidate]: validSub }));
      setSearchQuery(parsedQuery.q || '');
      const targetUrl = buildHashUrl(
        candidate,
        validSub,
        Object.keys(parsedQuery).length > 0 ? parsedQuery : undefined,
      );
      navigateToRealUrl(targetUrl, { replace: false });
    };

    const queued = consumePendingNavTab();
    if (queued) applyNavTab(queued);

    window.__iClientNavigateCallback = (tab: string) => {
      applyNavTab(tab);
      return 'consumed';
    };
    return () => {
      window.__iClientNavigateCallback = undefined;
    };
  }, [profile, isClientApk]);

  const handleSearchChange = (q: string) => {
    setSearchQuery(q);
    updateHashQuery({ q: q.trim() || null });
  };

  const handleNavigate = (
    tab: AppTab,
    subPage?: string,
    queryParams?: Record<string, string | null | undefined>,
  ) => {
    const cleanSub = subPage && getSubPageMeta(tab, subPage) ? subPage : undefined;
    setActiveTab(tab);
    setSubPages((prev) => ({ ...prev, [tab]: cleanSub }));
    const nextSearch = queryParams?.q ? String(queryParams.q) : '';
    setSearchQuery(nextSearch);
    const targetUrl = buildHashUrl(tab, cleanSub, queryParams);
    navigateToRealUrl(targetUrl, { replace: false });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const syncSubPageUrl = (tab: AppTab, subPage: string, preserveQuery = false) => {
    const cleanSub = getSubPageMeta(tab, subPage) ? subPage : undefined;
    setSubPages((prev) => ({ ...prev, [tab]: cleanSub }));
    let queryObj: Record<string, string> | undefined;
    if (preserveQuery) {
      const existing = getHashQueryParams();
      queryObj = {};
      existing.forEach((val, key) => {
        queryObj![key] = val;
      });
    }
    const targetUrl = buildHashUrl(tab, cleanSub, queryObj);
    navigateToRealUrl(targetUrl, { replace: true });
  };

  const renderRouteContent = () => {
  if (loading) {
    if (!introSplashDone) {
      return <div className="min-h-screen bg-[#04070e]" />;
    }
    return <BrandLogoSplash persistent statusText="Loading Client Portal..." />;
  }

  if (emailLinkHandoffUrl && !firebaseUser) {
    return (
      <EmailLinkHandoffScreen
        linkUrl={emailLinkHandoffUrl}
        onContinueInBrowser={continueMagicLinkInBrowser}
        onCancel={clearPendingEmailLink}
      />
    );
  }

  if (pendingEmailLinkUrl && !firebaseUser) {
    return (
      <ConfirmMagicLinkEmailScreen
        linkUrl={pendingEmailLinkUrl}
        submitting={emailLinkSubmitting}
        error={error}
        onConfirm={async (addr) => {
          try {
            await completeMagicSignInLink(pendingEmailLinkUrl, addr);
          } catch {
            // Error displayed by screen
          }
        }}
        onCancel={clearPendingEmailLink}
      />
    );
  }

  if (emailLinkSubmitting) {
    if (!introSplashDone) {
      return <div className="min-h-screen bg-[#04070e]" />;
    }
    return <BrandLogoSplash persistent statusText="Signing you in from your email link..." />;
  }

  if (!firebaseUser || isApkGuest) {
    return <GuestFeedShell />;
  }

  if (needsVerification) {
    return <VerifyEmailPage />;
  }

  if (!profile) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-6">
        <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 text-center shadow-sm">
          <img
            src={DEFAULT_LOGO_URL}
            alt="IGDMA"
            className="h-11 w-auto max-w-[66px] object-contain mx-auto mb-3"
          />
          <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
            Could not open your workspace
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-2 leading-relaxed">
            You are signed in as{' '}
            <span className="font-medium text-slate-900 dark:text-slate-100">
              {firebaseUser.email || firebaseUser.uid}
            </span>
            , but loading your profile failed.
          </p>
          {profileError && (
            <div className="mt-4 p-3 rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-700 dark:text-rose-300 text-left break-words">
              {profileError}
            </div>
          )}
          <div className="mt-5 flex flex-col sm:flex-row items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={() => void retryLoadProfile()}
              className="w-full sm:w-auto px-4 h-10 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium transition-colors"
            >
              Retry Loading Dashboard
            </button>
            <button
              type="button"
              onClick={() => void signOut()}
              className="w-full sm:w-auto px-4 h-10 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (isStrictApk && profile.role !== 'Client') {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-6 safe-top safe-bottom">
        <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 text-center shadow-sm space-y-5">
          <div className="w-14 h-14 rounded-2xl bg-white border border-slate-200 p-2 mx-auto flex items-center justify-center shadow-2xs">
            <img
              src={DEFAULT_LOGO_URL}
              alt="iClient"
              className="w-full h-full object-contain"
            />
          </div>
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
              iClient is for Client Accounts
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-2 leading-relaxed">
              You are signed in as{' '}
              <span className="font-medium text-slate-900 dark:text-slate-100">
                {profile.email}
              </span>{' '}
              ({profile.role}). This Android app is restricted strictly to <strong>Client</strong> accounts.
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-2 leading-relaxed">
              Agency staff and admins should sign in via the web CRM or <strong>iTracker</strong> on desktop.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => openSafeExternalUrl('https://igdma-agency-crm.ai.studio/')}
              className="flex-1 min-h-[44px] px-4 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center justify-center"
            >
              Open Web CRM
            </button>
            <button
              type="button"
              onClick={() => void signOut()}
              className="flex-1 min-h-[44px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  const guardByCms = (tab: AppTab, node: React.ReactNode) => {
    if ((isClientApk && !CLIENT_APK_ALLOWED_TABS.has(tab)) || !isTabAllowed(tab, profile.role)) {
      return (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center max-w-md mx-auto mt-10">
          <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Access restricted
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5">
            Your workspace administrator has restricted this module for the {profile.role} role.
          </p>
          <button
            type="button"
            onClick={() => handleNavigate('dashboard')}
            className="mt-4 px-4 h-9 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-medium"
          >
            Back to Dashboard
          </button>
        </div>
      );
    }
    return node;
  };

  const renderPage = () => {
    switch (activeTab) {
      case 'feed':
        return (
          <FeedPage
            onNavigate={handleNavigate}
            initialTab={(subPages.feed as FeedPrimaryTab | undefined) || 'all'}
            onTabChange={(next) => syncSubPageUrl('feed', next)}
          />
        );
      case 'client_ai':
        return guardByCms('client_ai', <ClientAiPage />);
      case 'dashboard':
        return (
          <DashboardPage
            onNavigate={handleNavigate}
            onOpenClient={(clientId) => {
              setPendingClientId(clientId);
              handleNavigate('clients');
            }}
            onOpenUser={(uid) => {
              setPendingUserUid(uid);
              handleNavigate('team', 'roles');
            }}
            onOpenChatRoom={(roomId) => {
              setPendingChatRoomId(roomId);
              handleNavigate('ichat');
            }}
            onOpenProjectTasks={(projectId) => {
              setPendingProjectId(projectId);
              handleNavigate('tasks');
            }}
          />
        );
      case 'leads':
        return guardByCms(
          'leads',
          <LeadsPage
            searchQuery={searchQuery}
            initialSubPage={(subPages.leads as 'all' | 'pipeline' | 'people' | 'companies' | undefined) || 'all'}
            onSubPageChange={(next) => syncSubPageUrl('leads', next)}
            onNavigate={handleNavigate}
          />,
        );
      case 'audits':
        return guardByCms('audits', <AuditsPage onNavigate={handleNavigate} />);
      case 'proposals':
        return guardByCms('proposals', <ProposalsPage onNavigate={handleNavigate} />);
      case 'deals':
        return guardByCms(
          'deals',
          <DealsPage
            searchQuery={searchQuery}
            initialTab={(subPages.deals as DealsTab | undefined) || 'deals'}
            onTabChange={(next) => syncSubPageUrl('deals', next)}
          />,
        );
      case 'services':
        return guardByCms(
          'services',
          <ServicesPage
            searchQuery={searchQuery}
            initialView={(subPages.services as ServicesView | undefined) || 'marketplace'}
            onViewChange={(next) => syncSubPageUrl('services', next)}
            onNavigateToProjects={() => handleNavigate('projects')}
            onNavigateToOrders={() => handleNavigate('orders')}
            onNavigateToFinance={() => handleNavigate('finance')}
            onOpenChatRoom={(roomId) => {
              setPendingChatRoomId(roomId);
              handleNavigate('ichat');
            }}
          />,
        );
      case 'orders':
        return guardByCms(
          'orders',
          <OrdersPage
            searchQuery={searchQuery}
            onNavigate={handleNavigate}
            onOpenClient={(clientId) => {
              setPendingClientId(clientId);
              handleNavigate('clients', 'all', { client: clientId });
            }}
          />,
        );
      case 'clients':
        return guardByCms(
          'clients',
          <ClientsPage
            searchQuery={searchQuery}
            initialSubPage={(subPages.clients as 'all' | 'people' | 'companies' | undefined) || 'all'}
            onSubPageChange={(next) => syncSubPageUrl('clients', next)}
            initialClientId={pendingClientId || getHashQueryParam('client')}
            onConsumeInitialClient={() => setPendingClientId(null)}
            onOpenUser={(uid) => {
              setPendingUserUid(uid);
              handleNavigate('team', 'roles');
            }}
            onNavigate={handleNavigate}
          />,
        );
      case 'projects':
        return guardByCms(
          'projects',
          <ProjectsPage
            searchQuery={searchQuery}
            onNavigate={handleNavigate}
            onAddTaskForProject={(projectId) => {
              setPendingProjectId(projectId);
              handleNavigate('tasks');
            }}
          />,
        );
      case 'tasks':
        return guardByCms(
          'tasks',
          <TasksPage
            searchQuery={searchQuery}
            initialProjectId={pendingProjectId}
            onConsumeInitialProject={() => setPendingProjectId(null)}
          />,
        );
      case 'reports':
        return guardByCms('reports', <WorkReportsPage searchQuery={searchQuery} />);
      case 'workdiary':
        return guardByCms('workdiary', <WorkDiaryPage onNavigate={handleNavigate} />);
      case 'timelogs':
        return guardByCms('timelogs', <TimeLogsPage />);
      case 'files':
        return guardByCms('files', <FilesPage />);
      case 'finance':
        return guardByCms(
          'finance',
          <FinancePage
            initialTab={(subPages.finance as FinanceTab | undefined) || 'invoices'}
            onTabChange={(next) => syncSubPageUrl('finance', next)}
          />,
        );
      case 'approvals':
        return guardByCms('approvals', <ApprovalsPage searchQuery={searchQuery} />);
      case 'ichat':
        return guardByCms(
          'ichat',
          <IChatPage
            initialRoomId={pendingChatRoomId}
            onConsumeInitialRoom={() => setPendingChatRoomId(null)}
          />,
        );
      case 'notifications':
        return guardByCms(
          'notifications',
          <NotificationsPage
            searchQuery={searchQuery}
            initialTab={(subPages.notifications as NotificationsTab | undefined) || 'inbox'}
            onTabChange={(next) => syncSubPageUrl('notifications', next)}
            onNavigate={handleNavigate}
          />,
        );
      case 'team':
        return guardByCms(
          'team',
          <TeamPage
            searchQuery={searchQuery}
            initialTab={subPages.team as TeamTab | undefined}
            onTabChange={(next) => syncSubPageUrl('team', next)}
            initialUserUid={pendingUserUid}
            onConsumeInitialUser={() => setPendingUserUid(null)}
            onOpenClient={(clientId) => {
              setPendingClientId(clientId);
              handleNavigate('clients');
            }}
          />,
        );
      case 'sheets':
        return guardByCms('sheets', <SheetsStudioPage />);
      case 'admin':
        return guardByCms(
          'admin',
          <AdminControlPage
            initialSection={(subPages.admin as AdminCmsTab | undefined) || 'branding'}
            onSectionChange={(next) => syncSubPageUrl('admin', next)}
            onNavigate={handleNavigate}
          />,
        );
      case 'settings':
        return guardByCms(
          'settings',
          <SettingsPage
            initialTab={subPages.settings as SettingsTab | undefined}
            onTabChange={(next) => syncSubPageUrl('settings', next)}
            onOpenClientAccount={() => handleNavigate('clients')}
          />,
        );
      default:
        return <DashboardPage onNavigate={handleNavigate} />;
    }
  };

  return (
    <AppShell
      activeTab={activeTab}
      activeSubPage={subPages[activeTab]}
      onNavigate={handleNavigate}
      searchQuery={searchQuery}
      onSearchChange={handleSearchChange}
    >
      {renderPage()}
    </AppShell>
  );
  };

  return (
    <>
      {renderRouteContent()}
      {!introSplashDone && (
        <BrandLogoSplash
          isReady={!loading && !emailLinkSubmitting}
          statusText={emailLinkSubmitting ? 'Signing you in from your email link...' : 'Loading Client Portal...'}
          onFinished={() => setIntroSplashDone(true)}
        />
      )}
      {!isStrictApk && !isApkEmbed && (
        <MobileApkPreviewModal
          open={apkPreviewState.open}
          onClose={closeApkPreview}
          initialTab={apkPreviewState.tab ?? activeTab}
          initialGuest={apkPreviewState.guest}
          initialAuth={apkPreviewState.auth}
        />
      )}
    </>
  );
};

export default function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <ToastProvider>
          <AuthProvider>
            <SiteConfigProvider>
              <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
                <ClientUpdateBanner currentVersion={CURRENT_APK_VERSION} />
                <div className="flex-1 flex flex-col">
                  <WorkspaceRouter />
                </div>
              </div>
            </SiteConfigProvider>
          </AuthProvider>
        </ToastProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

