import { doc, getDoc } from 'firebase/firestore';
import { db } from '../config/firebase';
import { getNativeAppVersion } from '../utils/androidBridge';
import type { ClientAppReleaseConfig } from '../types/crm';

export const CURRENT_APK_VERSION = '1.3.0';
export const CURRENT_APK_VERSION_CODE = 10;

export const APK_UPDATE_MODAL_EVENT = 'iclient:open-apk-update';
export const APK_UPDATE_STATE_EVENT = 'iclient:apk-update-state';

const GITHUB_CACHE_KEY = 'iclient_github_release_cache_v1';
const GITHUB_CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes to avoid hitting unauthenticated GitHub rate limits

export interface ApkReleaseCandidate {
  version: string;
  versionCode?: number;
  downloadUrl: string;
  releaseNotes?: string;
  publishedAt?: string;
  updatedAtMs?: number;
  sizeBytes?: number;
  source: 'github' | 'firebase';
  tagName?: string;
}

export function getReleaseDismissKey(candidate: ApkReleaseCandidate): string {
  return `${candidate.version}#${candidate.versionCode ?? 0}#${candidate.updatedAtMs ?? 0}`;
}

export interface GitHubCheckResult {
  status:
    | 'found'
    | 'up_to_date'
    | 'rate_limited'
    | 'private_or_missing'
    | 'not_configured'
    | 'error';
  repo: string;
  latestCandidate: ApkReleaseCandidate | null;
  message: string;
  checkedAt: number;
}

export interface FirebaseCheckResult {
  status: 'found' | 'up_to_date' | 'none' | 'error';
  candidate: ApkReleaseCandidate | null;
  message: string;
  checkedAt: number;
}

export interface ApkUpdateSummary {
  installedVersion: string;
  installedCode: number;
  githubRepo: string;
  bestUpdate: ApkReleaseCandidate | null;
  hasUpdate: boolean;
  github: GitHubCheckResult;
  firebase: FirebaseCheckResult;
}

interface GitHubReleaseAssetApi {
  name?: string;
  browser_download_url?: string;
  size?: number;
}

interface GitHubReleaseApi {
  tag_name?: string;
  name?: string;
  body?: string;
  draft?: boolean;
  prerelease?: boolean;
  published_at?: string;
  assets?: GitHubReleaseAssetApi[];
}

export function getInstalledApkVersion(): { version: string; versionCode: number } {
  const nativeInfo = getNativeAppVersion();
  return {
    version: nativeInfo?.versionName || CURRENT_APK_VERSION,
    versionCode: nativeInfo?.versionCode || CURRENT_APK_VERSION_CODE,
  };
}

export function getConfiguredGitHubRepo(): string {
  return (import.meta.env.VITE_GITHUB_REPO || '').trim();
}

export function parseSemver(input: string): number[] | null {
  const cleaned = (input || '')
    .trim()
    .replace(/^client-apk-v/i, '')
    .replace(/^v/i, '')
    .split('-')[0];
  if (!/^\d+(\.\d+)*$/.test(cleaned)) return null;
  return cleaned.split('.').map((part) => Number.parseInt(part, 10));
}

export function normalizeVersionLabel(input: string): string {
  const parsed = parseSemver(input);
  return parsed ? parsed.join('.') : (input || '').trim().replace(/^v/i, '');
}

export function compareSemver(a: string, b: string): number {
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

export function isSafeHttpsUrl(raw: string): boolean {
  try {
    const parsed = new URL((raw || '').trim());
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function isCandidateNewer(
  candidate: ApkReleaseCandidate | null,
  installedVersion: string,
  installedCode: number,
): boolean {
  if (!candidate || !candidate.version || !isSafeHttpsUrl(candidate.downloadUrl)) {
    return false;
  }
  const semverCmp = compareSemver(candidate.version, installedVersion);
  if (semverCmp > 0) return true;
  if (
    semverCmp === 0 &&
    installedCode > 0 &&
    typeof candidate.versionCode === 'number' &&
    candidate.versionCode > installedCode
  ) {
    return true;
  }
  return false;
}

export function pickNewerCandidate(
  a: ApkReleaseCandidate | null,
  b: ApkReleaseCandidate | null,
): ApkReleaseCandidate | null {
  if (!a) return b;
  if (!b) return a;
  const cmp = compareSemver(a.version, b.version);
  if (cmp > 0) return a;
  if (cmp < 0) return b;
  const codeA = a.versionCode ?? 0;
  const codeB = b.versionCode ?? 0;
  if (codeB > codeA) return b;
  if (codeA > codeB) return a;
  // Prefer GitHub when equal since it may include APK byte size & direct GitHub release metadata
  return a.source === 'github' ? a : b;
}

export function formatApkSize(bytes?: number): string | null {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return null;
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  const kb = Math.max(1, Math.round(bytes / 1024));
  return `${kb} KB`;
}

export function evaluateFirebaseReleaseData(
  data: Partial<ClientAppReleaseConfig> | null | undefined,
  installedVersion: string,
  installedCode: number,
  treatPublishedAsAvailable = false,
): FirebaseCheckResult {
  const checkedAt = Date.now();
  if (!data) {
    return {
      status: 'none',
      candidate: null,
      message: 'No Firebase release published yet.',
      checkedAt,
    };
  }
  const rawVer = typeof data.version === 'string' ? data.version.trim() : '';
  const downloadUrl = typeof data.downloadUrl === 'string' ? data.downloadUrl.trim() : '';
  const versionCode = typeof data.versionCode === 'number' ? data.versionCode : undefined;
  const updatedAtMs =
    typeof data.updatedAt?.toMillis === 'function' ? data.updatedAt.toMillis() : undefined;

  if (!rawVer || !parseSemver(rawVer) || !isSafeHttpsUrl(downloadUrl)) {
    return {
      status: 'none',
      candidate: null,
      message: 'No valid Firebase APK release found.',
      checkedAt,
    };
  }

  const candidate: ApkReleaseCandidate = {
    version: normalizeVersionLabel(rawVer),
    versionCode,
    downloadUrl,
    releaseNotes: typeof data.releaseNotes === 'string' ? data.releaseNotes.trim() : undefined,
    updatedAtMs,
    source: 'firebase',
  };

  if (treatPublishedAsAvailable || isCandidateNewer(candidate, installedVersion, installedCode)) {
    return {
      status: 'found',
      candidate,
      message: `Firebase release v${candidate.version} is available.`,
      checkedAt,
    };
  }

  return {
    status: 'up_to_date',
    candidate,
    message: `Latest Firebase release is v${candidate.version} (up to date).`,
    checkedAt,
  };
}

export async function fetchFirebaseApkRelease(
  treatPublishedAsAvailable = false,
): Promise<FirebaseCheckResult> {
  const { version: installedVersion, versionCode: installedCode } = getInstalledApkVersion();
  try {
    const snap = await getDoc(doc(db, 'crm_settings', 'client_app_release'));
    if (!snap.exists()) {
      return evaluateFirebaseReleaseData(
        null,
        installedVersion,
        installedCode,
        treatPublishedAsAvailable,
      );
    }
    return evaluateFirebaseReleaseData(
      snap.data() as Partial<ClientAppReleaseConfig>,
      installedVersion,
      installedCode,
      treatPublishedAsAvailable,
    );
  } catch (err) {
    return {
      status: 'error',
      candidate: null,
      message: err instanceof Error ? err.message : 'Unable to reach Firebase release feed.',
      checkedAt: Date.now(),
    };
  }
}

function readGitHubCache(repo: string): GitHubCheckResult | null {
  try {
    const raw = localStorage.getItem(GITHUB_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as GitHubCheckResult;
    if (!parsed || parsed.repo !== repo) return null;
    if (Date.now() - parsed.checkedAt > GITHUB_CACHE_TTL_MS) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeGitHubCache(result: GitHubCheckResult): void {
  try {
    localStorage.setItem(GITHUB_CACHE_KEY, JSON.stringify(result));
  } catch {
    // Ignore storage errors
  }
}

export function clearGitHubApkCache(): void {
  try {
    localStorage.removeItem(GITHUB_CACHE_KEY);
  } catch {
    // Ignore storage errors
  }
}

function extractReleaseNotesFromBody(body?: string): string | undefined {
  if (!body || !body.trim()) return undefined;
  const firstLine = body
    .split('\n')
    .map((line) => line.replace(/^[#*\->\s]+/, '').trim())
    .find((line) => line.length > 0 && !line.startsWith('**Push this update'));
  return firstLine ? firstLine.slice(0, 260) : undefined;
}

function pickApkReleaseFromGitHubList(
  releases: GitHubReleaseApi[],
): ApkReleaseCandidate | null {
  let best: ApkReleaseCandidate | null = null;

  for (const rel of releases) {
    if (rel.draft) continue;
    const tag = (rel.tag_name || '').trim();
    const assets = Array.isArray(rel.assets) ? rel.assets : [];
    const apkAsset =
      assets.find((a) => (a.name || '').toLowerCase().endsWith('.apk') && isSafeHttpsUrl(a.browser_download_url || '')) ||
      null;
    if (!apkAsset || !apkAsset.browser_download_url) continue;

    // Prefer tags like client-apk-v1.2.3 or v1.2.3, or fallback to asset filename iClient-v1.2.3.apk
    let parsedSemver = parseSemver(tag);
    if (!parsedSemver && apkAsset.name) {
      const m = apkAsset.name.match(/v?(\d+(?:\.\d+)+)/i);
      if (m) parsedSemver = parseSemver(m[1]);
    }
    if (!parsedSemver) continue;

    const candidate: ApkReleaseCandidate = {
      version: parsedSemver.join('.'),
      downloadUrl: apkAsset.browser_download_url.trim(),
      releaseNotes: extractReleaseNotesFromBody(rel.body),
      publishedAt: rel.published_at,
      sizeBytes: typeof apkAsset.size === 'number' ? apkAsset.size : undefined,
      source: 'github',
      tagName: tag,
    };

    best = pickNewerCandidate(best, candidate);
  }

  return best;
}

export async function fetchGitHubApkRelease(forceRefresh = false): Promise<GitHubCheckResult> {
  const repo = getConfiguredGitHubRepo();
  const { version: installedVersion, versionCode: installedCode } = getInstalledApkVersion();

  if (!repo || !/^[^/\s]+\/[^/\s]+$/.test(repo)) {
    return {
      status: 'not_configured',
      repo: repo || '',
      latestCandidate: null,
      message: 'GitHub repository link activates automatically in GitHub Actions APK builds.',
      checkedAt: Date.now(),
    };
  }

  if (!forceRefresh) {
    const cached = readGitHubCache(repo);
    if (cached) {
      if (cached.latestCandidate && isCandidateNewer(cached.latestCandidate, installedVersion, installedCode)) {
        return { ...cached, status: 'found' };
      }
      if (cached.latestCandidate) {
        return { ...cached, status: 'up_to_date' };
      }
      return cached;
    }
  }

  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=10`, {
      headers: {
        Accept: 'application/vnd.github+json',
      },
    });

    if (res.status === 403 || res.status === 429) {
      const result: GitHubCheckResult = {
        status: 'rate_limited',
        repo,
        latestCandidate: null,
        message: 'GitHub API rate limit reached for this network. Firebase updates still work immediately.',
        checkedAt: Date.now(),
      };
      writeGitHubCache(result);
      return result;
    }

    if (res.status === 404 || res.status === 401) {
      const result: GitHubCheckResult = {
        status: 'private_or_missing',
        repo,
        latestCandidate: null,
        message: 'GitHub releases are private or none published yet. Using Firebase update channel.',
        checkedAt: Date.now(),
      };
      writeGitHubCache(result);
      return result;
    }

    if (!res.ok) {
      return {
        status: 'error',
        repo,
        latestCandidate: null,
        message: `GitHub returned HTTP ${res.status}.`,
        checkedAt: Date.now(),
      };
    }

    const list = (await res.json()) as GitHubReleaseApi[];
    const candidate = pickApkReleaseFromGitHubList(Array.isArray(list) ? list : []);
    if (!candidate) {
      const result: GitHubCheckResult = {
        status: 'up_to_date',
        repo,
        latestCandidate: null,
        message: 'No APK releases published on GitHub yet.',
        checkedAt: Date.now(),
      };
      writeGitHubCache(result);
      return result;
    }

    const newer = isCandidateNewer(candidate, installedVersion, installedCode);
    const result: GitHubCheckResult = {
      status: newer ? 'found' : 'up_to_date',
      repo,
      latestCandidate: candidate,
      message: newer
        ? `GitHub APK v${candidate.version} is ready to download.`
        : `GitHub latest is v${candidate.version} (you are up to date).`,
      checkedAt: Date.now(),
    };
    writeGitHubCache(result);
    return result;
  } catch (err) {
    return {
      status: 'error',
      repo,
      latestCandidate: null,
      message: err instanceof Error ? err.message : 'Network error checking GitHub releases.',
      checkedAt: Date.now(),
    };
  }
}

export function requestOpenApkUpdateModal(forceCheck = false, forcePreview = false): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent(APK_UPDATE_MODAL_EVENT, { detail: { forceCheck, forcePreview } }),
  );
}

let lastPublishedSummary: ApkUpdateSummary | null = null;

export function getLastApkUpdateSummary(): ApkUpdateSummary | null {
  return lastPublishedSummary;
}

export function publishApkUpdateState(summary: ApkUpdateSummary): void {
  lastPublishedSummary = summary;
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(APK_UPDATE_STATE_EVENT, { detail: summary }));
}
