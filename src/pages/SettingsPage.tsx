import React, { useEffect, useState } from 'react';
import { Bell, Database, Mail, Moon, SlidersHorizontal, Smartphone, Sun, User, Volume2 } from 'lucide-react';
import { ProfileEditorPanel } from '../components/profile/ProfileEditorPanel';
import { ConnectionsPanel } from '../components/admin/ConnectionsPanel';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { firebaseConfigMeta } from '../config/firebase';
import {
  createDocumentWithId,
  getDocumentById,
  listCollectionPage,
  serverTimestamp,
} from '../services/firestoreService';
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
import { useToast } from '../components/ui/Toast';
import {
  ICLIENT_CUSTOMIZABLE_TABS,
  useCustomApkBottomTabs,
  useIsClientApk,
} from '../config/appMode';
import { useSiteConfig } from '../context/SiteConfigContext';
import { isClientApkRuntime } from '../utils/androidBridge';
import {
  ALL_CURRENCIES,
  DEFAULT_NOTIFICATION_SETTINGS,
  isOwnerOrAdminRole,
  type AppTab,
  type CrmService,
  type CrmSettings,
  type Currency,
  type NotificationEventKey,
  type NotificationSettings,
} from '../types/crm';

const APK_CUSTOMIZABLE_LABELS: Partial<Record<AppTab, string>> = {
  dashboard: 'Dashboard',
  client_ai: 'AI Assistant',
  services: 'Services',
  audits: 'Website Audits',
  proposals: 'Proposals',
  orders: 'Service Orders',
  clients: 'Account Profile',
  projects: 'Projects',
  tasks: 'Tasks',
  reports: 'Work Reports',
  workdiary: 'Work Diary',
  files: 'Files',
  finance: 'Billing & Finance',
  approvals: 'Approvals',
  ichat: 'iChat',
  notifications: 'Notifications',
  settings: 'Settings',
};

const EMAIL_EVENT_OPTIONS: { key: NotificationEventKey; label: string; description: string }[] = [
  { key: 'user_invited', label: 'User Invited & Joined', description: 'Email invites and verified account activations' },
  { key: 'order_placed', label: 'New Service Orders', description: 'Client or staff marketplace orders placed' },
  { key: 'order_updated', label: 'Order Status & Deliveries', description: 'Accepted, delivered, revision requested & completed' },
  { key: 'chat_message', label: 'New iChat Messages', description: 'Client messages & new support threads' },
  { key: 'task_created', label: 'New Project Tasks', description: 'Tasks added by team members or clients' },
  { key: 'task_approval', label: 'Deliverable Approvals', description: 'Client approvals & revision requests' },
  { key: 'approval_update', label: 'Governance Approvals', description: 'Owner & Admin review decisions on major changes' },
  { key: 'project_created', label: 'New Projects', description: 'Project kickoffs and updates' },
  { key: 'invoice_sent', label: 'Invoices Issued', description: 'New and sent client invoices' },
  { key: 'payment_recorded', label: 'Payments Recorded', description: 'Payment confirmations & receipts' },
  { key: 'file_shared', label: 'Shared Files & Assets', description: 'New deliverables or links uploaded' },
  { key: 'admin_broadcast', label: 'Admin Role Broadcasts', description: 'Role-targeted workspace updates & announcements' },
];

export type SettingsTab = 'profile' | 'notifications' | 'workspace' | 'connections';

interface SettingsPageProps {
  initialTab?: SettingsTab;
  onTabChange?: (tab: SettingsTab) => void;
  onOpenClientAccount?: () => void;
}

export const SettingsPage: React.FC<SettingsPageProps> = ({
  initialTab,
  onTabChange,
  onOpenClientAccount,
}) => {
  const { isClientApk } = useIsClientApk();
  const { profile } = useAuth();
  const { getMenuItemsForRole } = useSiteConfig();
  const { theme, toggleTheme, defaultCurrency, setDefaultCurrency, formatMoney } = useTheme();
  const { showToast } = useToast();
  const [customBottomTabs, saveCustomBottomTabs, resetCustomBottomTabs] = useCustomApkBottomTabs(profile?.uid);

  const [activeTab, setActiveTab] = useState<SettingsTab>(() => {
    if (initialTab) return initialTab;
    try {
      const requested = sessionStorage.getItem('igdma_settings_tab');
      if (requested === 'profile' || requested === 'notifications' || requested === 'workspace' || requested === 'connections') {
        sessionStorage.removeItem('igdma_settings_tab');
        return requested;
      }
    } catch {
      // Ignore storage errors
    }
    return 'profile';
  });

  useEffect(() => {
    if (initialTab && initialTab !== activeTab) {
      setActiveTab(initialTab);
    }
  }, [initialTab]); // eslint-disable-line react-hooks/exhaustive-deps

  const selectTab = (next: SettingsTab) => {
    setActiveTab(next);
    onTabChange?.(next);
  };
  const canEdit = profile ? isOwnerOrAdminRole(profile.role) : false;

  const [form, setForm] = useState<CrmSettings>({
    agencyName: 'IGDMA — International Growth & Digital Marketing Agency',
    defaultCurrency: 'USD',
    defaultTaxRate: 0,
    invoicePrefix: 'IGD',
  });
  const [services, setServices] = useState<CrmService[]>([]);
  const [saving, setSaving] = useState(false);

  // Notification preferences (personal web alerts + cloud company Gmail toggles)
  const [localPrefs, setLocalPrefs] = useState<LocalAlertPrefs>(() => getLocalAlertPrefs());
  const [browserPerm, setBrowserPerm] = useState<NotificationPermission | 'unsupported'>(() =>
    getBrowserNotificationPermission(),
  );
  const [cloudNotif, setCloudNotif] = useState<NotificationSettings>(DEFAULT_NOTIFICATION_SETTINGS);
  const [savingNotif, setSavingNotif] = useState(false);

  useEffect(() => {
    void getDocumentById<CrmSettings>('crm_settings', 'workspace')
      .then((s) => {
        if (s) setForm(s);
      })
      .catch(() => {});
    void listCollectionPage<CrmService>('crm_services', [], 30)
      .then((res) => setServices(res.items))
      .catch(() => {});
    void loadNotificationSettings(true).then((s) => setCloudNotif(s));
  }, []);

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
      showBrowserNotification('Notifications Enabled', 'You will receive real-time alerts from your workspace.');
      showToast('Browser alerts enabled', 'success');
    } else if (res === 'denied') {
      showToast('Blocked by browser', 'info', 'Allow notifications in your browser site settings.');
    }
  };

  const handleSaveCloudNotif = async () => {
    if (!canEdit || !profile) return;
    setSavingNotif(true);
    try {
      await saveNotificationSettings(
        { emailEnabled: cloudNotif.emailEnabled, events: cloudNotif.events },
        profile.email || profile.uid,
      );
      showToast('Company email alerts updated', 'success');
    } catch (err) {
      showToast('Could not save notification settings', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingNotif(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    setSaving(true);
    try {
      await createDocumentWithId('crm_settings', 'workspace', {
        agencyName: form.agencyName.trim().slice(0, 140),
        defaultCurrency: form.defaultCurrency,
        defaultTaxRate: Math.min(100, Math.max(0, Number(form.defaultTaxRate) || 0)),
        invoicePrefix: form.invoicePrefix.trim().slice(0, 20),
        sheetsWebhookUrl: form.sheetsWebhookUrl || '',
        sheetsSecretToken: form.sheetsSecretToken || '',
        updatedAt: serverTimestamp(),
      });
      setDefaultCurrency(form.defaultCurrency);
      showToast('Settings saved', 'success');
    } catch (err) {
      showToast('Save failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5 max-w-4xl">
      {/* Sub-navigation tabs */}
      <div className="inline-flex flex-wrap p-1 rounded-xl bg-slate-200/70 dark:bg-slate-800/80 gap-1.5">
        <button
          type="button"
          onClick={() => selectTab('profile')}
          className={`inline-flex items-center gap-1.5 px-4 py-2 min-h-[38px] rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
            activeTab === 'profile'
              ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-2xs'
              : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <User className="w-3.5 h-3.5" />
          My Profile
        </button>
        <button
          type="button"
          onClick={() => selectTab('notifications')}
          className={`inline-flex items-center gap-1.5 px-4 py-2 min-h-[38px] rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
            activeTab === 'notifications'
              ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-2xs'
              : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <Bell className="w-3.5 h-3.5" />
          Alerts &amp; Theme
        </button>
        {!isClientApk && (
          <button
            type="button"
            onClick={() => selectTab('workspace')}
            className={`inline-flex items-center gap-1.5 px-4 py-2 min-h-[38px] rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
              activeTab === 'workspace'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-2xs'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            Workspace
          </button>
        )}
        {!isClientApk && canEdit && (
          <button
            type="button"
            onClick={() => selectTab('connections')}
            className={`inline-flex items-center gap-1.5 px-4 py-2 min-h-[38px] rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
              activeTab === 'connections'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-2xs'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Database className="w-3.5 h-3.5" />
            Connections
          </button>
        )}
      </div>

      {activeTab === 'profile' && (
        <ProfileEditorPanel onOpenClientAccount={onOpenClientAccount} />
      )}

      {activeTab === 'notifications' && (
      <div className="space-y-5">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex items-center justify-between gap-4">
        <div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Appearance</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Switch between light and dark workspace themes.
          </p>
        </div>
        <button
          type="button"
          onClick={toggleTheme}
          className="inline-flex items-center gap-2 px-4 py-2 min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
        >
          {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          {theme === 'dark' ? 'Light Mode' : 'Dark Mode'}
        </button>
      </div>

      {isClientApk && profile && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
                <Smartphone className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Mobile Bottom Navigation (Slots 2–4)
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Feed (Slot 1) and More (Slot 5) stay fixed. Customize the middle 3 quick shortcuts for your workflow.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                resetCustomBottomTabs();
                showToast('Bottom navigation restored to default', 'success');
              }}
              className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline shrink-0"
            >
              Reset Default
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {([0, 1, 2] as const).map((slotIdx) => {
              const allowed = getMenuItemsForRole(profile.role)
                .map((m) => m.id)
                .filter((id) => id !== 'feed' && ICLIENT_CUSTOMIZABLE_TABS.includes(id));
              const options = allowed.length > 0 ? allowed : ICLIENT_CUSTOMIZABLE_TABS;
              return (
                <div key={slotIdx}>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Shortcut Slot {slotIdx + 2}
                  </label>
                  <select
                    value={customBottomTabs[slotIdx]}
                    onChange={(e) => {
                      const chosen = e.target.value as AppTab;
                      const next = [...customBottomTabs] as [AppTab, AppTab, AppTab];
                      const existingIdx = next.findIndex((id, idx) => id === chosen && idx !== slotIdx);
                      if (existingIdx !== -1) {
                        next[existingIdx] = next[slotIdx];
                      }
                      next[slotIdx] = chosen;
                      saveCustomBottomTabs(next);
                      showToast(`Bottom shortcut #${slotIdx + 2} updated`, 'success');
                    }}
                    className="w-full h-10 px-3 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                  >
                    {options.map((tabId) => (
                      <option key={tabId} value={tabId}>
                        {APK_CUSTOMIZABLE_LABELS[tabId] || tabId}
                      </option>
                    ))}
                  </select>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Web App & Browser Notification Preferences */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-lg bg-accent-soft text-accent flex items-center justify-center shrink-0">
              <Bell className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Web App Notifications
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Control instant pop-up alerts, chime sound, and browser push notifications on this device.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              playNotificationChime();
              showToast('Sample notification', 'info', 'Real-time alerts look just like this.');
            }}
            className="inline-flex items-center gap-1.5 px-3 h-8 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 shrink-0"
          >
            <Volume2 className="w-3.5 h-3.5" />
            Test Alert
          </button>
        </div>

        <div className="divide-y divide-slate-100 dark:divide-slate-800 border-t border-slate-100 dark:border-slate-800">
          <label className="py-3 flex items-center justify-between gap-4 cursor-pointer">
            <div>
              <p className="text-xs font-medium text-slate-900 dark:text-slate-100">Live In-App Pop-up Alerts</p>
              <p className="text-[11px] text-slate-500">Show banner alerts whenever a new message, task, or approval arrives.</p>
            </div>
            <input
              type="checkbox"
              checked={localPrefs.toastEnabled}
              onChange={(e) => updateLocalPref({ toastEnabled: e.target.checked })}
              className="rounded border-slate-300 accent-accent w-4 h-4"
            />
          </label>
          <label className="py-3 flex items-center justify-between gap-4 cursor-pointer">
            <div>
              <p className="text-xs font-medium text-slate-900 dark:text-slate-100">Notification Sound Chime</p>
              <p className="text-[11px] text-slate-500">Play a gentle tone when new real-time activity arrives.</p>
            </div>
            <input
              type="checkbox"
              checked={localPrefs.soundEnabled}
              onChange={(e) => updateLocalPref({ soundEnabled: e.target.checked })}
              className="rounded border-slate-300 accent-accent w-4 h-4"
            />
          </label>
          {!isClientApkRuntime() && (
            <div className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <p className="text-xs font-medium text-slate-900 dark:text-slate-100">Browser / Desktop Push Alerts</p>
                <p className="text-[11px] text-slate-500">
                  Status: {browserPerm === 'granted' ? 'Enabled' : browserPerm === 'denied' ? 'Blocked in browser settings' : browserPerm === 'unsupported' ? 'Not supported on this device' : 'Not enabled yet'}
                </p>
              </div>
              {browserPerm === 'granted' ? (
                <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                  <span>Active</span>
                  <input
                    type="checkbox"
                    checked={localPrefs.browserPushEnabled}
                    onChange={(e) => updateLocalPref({ browserPushEnabled: e.target.checked })}
                    className="rounded border-slate-300 accent-accent w-4 h-4"
                  />
                </label>
              ) : browserPerm === 'default' ? (
                <button
                  type="button"
                  onClick={() => void handleEnableBrowserPush()}
                  className="px-3.5 h-8 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-medium shrink-0"
                >
                  Enable Browser Alerts
                </button>
              ) : null}
            </div>
          )}
        </div>
      </div>

      {/* Company Gmail Email Notifications (Owner/Admin editable) */}
      {canEdit && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                <Mail className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Company Gmail Activity Emails
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Automatically send branded Gmail notifications for key workspace activities using your connected SMTP server.
                </p>
              </div>
            </div>
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800 dark:text-slate-200 cursor-pointer shrink-0">
              <span>{cloudNotif.emailEnabled ? 'Enabled' : 'Paused'}</span>
              <input
                type="checkbox"
                checked={cloudNotif.emailEnabled}
                onChange={(e) => setCloudNotif((prev) => ({ ...prev, emailEnabled: e.target.checked }))}
                className="rounded border-slate-300 accent-accent w-4 h-4"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
            {EMAIL_EVENT_OPTIONS.map((evt) => (
              <label
                key={evt.key}
                className={`flex items-start justify-between gap-3 p-3 rounded-lg border border-slate-200 dark:border-slate-800 cursor-pointer ${
                  cloudNotif.emailEnabled ? 'hover:bg-slate-50 dark:hover:bg-slate-800/40' : 'opacity-50'
                }`}
              >
                <div>
                  <p className="text-xs font-medium text-slate-900 dark:text-slate-100">{evt.label}</p>
                  <p className="text-[11px] text-slate-500 mt-0.5">{evt.description}</p>
                </div>
                <input
                  type="checkbox"
                  disabled={!cloudNotif.emailEnabled}
                  checked={cloudNotif.events[evt.key] !== false}
                  onChange={(e) =>
                    setCloudNotif((prev) => ({
                      ...prev,
                      events: { ...prev.events, [evt.key]: e.target.checked },
                    }))
                  }
                  className="rounded border-slate-300 accent-accent w-4 h-4 mt-0.5 shrink-0"
                />
              </label>
            ))}
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              disabled={savingNotif}
              onClick={() => void handleSaveCloudNotif()}
              className="px-4 h-9 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-medium disabled:opacity-60"
            >
              {savingNotif ? 'Saving...' : 'Save Email Rules'}
            </button>
          </div>
        </div>
      )}
      </div>
      )}

      {activeTab === 'workspace' && (
      <div className="space-y-5">
      <form
        onSubmit={(e) => void handleSave(e)}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4"
      >
        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Workspace Configuration
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Agency Name</label>
            <input
              value={form.agencyName}
              disabled={!canEdit}
              onChange={(e) => setForm({ ...form, agencyName: e.target.value })}
              className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 disabled:opacity-60"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Default Currency</label>
            <select
              value={canEdit ? form.defaultCurrency : defaultCurrency}
              onChange={(e) => {
                const c = e.target.value as Currency;
                setForm({ ...form, defaultCurrency: c });
                setDefaultCurrency(c);
              }}
              className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              {ALL_CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Default Tax Rate (%)</label>
            <input
              type="number"
              min="0"
              max="100"
              step="0.5"
              disabled={!canEdit}
              value={form.defaultTaxRate}
              onChange={(e) => setForm({ ...form, defaultTaxRate: Number(e.target.value) })}
              className="w-full h-10 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 disabled:opacity-60"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Invoice Prefix</label>
            <input
              disabled={!canEdit}
              value={form.invoicePrefix}
              onChange={(e) => setForm({ ...form, invoicePrefix: e.target.value })}
              className="w-full h-10 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 disabled:opacity-60"
            />
          </div>
        </div>
        {canEdit && (
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 min-h-[40px] rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-medium disabled:opacity-60"
            >
              {saving ? 'Saving...' : 'Save Settings'}
            </button>
          </div>
        )}
      </form>

      {/* Starter Services Catalog Preview */}
      {services.length > 0 && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-3">
            Agency Service Catalog ({services.length})
          </h3>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {services.map((svc) => (
              <div key={svc.id} className="py-2.5 flex items-center justify-between gap-4 text-xs">
                <div className="min-w-0">
                  <p className="font-medium text-slate-900 dark:text-slate-100 truncate">{svc.name}</p>
                  <p className="text-slate-500">{svc.category} · {svc.billingCycle}</p>
                </div>
                <span className="font-mono tabular-nums font-medium shrink-0">
                  {formatMoney(svc.defaultRateUsd, 'USD')}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Phase 2 Mobile APK Readiness */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-2.5">
        <div className="flex items-center gap-2">
          <Smartphone className="w-4 h-4 text-accent" />
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Android APK Packaging (Phase 2 Ready)
          </h3>
        </div>
        <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
          This web build already uses relative asset paths (<code className="font-mono">base: &apos;./&apos;</code>), safe-area inset padding, bottom thumb navigation on mobile, and includes <code className="font-mono">capacitor.config.ts</code> and <code className="font-mono">firebase.json</code>.
        </p>
        <div className="text-[11px] font-mono text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/70 p-3 rounded-lg space-y-1">
          <p>Firebase Project: {firebaseConfigMeta.projectId}</p>
          <p>App ID: com.igdma.crm</p>
          <p>Next step: npm install @capacitor/core @capacitor/android @capacitor/app && npx cap add android</p>
        </div>
      </div>
      </div>
      )}

      {activeTab === 'connections' && canEdit && <ConnectionsPanel />}
    </div>
  );
};
