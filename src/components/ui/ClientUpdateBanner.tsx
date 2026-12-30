import React, { useEffect, useRef, useState } from 'react';
import { ArrowUpCircle, Download, X } from 'lucide-react';
import { IS_CLIENT_APK } from '../../config/appMode';
import {
  getNativeAppVersion,
  notifyAndroidUpdate,
  openSafeExternalUrl,
} from '../../utils/androidBridge';

interface UpdateBannerProps {
  currentVersion?: string;
}

interface GithubReleaseInfo {
  tag_name: string;
  html_url: string;
  draft?: boolean;
  prerelease?: boolean;
  assets?: { name: string; browser_download_url: string }[];
}

const DISMISSED_VERSION_KEY = 'iclient_dismissed_update_v';
const CLIENT_TAG_PREFIX = 'client-apk-v';
const DEFAULT_GITHUB_REPO = 'igdma/IGDMA-CRM-APP';
const CHECK_THROTTLE_MS = 5 * 60 * 1000;
const AUTO_POLL_INTERVAL_MS = 15 * 60 * 1000;

function parseSemver(input: string): number[] | null {
  const cleaned = input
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

export const ClientUpdateBanner: React.FC<UpdateBannerProps> = ({ currentVersion = '1.1.2' }) => {
  const [updateAvailable, setUpdateAvailable] = useState<{
    release: GithubReleaseInfo;
    version: string;
  } | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const lastCheckedRef = useRef(0);

  useEffect(() => {
    if (!IS_CLIENT_APK) return;
    let active = true;
    const repoSlug = (import.meta.env.VITE_GITHUB_REPO || DEFAULT_GITHUB_REPO).trim();
    const installedVersion = getNativeAppVersion()?.versionName || currentVersion;

    const checkForUpdates = async (force = false) => {
      const now = Date.now();
      if (!force && now - lastCheckedRef.current < CHECK_THROTTLE_MS) return;
      lastCheckedRef.current = now;

      try {
        const res = await fetch(`https://api.github.com/repos/${repoSlug}/releases?per_page=20`, {
          headers: { Accept: 'application/vnd.github+json' },
        });
        if (!res.ok) return;
        const releases = (await res.json()) as GithubReleaseInfo[];
        if (!active || !Array.isArray(releases)) return;

        let bestRelease: GithubReleaseInfo | null = null;
        let bestVersion = '';

        for (const release of releases) {
          if (!release || release.draft || release.prerelease || !release.tag_name) continue;
          if (!release.tag_name.toLowerCase().startsWith(CLIENT_TAG_PREFIX)) continue;
          const candidateVersion = release.tag_name.slice(CLIENT_TAG_PREFIX.length).trim();
          if (!parseSemver(candidateVersion)) continue;
          if (!bestVersion || compareSemver(candidateVersion, bestVersion) > 0) {
            bestVersion = candidateVersion;
            bestRelease = release;
          }
        }

        if (!bestRelease || !bestVersion) return;
        if (compareSemver(bestVersion, installedVersion) <= 0) return;

        const apkAsset = (bestRelease.assets || []).find((a) =>
          a.name.toLowerCase().endsWith('.apk'),
        ) || {
          name: `iClient-v${bestVersion}.apk`,
          browser_download_url: bestRelease.html_url,
        };

        // Fire native Android heads-up status-bar notification (deduped natively per version)
        notifyAndroidUpdate(bestVersion, apkAsset.browser_download_url);

        if (readDismissedVersion() === bestVersion) return;
        setDismissed(false);
        setUpdateAvailable({ release: bestRelease, version: bestVersion });
      } catch {
        // Non-blocking update check when offline or rate-limited
      }
    };

    void checkForUpdates(true);

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void checkForUpdates(false);
      }
    };
    const onFocus = () => {
      void checkForUpdates(false);
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onFocus);
    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void checkForUpdates(false);
      }
    }, AUTO_POLL_INTERVAL_MS);

    return () => {
      active = false;
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onFocus);
      window.clearInterval(intervalId);
    };
  }, [currentVersion]);

  if (!updateAvailable || dismissed) return null;

  const { release, version } = updateAvailable;
  const apkAsset = (release.assets || []).find((a) => a.name.toLowerCase().endsWith('.apk')) || {
    name: `iClient-v${version}.apk`,
    browser_download_url: release.html_url,
  };

  const handleDismiss = () => {
    writeDismissedVersion(version);
    setDismissed(true);
  };

  const handleDownload = () => {
    writeDismissedVersion(version);
    setDismissed(true);
    openSafeExternalUrl(apkAsset.browser_download_url);
  };

  return (
    <aside
      aria-label="App Update Available"
      className="bg-slate-900 text-white px-4 py-2.5 border-b-2 border-blue-500 flex items-center justify-between gap-3 text-xs font-medium z-50 shrink-0 safe-top"
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <ArrowUpCircle className="w-4 h-4 text-blue-400 shrink-0" />
        <p className="truncate">
          <span className="font-semibold">New update v{version}</span> is available for iClient.
        </p>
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
