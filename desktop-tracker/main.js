const { app, BrowserWindow, ipcMain, Tray, Menu, desktopCapturer, powerMonitor, screen, nativeImage, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const http = require('http');
const crypto = require('crypto');
const { execFile } = require('child_process');
const firebaseConfig = require('./firebase-config.json');

let mainWindow = null;
let tray = null;
let isQuitting = false;
let isTrackingActive = false;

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
    const logoPath = path.join(__dirname, 'renderer', 'logo.png');
    if (fs.existsSync(logoPath)) {
      const img = nativeImage.createFromPath(logoPath);
      if (!img.isEmpty()) {
        return img.resize({ width: 32, height: 32, quality: 'best' });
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
        if (mainWindow) {
          mainWindow.show();
          mainWindow.focus();
        }
      },
    },
    {
      label: isTrackingActive ? 'Pause Tracking' : 'Start Tracking',
      click: () => {
        if (mainWindow) {
          mainWindow.webContents.send('tracker:trayToggle');
        }
      },
    },
    {
      label: 'Open Work Diary',
      click: () => {
        shell.openExternal(firebaseConfig.crmBaseUrl || 'https://app.igdma.com');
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

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 410,
    height: 700,
    minWidth: 360,
    minHeight: 560,
    title: 'iTracker',
    backgroundColor: '#0B1120',
    autoHideMenuBar: true,
    icon: createTrayIcon(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  mainWindow.on('close', (event) => {
    if (!isQuitting && isTrackingActive) {
      event.preventDefault();
      mainWindow.hide();
    }
  });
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
  // Compress to JPEG (70% quality keeps 1280x720 shots ~80-220 KB, well under the 2 MB Storage rule)
  const jpegBuf = img.toJPEG(70);
  const windowInfo = await readActiveWindow();
  return {
    base64: jpegBuf.toString('base64'),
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

ipcMain.handle('tracker:openExternal', (_event, url) => {
  if (typeof url === 'string' && (url.startsWith('https://') || url.startsWith('http://'))) {
    shell.openExternal(url);
  }
  return true;
});

ipcMain.handle('tracker:getAppInfo', () => ({
  version: app.getVersion(),
  platform: process.platform,
  firebaseConfig,
}));

// Offline queue IPC handlers
ipcMain.handle('queue:save', (_event, item) => {
  const dir = getQueueDir();
  const safeId = String(item.id || '').replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeId) throw new Error('Invalid queue item id');
  const { base64, ...meta } = item;
  fs.writeFileSync(path.join(dir, `${safeId}.json`), JSON.stringify(meta), 'utf8');
  if (base64) {
    fs.writeFileSync(path.join(dir, `${safeId}.jpg`), Buffer.from(base64, 'base64'));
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
  return fs.readFileSync(imgPath).toString('base64');
});

ipcMain.handle('queue:remove', (_event, id) => {
  const safeId = String(id || '').replace(/[^a-zA-Z0-9_-]/g, '');
  const dir = getQueueDir();
  const jsonPath = path.join(dir, `${safeId}.json`);
  const imgPath = path.join(dir, `${safeId}.jpg`);
  if (fs.existsSync(jsonPath)) fs.unlinkSync(jsonPath);
  if (fs.existsSync(imgPath)) fs.unlinkSync(imgPath);
  return true;
});

// Browser-based Google OAuth loopback flow for Google Sign-In and/or Google Drive (drive.file)
// Requires http://127.0.0.1:42813/callback authorized in Google Cloud Console OAuth client
ipcMain.handle('auth:googleLoopback', async (_event, options = {}) => {
  const driveOnly = Boolean(options && options.driveOnly);
  const includeDrive = driveOnly || options?.includeDrive !== false;
  const clientId = driveOnly
    ? (firebaseConfig.driveOAuthClientId || firebaseConfig.oAuthClientId)
    : firebaseConfig.oAuthClientId;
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
      const authUrl =
        'https://accounts.google.com/o/oauth2/v2/auth' +
        `?client_id=${encodeURIComponent(clientId)}` +
        `&redirect_uri=${encodeURIComponent(redirectUri)}` +
        `&response_type=${encodeURIComponent(responseType)}` +
        `&scope=${encodeURIComponent(scopes)}` +
        `&nonce=${encodeURIComponent(nonce)}` +
        `&state=${encodeURIComponent(state)}` +
        '&prompt=select_account';
      shell.openExternal(authUrl);
    });
  });
});

// Single instance lock
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    tray = new Tray(createTrayIcon());
    tray.on('click', () => {
      if (mainWindow) {
        mainWindow.isVisible() ? mainWindow.focus() : mainWindow.show();
      }
    });
    updateTrayMenu();
    createWindow();
  });

  app.on('before-quit', () => {
    isQuitting = true;
    stopActivitySampler();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin' && isQuitting) {
      app.quit();
    }
  });
}
