import React, { useEffect, useState } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { SiteConfigProvider, useSiteConfig } from './context/SiteConfigContext';
import { ToastProvider } from './components/ui/Toast';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { AppShell, NAV_ITEMS } from './components/layout/AppShell';
import { AuthPage } from './pages/AuthPage';
import { VerifyEmailPage } from './pages/VerifyEmailPage';
import { DashboardPage } from './pages/DashboardPage';
import { LeadsPage } from './pages/LeadsPage';
import { DealsPage } from './pages/DealsPage';
import { ClientsPage } from './pages/ClientsPage';
import { ServicesPage } from './pages/ServicesPage';
import { OrdersPage } from './pages/OrdersPage';
import { ProjectsPage } from './pages/ProjectsPage';
import { TasksPage } from './pages/TasksPage';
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
  const { firebaseUser, profile, loading, needsVerification } = useAuth();
  const { isTabAllowed } = useSiteConfig();
  const [activeTab, setActiveTab] = useState<AppTab>(() => parseHashTab());
  const [adminSection, setAdminSection] = useState<AdminCmsTab>('branding');
  const [searchQuery, setSearchQuery] = useState('');
  const [pendingProjectId, setPendingProjectId] = useState<string | null>(null);
  const [pendingClientId, setPendingClientId] = useState<string | null>(null);
  const [pendingUserUid, setPendingUserUid] = useState<string | null>(null);
  const [pendingChatRoomId, setPendingChatRoomId] = useState<string | null>(null);

  useEffect(() => {
    const onHash = () => setActiveTab(parseHashTab());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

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
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col items-center justify-center gap-3">
        <div className="w-8 h-8 border-2 border-slate-300 dark:border-slate-700 border-t-blue-600 rounded-full animate-spin" />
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
    return <AuthPage />;
  }

  const guardByCms = (tab: AppTab, node: React.ReactNode) => {
    if (!isTabAllowed(tab, profile.role)) {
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
              <WorkspaceRouter />
            </SiteConfigProvider>
          </AuthProvider>
        </ToastProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

