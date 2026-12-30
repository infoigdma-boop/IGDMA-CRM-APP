import React, { useCallback, useEffect, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import {
  ArrowUpCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  GitBranch,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import { db } from '../../config/firebase';
import { IS_CLIENT_APK } from '../../config/appMode';
import { useAuth } from '../../context/AuthContext';
import {
  APK_UPDATE_MODAL_EVENT,
  CURRENT_APK_VERSION,
  CURRENT_APK_VERSION_CODE,
  evaluateFirebaseReleaseData,
  fetchFirebaseApkRelease,
  fetchGitHubApkRelease,
  formatApkSize,
  getConfiguredGitHubRepo,
  getInstalledApkVersion,
  getReleaseDismissKey,
  pickNewerCandidate,
  publishApkUpdateState,
  type ApkReleaseCandidate,
  type ApkUpdateSummary,
  type FirebaseCheckResult,
  type GitHubCheckResult,
} from '../../services/apkUpdateService';
import {
  downloadAndInstallClientApk,
  isAndroidNativeShell,
  notifyAndroidUpdate,
  openSafeExternalUrl,
  type NativeApkInstallStatus,
} from '../../utils/androidBridge';
import type { ClientAppReleaseConfig } from '../../types/crm';

interface UpdateBannerProps {
  currentVersion?: string;
}

const DISMISSED_VERSION_KEY = 'iclient_dismissed_update_v';

function readDismissedVersion(): string | null {
  try {
    return localStorage.getItem(DISMISSED_VERSION_KEY);
  } catch {
    return null;
  }
}

function writeDismissedVersion(versionKey: string): void {
  try {
    localStorage.setItem(DISMISSED_VERSION_KEY, versionKey);
  } catch {
    // Ignore storage errors
  }
}

/**
 * In-APK & Client Portal update manager backed by real-time Firestore
 * (`crm_settings/client_app_release`) and on-demand / cached GitHub Releases.
 * Automatically pops up when a newer APK is published inside iClient APK
 * or when a Client signs in on the web portal, and supports Admin previewing.
 */
export const ClientUpdateBanner: React.FC<UpdateBannerProps> = ({
  currentVersion = CURRENT_APK_VERSION,
}) => {
  const { firebaseUser, profile, loading: authLoading } = useAuth();
  const isApkRuntime = IS_CLIENT_APK || isAndroidNativeShell();
  const isClientAccount = !authLoading && profile?.role === 'Client';
  const isAndroidWebGuest =
    !authLoading &&
    !firebaseUser &&
    typeof navigator !== 'undefined' &&
    /android/i.test(navigator.userAgent || '');

  const autoCheckActive = isApkRuntime || isClientAccount || isAndroidWebGuest;
  const treatFirebaseAsAvailable = !isApkRuntime;

  const [{ version: installedVersion, versionCode: installedCode }, setInstalledInfo] = useState(() => {
    const info = getInstalledApkVersion();
    return {
      version: info.version || currentVersion || CURRENT_APK_VERSION,
      versionCode: info.versionCode || CURRENT_APK_VERSION_CODE,
    };
  });

  const [firebaseResult, setFirebaseResult] = useState<FirebaseCheckResult>(() => ({
    status: 'none',
    candidate: null,
    message: 'Checking Firebase release channel...',
    checkedAt: Date.now(),
  }));

  const [githubResult, setGithubResult] = useState<GitHubCheckResult>(() => ({
    status: getConfiguredGitHubRepo() ? 'up_to_date' : 'not_configured',
    repo: getConfiguredGitHubRepo(),
    latestCandidate: null,
    message: getConfiguredGitHubRepo()
      ? 'Ready to check GitHub releases.'
      : 'GitHub repository link activates automatically in GitHub-built APKs.',
    checkedAt: Date.now(),
  }));

  const [checkingAll, setCheckingAll] = useState(false);
  const [popupOpen, setPopupOpen] = useState(false);
  const [manualPreviewMode, setManualPreviewMode] = useState(false);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [installPhase, setInstallPhase] = useState<NativeApkInstallStatus | null>(null);
  const [installMessage, setInstallMessage] = useState<string | null>(null);

  const listenerActive = autoCheckActive || popupOpen || manualPreviewMode;

  useEffect(() => {
    const info = getInstalledApkVersion();
    setInstalledInfo({
      version: info.version || currentVersion || CURRENT_APK_VERSION,
      versionCode: info.versionCode || CURRENT_APK_VERSION_CODE,
    });
  }, [currentVersion]);

  const bestUpdate: ApkReleaseCandidate | null = pickNewerCandidate(
    firebaseResult.status === 'found' ? firebaseResult.candidate : null,
    githubResult.status === 'found' ? githubResult.latestCandidate : null,
  );

  // Sync live state to AppShell More menu & GuestFeedShell
  useEffect(() => {
    if (!listenerActive) return;
    const summary: ApkUpdateSummary = {
      installedVersion,
      installedCode,
      githubRepo: githubResult.repo,
      bestUpdate,
      hasUpdate: Boolean(bestUpdate),
      github: githubResult,
      firebase: firebaseResult,
    };
    publishApkUpdateState(summary);
  }, [listenerActive, installedVersion, installedCode, bestUpdate, githubResult, firebaseResult]);

  // Trigger native Android notification & auto-open update popup when a new APK is detected
  useEffect(() => {
    if (!autoCheckActive || !bestUpdate) return;
    if (isApkRuntime) {
      notifyAndroidUpdate(bestUpdate.version, bestUpdate.downloadUrl);
    }

    const dismissKey = getReleaseDismissKey(bestUpdate);
    if (readDismissedVersion() !== dismissKey) {
      setBannerDismissed(false);
      setPopupOpen(true);
    }
  }, [autoCheckActive, isApkRuntime, bestUpdate]);

  // Real-time Firestore listener (works for signed-in clients, APK users, and Android web guests)
  useEffect(() => {
    if (!listenerActive) return;
    const unsub = onSnapshot(
      doc(db, 'crm_settings', 'client_app_release'),
      (snap) => {
        const evaluated = evaluateFirebaseReleaseData(
          snap.exists() ? (snap.data() as Partial<ClientAppReleaseConfig>) : null,
          installedVersion,
          installedCode,
          treatFirebaseAsAvailable,
        );
        setFirebaseResult(evaluated);
      },
      (err) => {
        setFirebaseResult({
          status: 'error',
          candidate: null,
          message: err?.message || 'Unable to reach Firebase release channel.',
          checkedAt: Date.now(),
        });
      },
    );
    return () => unsub();
  }, [listenerActive, installedVersion, installedCode, treatFirebaseAsAvailable]);

  // Initial cached GitHub check inside APK (respects 15-min TTL so it never hits rate limits)
  useEffect(() => {
    if (!isApkRuntime) return;
    let active = true;
    void fetchGitHubApkRelease(false).then((res) => {
      if (active) setGithubResult(res);
    });
    return () => {
      active = false;
    };
  }, [isApkRuntime]);

  const runManualCheck = useCallback(
    async (treatFbAsAvailable = treatFirebaseAsAvailable) => {
      setCheckingAll(true);
      setInstallPhase(null);
      setInstallMessage(null);
      try {
        const [fbRes, ghRes] = await Promise.all([
          fetchFirebaseApkRelease(treatFbAsAvailable),
          fetchGitHubApkRelease(true),
        ]);
        setFirebaseResult(fbRes);
        setGithubResult(ghRes);
      } finally {
        setCheckingAll(false);
      }
    },
    [treatFirebaseAsAvailable],
  );

  // Open update modal on demand from More sheet, GuestFeedShell, or Admin Preview
  useEffect(() => {
    const onOpenModal = (evt: Event) => {
      const custom = evt as CustomEvent<{ forceCheck?: boolean; forcePreview?: boolean }>;
      const isPreview = Boolean(custom.detail?.forcePreview);
      if (isPreview) {
        setManualPreviewMode(true);
      }
      setPopupOpen(true);
      if (custom.detail?.forceCheck || isPreview) {
        void runManualCheck(isPreview || treatFirebaseAsAvailable);
      }
    };
    window.addEventListener(APK_UPDATE_MODAL_EVENT, onOpenModal);
    return () => window.removeEventListener(APK_UPDATE_MODAL_EVENT, onOpenModal);
  }, [runManualCheck, treatFirebaseAsAvailable]);

  // Listen to native Android in-APK download/install status events
  useEffect(() => {
    if (!isApkRuntime) return;
    window.__iClientApkUpdateStatus = (status, detail) => {
      setInstallPhase(status);
      setInstallMessage(detail || null);
    };
    return () => {
      window.__iClientApkUpdateStatus = undefined;
    };
  }, [isApkRuntime]);

  if (!autoCheckActive && !popupOpen && !manualPreviewMode) return null;

  const handleLater = () => {
    if (bestUpdate && !manualPreviewMode) {
      writeDismissedVersion(getReleaseDismissKey(bestUpdate));
    }
    setManualPreviewMode(false);
    setPopupOpen(false);
  };

  const handleDismissBanner = () => {
    if (bestUpdate && !manualPreviewMode) {
      writeDismissedVersion(getReleaseDismissKey(bestUpdate));
    }
    setBannerDismissed(true);
  };

  const handleInstallUpdate = () => {
    if (!bestUpdate) return;
    if (!manualPreviewMode) {
      writeDismissedVersion(getReleaseDismissKey(bestUpdate));
    }
    setInstallPhase('downloading');
    setInstallMessage(
      isApkRuntime
        ? `Downloading iClient v${bestUpdate.version}...`
        : `Opening iClient v${bestUpdate.version} APK download...`,
    );
    const mode = downloadAndInstallClientApk(bestUpdate.downloadUrl, bestUpdate.version);
    if (mode === 'browser') {
      setInstallPhase('browser_fallback');
      setInstallMessage('Opened APK download link in your browser.');
    }
  };

  const sizeLabel = bestUpdate ? formatApkSize(bestUpdate.sizeBytes) : null;

  return (
    <>
      {/* Compact top bar when update is available and popup is minimized */}
      {bestUpdate && !popupOpen && !bannerDismissed && (
        <aside
          aria-label="App Update Available"
          className="bg-slate-900 text-white px-4 py-2 border-b border-blue-500/70 flex items-center justify-between gap-2.5 text-xs font-medium z-40 shrink-0 safe-top"
        >
          <button
            type="button"
            onClick={() => setPopupOpen(true)}
            className="flex items-center gap-2 min-w-0 flex-1 text-left"
          >
            <ArrowUpCircle className="w-4 h-4 text-blue-400 shrink-0" />
            <span className="truncate">
              {isApkRuntime ? (
                <>
                  Update <strong className="font-semibold">v{bestUpdate.version}</strong> ready · Tap to install
                </>
              ) : (
                <>
                  iClient Android App <strong className="font-semibold">v{bestUpdate.version}</strong> available · Tap to download
                </>
              )}
            </span>
          </button>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={handleInstallUpdate}
              className="inline-flex items-center gap-1 min-h-[36px] px-3 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold whitespace-nowrap transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              {isApkRuntime ? 'Update' : 'Get APK'}
            </button>
            <button
              type="button"
              onClick={handleDismissBanner}
              aria-label="Dismiss update banner"
              className="min-w-[36px] min-h-[36px] rounded-lg flex items-center justify-center text-slate-300 hover:text-white hover:bg-slate-800 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </aside>
      )}

      {/* Full Update Popup Dialog (auto-opens on detection OR manually from More / Admin Preview) */}
      {popupOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="iClient App Update"
          className="fixed inset-0 z-[90] bg-slate-950/60 backdrop-blur-[2px] flex items-end md:items-center justify-center md:p-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) handleLater();
          }}
        >
          <div className="w-full max-w-md max-h-[90dvh] overflow-y-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-3xl md:rounded-2xl p-5 shadow-2xl space-y-4 safe-bottom">
            {/* Header */}
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${
                    bestUpdate
                      ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400'
                      : 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400'
                  }`}
                >
                  {bestUpdate ? (
                    <ArrowUpCircle className="w-6 h-6" />
                  ) : (
                    <CheckCircle2 className="w-6 h-6" />
                  )}
                </div>
                <div className="min-w-0">
                  <h2 className="font-display text-base font-bold text-slate-900 dark:text-slate-100 leading-tight">
                    {bestUpdate
                      ? isApkRuntime
                        ? `Update Available · v${bestUpdate.version}`
                        : `iClient Android APK · v${bestUpdate.version}`
                      : 'iClient App Updates'}
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                    {isApkRuntime
                      ? `Installed v${installedVersion} · Build ${installedCode}`
                      : bestUpdate
                        ? `Latest mobile release${bestUpdate.versionCode ? ` · Build ${bestUpdate.versionCode}` : ''}`
                        : `Current APK baseline v${installedVersion} · Build ${installedCode}`}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={handleLater}
                aria-label="Close update dialog"
                className="min-w-[44px] min-h-[44px] -mr-2 -mt-2 rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Release details when update is available */}
            {bestUpdate ? (
              <div className="rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 p-4 space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300">
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    {isApkRuntime
                      ? `v${installedVersion} → v${bestUpdate.version}`
                      : `Version ${bestUpdate.version}`}
                  </span>
                  <span className="text-slate-500 dark:text-slate-400 tabular-nums">
                    {bestUpdate.source === 'github' ? 'GitHub Release' : 'Firebase Release'}
                    {sizeLabel ? ` · ${sizeLabel}` : ''}
                  </span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {bestUpdate.releaseNotes ||
                    'Includes the latest iClient features, bug fixes, and performance improvements.'}
                </p>
              </div>
            ) : (
              <div className="rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 p-4 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                {checkingAll
                  ? 'Checking GitHub Releases and Firebase for a newer APK build...'
                  : isApkRuntime
                    ? `You are running the latest available version (v${installedVersion}).`
                    : 'No APK release has been published yet in Admin Control → APK Updates.'}
              </div>
            )}

            {/* Source Check Breakdown (GitHub + Firebase) */}
            <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden text-xs">
              <div className="px-3.5 py-2.5 flex items-start justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  <GitBranch className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-800 dark:text-slate-200">
                      GitHub Releases
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug mt-0.5 break-words">
                      {checkingAll ? 'Checking GitHub...' : githubResult.message}
                    </p>
                  </div>
                </div>
                <span className="shrink-0 font-mono text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
                  {githubResult.latestCandidate ? `v${githubResult.latestCandidate.version}` : '—'}
                </span>
              </div>

              <div className="px-3.5 py-2.5 flex items-start justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  <Sparkles className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-800 dark:text-slate-200">
                      Firebase Release Feed
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug mt-0.5 break-words">
                      {checkingAll ? 'Checking Firebase...' : firebaseResult.message}
                    </p>
                  </div>
                </div>
                <span className="shrink-0 font-mono text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
                  {firebaseResult.candidate ? `v${firebaseResult.candidate.version}` : '—'}
                </span>
              </div>
            </div>

            {/* Live in-APK download/install feedback */}
            {installMessage && (
              <div
                role="status"
                className={`p-3 rounded-xl border text-xs flex items-start gap-2 leading-relaxed ${
                  installPhase === 'error'
                    ? 'border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-200'
                    : installPhase === 'permission_required'
                      ? 'border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200'
                      : 'border-blue-200 dark:border-blue-900 bg-blue-50 dark:bg-blue-950/40 text-blue-800 dark:text-blue-200'
                }`}
              >
                {installPhase === 'permission_required' && (
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                )}
                <span>{installMessage}</span>
              </div>
            )}

            {/* Primary Actions */}
            <div className="space-y-2 pt-1">
              {bestUpdate ? (
                <>
                  <button
                    type="button"
                    disabled={installPhase === 'downloading'}
                    onClick={handleInstallUpdate}
                    className="w-full min-h-[48px] px-4 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
                  >
                    <Download className="w-4 h-4" />
                    <span>
                      {installPhase === 'downloading'
                        ? 'Downloading Update...'
                        : isApkRuntime
                          ? `Download & Update to v${bestUpdate.version}`
                          : `Download iClient APK (v${bestUpdate.version})`}
                    </span>
                  </button>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => openSafeExternalUrl(bestUpdate.downloadUrl)}
                      className="min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-center gap-1.5"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Open in Browser</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleLater}
                      className="min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      Later
                    </button>
                  </div>
                </>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={checkingAll}
                    onClick={() => void runManualCheck(manualPreviewMode || treatFirebaseAsAvailable)}
                    className="min-h-[46px] px-3 rounded-xl bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${checkingAll ? 'animate-spin' : ''}`} />
                    <span>{checkingAll ? 'Checking...' : 'Check Again'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleLater}
                    className="min-h-[46px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    Close
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
};
