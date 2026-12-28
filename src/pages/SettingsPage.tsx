import React, { useEffect, useState } from 'react';
import { Moon, Smartphone, Sun } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { firebaseConfigMeta } from '../config/firebase';
import {
  createDocumentWithId,
  getDocumentById,
  listCollectionPage,
  serverTimestamp,
} from '../services/firestoreService';
import { useToast } from '../components/ui/Toast';
import {
  ALL_CURRENCIES,
  isOwnerOrAdminRole,
  type CrmService,
  type CrmSettings,
  type Currency,
} from '../types/crm';

export const SettingsPage: React.FC = () => {
  const { profile } = useAuth();
  const { theme, toggleTheme, defaultCurrency, setDefaultCurrency, formatMoney } = useTheme();
  const { showToast } = useToast();

  const canEdit = profile ? isOwnerOrAdminRole(profile.role) : false;

  const [form, setForm] = useState<CrmSettings>({
    agencyName: 'IGDMA — International Growth & Digital Marketing Agency',
    defaultCurrency: 'USD',
    defaultTaxRate: 0,
    invoicePrefix: 'IGD',
  });
  const [services, setServices] = useState<CrmService[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void getDocumentById<CrmSettings>('crm_settings', 'workspace')
      .then((s) => {
        if (s) setForm(s);
      })
      .catch(() => {});
    void listCollectionPage<CrmService>('crm_services', [], 30)
      .then((res) => setServices(res.items))
      .catch(() => {});
  }, []);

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
    <div className="space-y-6 max-w-4xl">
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
              className="px-4 py-2 min-h-[40px] rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium disabled:opacity-60"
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
          <Smartphone className="w-4 h-4 text-blue-600" />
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
  );
};
