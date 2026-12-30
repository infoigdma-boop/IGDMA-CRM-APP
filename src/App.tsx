import React, { useEffect, useState } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { SiteConfigProvider, useSiteConfig } from './context/SiteConfigContext';
import { ToastProvider } from './components/ui/Toast';
import { CLIENT_APK_ALLOWED_TABS, ICLIENT_APP_NAME, IS_CLIENT_APK } from './config/appMode';
import { openSafeExternalUrl } from './utils/androidBridge';
import { DEFAULT_LOGO_URL } from './types/crm';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { ClientUpdateBanner } from './components/ui/ClientUpdateBanner';
import { AppShell, NAV_ITEMS } from './components/layout/AppShell';
import { AuthPage } from './pages/AuthPage';
import { VerifyEmailPage } from './pages/VerifyEmailPage';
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
import type { AdminCmsTab, AppTab } from './types/crm';

const VALID_TABS = new Set<AppTab>(NAV_ITEMS.map((i) => i.id));

function parseHashTab(): AppTab {
  if (typeof window === 'undefined') return 'dashboard';
  const raw = window.location.hash.replace(/^#\/?/, '').trim().toLowerCase() as AppTab;
  return VALID_TABS.has(raw) ? raw : 'dashboard';
}

const WorkspaceRouter: React.FC = () => {
  const {
    firebaseUser,
    profile,
    loading,
    needsVerification,
    profileError,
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
        setActiveTab('dashboard');
        window.location.hash = '#/dashboard';
      }
    } catch {
      // ignore storage errors
    }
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

  if (!firebaseUser) {
    return <AuthPage />;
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
                {IS_CLIENT_APK && <ClientUpdateBanner currentVersion="1.1.2" />}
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

