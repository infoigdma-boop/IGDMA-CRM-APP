import React, { useEffect, useState } from 'react';
import { RefreshCw, Send, PlugZap } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  getDocumentById,
  listCollectionPage,
  serverTimestamp,
  updateDocumentFields,
} from '../services/firestoreService';
import {
  pushCollectionToSheets,
  SHEETS_MASTER_TABS,
  testSheetsConnection,
} from '../services/sheetsBridgeService';
import { useToast } from '../components/ui/Toast';
import { isOwnerOrAdminRole, type CrmSettings } from '../types/crm';

export const SheetsStudioPage: React.FC = () => {
  const { profile } = useAuth();
  const { showToast } = useToast();

  const [webhookUrl, setWebhookUrl] = useState('');
  const [secretToken, setSecretToken] = useState('');
  const [selectedTab, setSelectedTab] = useState('crm_leads');
  const [busy, setBusy] = useState(false);
  const [lastResult, setLastResult] = useState<string | null>(null);

  const canConfigure = profile ? isOwnerOrAdminRole(profile.role) : false;

  useEffect(() => {
    void getDocumentById<CrmSettings>('crm_settings', 'workspace')
      .then((s) => {
        if (s) {
          setWebhookUrl(s.sheetsWebhookUrl || '');
          setSecretToken(s.sheetsSecretToken || '');
        }
      })
      .catch(() => {});
  }, []);

  const saveConfig = async () => {
    if (!canConfigure) return;
    setBusy(true);
    try {
      await updateDocumentFields('crm_settings', 'workspace', {
        sheetsWebhookUrl: webhookUrl.trim(),
        sheetsSecretToken: secretToken.trim(),
        updatedAt: serverTimestamp(),
      });
      showToast('Sheets bridge settings saved', 'success');
    } catch (err) {
      showToast('Save failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  const handleTest = async () => {
    if (!webhookUrl.trim()) {
      showToast('Enter your Apps Script /exec URL first', 'info');
      return;
    }
    setBusy(true);
    try {
      const res = await testSheetsConnection(webhookUrl, secretToken);
      setLastResult(`OK · ${res.message} (${new Date(res.syncedAt).toLocaleTimeString()})`);
      showToast('Bridge connection verified', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Connection failed';
      setLastResult(`Error: ${msg}`);
      showToast('Bridge test failed', 'error', msg);
    } finally {
      setBusy(false);
    }
  };

  const handlePushTab = async () => {
    if (!webhookUrl.trim()) {
      showToast('Enter your Apps Script /exec URL first', 'info');
      return;
    }
    setBusy(true);
    try {
      const page = await listCollectionPage<Record<string, unknown> & { id: string }>(
        selectedTab,
        [],
        100
      );
      const res = await pushCollectionToSheets({
        webhookUrl,
        secretToken,
        tabName: selectedTab,
        rows: page.items,
      });
      setLastResult(res.message);
      showToast('Synced to Google Sheets', 'success', res.message);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sync failed';
      setLastResult(`Error: ${msg}`);
      showToast('Sync failed', 'error', msg);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
          Google Sheets 2-Way Bridge
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
          Optional Google Apps Script Web App (/exec) mirroring for the 21-tab master agency spreadsheet.
        </p>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Apps Script Web App URL (HTTPS /exec)
            </label>
            <input
              type="url"
              value={webhookUrl}
              onChange={(e) => setWebhookUrl(e.target.value)}
              placeholder="https://script.google.com/macros/s/.../exec"
              disabled={!canConfigure}
              className="w-full h-10 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 disabled:opacity-60"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Shared Secret Token (optional)
            </label>
            <input
              type="password"
              value={secretToken}
              onChange={(e) => setSecretToken(e.target.value)}
              disabled={!canConfigure}
              className="w-full h-10 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 disabled:opacity-60"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canConfigure && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void saveConfig()}
              className="px-4 py-2 min-h-[40px] rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium"
            >
              Save Bridge URL
            </button>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleTest()}
            className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <PlugZap className="w-3.5 h-3.5" />
            Test Connection
          </button>
        </div>

        {lastResult && (
          <p className="text-xs font-mono text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/70 px-3 py-2 rounded-lg">
            {lastResult}
          </p>
        )}
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-end gap-3">
          <div className="flex-1">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Target Master Sheet Tab (21 supported)
            </label>
            <select
              value={selectedTab}
              onChange={(e) => setSelectedTab(e.target.value)}
              className="w-full h-10 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              {SHEETS_MASTER_TABS.map((t) => (
                <option key={t} value={t}>{t}</option>
              ))}
            </select>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handlePushTab()}
            className="inline-flex items-center justify-center gap-1.5 px-4 h-10 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium disabled:opacity-60"
          >
            {busy ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
            Push Tab Snapshot
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2 pt-2">
          {SHEETS_MASTER_TABS.map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setSelectedTab(tab)}
              className={`px-2.5 py-1.5 text-left font-mono text-[11px] rounded-md border transition-colors truncate ${
                selectedTab === tab
                  ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                  : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              {tab}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
