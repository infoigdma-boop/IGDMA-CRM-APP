const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const crypto = require('crypto');

const ALLOWED_BUNDLE_FILES = new Set([
  'index.html',
  'bundle.js',
  'styles.css',
  'logo.png',
  'tray-icon.png',
  'firebase-config.json',
]);
const REQUIRED_RENDERER_FILES = ['index.html', 'bundle.js', 'styles.css'];
const MAX_DOWNLOAD_BYTES = 5 * 1024 * 1024; // 5 MB safety limit
const MAX_REDIRECTS = 5;
const MAX_BOOT_ATTEMPTS = 2;
const FETCH_TIMEOUT_MS = 20000;

function compareSemver(a, b) {
  const pa = String(a || '0.0.0').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '0.0.0').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  }
  return 0;
}

function sha256Buffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function copyDirClean(srcDir, dstDir) {
  if (fs.existsSync(dstDir)) {
    fs.rmSync(dstDir, { recursive: true, force: true });
  }
  fs.mkdirSync(dstDir, { recursive: true });
  for (const name of fs.readdirSync(srcDir)) {
    const srcPath = path.join(srcDir, name);
    const dstPath = path.join(dstDir, name);
    if (fs.statSync(srcPath).isFile()) {
      fs.copyFileSync(srcPath, dstPath);
    }
  }
}

function hasValidRendererFiles(dir) {
  if (!dir || !fs.existsSync(dir)) return false;
  return REQUIRED_RENDERER_FILES.every((name) => {
    const fp = path.join(dir, name);
    try {
      return fs.existsSync(fp) && fs.statSync(fp).size > 0;
    } catch {
      return false;
    }
  });
}

function fetchUrlBuffer(urlString, redirectsLeft = MAX_REDIRECTS) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(urlString);
    } catch {
      reject(new Error('Invalid update URL.'));
      return;
    }
    const isHttps = parsed.protocol === 'https:';
    const isLocalHttp = parsed.protocol === 'http:' && (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost');
    if (!isHttps && !isLocalHttp) {
      reject(new Error('Update URL must use HTTPS.'));
      return;
    }

    const client = isHttps ? https : http;
    const req = client.get(
      parsed,
      {
        headers: {
          'User-Agent': 'iTracker-SafeUpdater',
          'Cache-Control': 'no-cache',
        },
      },
      (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          if (redirectsLeft <= 0) {
            reject(new Error('Too many redirects while checking update.'));
            return;
          }
          const nextUrl = new URL(res.headers.location, parsed).toString();
          resolve(fetchUrlBuffer(nextUrl, redirectsLeft - 1));
          return;
        }
        if (res.statusCode !== 200) {
          res.resume();
          reject(new Error(`Update server returned HTTP ${res.statusCode}.`));
          return;
        }

        const chunks = [];
        let total = 0;
        res.on('data', (chunk) => {
          total += chunk.length;
          if (total > MAX_DOWNLOAD_BYTES) {
            req.destroy();
            reject(new Error('Update bundle exceeds safe size limit (5 MB).'));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => resolve(Buffer.concat(chunks)));
      }
    );

    req.setTimeout(FETCH_TIMEOUT_MS, () => {
      req.destroy();
      reject(new Error('Update request timed out.'));
    });
    req.on('error', (err) => reject(err));
  });
}

function createSafeUpdater({ app, builtinRendererDir, builtinConfig, shellVersion }) {
  const baseDir = path.join(app.getPath('userData'), 'safe-updates');
  const currentDir = path.join(baseDir, 'current');
  const previousDir = path.join(baseDir, 'previous');
  const pendingDir = path.join(baseDir, 'pending');
  const statePath = path.join(baseDir, 'state.json');
  const crashLogPath = path.join(app.getPath('userData'), 'crash.log');

  function ensureDirs() {
    if (!fs.existsSync(baseDir)) fs.mkdirSync(baseDir, { recursive: true });
  }

  function defaultState() {
    return {
      mode: 'builtin', // 'builtin' | 'current'
      currentVersion: null,
      previousMode: null,
      previousVersion: null,
      lastGoodVersion: shellVersion,
      bootHealthy: true,
      bootAttempts: 0,
      blockedVersions: [],
      rollbackNotice: null,
      dismissedVersion: null,
    };
  }

  function loadState() {
    ensureDirs();
    try {
      if (!fs.existsSync(statePath)) return defaultState();
      const raw = JSON.parse(fs.readFileSync(statePath, 'utf8'));
      return {
        ...defaultState(),
        ...raw,
        blockedVersions: Array.isArray(raw.blockedVersions) ? raw.blockedVersions : [],
      };
    } catch {
      return defaultState();
    }
  }

  function saveState(next) {
    ensureDirs();
    try {
      const tmp = `${statePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf8');
      fs.renameSync(tmp, statePath);
    } catch (err) {
      logCrash(`Failed to save updater state: ${err.message}`);
    }
  }

  function logCrash(message) {
    try {
      const line = `[${new Date().toISOString()}] ${String(message || 'Unknown error').slice(0, 1200)}\n`;
      if (fs.existsSync(crashLogPath) && fs.statSync(crashLogPath).size > 200 * 1024) {
        fs.writeFileSync(crashLogPath, line, 'utf8');
      } else {
        fs.appendFileSync(crashLogPath, line, 'utf8');
      }
    } catch {
      // Ignore logging errors
    }
  }

  let state = loadState();

  // If the shell (.exe) itself was upgraded past the hot-updated bundle, prefer the newer built-in bundle
  if (
    state.mode === 'current' &&
    state.currentVersion &&
    compareSemver(shellVersion, state.currentVersion) > 0
  ) {
    state.mode = 'builtin';
    state.currentVersion = null;
    state.bootHealthy = true;
    state.bootAttempts = 0;
    state.lastGoodVersion = shellVersion;
    saveState(state);
  }

  function rollbackToPrevious(reason, blockCurrentVersion = true) {
    const failedVersion = state.mode === 'current' ? state.currentVersion : null;
    if (blockCurrentVersion && failedVersion && !state.blockedVersions.includes(failedVersion)) {
      state.blockedVersions.push(failedVersion);
    }

    let restoredVersion = shellVersion;
    let restoredMode = 'builtin';

    if (state.previousMode === 'current' && state.previousVersion && hasValidRendererFiles(previousDir)) {
      copyDirClean(previousDir, currentDir);
      restoredVersion = state.previousVersion;
      restoredMode = 'current';
    } else if (fs.existsSync(currentDir)) {
      try {
        fs.rmSync(currentDir, { recursive: true, force: true });
      } catch {
        // Ignore cleanup errors
      }
    }

    state.mode = restoredMode;
    state.currentVersion = restoredMode === 'current' ? restoredVersion : null;
    state.previousMode = null;
    state.previousVersion = null;
    state.bootHealthy = true;
    state.bootAttempts = 0;
    state.lastGoodVersion = restoredVersion;
    state.rollbackNotice = failedVersion
      ? {
          fromVersion: failedVersion,
          toVersion: restoredVersion,
          reason: String(reason || 'Unexpected startup crash').slice(0, 260),
          at: new Date().toISOString(),
        }
      : null;

    saveState(state);
    logCrash(`Rolled back from ${failedVersion || 'unknown'} to ${restoredVersion}: ${reason}`);
    return getStatus();
  }

  function prepareBoot() {
    if (state.mode === 'current') {
      if (!hasValidRendererFiles(currentDir)) {
        rollbackToPrevious('Active update files were missing or incomplete.');
        return;
      }
      if (!state.bootHealthy) {
        state.bootAttempts = Number(state.bootAttempts || 0) + 1;
        if (state.bootAttempts > MAX_BOOT_ATTEMPTS) {
          rollbackToPrevious('Update crashed or did not finish starting cleanly.');
          return;
        }
        saveState(state);
      }
    }
  }

  function getActiveRendererDir() {
    if (state.mode === 'current' && hasValidRendererFiles(currentDir)) {
      return currentDir;
    }
    return builtinRendererDir;
  }

  function getActiveVersion() {
    if (state.mode === 'current' && state.currentVersion && hasValidRendererFiles(currentDir)) {
      return state.currentVersion;
    }
    return shellVersion;
  }

  function getActiveConfig() {
    if (state.mode === 'current') {
      const cfgPath = path.join(currentDir, 'firebase-config.json');
      try {
        if (fs.existsSync(cfgPath)) {
          const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
          if (parsed && parsed.projectId && parsed.apiKey) {
            return {
              ...builtinConfig,
              ...parsed,
              // Never wipe a configured updateManifestUrl if an update leaves it blank
              updateManifestUrl: parsed.updateManifestUrl || builtinConfig.updateManifestUrl || '',
            };
          }
        }
      } catch (err) {
        logCrash(`Invalid updated firebase-config.json, falling back to built-in: ${err.message}`);
      }
    }
    return builtinConfig;
  }

  function markHealthy() {
    const activeVersion = getActiveVersion();
    const justRecoveredUpdate = state.mode === 'current' && !state.bootHealthy;
    state.bootHealthy = true;
    state.bootAttempts = 0;
    state.lastGoodVersion = activeVersion;
    saveState(state);
    return { ok: true, version: activeVersion, justUpdated: justRecoveredUpdate };
  }

  function needsBootWatchdog() {
    return state.mode === 'current' && !state.bootHealthy;
  }

  function canManualRollback() {
    if (state.mode === 'current') {
      if (state.previousMode === 'current' && hasValidRendererFiles(previousDir)) {
        return { available: true, targetVersion: state.previousVersion || shellVersion };
      }
      return { available: true, targetVersion: shellVersion };
    }
    return { available: false, targetVersion: null };
  }

  function getStatus() {
    const activeCfg = getActiveConfig();
    const rollback = canManualRollback();
    return {
      activeVersion: getActiveVersion(),
      shellVersion,
      mode: state.mode,
      bootHealthy: state.bootHealthy,
      lastGoodVersion: state.lastGoodVersion || shellVersion,
      canRollback: rollback.available,
      rollbackTargetVersion: rollback.targetVersion,
      rollbackNotice: state.rollbackNotice,
      blockedVersions: state.blockedVersions,
      dismissedVersion: state.dismissedVersion,
      updateManifestUrl: activeCfg.updateManifestUrl || '',
    };
  }

  async function checkForUpdate(options = {}) {
    const manual = Boolean(options && options.manual);
    const activeCfg = getActiveConfig();
    const manifestUrl = activeCfg.updateManifestUrl;
    const activeVersion = getActiveVersion();

    if (!manifestUrl) {
      return {
        status: 'no_feed',
        currentVersion: activeVersion,
        message: `Running iTracker v${activeVersion}. No update feed URL is configured yet.`,
      };
    }

    const rawBuf = await fetchUrlBuffer(manifestUrl);
    let manifest;
    try {
      manifest = JSON.parse(rawBuf.toString('utf8'));
    } catch {
      throw new Error('Update manifest is not valid JSON.');
    }

    const latestVersion = String(manifest.version || '').replace(/^v/i, '').trim();
    if (!latestVersion) {
      throw new Error('Update manifest is missing version info.');
    }

    if (compareSemver(latestVersion, activeVersion) <= 0) {
      return {
        status: 'up_to_date',
        currentVersion: activeVersion,
        latestVersion,
        message: `iTracker v${activeVersion} is up to date.`,
      };
    }

    const isBlocked = state.blockedVersions.includes(latestVersion);
    const isDismissed = !manual && state.dismissedVersion === latestVersion;
    const supportsHotBundle =
      Boolean(manifest.bundleUrl) &&
      (!manifest.minShellVersion || compareSemver(shellVersion, manifest.minShellVersion) >= 0);

    return {
      status: isBlocked && !manual ? 'blocked' : isDismissed ? 'dismissed' : 'update_available',
      currentVersion: activeVersion,
      latestVersion,
      notes: String(manifest.notes || `iTracker v${latestVersion} is ready.`),
      releaseDate: manifest.releaseDate || '',
      bundleSizeBytes: Number(manifest.bundleSizeBytes || 0),
      supportsHotBundle,
      bundleUrl: manifest.bundleUrl || '',
      bundleSha256: manifest.bundleSha256 || '',
      exeUrl: manifest.exeUrl || '',
      wasBlocked: isBlocked,
      message: isBlocked
        ? `Update v${latestVersion} previously failed and was rolled back. Staying safely on v${activeVersion}.`
        : `Update available: v${latestVersion} (current v${activeVersion}).`,
    };
  }

  async function downloadAndActivateBundle(manifest) {
    if (!manifest || !manifest.bundleUrl) {
      throw new Error('This update requires downloading the new iTracker .exe.');
    }
    const targetVersion = String(manifest.version || '').replace(/^v/i, '').trim();
    if (!targetVersion) throw new Error('Missing target version.');

    const bundleBuf = await fetchUrlBuffer(manifest.bundleUrl);
    if (manifest.bundleSha256) {
      const actualHash = sha256Buffer(bundleBuf);
      if (actualHash.toLowerCase() !== String(manifest.bundleSha256).toLowerCase()) {
        throw new Error('Downloaded update checksum mismatch. Update aborted for safety.');
      }
    }

    let bundle;
    try {
      bundle = JSON.parse(bundleBuf.toString('utf8'));
    } catch {
      throw new Error('Downloaded update bundle is corrupted.');
    }

    if (!bundle || typeof bundle.files !== 'object') {
      throw new Error('Downloaded update bundle has an invalid format.');
    }

    // Write and verify every file into pending/ first — never touch current/ until verified
    if (fs.existsSync(pendingDir)) {
      fs.rmSync(pendingDir, { recursive: true, force: true });
    }
    fs.mkdirSync(pendingDir, { recursive: true });

    const seen = new Set();
    for (const [name, entry] of Object.entries(bundle.files)) {
      if (!ALLOWED_BUNDLE_FILES.has(name)) continue;
      if (!entry || typeof entry.content !== 'string') {
        throw new Error(`Invalid content for ${name} in update bundle.`);
      }
      const enc = entry.encoding === 'base64' ? 'base64' : 'utf8';
      const fileBuf = Buffer.from(entry.content, enc);
      if (entry.sha256) {
        const fileHash = sha256Buffer(fileBuf);
        if (fileHash.toLowerCase() !== String(entry.sha256).toLowerCase()) {
          throw new Error(`Checksum verification failed for ${name}.`);
        }
      }
      fs.writeFileSync(path.join(pendingDir, name), fileBuf);
      seen.add(name);
    }

    if (!REQUIRED_RENDERER_FILES.every((f) => seen.has(f)) || !hasValidRendererFiles(pendingDir)) {
      fs.rmSync(pendingDir, { recursive: true, force: true });
      throw new Error('Update bundle is missing required app files.');
    }

    // Back up the current working version before switching
    const prevMode = state.mode;
    const prevVersion = getActiveVersion();
    if (prevMode === 'current' && hasValidRendererFiles(currentDir)) {
      copyDirClean(currentDir, previousDir);
    } else if (fs.existsSync(previousDir)) {
      fs.rmSync(previousDir, { recursive: true, force: true });
    }

    // Promote pending -> current atomically via clean copy
    copyDirClean(pendingDir, currentDir);
    fs.rmSync(pendingDir, { recursive: true, force: true });

    state.mode = 'current';
    state.currentVersion = targetVersion;
    state.previousMode = prevMode;
    state.previousVersion = prevVersion;
    state.bootHealthy = false;
    state.bootAttempts = 0;
    state.dismissedVersion = null;
    state.rollbackNotice = null;
    state.blockedVersions = state.blockedVersions.filter((v) => v !== targetVersion);
    saveState(state);

    return { ok: true, targetVersion, previousVersion: prevVersion };
  }

  function dismissVersion(version) {
    state.dismissedVersion = version ? String(version).replace(/^v/i, '') : null;
    saveState(state);
    return true;
  }

  function clearRollbackNotice() {
    state.rollbackNotice = null;
    saveState(state);
    return true;
  }

  prepareBoot();

  return {
    getActiveRendererDir,
    getActiveVersion,
    getActiveConfig,
    getStatus,
    markHealthy,
    needsBootWatchdog,
    rollbackToPrevious,
    checkForUpdate,
    downloadAndActivateBundle,
    dismissVersion,
    clearRollbackNotice,
    logCrash,
  };
}

module.exports = { createSafeUpdater };
