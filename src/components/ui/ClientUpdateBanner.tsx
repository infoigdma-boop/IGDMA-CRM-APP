import React, { useEffect, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { ArrowUpCircle, Download, X } from 'lucide-react';
import { db } from '../../config/firebase';
import { IS_CLIENT_APK } from '../../config/appMode';
import { useAuth } from '../../context/AuthContext';
import {
  getNativeAppVersion,
  notifyAndroidUpdate,
  openSafeExternalUrl,
} from '../../utils/androidBridge';
import type { ClientAppReleaseConfig } from '../../types/crm';

interface UpdateBannerProps {
  currentVersion?: string;
}

const DISMISSED_VERSION_KEY = 'iclient_dismissed_update_v';

function parseSemver(input: string): number[] | null {
  const cleaned = (input || '')
    .trim()
    .replace(/^client-apk-v/i, '')
    .replace(/^v/i, '')
    .split('-')[0];
  if (!/^\d+(\.\d+)*$/.test(cleaned)) return null;
  return cleaned.split('.').map((part) => Number.parseInt(part, 10));
}

function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return 0;
  const maxLen = Math.max(pa.length, pb.length);
  for (let i = 0; i < maxLen; i += 1) {
    const va = pa[i] ?? 0;
    const vb = pb[i] ?? 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

function isSafeHttpsUrl(raw: string): boolean {
  try {
    const parsed = new URL((raw || '').trim());
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function readDismissedVersion(): string | null {
  try {
    return localStorage.getItem(DISMISSED_VERSION_KEY);
  } catch {
    return null;
  }
}

function writeDismissedVersion(version: string): void {
  try {
    localStorage.setItem(DISMISSED_VERSION_KEY, version);
  } catch {
    // Ignore storage errors
  }
}

/**
 * Real-time, rate-limit-free APK update checker backed by Firestore
 * (`crm_settings/client_app_release`). Works reliably even when the GitHub
 * repository is private and never hits GitHub REST API rate limits.
 */
export const ClientUpdateBanner: React.FC<UpdateBannerProps> = ({ currentVersion = '1.2.1' }) => {
  const { firebaseUser } = useAuth();
  const [updateAvailable, setUpdateAvailable] = useState<{
    version: string;
    downloadUrl: string;
    releaseNotes?: string;
  } | null>(null);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (!IS_CLIENT_APK) return;
    if (!firebaseUser || !firebaseUser.emailVerified) return;

    const nativeInfo = getNativeAppVersion();
    const installedVersion = nativeInfo?.versionName || currentVersion;
    const installedCode = nativeInfo?.versionCode || 0;

    const unsub = onSnapshot(
      doc(db, 'crm_settings', 'client_app_release'),
      (snap) => {
        if (!snap.exists()) {
          setUpdateAvailable(null);
          return;
        }
        const data = snap.data() as Partial<ClientAppReleaseConfig>;
        const candidateVersion = typeof data.version === 'string' ? data.version.trim() : '';
        const downloadUrl = typeof data.downloadUrl === 'string' ? data.downloadUrl.trim() : '';
        const candidateCode = typeof data.versionCode === 'number' ? data.versionCode : 0;

        if (!candidateVersion || !parseSemver(candidateVersion) || !isSafeHttpsUrl(downloadUrl)) {
          setUpdateAvailable(null);
          return;
        }

        const semverNewer = compareSemver(candidateVersion, installedVersion) > 0;
        const codeNewer =
          installedCode > 0 && candidateCode > installedCode && compareSemver(candidateVersion, installedVersion) >= 0;

        if (!semverNewer && !codeNewer) {
          setUpdateAvailable(null);
          return;
        }

        // Fire native Android heads-up status-bar notification (deduped natively per version)
        notifyAndroidUpdate(candidateVersion, downloadUrl);

        if (readDismissedVersion() === candidateVersion) {
          setUpdateAvailable(null);
          return;
        }

        setDismissed(false);
        setUpdateAvailable({
          version: candidateVersion,
          downloadUrl,
          releaseNotes: typeof data.releaseNotes === 'string' ? data.releaseNotes.trim() : undefined,
        });
      },
      () => {
        // Non-blocking when offline or before rules propagate
      },
    );

    return () => unsub();
  }, [currentVersion, firebaseUser]);

  if (!updateAvailable || dismissed) return null;

  const { version, downloadUrl, releaseNotes } = updateAvailable;

  const handleDismiss = () => {
    writeDismissedVersion(version);
    setDismissed(true);
  };

  const handleDownload = () => {
    writeDismissedVersion(version);
    setDismissed(true);
    openSafeExternalUrl(downloadUrl);
  };

  return (
    <aside
      aria-label="App Update Available"
      className="bg-slate-900 text-white px-4 py-2.5 border-b-2 border-blue-500 flex items-center justify-between gap-3 text-xs font-medium z-50 shrink-0 safe-top"
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <ArrowUpCircle className="w-4 h-4 text-blue-400 shrink-0" />
        <div className="min-w-0">
          <p className="truncate">
            <span className="font-semibold">New update v{version}</span> is available for iClient.
          </p>
          {releaseNotes && (
            <p className="text-[11px] text-slate-300 truncate">{releaseNotes}</p>
          )}
        </div>
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={handleDownload}
          className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-lg bg-blue-600 text-white hover:bg-blue-500 text-xs font-semibold transition-colors whitespace-nowrap"
        >
          <Download className="w-3.5 h-3.5" />
          Update Now
        </button>
        <button
          type="button"
          onClick={handleDismiss}
          aria-label="Dismiss update notification"
          className="min-w-[38px] min-h-[38px] rounded-lg flex items-center justify-center text-slate-300 hover:text-white hover:bg-slate-800 transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </aside>
  );
};
