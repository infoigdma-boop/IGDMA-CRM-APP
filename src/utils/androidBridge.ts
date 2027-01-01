import { IS_CLIENT_APK, isClientApkActive } from '../config/appMode';

interface NativeIClientBridge {
  setSystemBarsTheme?: (isDark: boolean) => void;
  printDocument?: (title: string) => void;
  saveBase64File?: (filename: string, mimeType: string, base64Payload: string) => void;
  openExternalUrl?: (url: string) => void;
  downloadAndInstallApk?: (url: string, version: string) => void;
  openDownloadedApk?: () => void;
  signInWithGoogle?: (serverClientId: string) => void;
  getAppVersion?: () => string;
  isOnline?: () => boolean;
  showUpdateNotification?: (version: string, downloadUrl: string) => void;
  showAppNotification?: (
    id: string,
    title: string,
    body: string,
    linkTab: string,
    priority: string,
  ) => void;
  areNotificationsEnabled?: () => boolean;
  requestNotificationPermission?: () => void;
  consumePendingEmailSignInLink?: () => string;
  consumePendingNavTab?: () => string;
}

export interface NativeAppVersionInfo {
  versionName: string;
  versionCode: number;
}

export type NativeApkInstallStatus =
  | 'downloading'
  | 'progress'
  | 'installing'
  | 'confirming'
  | 'updated'
  | 'cancelled'
  | 'permission_required'
  | 'browser_fallback'
  | 'error';

declare global {
  interface Window {
    iClientAndroid?: NativeIClientBridge;
    __iClientBack?: () => 'handled' | 'pass';
    __iClientGoogleAuthCallback?: (idToken: string | null, errorMsg: string | null) => void;
    __iClientEmailLinkCallback?: (link: string) => 'consumed' | void;
    __iClientNavigateCallback?: (tab: string) => 'consumed' | void;
    __iClientNotificationPermCallback?: (granted: boolean) => void;
    __iClientApkUpdateStatus?: (status: NativeApkInstallStatus, detail?: string) => void;
    __iClientApkUpdateProgress?: (
      percent: number,
      downloadedBytes: number,
      totalBytes: number,
      label?: string,
    ) => void;
  }
}

export function isAndroidNativeShell(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(window.iClientAndroid);
}

export function isClientApkRuntime(): boolean {
  return isClientApkActive() || Boolean(IS_CLIENT_APK) || isAndroidNativeShell();
}

export function getNativeAppVersion(): NativeAppVersionInfo | null {
  if (typeof window === 'undefined' || !window.iClientAndroid?.getAppVersion) {
    return null;
  }
  try {
    const raw = window.iClientAndroid.getAppVersion();
    const parsed = JSON.parse(raw) as Partial<NativeAppVersionInfo>;
    if (typeof parsed.versionName === 'string' && parsed.versionName.trim()) {
      return {
        versionName: parsed.versionName.trim(),
        versionCode: typeof parsed.versionCode === 'number' ? parsed.versionCode : 0,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function getNativeNetworkStatus(): boolean | null {
  if (typeof window === 'undefined' || !window.iClientAndroid?.isOnline) {
    return null;
  }
  try {
    return Boolean(window.iClientAndroid.isOnline());
  } catch {
    return null;
  }
}

export function notifyAndroidUpdate(version: string, downloadUrl: string): void {
  if (typeof window === 'undefined' || !window.iClientAndroid?.showUpdateNotification) {
    return;
  }
  try {
    window.iClientAndroid.showUpdateNotification(version.trim(), downloadUrl.trim());
  } catch {
    // Ignore outside Android shell
  }
}

export function consumePendingEmailSignInLink(): string | null {
  if (typeof window === 'undefined' || !window.iClientAndroid?.consumePendingEmailSignInLink) {
    return null;
  }
  try {
    const raw = window.iClientAndroid.consumePendingEmailSignInLink();
    return raw && raw.trim() ? raw.trim() : null;
  } catch {
    return null;
  }
}

export function consumePendingNavTab(): string | null {
  if (typeof window === 'undefined' || !window.iClientAndroid?.consumePendingNavTab) {
    return null;
  }
  try {
    const raw = window.iClientAndroid.consumePendingNavTab();
    return raw && raw.trim() ? raw.trim() : null;
  } catch {
    return null;
  }
}

export function notifyAndroidAppAlert(params: {
  id: string;
  title: string;
  body: string;
  linkTab?: string;
  priority?: string;
}): void {
  if (typeof window === 'undefined' || !window.iClientAndroid?.showAppNotification) {
    return;
  }
  try {
    window.iClientAndroid.showAppNotification(
      params.id || '',
      (params.title || '').trim(),
      (params.body || '').trim(),
      (params.linkTab || 'notifications').trim(),
      (params.priority || 'normal').trim(),
    );
  } catch {
    // Ignore outside Android shell
  }
}

export function areAndroidNotificationsEnabled(): boolean | null {
  if (typeof window === 'undefined' || !window.iClientAndroid?.areNotificationsEnabled) {
    return null;
  }
  try {
    return Boolean(window.iClientAndroid.areNotificationsEnabled());
  } catch {
    return null;
  }
}

export function requestAndroidNotificationPermission(): void {
  if (typeof window === 'undefined' || !window.iClientAndroid?.requestNotificationPermission) {
    return;
  }
  try {
    window.iClientAndroid.requestNotificationPermission();
  } catch {
    // Ignore outside Android shell
  }
}

export function buildIClientAuthDeepLink(httpsSignInUrl: string): string {
  return `iclient://auth?link=${encodeURIComponent(httpsSignInUrl)}`;
}

export function signInWithNativeGoogle(serverClientId: string): Promise<string> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !window.iClientAndroid?.signInWithGoogle) {
      reject(new Error('Native Android Google Sign-In bridge is unavailable.'));
      return;
    }
    const cleanClientId = (serverClientId || '').trim();
    if (!cleanClientId) {
      reject(new Error('Google OAuth Web Client ID is missing in Firebase configuration.'));
      return;
    }

    let settled = false;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      window.__iClientGoogleAuthCallback = undefined;
      reject(new Error('Google sign-in timed out. Please try again.'));
    }, 90000);

    window.__iClientGoogleAuthCallback = (idToken, errorMsg) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      window.__iClientGoogleAuthCallback = undefined;
      if (idToken && idToken.trim()) {
        resolve(idToken.trim());
      } else {
        reject(new Error(errorMsg || 'Google sign-in did not complete.'));
      }
    };

    try {
      window.iClientAndroid.signInWithGoogle(cleanClientId);
    } catch (err) {
      if (!settled) {
        settled = true;
        window.clearTimeout(timer);
        window.__iClientGoogleAuthCallback = undefined;
        reject(err instanceof Error ? err : new Error('Failed to launch Google Sign-In.'));
      }
    }
  });
}

export function syncAndroidSystemBars(isDark: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.iClientAndroid?.setSystemBarsTheme?.(Boolean(isDark));
  } catch {
    // Ignore when running outside native Android shell
  }
}

export function triggerNativePrint(title = 'iClient Document'): void {
  if (typeof window === 'undefined') return;
  try {
    if (window.iClientAndroid?.printDocument) {
      window.iClientAndroid.printDocument(title);
      return;
    }
  } catch {
    // Fall through to standard print
  }
  window.print();
}

export function downloadTextFileOnDevice(
  filename: string,
  mimeType: string,
  content: string,
): void {
  if (typeof window === 'undefined') return;
  try {
    if (window.iClientAndroid?.saveBase64File) {
      const bytes = new TextEncoder().encode(content);
      let binary = '';
      for (let i = 0; i < bytes.length; i += 1) {
        binary += String.fromCharCode(bytes[i]);
      }
      window.iClientAndroid.saveBase64File(filename, mimeType, btoa(binary));
      return;
    }
  } catch {
    // Fallback to browser download
  }

  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function openSafeExternalUrl(url: string): void {
  if (typeof window === 'undefined') return;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:' && parsed.protocol !== 'mailto:' && parsed.protocol !== 'tel:') {
      return;
    }
    if (window.iClientAndroid?.openExternalUrl) {
      window.iClientAndroid.openExternalUrl(parsed.toString());
      return;
    }
    window.open(parsed.toString(), '_blank', 'noopener,noreferrer');
  } catch {
    // Ignore invalid URLs
  }
}

export function downloadAndInstallClientApk(url: string, version: string): 'native' | 'browser' {
  if (typeof window === 'undefined') return 'browser';
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') return 'browser';
    if (window.iClientAndroid?.downloadAndInstallApk) {
      window.iClientAndroid.downloadAndInstallApk(parsed.toString(), (version || '').trim());
      return 'native';
    }
  } catch {
    // Fallback below
  }
  openSafeExternalUrl(url);
  return 'browser';
}

export function openDownloadedClientApk(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (window.iClientAndroid?.openDownloadedApk) {
      window.iClientAndroid.openDownloadedApk();
      return true;
    }
  } catch {
    // Ignore outside Android shell
  }
  return false;
}
