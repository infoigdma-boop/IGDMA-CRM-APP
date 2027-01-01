const { app, BrowserWindow, ipcMain, Tray, Menu, desktopCapturer, powerMonitor, screen, nativeImage, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const http = require('http');
const crypto = require('crypto');
const { execFile } = require('child_process');
const builtinFirebaseConfig = require('./firebase-config.json');
const { createSafeUpdater } = require('./updater');

let mainWindow = null;
let tray = null;
let isQuitting = false;
let isTrackingActive = false;
let updater = null;
let bootWatchdogTimer = null;
let isRollingBack = false;

function getConfig() {
  return updater ? updater.getActiveConfig() : builtinFirebaseConfig;
}

function getBuiltinRendererDir() {
  return path.join(__dirname, 'renderer');
}

// Privacy-safe activity sampler (mouse movement & OS idle presence counts only — zero keylogging)
let sampleTimer = null;
let lastCursor = { x: 0, y: 0 };
let slotActiveTicks = 0;
let slotTotalTicks = 0;
let latestApp = { appName: 'Desktop', windowTitle: '' };

function getQueueDir() {
  const dir = path.join(app.getPath('userData'), 'offline-queue');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

// Use bundled agency logo for window & system tray (falls back to generated cobalt icon if missing)
function createTrayIcon() {
  try {
    const activeDir = updater ? updater.getActiveRendererDir() : '';
    const builtinDir = getBuiltinRendererDir();
    const candidates = [
      activeDir ? path.join(activeDir, 'tray-icon.png') : '',
      path.join(builtinDir, 'tray-icon.png'),
      activeDir ? path.join(activeDir, 'logo.png') : '',
      path.join(builtinDir, 'logo.png'),
    ].filter(Boolean);

    for (const logoPath of candidates) {
      if (fs.existsSync(logoPath)) {
        const img = nativeImage.createFromPath(logoPath);
        if (!img.isEmpty()) {
          return img.resize({ width: 32, height: 32, quality: 'best' });
        }
      }
    }
  } catch {
    // Fallback below
  }
  const size = 32;
  const buf = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const dx = x - 15.5;
      const dy = y - 15.5;
      const dist = Math.sqrt(dx * dx + dy * dy);
      const inOuter = dist <= 14.5;
      // Draw a minimal cobalt circle with white clock hands
      const isHourHand = Math.abs(x - 15.5) < 1.3 && y >= 9 && y <= 16;
      const isMinuteHand = Math.abs(y - 16) < 1.3 && x >= 15.5 && x <= 22.5;
      const isCenter = dist <= 2.1;
      const isActiveDot = isTrackingActive && Math.sqrt((x - 24.5) ** 2 + (y - 7.5) ** 2) <= 4.2;

      if (!inOuter && !isActiveDot) {
        buf[i] = 0;
        buf[i + 1] = 0;
        buf[i + 2] = 0;
        buf[i + 3] = 0;
      } else if (isActiveDot) {
        // Emerald live indicator dot (BGRA order for Electron nativeImage)
        buf[i] = 129; // B
        buf[i + 1] = 185; // G
        buf[i + 2] = 16; // R
        buf[i + 3] = 255; // A
      } else if (isHourHand || isMinuteHand || isCenter) {
        buf[i] = 255;
        buf[i + 1] = 255;
        buf[i + 2] = 255;
        buf[i + 3] = 255;
      } else {
        // Cobalt #2563EB (BGRA)
        buf[i] = 235;
        buf[i + 1] = 99;
        buf[i + 2] = 37;
        buf[i + 3] = 255;
      }
    }
  }
  return nativeImage.createFromBitmap(buf, { width: size, height: size });
}

function updateTrayMenu() {
  if (!tray) return;
  tray.setImage(createTrayIcon());
  tray.setToolTip(isTrackingActive ? 'iTracker — Tracking Active' : 'iTracker — Paused');
  const menu = Menu.buildFromTemplate([
    { label: isTrackingActive ? 'Status: Tracking Active' : 'Status: Idle / Paused', enabled: false },
    { type: 'separator' },
    {
      label: 'Open Tracker',
      click: () => {
        showOrCreateWindow();
      },
    },
    {
      label: isTrackingActive ? 'Pause Tracking' : 'Start Tracking',
      click: () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('tracker:trayToggle');
        } else {
          showOrCreateWindow();
        }
      },
    },
    {
      label: 'Open Work Diary',
      click: () => {
        shell.openExternal(getConfig().crmBaseUrl || 'https://app.igdma.com');
      },
    },
    { type: 'separator' },
    {
      label: 'Quit iTracker',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(menu);
}

function clearBootWatchdog() {
  if (bootWatchdogTimer) {
    clearTimeout(bootWatchdogTimer);
    bootWatchdogTimer = null;
  }
}

function triggerAutoRollback(reason) {
  if (!updater || isRollingBack) return;
  if (!updater.needsBootWatchdog()) return;
  isRollingBack = true;
  clearBootWatchdog();
  try {
    updater.rollbackToPrevious(reason);
    updateTrayMenu();
    if (mainWindow && !mainWindow.isDestroyed()) {
      loadActiveApp();
    } else {
      createWindow();
    }
  } finally {
    isRollingBack = false;
  }
}

function loadActiveApp() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  clearBootWatchdog();
  const targetDir = updater ? updater.getActiveRendererDir() : getBuiltinRendererDir();
  const indexPath = path.join(targetDir, 'index.html');
  mainWindow.loadFile(indexPath);

  if (updater && updater.needsBootWatchdog()) {
    bootWatchdogTimer = setTimeout(() => {
      triggerAutoRollback('New update took too long to start safely.');
    }, 20000);
  }
}

function createWindowIcon() {
  try {
    const appIconPath = path.join(__dirname, 'assets', 'icon.png');
    if (fs.existsSync(appIconPath)) {
      const img = nativeImage.createFromPath(appIconPath);
      if (!img.isEmpty()) return img;
    }
  } catch {
    // Fall back to tray icon
  }
  return createTrayIcon();
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 460,
    height: 780,
    minWidth: 380,
    minHeight: 600,
    title: 'iTracker',
    backgroundColor: '#0B1120',
    autoHideMenuBar: true,
    icon: createWindowIcon(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription) => {
    if (errorCode === -3) return; // Aborted navigation
    if (updater) updater.logCrash(`did-fail-load (${errorCode}): ${errorDescription}`);
    triggerAutoRollback(`Failed to load updated screen (${errorDescription}).`);
  });

  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    if (updater) updater.logCrash(`render-process-gone: ${details?.reason || 'unknown'}`);
    if (details?.reason !== 'clean-exit') {
      triggerAutoRollback(`Updated screen crashed (${details?.reason || 'unknown'}).`);
    }
  });

  loadActiveApp();

  mainWindow.on('close', (event) => {
    if (!isQuitting && isTrackingActive && mainWindow && !mainWindow.isDestroyed()) {
      event.preventDefault();
      mainWindow.hide();
    }
  });

  mainWindow.on('closed', () => {
    clearBootWatchdog();
    mainWindow = null;
  });
}

function showOrCreateWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function startActivitySampler() {
  if (sampleTimer) return;
  try {
    lastCursor = screen.getCursorScreenPoint();
  } catch {
    lastCursor = { x: 0, y: 0 };
  }
  sampleTimer = setInterval(() => {
    if (!isTrackingActive) return;
    slotTotalTicks += 1;
    let moved = false;
    try {
      const cur = screen.getCursorScreenPoint();
      if (Math.abs(cur.x - lastCursor.x) > 1 || Math.abs(cur.y - lastCursor.y) > 1) {
        moved = true;
      }
      lastCursor = cur;
    } catch {
      moved = false;
    }
    let idleSec = 999;
    try {
      idleSec = powerMonitor.getSystemIdleTime();
    } catch {
      idleSec = 0;
    }
    // Count tick active if mouse moved OR OS reports user input within last 2 seconds (no keystroke logging)
    if (moved || idleSec < 2) {
      slotActiveTicks += 1;
    }
  }, 1000);
}

function stopActivitySampler() {
  if (sampleTimer) {
    clearInterval(sampleTimer);
    sampleTimer = null;
  }
}

function readActiveWindow() {
  return new Promise((resolve) => {
    if (process.platform === 'win32') {
      const psScript = [
        'Add-Type -TypeDefinition @"',
        'using System;',
        'using System.Runtime.InteropServices;',
        'using System.Text;',
        'public class Win32FG {',
        '  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();',
        '  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);',
        '  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);',
        '}',
        '"@',
        '$hwnd = [Win32FG]::GetForegroundWindow()',
        '$sb = New-Object System.Text.StringBuilder 512',
        '[void][Win32FG]::GetWindowText($hwnd, $sb, $sb.Capacity)',
        '$procId = 0',
        '[void][Win32FG]::GetWindowThreadProcessId($hwnd, [ref]$procId)',
        '$procName = ""',
        'try { $procName = (Get-Process -Id $procId -ErrorAction Stop).ProcessName } catch {}',
        '[PSCustomObject]@{ appName = $procName; windowTitle = $sb.ToString() } | ConvertTo-Json -Compress',
      ].join('\n');

      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', psScript],
        { timeout: 2500, windowsHide: true },
        (err, stdout) => {
          if (err || !stdout) {
            resolve(latestApp);
            return;
          }
          try {
            const parsed = JSON.parse(stdout.trim());
            latestApp = {
              appName: String(parsed.appName || 'Desktop').slice(0, 120),
              windowTitle: String(parsed.windowTitle || '').slice(0, 260),
            };
            resolve(latestApp);
          } catch {
            resolve(latestApp);
          }
        }
      );
      return;
    }

    // Lightweight macOS fallback for local testing
    if (process.platform === 'darwin') {
      execFile(
        'osascript',
        ['-e', 'tell application "System Events" to get name of first application process whose frontmost is true'],
        { timeout: 2000 },
        (err, stdout) => {
          if (!err && stdout) {
            latestApp = { appName: stdout.trim().slice(0, 120), windowTitle: '' };
          }
          resolve(latestApp);
        }
      );
      return;
    }

    resolve({ appName: 'Desktop', windowTitle: '' });
  });
}

async function capturePrimaryScreen() {
  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: { width: 1280, height: 720 },
  });
  if (!sources || sources.length === 0) {
    throw new Error('No display source available for screenshot capture.');
  }
  const primary = sources[0];
  const img = primary.thumbnail;
  if (img.isEmpty()) {
    throw new Error('Captured screenshot is empty. Check screen recording permissions.');
  }
  // Compress a crisp 1024px viewer JPEG (<310 KB) + a compact 480px card thumbnail (<42 KB) for private CRM Cloud storage
  const resizedFull = img.resize({ width: 1024 });
  let jpegBuf = resizedFull.toJPEG(62);
  if (jpegBuf.length > 310000) {
    jpegBuf = resizedFull.toJPEG(45);
  }
  const resizedThumb = img.resize({ width: 480 });
  let thumbBuf = resizedThumb.toJPEG(50);
  if (thumbBuf.length > 42000) {
    thumbBuf = resizedThumb.toJPEG(35);
  }
  const windowInfo = await readActiveWindow();
  return {
    base64: jpegBuf.toString('base64'),
    thumbBase64: thumbBuf.toString('base64'),
    mimeType: 'image/jpeg',
    byteLength: jpegBuf.length,
    capturedAtIso: new Date().toISOString(),
    activeApp: windowInfo.appName || 'Desktop',
    activeWindowTitle: windowInfo.windowTitle || '',
  };
}

// IPC Handlers
ipcMain.handle('tracker:setTrackingState', (_event, active) => {
  isTrackingActive = Boolean(active);
  if (isTrackingActive) {
    slotActiveTicks = 0;
    slotTotalTicks = 0;
    startActivitySampler();
  } else {
    stopActivitySampler();
  }
  updateTrayMenu();
  return true;
});

ipcMain.handle('tracker:getActivityAndReset', () => {
  const pct = slotTotalTicks > 0 ? Math.min(100, Math.round((slotActiveTicks / slotTotalTicks) * 100)) : 0;
  slotActiveTicks = 0;
  slotTotalTicks = 0;
  return pct;
});

ipcMain.handle('tracker:peekActivity', () => {
  if (slotTotalTicks === 0) return 0;
  return Math.min(100, Math.round((slotActiveTicks / slotTotalTicks) * 100));
});

ipcMain.handle('tracker:getIdleSeconds', () => {
  try {
    return powerMonitor.getSystemIdleTime();
  } catch {
    return 0;
  }
});

ipcMain.handle('tracker:getActiveWindow', async () => {
  return readActiveWindow();
});

ipcMain.handle('tracker:captureScreenshot', async () => {
  return capturePrimaryScreen();
});

ipcMain.handle('tracker:minimize', () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.minimize();
  }
  return true;
});

ipcMain.handle('tracker:restore', () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
  return true;
});

ipcMain.handle('tracker:setCompactMode', (_event, isCompact) => {
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  if (isCompact) {
    mainWindow.setMinimumSize(340, 135);
    mainWindow.setSize(380, 145);
    mainWindow.setAlwaysOnTop(true, 'floating');
  } else {
    mainWindow.setMinimumSize(380, 600);
    mainWindow.setSize(460, 780);
    mainWindow.setAlwaysOnTop(false);
  }
  return true;
});

let notificationWindow = null;
let notifCloseTimeout = null;

function showScreenshotToast(data) {
  try {
    const primaryDisplay = screen.getPrimaryDisplay();
    const { workArea } = primaryDisplay;
    const notifWidth = 360;
    const notifHeight = 140;
    const margin = 16;
    const x = Math.round(workArea.x + workArea.width - notifWidth - margin);
    const y = Math.round(workArea.y + workArea.height - notifHeight - margin);

    if (!notificationWindow || notificationWindow.isDestroyed()) {
      notificationWindow = new BrowserWindow({
        width: notifWidth,
        height: notifHeight,
        x,
        y,
        frame: false,
        transparent: true,
        alwaysOnTop: true,
        skipTaskbar: true,
        resizable: false,
        movable: false,
        show: false,
        focusable: false,
        backgroundColor: '#00000000',
        webPreferences: {
          nodeIntegration: false,
          contextIsolation: true,
        },
      });
    } else {
      notificationWindow.setBounds({ x, y, width: notifWidth, height: notifHeight });
    }

    const escapeHtml = (val) =>
      String(val ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');

    const safeTime = escapeHtml(data?.timeStr || new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
    const safeProject = escapeHtml(data?.projectName || 'Project');
    const safeClient = escapeHtml(data?.clientName || '');
    const safeApp = escapeHtml(data?.activeApp || 'Desktop');
    const safeActivity = Math.max(0, Math.min(100, Number(data?.activityPercent) || 0));
    const safeImg = data?.previewDataUrl || '';

    const html = `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; user-select: none; }
  body { padding: 4px; background: transparent; overflow: hidden; }
  .card {
    background: #0f172a;
    border: 1px solid #334155;
    border-radius: 12px;
    box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.6), 0 8px 10px -6px rgba(0, 0, 0, 0.4);
    padding: 10px 12px;
    display: flex;
    gap: 12px;
    align-items: center;
    color: #f8fafc;
    cursor: pointer;
  }
  .thumb {
    position: relative;
    width: 96px;
    height: 58px;
    border-radius: 6px;
    overflow: hidden;
    background: #1e293b;
    border: 1px solid #475569;
    flex-shrink: 0;
  }
  .thumb img { width: 100%; height: 100%; object-fit: cover; }
  .badge {
    position: absolute;
    bottom: 2px;
    right: 2px;
    background: rgba(15, 23, 42, 0.88);
    color: #38bdf8;
    font-size: 9px;
    font-weight: 700;
    padding: 1px 4px;
    border-radius: 4px;
    font-family: monospace;
  }
  .info { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .head { display: flex; align-items: center; justify-content: space-between; }
  .title { font-size: 11px; font-weight: 700; color: #38bdf8; text-transform: uppercase; letter-spacing: 0.04em; }
  .time { font-size: 10px; color: #94a3b8; font-family: monospace; }
  .proj { font-size: 12px; font-weight: 600; color: #f1f5f9; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .sub { font-size: 10px; color: #94a3b8; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .status { font-size: 10px; font-weight: 600; color: #34d399; margin-top: 2px; }
</style>
</head>
<body>
  <div class="card" onclick="window.close()">
    <div class="thumb">
      <img src="${safeImg}" alt="Screenshot" />
      <span class="badge">${safeActivity}%</span>
    </div>
    <div class="info">
      <div class="head">
        <span class="title">📸 Screenshot Taken</span>
        <span class="time">${safeTime}</span>
      </div>
      <div class="proj">${safeProject}</div>
      <div class="sub">${safeClient ? safeClient + ' · ' : ''}${safeApp}</div>
      <div class="status">✓ Saved to Work Diary Cloud</div>
    </div>
  </div>
</body>
</html>`;

    notificationWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    notificationWindow.showInactive();

    if (notifCloseTimeout) clearTimeout(notifCloseTimeout);
    notifCloseTimeout = setTimeout(() => {
      if (notificationWindow && !notificationWindow.isDestroyed()) {
        notificationWindow.hide();
      }
    }, 6500);
  } catch (err) {
    console.warn('Screenshot toast error:', err);
  }
}

ipcMain.handle('tracker:showScreenshotNotification', (_event, data) => {
  showScreenshotToast(data);
  return true;
});

ipcMain.handle('tracker:openExternal', (_event, url) => {
  if (typeof url === 'string' && (url.startsWith('https://') || url.startsWith('http://'))) {
    shell.openExternal(url);
  }
  return true;
});

ipcMain.handle('tracker:getAppInfo', () => ({
  version: updater ? updater.getActiveVersion() : app.getVersion(),
  shellVersion: app.getVersion(),
  platform: process.platform,
  firebaseConfig: getConfig(),
}));

// Safe updater & rollback IPC handlers
ipcMain.handle('updater:getStatus', () => {
  return updater ? updater.getStatus() : null;
});

ipcMain.handle('updater:markHealthy', () => {
  clearBootWatchdog();
  return updater ? updater.markHealthy() : { ok: true, version: app.getVersion(), justUpdated: false };
});

ipcMain.handle('updater:reportFatalError', (_event, message) => {
  if (updater) updater.logCrash(`Renderer fatal error: ${message}`);
  triggerAutoRollback(String(message || 'Renderer failed to initialize.'));
  return true;
});

ipcMain.handle('updater:check', async (_event, options = {}) => {
  if (!updater) throw new Error('Updater unavailable.');
  return updater.checkForUpdate(options);
});

ipcMain.handle('updater:applyBundle', async (_event, manifest) => {
  if (!updater) throw new Error('Updater unavailable.');
  const result = await updater.downloadAndActivateBundle(manifest);
  updateTrayMenu();
  // Safely reload into the staged update (watchdog auto-rolls back if anything fails)
  setTimeout(() => {
    loadActiveApp();
  }, 250);
  return result;
});

ipcMain.handle('updater:rollbackManual', () => {
  if (!updater) return null;
  const status = updater.rollbackToPrevious('Restored previous working version manually.', false);
  updateTrayMenu();
  setTimeout(() => {
    loadActiveApp();
  }, 150);
  return status;
});

ipcMain.handle('updater:dismissVersion', (_event, version) => {
  return updater ? updater.dismissVersion(version) : true;
});

ipcMain.handle('updater:clearNotice', () => {
  return updater ? updater.clearRollbackNotice() : true;
});

// Offline queue IPC handlers
ipcMain.handle('queue:save', (_event, item) => {
  const dir = getQueueDir();
  const safeId = String(item.id || '').replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeId) throw new Error('Invalid queue item id');
  const { base64, thumbBase64, ...meta } = item;
  fs.writeFileSync(path.join(dir, `${safeId}.json`), JSON.stringify(meta), 'utf8');
  if (base64) {
    fs.writeFileSync(path.join(dir, `${safeId}.jpg`), Buffer.from(base64, 'base64'));
  }
  if (thumbBase64) {
    fs.writeFileSync(path.join(dir, `${safeId}.thumb.jpg`), Buffer.from(thumbBase64, 'base64'));
  }
  return true;
});

ipcMain.handle('queue:list', () => {
  const dir = getQueueDir();
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
  const items = [];
  for (const file of files) {
    try {
      const meta = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
      items.push(meta);
    } catch {
      // Skip malformed item
    }
  }
  items.sort((a, b) => String(a.capturedAtIso || '').localeCompare(String(b.capturedAtIso || '')));
  return items;
});

ipcMain.handle('queue:readImage', (_event, id) => {
  const safeId = String(id || '').replace(/[^a-zA-Z0-9_-]/g, '');
  const imgPath = path.join(getQueueDir(), `${safeId}.jpg`);
  if (!fs.existsSync(imgPath)) return null;
  const rawBuf = fs.readFileSync(imgPath);
  if (rawBuf.length <= 320000) return rawBuf.toString('base64');
  try {
    const resized = nativeImage.createFromBuffer(rawBuf).resize({ width: 1024 });
    let compressed = resized.toJPEG(55);
    if (compressed.length > 310000) compressed = resized.toJPEG(40);
    return compressed.toString('base64');
  } catch {
    return rawBuf.toString('base64');
  }
});

ipcMain.handle('queue:readThumb', (_event, id) => {
  const safeId = String(id || '').replace(/[^a-zA-Z0-9_-]/g, '');
  const dir = getQueueDir();
  const thumbPath = path.join(dir, `${safeId}.thumb.jpg`);
  if (fs.existsSync(thumbPath)) {
    const buf = fs.readFileSync(thumbPath);
    if (buf.length <= 42000) return buf.toString('base64');
  }
  const imgPath = path.join(dir, `${safeId}.jpg`);
  if (!fs.existsSync(imgPath)) return null;
  try {
    const resized = nativeImage.createFromBuffer(fs.readFileSync(imgPath)).resize({ width: 480 });
    let thumbBuf = resized.toJPEG(50);
    if (thumbBuf.length > 42000) thumbBuf = resized.toJPEG(35);
    return thumbBuf.toString('base64');
  } catch {
    return null;
  }
});

ipcMain.handle('queue:remove', (_event, id) => {
  const safeId = String(id || '').replace(/[^a-zA-Z0-9_-]/g, '');
  const dir = getQueueDir();
  const jsonPath = path.join(dir, `${safeId}.json`);
  const imgPath = path.join(dir, `${safeId}.jpg`);
  const thumbPath = path.join(dir, `${safeId}.thumb.jpg`);
  if (fs.existsSync(jsonPath)) fs.unlinkSync(jsonPath);
  if (fs.existsSync(imgPath)) fs.unlinkSync(imgPath);
  if (fs.existsSync(thumbPath)) fs.unlinkSync(thumbPath);
  return true;
});

// Browser-based Google OAuth loopback flow for Google Sign-In and/or Google Drive (drive.file)
// Requires http://127.0.0.1:42813/callback authorized in Google Cloud Console OAuth client
ipcMain.handle('auth:googleLoopback', async (_event, options = {}) => {
  const driveOnly = Boolean(options && options.driveOnly);
  const includeDrive = driveOnly || options?.includeDrive !== false;
  const activeCfg = getConfig();
  const clientId = driveOnly
    ? (activeCfg.driveOAuthClientId || activeCfg.oAuthClientId)
    : activeCfg.oAuthClientId;
  if (!clientId) throw new Error('OAuth client ID is not configured.');

  const PORT = 42813;
  const redirectUri = `http://127.0.0.1:${PORT}/callback`;
  const nonce = crypto.randomBytes(16).toString('hex');
  const state = crypto.randomBytes(16).toString('hex');
  const responseType = driveOnly ? 'token' : includeDrive ? 'id_token token' : 'id_token';
  const scopes = driveOnly
    ? 'https://www.googleapis.com/auth/drive.file email'
    : includeDrive
      ? 'openid email profile https://www.googleapis.com/auth/drive.file'
      : 'openid email profile';

  return new Promise((resolve, reject) => {
    let settled = false;
    const server = http.createServer((req, res) => {
      const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
      if (reqUrl.pathname === '/callback') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<!doctype html><html><body style="font-family:system-ui;background:#0b1120;color:#f8fafc;display:flex;align-items:center;justify-content:center;height:100vh;margin:0">
          <div style="text-align:center;max-width:360px;padding:24px">
            <h2 style="margin:0 0 8px">Completing Connection...</h2>
            <p style="color:#94a3b8;font-size:14px">You can close this tab and return to iTracker.</p>
          </div>
          <script>
            const h = window.location.hash.substring(1);
            if (h) {
              fetch('/token?' + h).then(() => window.close());
            } else {
              fetch('/token?error=missing_token');
            }
          </script>
        </body></html>`);
      } else if (reqUrl.pathname === '/token') {
        const idToken = reqUrl.searchParams.get('id_token') || '';
        const accessToken = reqUrl.searchParams.get('access_token') || '';
        const expiresIn = Number(reqUrl.searchParams.get('expires_in') || 3500);
        const returnedState = reqUrl.searchParams.get('state');
        const err = reqUrl.searchParams.get('error');
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('ok');
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          server.close();
          if (err) {
            reject(new Error(err));
          } else if (returnedState !== state) {
            reject(new Error('OAuth state mismatch. Please try again.'));
          } else if (driveOnly && !accessToken) {
            reject(new Error('Google Drive access was not granted.'));
          } else if (!driveOnly && !idToken) {
            reject(new Error('Google sign-in was cancelled or rejected.'));
          } else {
            resolve({ idToken, accessToken, expiresIn });
          }
        }
      } else {
        res.writeHead(404);
        res.end();
      }
    });

    const timeout = setTimeout(() => {
      if (!settled) {
        settled = true;
        server.close();
        reject(new Error('Google authorization timed out. Please try again.'));
      }
    }, 120000);

    server.on('error', (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timeout);
        reject(new Error(`Unable to start local auth callback: ${err.message}`));
      }
    });

    server.listen(PORT, '127.0.0.1', () => {
      const nonceParam = responseType.includes('id_token') ? `&nonce=${encodeURIComponent(nonce)}` : '';
      const authUrl =
        'https://accounts.google.com/o/oauth2/v2/auth' +
        `?client_id=${encodeURIComponent(clientId)}` +
        `&redirect_uri=${encodeURIComponent(redirectUri)}` +
        `&response_type=${encodeURIComponent(responseType)}` +
        `&scope=${encodeURIComponent(scopes)}` +
        nonceParam +
        `&state=${encodeURIComponent(state)}` +
        '&prompt=select_account';
      shell.openExternal(authUrl);
    });
  });
});

// Catch unexpected exceptions silently instead of showing blocking Windows error dialogs
process.on('uncaughtException', (err) => {
  if (updater) updater.logCrash(`uncaughtException: ${err?.stack || err?.message || err}`);
  triggerAutoRollback(err?.message || 'Unexpected main-process error.');
});

process.on('unhandledRejection', (reason) => {
  const msg = reason?.stack || reason?.message || String(reason);
  if (updater) updater.logCrash(`unhandledRejection: ${msg}`);
});

// Single instance lock
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    showOrCreateWindow();
  });

  app.whenReady().then(() => {
    updater = createSafeUpdater({
      app,
      builtinRendererDir: getBuiltinRendererDir(),
      builtinConfig: builtinFirebaseConfig,
      shellVersion: app.getVersion(),
    });
    tray = new Tray(createTrayIcon());
    tray.on('click', () => {
      showOrCreateWindow();
    });
    updateTrayMenu();
    createWindow();
  });

  app.on('before-quit', () => {
    isQuitting = true;
    clearBootWatchdog();
    stopActivitySampler();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin' && isQuitting) {
      app.quit();
    }
  });
}
