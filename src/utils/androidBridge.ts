import { IS_CLIENT_APK } from '../config/appMode';

interface NativeIClientBridge {
  setSystemBarsTheme?: (isDark: boolean) => void;
  printDocument?: (title: string) => void;
  saveBase64File?: (filename: string, mimeType: string, base64Payload: string) => void;
  openExternalUrl?: (url: string) => void;
}

declare global {
  interface Window {
    iClientAndroid?: NativeIClientBridge;
    __iClientBack?: () => 'handled' | 'pass';
  }
}

export function isAndroidNativeShell(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(window.iClientAndroid);
}

export function isClientApkRuntime(): boolean {
  return IS_CLIENT_APK || isAndroidNativeShell();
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
