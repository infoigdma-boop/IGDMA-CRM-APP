import React, { useEffect, useState } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { SiteConfigProvider, useSiteConfig } from './context/SiteConfigContext';
import { ToastProvider } from './components/ui/Toast';
import { CLIENT_APK_ALLOWED_TABS, ICLIENT_APP_NAME, IS_CLIENT_APK } from './config/appMode';
import {
  buildIClientAuthDeepLink,
  consumePendingNavTab,
  isAndroidNativeShell,
  openSafeExternalUrl,
} from './utils/androidBridge';
import { DEFAULT_LOGO_URL } from './types/crm';
import { ArrowRight, Mail, Smartphone } from 'lucide-react';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { ClientUpdateBanner } from './components/ui/ClientUpdateBanner';
import { CURRENT_APK_VERSION } from './services/apkUpdateService';
import { AppShell, NAV_ITEMS } from './components/layout/AppShell';
import { GuestFeedShell } from './components/auth/GuestFeedShell';
import { VerifyEmailPage } from './pages/VerifyEmailPage';
import { FeedPage } from './pages/FeedPage';
import { DashboardPage } from './pages/DashboardPage';
import { LeadsPage } from './pages/LeadsPage';
import { AuditsPage } from './pages/AuditsPage';
import { ProposalsPage } from './pages/ProposalsPage';
import { DealsPage } from './pages/DealsPage';
import { ClientsPage } from './pages/ClientsPage';
import { ServicesPage } from './pages/ServicesPage';
import { OrdersPage } from './pages/OrdersPage';
import { ProjectsPage } from './pages/ProjectsPage';
import { TasksPage } from './pages/TasksPage';
import { WorkReportsPage } from './pages/WorkReportsPage';
import { WorkDiaryPage } from './pages/WorkDiaryPage';
import { FinancePage } from './pages/FinancePage';
import { TimeLogsPage } from './pages/TimeLogsPage';
import { FilesPage } from './pages/FilesPage';
import { ApprovalsPage } from './pages/ApprovalsPage';
import { TeamPage } from './pages/TeamPage';
import { IChatPage } from './pages/IChatPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { SheetsStudioPage } from './pages/SheetsStudioPage';
import { SettingsPage } from './pages/SettingsPage';
import { AdminControlPage } from './pages/AdminControlPage';
import { ClientAiPage } from './pages/ClientAiPage';
import type { AdminCmsTab, AppTab } from './types/crm';

const VALID_TABS = new Set<AppTab>(NAV_ITEMS.map((i) => i.id));

function parseHashTab(): AppTab {
  if (typeof window === 'undefined') return 'feed';
  const raw = window.location.hash.replace(/^#\/?/, '').trim().toLowerCase() as AppTab;
  return VALID_TABS.has(raw) ? raw : 'feed';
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
  const [activeTab, setActiveTab] = useState<AppTab>(() => parseHashTab());
  const [adminSection, setAdminSection] = useState<AdminCmsTab>('branding');
  const [searchQuery, setSearchQuery] = useState('');
  const [pendingProjectId, setPendingProjectId] = useState<string | null>(null);
  const [pendingClientId, setPendingClientId] = useState<string | null>(null);
  const [pendingUserUid, setPendingUserUid] = useState<string | null>(null);
  const [pendingChatRoomId, setPendingChatRoomId] = useState<string | null>(null);

  useEffect(() => {
    if (IS_CLIENT_APK) {
      document.title = `${ICLIENT_APP_NAME} — Client Portal`;
    }
  }, []);

  useEffect(() => {
    const onHash = () => setActiveTab(parseHashTab());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    if (!profile) return;
    try {
      const pendingSvcId = sessionStorage.getItem('igdma_pending_service_id');
      if (pendingSvcId) {
        setActiveTab('services');
        if (window.location.hash !== '#/services') {
          window.location.hash = '#/services';
        }
        return;
      }
      if (!window.location.hash || window.location.hash === '#' || window.location.hash === '#/') {
        setActiveTab('feed');
        window.location.hash = '#/feed';
      }
    } catch {
      // ignore storage errors
    }
  }, [profile]);

  useEffect(() => {
    if (!profile || !isAndroidNativeShell()) return;

    const applyNavTab = (rawTab: string) => {
      const candidate = rawTab.trim().toLowerCase() as AppTab;
      if (!VALID_TABS.has(candidate)) return;
      if (IS_CLIENT_APK && !CLIENT_APK_ALLOWED_TABS.has(candidate)) return;
      setActiveTab(candidate);
      setSearchQuery('');
      if (window.location.hash !== `#/${candidate}`) {
        window.location.hash = `#/${candidate}`;
      }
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
  }, [profile]);

  const handleNavigate = (tab: AppTab, nextAdminSection?: AdminCmsTab) => {
    if (nextAdminSection) setAdminSection(nextAdminSection);
    setActiveTab(tab);
    setSearchQuery('');
    if (window.location.hash !== `#/${tab}`) {
      window.location.hash = `#/${tab}`;
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col items-center justify-center gap-4">
        <img
          src={DEFAULT_LOGO_URL}
          alt="IGDMA"
          className="h-14 w-auto max-w-[84px] object-contain"
        />
        <div className="w-7 h-7 border-2 border-slate-300 dark:border-slate-700 border-t-blue-600 rounded-full animate-spin" />
        <p className="text-xs text-slate-500 dark:text-slate-400">Loading workspace...</p>
      </div>
    );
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
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col items-center justify-center gap-4">
        <div className="w-14 h-14 rounded-2xl bg-white border border-slate-200 p-2 flex items-center justify-center shadow-2xs">
          <img
            src={DEFAULT_LOGO_URL}
            alt="iClient"
            className="w-full h-full object-contain"
          />
        </div>
        <div className="w-7 h-7 border-2 border-slate-300 dark:border-slate-700 border-t-blue-600 rounded-full animate-spin" />
        <p className="text-xs text-slate-600 dark:text-slate-300 font-medium">
          Signing you in from your email link...
        </p>
      </div>
    );
  }

  if (!firebaseUser) {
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

  if (IS_CLIENT_APK && profile.role !== 'Client') {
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
    if ((IS_CLIENT_APK && !CLIENT_APK_ALLOWED_TABS.has(tab)) || !isTabAllowed(tab, profile.role)) {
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
        return <FeedPage onNavigate={handleNavigate} />;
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
              handleNavigate('team');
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
        return guardByCms('leads', <LeadsPage searchQuery={searchQuery} />);
      case 'audits':
        return guardByCms('audits', <AuditsPage onNavigate={handleNavigate} />);
      case 'proposals':
        return guardByCms('proposals', <ProposalsPage onNavigate={handleNavigate} />);
      case 'deals':
        return guardByCms('deals', <DealsPage searchQuery={searchQuery} />);
      case 'services':
        return guardByCms(
          'services',
          <ServicesPage
            searchQuery={searchQuery}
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
              handleNavigate('clients');
            }}
          />,
        );
      case 'clients':
        return guardByCms(
          'clients',
          <ClientsPage
            searchQuery={searchQuery}
            initialClientId={pendingClientId}
            onConsumeInitialClient={() => setPendingClientId(null)}
            onOpenUser={(uid) => {
              setPendingUserUid(uid);
              handleNavigate('team');
            }}
          />,
        );
      case 'projects':
        return guardByCms(
          'projects',
          <ProjectsPage
            searchQuery={searchQuery}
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
        return guardByCms('finance', <FinancePage />);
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
          <NotificationsPage searchQuery={searchQuery} onNavigate={handleNavigate} />,
        );
      case 'team':
        return guardByCms(
          'team',
          <TeamPage
            searchQuery={searchQuery}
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
          <AdminControlPage initialSection={adminSection} onNavigate={handleNavigate} />,
        );
      case 'settings':
        return guardByCms('settings', <SettingsPage />);
      default:
        return <DashboardPage onNavigate={handleNavigate} />;
    }
  };

  return (
    <AppShell
      activeTab={activeTab}
      onNavigate={handleNavigate}
      searchQuery={searchQuery}
      onSearchChange={setSearchQuery}
    >
      {renderPage()}
    </AppShell>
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

