import { useEffect, useState } from 'react';
import type { AppTab } from '../types/crm';

export const IS_CLIENT_APK = import.meta.env.VITE_CLIENT_ONLY === 'true';

export const ICLIENT_APP_NAME = 'iClient';

export const APK_PREVIEW_EVENT = 'iclient:apk-preview-modal';

export const CLIENT_APK_ALLOWED_TABS = new Set<AppTab>([
  'feed',
  'dashboard',
  'client_ai',
  'services',
  'audits',
  'proposals',
  'orders',
  'clients',
  'projects',
  'tasks',
  'reports',
  'workdiary',
  'files',
  'finance',
  'approvals',
  'ichat',
  'notifications',
  'settings',
]);

export const ICLIENT_DEFAULT_CUSTOM_TABS: [AppTab, AppTab, AppTab] = [
  'projects',
  'workdiary',
  'ichat',
];

export const ICLIENT_BOTTOM_TAB_IDS: AppTab[] = [
  'feed',
  ...ICLIENT_DEFAULT_CUSTOM_TABS,
];

export const ICLIENT_CUSTOMIZABLE_TABS: AppTab[] = Array.from(CLIENT_APK_ALLOWED_TABS).filter(
  (t) => t !== 'feed',
);

export const BOTTOM_TABS_CHANGED_EVENT = 'iclient:bottom-tabs-changed';
const BOTTOM_TABS_STORAGE_PREFIX = 'iclient_bottom_tabs_';

export function sanitizeCustomApkBottomTabs(
  raw: unknown,
  allowedPool: Set<AppTab> = CLIENT_APK_ALLOWED_TABS,
): [AppTab, AppTab, AppTab] {
  const input = Array.isArray(raw) ? raw : [];
  const chosen: AppTab[] = [];
  const seen = new Set<AppTab>(['feed']);

  for (const item of input) {
    if (typeof item !== 'string') continue;
    const candidate = item as AppTab;
    if (candidate === 'feed' || seen.has(candidate)) continue;
    if (!allowedPool.has(candidate) || !CLIENT_APK_ALLOWED_TABS.has(candidate)) continue;
    chosen.push(candidate);
    seen.add(candidate);
    if (chosen.length === 3) break;
  }

  const fallbackOrder = [...ICLIENT_DEFAULT_CUSTOM_TABS, ...ICLIENT_CUSTOMIZABLE_TABS];
  for (const fb of fallbackOrder) {
    if (chosen.length === 3) break;
    if (fb === 'feed' || seen.has(fb)) continue;
    if (!allowedPool.has(fb)) continue;
    chosen.push(fb);
    seen.add(fb);
  }

  return [
    chosen[0] || ICLIENT_DEFAULT_CUSTOM_TABS[0],
    chosen[1] || ICLIENT_DEFAULT_CUSTOM_TABS[1],
    chosen[2] || ICLIENT_DEFAULT_CUSTOM_TABS[2],
  ];
}

export function getCustomApkBottomTabs(uid?: string): [AppTab, AppTab, AppTab] {
  if (typeof window === 'undefined') return [...ICLIENT_DEFAULT_CUSTOM_TABS];
  try {
    const key = `${BOTTOM_TABS_STORAGE_PREFIX}${uid || 'default'}`;
    const raw = window.localStorage.getItem(key);
    if (!raw) return [...ICLIENT_DEFAULT_CUSTOM_TABS];
    return sanitizeCustomApkBottomTabs(JSON.parse(raw));
  } catch {
    return [...ICLIENT_DEFAULT_CUSTOM_TABS];
  }
}

export function saveCustomApkBottomTabs(tabs: AppTab[], uid?: string): [AppTab, AppTab, AppTab] {
  const clean = sanitizeCustomApkBottomTabs(tabs);
  if (typeof window !== 'undefined') {
    try {
      const key = `${BOTTOM_TABS_STORAGE_PREFIX}${uid || 'default'}`;
      window.localStorage.setItem(key, JSON.stringify(clean));
    } catch {
      // ignore storage quota errors
    }
    window.dispatchEvent(new CustomEvent(BOTTOM_TABS_CHANGED_EVENT, { detail: { uid, tabs: clean } }));
  }
  return clean;
}

export function resetCustomApkBottomTabs(uid?: string): [AppTab, AppTab, AppTab] {
  return saveCustomApkBottomTabs([...ICLIENT_DEFAULT_CUSTOM_TABS], uid);
}

export function useCustomApkBottomTabs(uid?: string): [
  [AppTab, AppTab, AppTab],
  (next: AppTab[]) => [AppTab, AppTab, AppTab],
  () => [AppTab, AppTab, AppTab],
] {
  const [tabs, setTabs] = useState<[AppTab, AppTab, AppTab]>(() => getCustomApkBottomTabs(uid));

  useEffect(() => {
    setTabs(getCustomApkBottomTabs(uid));
  }, [uid]);

  useEffect(() => {
    const onChanged = () => setTabs(getCustomApkBottomTabs(uid));
    window.addEventListener(BOTTOM_TABS_CHANGED_EVENT, onChanged);
    window.addEventListener('storage', onChanged);
    return () => {
      window.removeEventListener(BOTTOM_TABS_CHANGED_EVENT, onChanged);
      window.removeEventListener('storage', onChanged);
    };
  }, [uid]);

  return [
    tabs,
    (next: AppTab[]) => saveCustomApkBottomTabs(next, uid),
    () => resetCustomApkBottomTabs(uid),
  ];
}

function getSearchParams(): URLSearchParams {
  if (typeof window === 'undefined') return new URLSearchParams();
  return new URLSearchParams(window.location.search);
}

function getHashParam(key: string): string | null {
  if (typeof window === 'undefined') return null;
  const raw = (window.location.hash || '').replace(/^#/, '');
  const qIdx = raw.indexOf('?');
  if (qIdx === -1) return null;
  return new URLSearchParams(raw.slice(qIdx + 1)).get(key);
}

export function isStrictClientApk(): boolean {
  if (IS_CLIENT_APK) return true;
  if (typeof window !== 'undefined' && Boolean(window.iClientAndroid)) return true;
  return false;
}

export function isApkEmbedFrame(): boolean {
  return getSearchParams().get('apkEmbed') === '1';
}

export function isApkGuestPreview(): boolean {
  if (isStrictClientApk()) return false;
  return getSearchParams().get('apkGuest') === '1';
}

export function getApkPreviewInitialAuth(): 'signin' | 'signup' | null {
  if (isStrictClientApk()) return null;
  const val = getSearchParams().get('apkAuth');
  return val === 'signin' || val === 'signup' ? val : null;
}

export function isApkPreviewActive(): boolean {
  if (isStrictClientApk()) return false;
  const sp = getSearchParams();
  const sApk = sp.get('apk');
  if (sApk === '1' || sApk === 'true' || sp.get('apkEmbed') === '1') {
    return true;
  }
  const hApk = getHashParam('apk');
  return hApk === '1' || hApk === 'true';
}

export function isClientApkActive(): boolean {
  return isStrictClientApk() || isApkPreviewActive();
}

export function requestOpenMobileApkPreview(options?: {
  tab?: AppTab;
  guest?: boolean;
  auth?: 'signin' | 'signup';
}): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(APK_PREVIEW_EVENT, { detail: options || {} }));
}

export function useIsClientApk(): {
  isClientApk: boolean;
  isStrictApk: boolean;
  isPreviewApk: boolean;
  isApkEmbed: boolean;
  isApkGuest: boolean;
} {
  const readState = () => {
    const strict = isStrictClientApk();
    const preview = isApkPreviewActive();
    return {
      isClientApk: strict || preview,
      isStrictApk: strict,
      isPreviewApk: preview,
      isApkEmbed: isApkEmbedFrame(),
      isApkGuest: isApkGuestPreview(),
    };
  };

  const [state, setState] = useState(readState);

  useEffect(() => {
    const sync = () => {
      const next = readState();
      setState((prev) =>
        prev.isClientApk === next.isClientApk &&
        prev.isStrictApk === next.isStrictApk &&
        prev.isPreviewApk === next.isPreviewApk &&
        prev.isApkEmbed === next.isApkEmbed &&
        prev.isApkGuest === next.isApkGuest
          ? prev
          : next,
      );
    };
    window.addEventListener('popstate', sync);
    window.addEventListener('hashchange', sync);
    window.addEventListener('iclient:querychange', sync);
    return () => {
      window.removeEventListener('popstate', sync);
      window.removeEventListener('hashchange', sync);
      window.removeEventListener('iclient:querychange', sync);
    };
  }, []);

  return state;
}
