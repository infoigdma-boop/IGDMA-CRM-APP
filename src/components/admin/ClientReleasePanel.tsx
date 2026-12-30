import React, { useEffect, useState } from 'react';
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { CheckCircle2, ExternalLink, Save, Smartphone } from 'lucide-react';
import { db } from '../../config/firebase';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../ui/Toast';
import type { ClientAppReleaseConfig } from '../../types/crm';

export const ClientReleasePanel: React.FC = () => {
  const { profile } = useAuth();
  const { showToast } = useToast();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [version, setVersion] = useState('1.2.2');
  const [versionCode, setVersionCode] = useState('8');
  const [downloadUrl, setDownloadUrl] = useState('');
  const [releaseNotes, setReleaseNotes] = useState('');
  const [lastUpdatedLabel, setLastUpdatedLabel] = useState<string | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const snap = await getDoc(doc(db, 'crm_settings', 'client_app_release'));
        if (!active) return;
        if (snap.exists()) {
          const data = snap.data() as Partial<ClientAppReleaseConfig>;
          if (data.version) setVersion(data.version);
          if (typeof data.versionCode === 'number') setVersionCode(String(data.versionCode));
          if (data.downloadUrl) setDownloadUrl(data.downloadUrl);
          if (data.releaseNotes) setReleaseNotes(data.releaseNotes);
          const ms = data.updatedAt?.toMillis?.();
          if (ms) {
            setLastUpdatedLabel(
              `${new Date(ms).toLocaleString()}${data.updatedBy ? ` · ${data.updatedBy}` : ''}`,
            );
          }
        }
      } catch {
        // Non-blocking initial load
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanVersion = version.trim().replace(/^v/i, '');
    const cleanUrl = downloadUrl.trim();
    const parsedCode = Number.parseInt(versionCode.trim(), 10);

    if (!/^\d+(\.\d+)*$/.test(cleanVersion)) {
      setError('Enter a valid version number like 1.2.0 or 1.2.1.');
      return;
    }
    try {
      const parsed = new URL(cleanUrl);
      if (parsed.protocol !== 'https:') {
        setError('Download URL must start with https://');
        return;
      }
    } catch {
      setError('Enter a valid HTTPS APK download URL.');
      return;
    }
    if (versionCode.trim() && (!Number.isFinite(parsedCode) || parsedCode < 1 || parsedCode > 1000000)) {
      setError('Version code must be a positive whole number.');
      return;
    }

    setError('');
    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        version: cleanVersion,
        downloadUrl: cleanUrl.slice(0, 600),
        updatedAt: serverTimestamp(),
        updatedBy: (profile?.displayName || profile?.email || 'Admin').slice(0, 140),
      };
      if (Number.isFinite(parsedCode) && parsedCode >= 1) {
        payload.versionCode = parsedCode;
      }
      if (releaseNotes.trim()) {
        payload.releaseNotes = releaseNotes.trim().slice(0, 500);
      }
      await setDoc(doc(db, 'crm_settings', 'client_app_release'), payload);
      setLastUpdatedLabel(`Just now · ${profile?.displayName || profile?.email || 'Admin'}`);
      showToast(`iClient v${cleanVersion} update pushed to all Android devices.`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not publish APK update.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-lg bg-accent-soft text-accent flex items-center justify-center shrink-0">
            <Smartphone className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              iClient Android APK Updates
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Push new APK releases straight through Firebase in real time — no GitHub API rate limits and works even with private repos.
            </p>
          </div>
        </div>
      </div>

      {loading ? (
        <p className="px-5 py-8 text-xs text-slate-500">Loading current release settings...</p>
      ) : (
        <form onSubmit={handleSave} className="p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Latest Version Name
              </label>
              <input
                type="text"
                value={version}
                onChange={(e) => setVersion(e.target.value)}
                placeholder="1.2.2"
                required
                className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Android Build Number (versionCode)
              </label>
              <input
                type="number"
                min={1}
                step={1}
                value={versionCode}
                onChange={(e) => setVersionCode(e.target.value)}
                placeholder="8"
                className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              APK Download Link (HTTPS)
            </label>
            <input
              type="url"
              value={downloadUrl}
              onChange={(e) => setDownloadUrl(e.target.value)}
              placeholder="https://github.com/your-org/your-repo/releases/download/client-apk-v1.2.2/iClient-v1.2.2.apk"
              required
              className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono text-slate-900 dark:text-slate-100"
            />
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
              Use a direct HTTPS link (public GitHub Release asset, Google Drive, or your website). Phones will open it immediately when clients tap Update Now.
            </p>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              What&apos;s New (shown in update banner)
            </label>
            <input
              type="text"
              maxLength={500}
              value={releaseNotes}
              onChange={(e) => setReleaseNotes(e.target.value)}
              placeholder="New Facebook-style Community Feed, reactions, and faster alerts."
              className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
            />
          </div>

          {error && <p className="text-xs text-rose-600 dark:text-rose-400">{error}</p>}

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {lastUpdatedLabel ? (
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  Last published: {lastUpdatedLabel}
                </span>
              ) : (
                <span>No APK release published yet.</span>
              )}
            </div>

            <div className="flex items-center gap-2">
              {downloadUrl.startsWith('https://') && (
                <a
                  href={downloadUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 min-h-[40px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Test Link
                </a>
              )}
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-4 rounded-lg bg-accent hover:bg-accent-hover disabled:opacity-50 text-white text-xs font-semibold transition-colors"
              >
                <Save className="w-3.5 h-3.5" />
                {saving ? 'Publishing...' : 'Publish APK Update'}
              </button>
            </div>
          </div>
        </form>
      )}
    </div>
  );
};
