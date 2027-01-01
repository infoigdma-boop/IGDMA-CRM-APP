import React, { useEffect, useMemo, useState } from 'react';
import { RefreshCw, Smartphone, X } from 'lucide-react';
import { CLIENT_APK_ALLOWED_TABS } from '../../config/appMode';
import { CURRENT_APK_VERSION } from '../../services/apkUpdateService';
import type { AppTab } from '../../types/crm';

type PreviewScreen = 'portal' | 'guest' | 'signin';
type DevicePreset = 'standard' | 'large';

const PREVIEW_TABS: { id: AppTab; label: string }[] = [
  { id: 'feed', label: 'Feed' },
  { id: 'projects', label: 'Projects' },
  { id: 'workdiary', label: 'Work Diary' },
  { id: 'ichat', label: 'iChat' },
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'services', label: 'Services' },
  { id: 'orders', label: 'Orders' },
  { id: 'finance', label: 'Finance' },
  { id: 'notifications', label: 'Notifications' },
  { id: 'settings', label: 'Settings' },
];

interface MobileApkPreviewModalProps {
  open: boolean;
  onClose: () => void;
  initialTab?: AppTab;
  initialGuest?: boolean;
  initialAuth?: 'signin' | 'signup' | null;
}

export const MobileApkPreviewModal: React.FC<MobileApkPreviewModalProps> = ({
  open,
  onClose,
  initialTab = 'feed',
  initialGuest = false,
  initialAuth = null,
}) => {
  const safeInitialTab: AppTab = CLIENT_APK_ALLOWED_TABS.has(initialTab) ? initialTab : 'feed';

  const [screenMode, setScreenMode] = useState<PreviewScreen>(() =>
    initialAuth ? 'signin' : initialGuest ? 'guest' : 'portal',
  );
  const [targetTab, setTargetTab] = useState<AppTab>(safeInitialTab);
  const [deviceSize, setDeviceSize] = useState<DevicePreset>('standard');
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    if (!open) return;
    setTargetTab(CLIENT_APK_ALLOWED_TABS.has(initialTab) ? initialTab : 'feed');
    setScreenMode(initialAuth ? 'signin' : initialGuest ? 'guest' : 'portal');
  }, [open, initialTab, initialGuest, initialAuth]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const iframeSrc = useMemo(() => {
    if (typeof window === 'undefined') return '';
    const url = new URL(window.location.origin + window.location.pathname);
    url.searchParams.set('apk', '1');
    url.searchParams.set('apkEmbed', '1');
    if (screenMode !== 'portal') {
      url.searchParams.set('apkGuest', '1');
    }
    if (screenMode === 'signin') {
      url.searchParams.set('apkAuth', 'signin');
    }
    url.hash = `#/${targetTab}`;
    return url.toString();
  }, [screenMode, targetTab]);

  if (!open) return null;

  const frameWidth = deviceSize === 'large' ? 412 : 390;
  const frameHeight = deviceSize === 'large' ? 892 : 844;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="iClient Mobile APK Preview"
      className="no-print fixed inset-0 z-[95] bg-slate-950/90 backdrop-blur-sm flex flex-col overflow-hidden"
    >
      {/* Top Preview Studio Control Bar */}
      <header className="shrink-0 border-b border-slate-800 bg-slate-900/95 px-3 sm:px-5 py-2.5 flex flex-wrap items-center justify-between gap-2.5 text-white">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="w-8 h-8 rounded-lg bg-blue-600/20 border border-blue-500/30 text-blue-400 flex items-center justify-center shrink-0">
            <Smartphone className="w-4 h-4" />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="font-display text-sm font-bold tracking-tight truncate">
                iClient Mobile APK Preview
              </h2>
              <span className="px-2 py-0.5 rounded-full bg-slate-800 border border-slate-700 font-mono text-[10px] font-semibold text-sky-300 tabular-nums shrink-0">
                v{CURRENT_APK_VERSION}
              </span>
            </div>
            <p className="hidden sm:block text-[11px] text-slate-400 truncate">
              Interactive Android WebView preview ({frameWidth}×{frameHeight})
            </p>
          </div>
        </div>

        {/* Screen Mode Pills (999px rounded-full) */}
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="inline-flex items-center gap-1 p-1 rounded-full bg-slate-800 border border-slate-700">
            <button
              type="button"
              onClick={() => setScreenMode('portal')}
              className={`px-3 py-1 rounded-full text-[11px] font-semibold whitespace-nowrap transition-colors ${
                screenMode === 'portal'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              Portal App
            </button>
            <button
              type="button"
              onClick={() => setScreenMode('guest')}
              className={`px-3 py-1 rounded-full text-[11px] font-semibold whitespace-nowrap transition-colors ${
                screenMode === 'guest'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              Guest Feed
            </button>
            <button
              type="button"
              onClick={() => setScreenMode('signin')}
              className={`px-3 py-1 rounded-full text-[11px] font-semibold whitespace-nowrap transition-colors ${
                screenMode === 'signin'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              Sign-In Screen
            </button>
          </div>

          {screenMode === 'portal' && (
            <select
              aria-label="Jump to iClient tab"
              value={targetTab}
              onChange={(e) => setTargetTab(e.target.value as AppTab)}
              className="h-8 px-2.5 rounded-lg bg-slate-800 border border-slate-700 text-xs font-medium text-slate-100 focus:outline-none focus:border-blue-500"
            >
              {PREVIEW_TABS.map((t) => (
                <option key={t.id} value={t.id}>
                  Tab: {t.label}
                </option>
              ))}
            </select>
          )}

          <div className="hidden md:inline-flex items-center gap-1 p-1 rounded-full bg-slate-800 border border-slate-700">
            <button
              type="button"
              onClick={() => setDeviceSize('standard')}
              className={`px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap transition-colors ${
                deviceSize === 'standard'
                  ? 'bg-slate-700 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              390px
            </button>
            <button
              type="button"
              onClick={() => setDeviceSize('large')}
              className={`px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap transition-colors ${
                deviceSize === 'large'
                  ? 'bg-slate-700 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              412px
            </button>
          </div>

          <button
            type="button"
            onClick={() => setReloadNonce((n) => n + 1)}
            title="Reload APK preview"
            className="h-8 px-2.5 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium inline-flex items-center gap-1.5 transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Reload</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="h-8 px-3 rounded-lg bg-slate-100 hover:bg-white text-slate-900 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
          >
            <X className="w-3.5 h-3.5" />
            <span>Exit Preview</span>
          </button>
        </div>
      </header>

      {/* Phone Viewport Container */}
      <div className="flex-1 min-h-0 overflow-auto flex items-center justify-center p-0 md:p-5">
        <div
          className="relative w-full h-full md:w-auto md:h-auto flex flex-col bg-slate-900 md:rounded-[40px] md:border-[6px] md:border-slate-800 md:shadow-[0_24px_80px_rgba(0,0,0,0.65)] overflow-hidden"
          style={
            typeof window !== 'undefined' && window.innerWidth >= 768
              ? {
                  width: `${frameWidth + 12}px`,
                  height: `min(${frameHeight + 36}px, calc(100dvh - 96px))`,
                }
              : undefined
          }
        >
          {/* Realistic Android Status Bezel Bar (Desktop frame only) */}
          <div className="hidden md:flex shrink-0 h-7 bg-slate-950 px-5 items-center justify-between text-[10px] font-mono text-slate-400 select-none border-b border-slate-800/80">
            <span>iClient APK</span>
            <span className="w-16 h-3 rounded-full bg-slate-800 flex items-center justify-center">
              <span className="w-1.5 h-1.5 rounded-full bg-slate-600" />
            </span>
            <span>Android</span>
          </div>

          {/* Live Isolated Mobile Viewport */}
          <iframe
            key={`${iframeSrc}-${reloadNonce}`}
            src={iframeSrc}
            title="iClient Mobile APK Preview"
            className="w-full flex-1 min-h-0 border-0 bg-white dark:bg-slate-950"
          />
        </div>
      </div>
    </div>
  );
};
