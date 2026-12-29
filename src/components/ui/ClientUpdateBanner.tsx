import React, { useEffect, useState } from 'react';
import { ArrowUpCircle, Download, X } from 'lucide-react';
import { IS_CLIENT_APK } from '../../config/appMode';
import { openSafeExternalUrl } from '../../utils/androidBridge';

interface UpdateBannerProps {
  currentVersion?: string;
}

interface GithubReleaseInfo {
  tag_name: string;
  html_url: string;
  assets?: { name: string; browser_download_url: string }[];
}

export const ClientUpdateBanner: React.FC<UpdateBannerProps> = ({ currentVersion = '1.1.0' }) => {
  const [updateAvailable, setUpdateAvailable] = useState<GithubReleaseInfo | null>(null);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (!IS_CLIENT_APK) return;
    let active = true;
    const checkForUpdates = async () => {
      try {
        const res = await fetch('https://api.github.com/repos/igdma/IGDMA-CRM-APP/releases/latest', {
          headers: { Accept: 'application/vnd.github+json' },
        });
        if (!res.ok) return;
        const data = (await res.json()) as GithubReleaseInfo;
        if (!active || !data || !data.tag_name) return;
        const latestTag = data.tag_name.replace(/^v/, '').trim();
        const curTag = currentVersion.replace(/^v/, '').trim();
        if (latestTag && latestTag !== curTag) {
          setUpdateAvailable(data);
        }
      } catch {
        // Non-blocking update check
      }
    };
    void checkForUpdates();
    return () => {
      active = false;
    };
  }, [currentVersion]);

  if (!updateAvailable || dismissed) return null;

  const apkAsset = (updateAvailable.assets || []).find((a) => a.name.endsWith('.apk')) || {
    name: 'iClient APK',
    browser_download_url: updateAvailable.html_url,
  };

  return (
    <aside
      aria-label="App Update Available"
      className="bg-blue-600 text-white px-4 py-2.5 flex items-center justify-between gap-3 text-xs font-medium shadow-sm z-50 shrink-0 safe-top"
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <ArrowUpCircle className="w-4 h-4 shrink-0 animate-pulse" />
        <p className="truncate">
          <strong className="font-semibold">New version {updateAvailable.tag_name} available!</strong> Update your iClient APK for the latest features.
        </p>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={() => openSafeExternalUrl(apkAsset.browser_download_url)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white text-blue-700 hover:bg-blue-50 text-xs font-bold transition-colors shadow-2xs"
        >
          <Download className="w-3.5 h-3.5" />
          Download Update
        </button>
        <button
          type="button"
          onClick={() => setDismissed(true)}
          aria-label="Dismiss update notification"
          className="w-7 h-7 rounded-lg flex items-center justify-center text-white/80 hover:text-white hover:bg-blue-700 transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </aside>
  );
};
