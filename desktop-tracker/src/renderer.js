import { initializeApp } from 'firebase/app';
import {
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  sendEmailVerification,
  signOut,
  updateProfile,
} from 'firebase/auth';
import {
  getFirestore,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  collection,
  query,
  where,
  getDocs,
  serverTimestamp,
  Timestamp,
} from 'firebase/firestore';

const STAFF_ROLES = ['Owner', 'Admin', 'Manager', 'Sales', 'Team Member', 'Finance'];
const IDLE_THRESHOLD_SECONDS = 600; // 10 minutes
const DEFAULT_SHOTS_MIN = 6;
const DEFAULT_SHOTS_MAX = 9;
const MIN_SHOT_GAP_MS = 4 * 60 * 1000; // 4 minutes minimum gap so captures don't bunch up
const DRIVE_TOKEN_KEY = 'itracker_drive_token';
const DRIVE_EXPIRY_KEY = 'itracker_drive_expiry_ms';

const $ = (id) => document.getElementById(id);

let appConfig = null;
let appVersion = '1.0.4';
let auth = null;
let db = null;
let pendingUpdateManifest = null;
let updaterStatus = null;
let bootCompleted = false;

// Google Drive state (stored on each team member's own free 15 GB Drive — drive.file scope only)
let driveAccessToken = '';
let driveTokenExpiryMs = 0;
let driveFolderCache = {};
let clientEmailCache = {};

let currentUser = null;
let currentProfile = null;
let isSignUpMode = false;

let projects = [];
let tasks = [];
let weeklyHoursByProject = {};

// Tracking session state
let activeSession = null; // { id, projectId, clientId, taskId, memo, hourlyRateSnapshot, billable, createdAtTs, startedAtMs, accumulatedSec, segmentStartMs, screenshotCount, activitySum, status }
let isTracking = false;
let timerInterval = null;
let syncInterval = null;
let shotTimeout = null;
let idleTriggered = false;
let idleStartedAtMs = 0;

function showView(viewId) {
  ['view-loading', 'view-login', 'view-verify-email', 'view-role-gate', 'view-tracker'].forEach((id) => {
    const el = $(id);
    if (el) el.classList.toggle('hidden', id !== viewId);
  });
  const signoutBtn = $('signout-btn');
  if (signoutBtn) {
    signoutBtn.classList.toggle('hidden', viewId === 'view-loading' || viewId === 'view-login');
  }
}

let toastTimer = null;
function showToast(message) {
  const el = $('toast');
  if (!el) return;
  el.textContent = message;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 4200);
}

function makeId(prefix) {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now()}_${rand}`;
}

function formatClock(totalSeconds) {
  const sec = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return [h, m, s].map((v) => String(v).padStart(2, '0')).join(':');
}

function getElapsedSeconds() {
  if (!activeSession) return 0;
  let total = activeSession.accumulatedSec || 0;
  if (isTracking && activeSession.segmentStartMs) {
    total += Math.floor((Date.now() - activeSession.segmentStartMs) / 1000);
  }
  return Math.max(0, total);
}

function startOfWeekMs() {
  const now = new Date();
  const day = now.getDay();
  const diff = day === 0 ? -6 : 1 - day; // Monday start
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + diff, 0, 0, 0, 0);
  return d.getTime();
}

function isOwnerOrAdmin() {
  if (!currentProfile) return false;
  return currentProfile.role === 'Owner' || currentProfile.role === 'Admin';
}

function getSelectedProject() {
  const id = $('project-select').value;
  return projects.find((p) => p.id === id) || null;
}

function getShotBounds(project) {
  const minRaw = Number(project?.screenshotFrequencyMin) || DEFAULT_SHOTS_MIN;
  const maxRaw = Number(project?.screenshotFrequencyMax) || DEFAULT_SHOTS_MAX;
  const min = Math.max(1, Math.min(30, minRaw));
  const max = Math.max(min, Math.min(30, maxRaw));
  return { min, max };
}

function computeNextShotDelayMs(project) {
  const { min, max } = getShotBounds(project);
  const targetPerHour = min + Math.floor(Math.random() * (max - min + 1));
  const baseMs = (60 * 60 * 1000) / targetPerHour;
  // Jitter ±25% around base interval with hard minimum 4-minute buffer
  const jittered = baseMs * (0.75 + Math.random() * 0.5);
  return Math.max(MIN_SHOT_GAP_MS, Math.round(jittered));
}

function applySavedTheme() {
  const saved = localStorage.getItem('igdma_tracker_theme') || 'dark';
  document.body.setAttribute('data-theme', saved);
}

function toggleTheme() {
  const next = document.body.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
  document.body.setAttribute('data-theme', next);
  localStorage.setItem('igdma_tracker_theme', next);
}

async function refreshOfflineBadge() {
  try {
    const items = await window.igdmaTracker.queueList();
    const badge = $('offline-badge');
    if (items.length > 0) {
      badge.textContent = `Queued: ${items.length}`;
      badge.classList.remove('hidden');
    } else {
      badge.classList.add('hidden');
    }
  } catch {
    // Ignore queue read error
  }
}

function loadStoredDriveToken() {
  try {
    const tok = localStorage.getItem(DRIVE_TOKEN_KEY) || '';
    const exp = Number(localStorage.getItem(DRIVE_EXPIRY_KEY) || 0);
    if (tok && exp > Date.now() + 30000) {
      driveAccessToken = tok;
      driveTokenExpiryMs = exp;
    } else {
      driveAccessToken = '';
      driveTokenExpiryMs = 0;
    }
  } catch {
    driveAccessToken = '';
    driveTokenExpiryMs = 0;
  }
}

function saveDriveToken(token, expiresInSeconds) {
  driveAccessToken = token || '';
  driveTokenExpiryMs = token ? Date.now() + Math.max(60, Number(expiresInSeconds || 3500) - 60) * 1000 : 0;
  try {
    if (driveAccessToken) {
      localStorage.setItem(DRIVE_TOKEN_KEY, driveAccessToken);
      localStorage.setItem(DRIVE_EXPIRY_KEY, String(driveTokenExpiryMs));
    } else {
      localStorage.removeItem(DRIVE_TOKEN_KEY);
      localStorage.removeItem(DRIVE_EXPIRY_KEY);
    }
  } catch {
    // Ignore storage quota errors
  }
  updateDriveStatusUI();
}

function hasValidDriveToken() {
  return Boolean(driveAccessToken && driveTokenExpiryMs > Date.now() + 15000);
}

function updateDriveStatusUI() {
  const titleEl = $('drive-status-label');
  const subEl = $('drive-status-sub');
  const btn = $('drive-connect-btn');
  if (!titleEl || !subEl || !btn) return;
  if (hasValidDriveToken()) {
    const minsLeft = Math.max(1, Math.round((driveTokenExpiryMs - Date.now()) / 60000));
    titleEl.textContent = 'Google Drive connected';
    titleEl.classList.add('connected');
    subEl.textContent = `Saves to your Drive (${minsLeft}m session left)`;
    btn.textContent = 'Reconnect';
  } else {
    titleEl.textContent = 'Google Drive not connected';
    titleEl.classList.remove('connected');
    subEl.textContent = 'Connect to save screenshots on your free 15 GB Drive';
    btn.textContent = 'Connect Drive';
  }
}

async function getClientEmailForProject(clientId) {
  if (!clientId || !db) return '';
  if (clientEmailCache[clientId] !== undefined) return clientEmailCache[clientId];
  try {
    const snap = await getDoc(doc(db, 'crm_clients', clientId));
    const email = snap.exists() ? String(snap.data()?.primaryEmail || '').trim().toLowerCase() : '';
    clientEmailCache[clientId] = email;
    return email;
  } catch {
    return '';
  }
}

async function findOrCreateDriveFolder(folderName, parentId) {
  const cleanName = String(folderName || 'iTracker Screenshots').replace(/['\\]/g, '').trim() || 'iTracker Screenshots';
  const cacheKey = `${parentId || 'root'}::${cleanName}`;
  if (driveFolderCache[cacheKey]) return driveFolderCache[cacheKey];

  let q = `name='${cleanName}' and mimeType='application/vnd.google-apps.folder' and trashed=false`;
  if (parentId) q += ` and '${parentId}' in parents`;

  const searchRes = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=5`,
    { headers: { Authorization: `Bearer ${driveAccessToken}` } }
  );
  if (searchRes.status === 401) {
    saveDriveToken('', 0);
    throw new Error('Google Drive session expired. Click Connect Drive to reconnect.');
  }
  if (!searchRes.ok) {
    throw new Error(`Drive folder lookup failed (HTTP ${searchRes.status})`);
  }
  const searchJson = await searchRes.json();
  if (Array.isArray(searchJson.files) && searchJson.files.length > 0) {
    driveFolderCache[cacheKey] = searchJson.files[0].id;
    return searchJson.files[0].id;
  }

  const createBody = {
    name: cleanName,
    mimeType: 'application/vnd.google-apps.folder',
    ...(parentId ? { parents: [parentId] } : {}),
  };
  const createRes = await fetch('https://www.googleapis.com/drive/v3/files?fields=id', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${driveAccessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(createBody),
  });
  if (!createRes.ok) {
    throw new Error(`Drive folder creation failed (HTTP ${createRes.status})`);
  }
  const created = await createRes.json();
  driveFolderCache[cacheKey] = created.id;
  return created.id;
}

function base64ToBlob(base64, mimeType) {
  const byteChars = atob(base64);
  const bytes = new Uint8Array(byteChars.length);
  for (let i = 0; i < byteChars.length; i++) {
    bytes[i] = byteChars.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

async function grantDrivePermission(fileId, body) {
  await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/permissions?sendNotificationEmail=false`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${driveAccessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  }).catch(() => {});
}

async function uploadScreenshotToDrive({ base64, shotId, projectName, clientId }) {
  if (!hasValidDriveToken()) {
    throw new Error('Google Drive not connected. Click Connect Drive to sync.');
  }

  const rootName = appConfig.driveFolderName || 'iTracker Screenshots';
  const rootFolderId = await findOrCreateDriveFolder(rootName, null);
  const projectFolderId = await findOrCreateDriveFolder(projectName || 'General', rootFolderId);

  const metadata = {
    name: `${shotId}.jpg`,
    parents: [projectFolderId],
    mimeType: 'image/jpeg',
  };

  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
  form.append('file', base64ToBlob(base64, 'image/jpeg'), `${shotId}.jpg`);

  const uploadRes = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', {
    method: 'POST',
    headers: { Authorization: `Bearer ${driveAccessToken}` },
    body: form,
  });

  if (uploadRes.status === 401) {
    saveDriveToken('', 0);
    throw new Error('Google Drive session expired. Click Connect Drive to reconnect.');
  }
  if (!uploadRes.ok) {
    throw new Error(`Drive upload failed (HTTP ${uploadRes.status})`);
  }

  const uploaded = await uploadRes.json();
  const fileId = uploaded.id;
  if (!fileId) throw new Error('Drive upload did not return a file ID.');

  // Share screenshot so Admin & Client can view it inside CRM Work Diary
  if (appConfig.driveShareMode === 'restricted') {
    const ownerEmail = String(appConfig.bootstrapOwnerEmail || 'info.igdma@gmail.com').trim().toLowerCase();
    if (ownerEmail) {
      await grantDrivePermission(fileId, { type: 'user', role: 'reader', emailAddress: ownerEmail });
    }
    const clientEmail = await getClientEmailForProject(clientId);
    if (clientEmail && clientEmail !== ownerEmail) {
      await grantDrivePermission(fileId, { type: 'user', role: 'reader', emailAddress: clientEmail });
    }
  } else {
    // Default: unlisted view-only link so CRM thumbnails render cleanly across browsers
    await grantDrivePermission(fileId, { type: 'anyone', role: 'reader' });
  }

  return {
    storagePath: `gdrive:${fileId}`,
    imageUrl: `https://drive.google.com/thumbnail?id=${fileId}&sz=w1280`,
  };
}

async function connectGoogleDriveOnly() {
  const btn = $('drive-connect-btn');
  btn.disabled = true;
  btn.textContent = 'Connecting...';
  try {
    const res = await window.igdmaTracker.googleLoopback({ driveOnly: true });
    saveDriveToken(res.accessToken, res.expiresIn);
    showToast('Google Drive connected! Syncing any queued screenshots...');
    await flushOfflineQueue();
  } catch (err) {
    showToast(`Google Drive connection failed: ${err.message}`);
  } finally {
    btn.disabled = false;
    updateDriveStatusUI();
  }
}

async function flushOfflineQueue() {
  if (!currentUser || !db || !hasValidDriveToken()) return;
  let items = [];
  try {
    items = await window.igdmaTracker.queueList();
  } catch {
    return;
  }
  if (!items.length) {
    await refreshOfflineBadge();
    return;
  }
  let uploaded = 0;
  for (const item of items) {
    try {
      const base64 = await window.igdmaTracker.queueReadImage(item.id);
      if (!base64) {
        await window.igdmaTracker.queueRemove(item.id);
        continue;
      }
      const projName = projects.find((p) => p.id === item.projectId)?.name || item.projectName || 'General';
      const { storagePath, imageUrl } = await uploadScreenshotToDrive({
        base64,
        shotId: item.id,
        projectName: projName,
        clientId: item.clientId,
      });

      const capturedDate = item.capturedAtIso ? new Date(item.capturedAtIso) : new Date();
      const ts = Timestamp.fromDate(capturedDate);

      await setDoc(doc(db, 'crm_screenshots', item.id), {
        id: item.id,
        sessionId: item.sessionId,
        projectId: item.projectId,
        clientId: item.clientId,
        userUid: item.userUid,
        userName: String(item.userName || 'Team Member').slice(0, 120),
        storagePath,
        imageUrl: imageUrl.slice(0, 1200),
        memo: String(item.memo || '').slice(0, 500),
        activityPercent: Math.max(0, Math.min(100, Number(item.activityPercent) || 0)),
        activeApp: String(item.activeApp || 'Desktop').slice(0, 160),
        activeWindowTitle: String(item.activeWindowTitle || '').slice(0, 300),
        slotMinutes: Math.max(0, Math.min(60, Number(item.slotMinutes) || 8)),
        visibleToClient: item.visibleToClient !== false,
        flagged: false,
        deleted: false,
        capturedAt: ts,
        createdAt: ts,
      });

      await window.igdmaTracker.queueRemove(item.id);
      uploaded += 1;
    } catch {
      // Stop on first failure (offline or expired Drive token)
      break;
    }
  }
  await refreshOfflineBadge();
  if (uploaded > 0) {
    showToast(`Synced ${uploaded} queued screenshot${uploaded > 1 ? 's' : ''} to Google Drive.`);
  }
}

async function resolveProfileAndRoute(user) {
  currentUser = user;
  if (!user) {
    currentProfile = null;
    await stopTrackingSession(false);
    showView('view-login');
    return;
  }

  // Enforce verified email per firestore.rules
  await user.reload().catch(() => {});
  if (!user.emailVerified) {
    $('verify-email-addr').textContent = user.email || '';
    showView('view-verify-email');
    return;
  }

  const emailLower = String(user.email || '').toLowerCase();
  const isBootstrap = emailLower === String(appConfig.bootstrapOwnerEmail || 'info.igdma@gmail.com').toLowerCase();

  let profile = null;
  try {
    const snap = await getDoc(doc(db, 'crm_users', user.uid));
    if (snap.exists()) {
      profile = snap.data();
    }
  } catch (err) {
    console.error('Failed to read profile:', err);
  }

  if (isBootstrap) {
    profile = {
      uid: user.uid,
      email: user.email || '',
      displayName: user.displayName || profile?.displayName || 'Agency Owner',
      role: 'Owner',
      active: true,
    };
  }

  const hasValidTeamRole =
    profile &&
    profile.active !== false &&
    STAFF_ROLES.includes(profile.role);

  if (!hasValidTeamRole) {
    currentProfile = profile;
    await showRoleGate(user, profile);
    return;
  }

  currentProfile = profile;
  $('tracker-user-name').textContent = profile.displayName || user.displayName || user.email || 'Team Member';
  $('tracker-user-role').textContent = `${profile.role} · ${user.email || ''}`;
  showView('view-tracker');
  await loadProjectsAndWeeklyHours();
  await refreshOfflineBadge();
  flushOfflineQueue().catch(() => {});
}

async function showRoleGate(user, profile) {
  $('gate-user-name').textContent = profile?.displayName || user.displayName || 'Team User';
  $('gate-user-email').textContent = user.email || '';
  const currentRoleLabel = !profile
    ? 'Unassigned'
    : profile.active === false
      ? 'Inactive'
      : profile.role || 'Client';
  $('gate-current-role').textContent = currentRoleLabel;

  $('role-gate-message').textContent =
    profile?.role === 'Client'
      ? 'Your account is currently registered as a Client. This desktop tracker is strictly for approved IGDMA team members. Request a team role below and an Admin will review it.'
      : profile?.active === false
        ? 'Your team account is currently paused/inactive. Send a message below to request reactivation.'
        : 'Your account does not have an assigned team role yet. Submit a role request below so an Admin can activate tracking access.';

  // Check if user already has a pending request
  const pendingBox = $('pending-request-box');
  pendingBox.classList.add('hidden');
  try {
    const q = query(collection(db, 'crm_role_requests'), where('uid', '==', user.uid));
    const snap = await getDocs(q);
    const pending = snap.docs
      .map((d) => d.data())
      .filter((r) => r.status === 'Pending');
    if (pending.length > 0) {
      const latest = pending[0];
      pendingBox.textContent = `Pending request: ${latest.requestedRole} — awaiting Admin approval.`;
      pendingBox.classList.remove('hidden');
    }
  } catch (err) {
    console.warn('Could not load role requests:', err);
  }

  showView('view-role-gate');
}

async function handleRoleRequestSubmit(e) {
  e.preventDefault();
  if (!currentUser) return;
  const requestedRole = $('req-role').value;
  const message = $('req-message').value.trim();
  if (!message) {
    showToast('Please add a brief note for the Admin.');
    return;
  }
  const btn = $('req-submit-btn');
  btn.disabled = true;
  btn.textContent = 'Submitting...';
  try {
    const id = makeId('rolereq');
    const payload = {
      id,
      uid: currentUser.uid,
      email: String(currentUser.email || '').slice(0, 200),
      displayName: String(currentProfile?.displayName || currentUser.displayName || currentUser.email || 'Team User').slice(0, 120),
      requestedRole,
      message: message.slice(0, 1000),
      source: 'desktop_tracker',
      status: 'Pending',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (currentProfile?.role) {
      payload.currentRole = currentProfile.role;
    }
    await setDoc(doc(db, 'crm_role_requests', id), payload);
    $('req-message').value = '';
    showToast('Role request sent! An Admin will review it in Team & Audit.');
    await showRoleGate(currentUser, currentProfile);
  } catch (err) {
    showToast(`Failed to send request: ${err.message}`);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Request Team Role';
  }
}

async function loadProjectsAndWeeklyHours() {
  if (!currentUser || !currentProfile) return;
  const select = $('project-select');
  const prevId = select.value;

  try {
    const snap = await getDocs(collection(db, 'crm_projects'));
    const all = snap.docs.map((d) => d.data());
    const adminOrMgr = isOwnerOrAdmin() || currentProfile.role === 'Manager';
    projects = all.filter((p) => {
      if (adminOrMgr) return true;
      if (Array.isArray(p.assignedMemberUids) && p.assignedMemberUids.length > 0) {
        return p.assignedMemberUids.includes(currentUser.uid);
      }
      return p.managerUid === currentUser.uid || p.billingType === 'hourly';
    });
    projects.sort((a, b) => {
      const aH = a.billingType === 'hourly' ? 0 : 1;
      const bH = b.billingType === 'hourly' ? 0 : 1;
      if (aH !== bH) return aH - bH;
      return String(a.name || '').localeCompare(String(b.name || ''));
    });

    select.innerHTML = '';
    if (projects.length === 0) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = 'No projects assigned yet';
      select.appendChild(opt);
    } else {
      for (const p of projects) {
        const opt = document.createElement('option');
        opt.value = p.id;
        const tag = p.billingType === 'hourly' ? `Hourly $${Number(p.hourlyRateUsd || 0)}/hr` : p.billingType || 'Fixed';
        opt.textContent = `${p.name} (${tag})`;
        select.appendChild(opt);
      }
      if (prevId && projects.some((p) => p.id === prevId)) {
        select.value = prevId;
      }
    }
  } catch (err) {
    console.error('Failed to load projects:', err);
    select.innerHTML = '<option value="">Unable to load projects</option>';
  }

  await loadWeeklyHours();
  await loadTasksForSelectedProject();
  updateProjectMetaUI();
}

async function loadWeeklyHours() {
  weeklyHoursByProject = {};
  if (!currentUser) return;
  try {
    const q = query(collection(db, 'crm_time_sessions'), where('userUid', '==', currentUser.uid));
    const snap = await getDocs(q);
    const weekStart = startOfWeekMs();
    for (const d of snap.docs) {
      const s = d.data();
      const startedMs = s.startedAt?.toMillis ? s.startedAt.toMillis() : 0;
      if (startedMs >= weekStart) {
        const pid = s.projectId;
        weeklyHoursByProject[pid] = (weeklyHoursByProject[pid] || 0) + Number(s.durationMinutes || 0) / 60;
      }
    }
  } catch (err) {
    console.warn('Weekly hours fetch error:', err);
  }
}

async function loadTasksForSelectedProject() {
  const select = $('task-select');
  select.innerHTML = '<option value="">No specific task</option>';
  const project = getSelectedProject();
  if (!project) return;
  try {
    const q = query(collection(db, 'crm_tasks'), where('projectId', '==', project.id));
    const snap = await getDocs(q);
    tasks = snap.docs.map((d) => d.data()).filter((t) => t.status !== 'Done');
    for (const t of tasks) {
      const opt = document.createElement('option');
      opt.value = t.id;
      opt.textContent = t.title;
      select.appendChild(opt);
    }
  } catch {
    // Non-fatal
  }
}

function updateProjectMetaUI() {
  const project = getSelectedProject();
  const billingNote = $('project-billing-note');
  const rateLabel = $('capture-rate-label');
  const weeklyWrap = $('weekly-progress-wrap');
  const weeklyReadout = $('weekly-readout');

  if (!project) {
    billingNote.textContent = 'Ask an Admin to assign you to a project in CRM Projects.';
    rateLabel.textContent = `${DEFAULT_SHOTS_MIN}–${DEFAULT_SHOTS_MAX} shots/hr`;
    weeklyWrap.classList.add('hidden');
    weeklyReadout.textContent = '0.0h';
    return;
  }

  const { min, max } = getShotBounds(project);
  rateLabel.textContent = `${min}–${max} shots/hr`;
  const vis = project.screenshotsVisibleToClient === false ? 'Admin-only screenshots' : 'Client can view Work Diary';
  const rateText =
    project.billingType === 'hourly'
      ? `Hourly $${Number(project.hourlyRateUsd || 0)}/hr`
      : project.billingType === 'monthly'
        ? 'Monthly retainer'
        : 'Fixed project';
  billingNote.textContent = `${rateText} · ${vis}`;

  const logged = weeklyHoursByProject[project.id] || 0;
  const activeExtra = activeSession && activeSession.projectId === project.id ? getElapsedSeconds() / 3600 : 0;
  const totalWk = logged + activeExtra;
  weeklyReadout.textContent = `${totalWk.toFixed(1)}h`;

  const cap = Number(project.weeklyHourLimit || 0);
  if (cap > 0) {
    const pct = Math.min(100, Math.round((totalWk / cap) * 100));
    $('weekly-progress-fill').style.width = `${pct}%`;
    $('weekly-cap-text').textContent = `${totalWk.toFixed(1)} / ${cap}h weekly cap (${pct}%)`;
    weeklyWrap.classList.remove('hidden');
  } else {
    weeklyWrap.classList.add('hidden');
  }
}

function scheduleNextScreenshot() {
  clearTimeout(shotTimeout);
  if (!isTracking || !activeSession) return;
  const project = projects.find((p) => p.id === activeSession.projectId);
  const delayMs = computeNextShotDelayMs(project);
  shotTimeout = setTimeout(async () => {
    await takeAndUploadScreenshot();
    scheduleNextScreenshot();
  }, delayMs);
}

async function takeAndUploadScreenshot() {
  if (!isTracking || !activeSession || !currentUser) return;
  const project = projects.find((p) => p.id === activeSession.projectId);
  const { min, max } = getShotBounds(project);
  const slotMinutes = Math.max(1, Math.min(60, Math.round(60 / ((min + max) / 2))));

  try {
    const capture = await window.igdmaTracker.captureScreenshot();
    const activityPercent = await window.igdmaTracker.getActivityAndReset();
    const memo = $('memo-input').value.trim() || activeSession.memo || '';
    const shotId = makeId('shot');
    const path = `tracker/${activeSession.clientId}/${activeSession.projectId}/${currentUser.uid}/${shotId}.jpg`;
    const visibleToClient = project?.screenshotsVisibleToClient !== false;

    // Show immediate preview to the team member for transparency
    const previewImg = $('last-capture-img');
    previewImg.src = `data:image/jpeg;base64,${capture.base64}`;
    $('last-capture-app').textContent = capture.activeWindowTitle
      ? `${capture.activeApp} — ${capture.activeWindowTitle}`
      : capture.activeApp || 'Desktop';
    $('last-capture-activity').textContent = `${activityPercent}% activity`;
    $('last-capture-time').textContent = new Date(capture.capturedAtIso).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });
    $('last-capture-card').classList.remove('hidden');

    activeSession.screenshotCount += 1;
    activeSession.activitySum += activityPercent;
    $('shots-readout').textContent = String(activeSession.screenshotCount);
    $('activity-readout').textContent = `${Math.round(activeSession.activitySum / activeSession.screenshotCount)}%`;

    try {
      const { storagePath, imageUrl } = await uploadScreenshotToDrive({
        base64: capture.base64,
        shotId,
        projectName: project?.name || 'General',
        clientId: activeSession.clientId,
      });
      const ts = Timestamp.fromDate(new Date(capture.capturedAtIso));

      await setDoc(doc(db, 'crm_screenshots', shotId), {
        id: shotId,
        sessionId: activeSession.id,
        projectId: activeSession.projectId,
        clientId: activeSession.clientId,
        userUid: currentUser.uid,
        userName: String(currentProfile?.displayName || currentUser.displayName || currentUser.email || 'Team Member').slice(0, 120),
        storagePath,
        imageUrl: imageUrl.slice(0, 1200),
        memo: memo.slice(0, 500),
        activityPercent,
        activeApp: String(capture.activeApp || 'Desktop').slice(0, 160),
        activeWindowTitle: String(capture.activeWindowTitle || '').slice(0, 300),
        slotMinutes,
        visibleToClient,
        flagged: false,
        deleted: false,
        capturedAt: ts,
        createdAt: ts,
      });
      showToast(`Saved to Google Drive · ${activityPercent}% activity`);
    } catch (uploadErr) {
      console.warn('Drive upload failed, queuing offline:', uploadErr);
      await window.igdmaTracker.queueSave({
        id: shotId,
        sessionId: activeSession.id,
        projectId: activeSession.projectId,
        projectName: project?.name || 'General',
        clientId: activeSession.clientId,
        userUid: currentUser.uid,
        userName: String(currentProfile?.displayName || currentUser.displayName || currentUser.email || 'Team Member').slice(0, 120),
        storagePath: `gdrive:pending_${shotId}`,
        memo: memo.slice(0, 500),
        activityPercent,
        activeApp: String(capture.activeApp || 'Desktop').slice(0, 160),
        activeWindowTitle: String(capture.activeWindowTitle || '').slice(0, 300),
        slotMinutes,
        visibleToClient,
        capturedAtIso: capture.capturedAtIso,
        base64: capture.base64,
      });
      await refreshOfflineBadge();
      showToast(
        hasValidDriveToken()
          ? 'Saved offline — will sync to Drive automatically.'
          : 'Drive not connected — saved offline until you click Connect Drive.'
      );
    }

    await persistSession('Active');
  } catch (err) {
    console.error('Screenshot capture failed:', err);
    showToast(`Screenshot failed: ${err.message}`);
  }
}

async function persistSession(status) {
  if (!activeSession || !currentUser) return;
  const elapsedMin = Math.min(1440, Math.round((getElapsedSeconds() / 60) * 100) / 100);
  const avgActivity =
    activeSession.screenshotCount > 0
      ? Math.min(100, Math.round(activeSession.activitySum / activeSession.screenshotCount))
      : 0;
  const memo = $('memo-input').value.trim() || activeSession.memo || '';

  const payload = {
    id: activeSession.id,
    userUid: currentUser.uid,
    userName: String(currentProfile?.displayName || currentUser.displayName || currentUser.email || 'Team Member').slice(0, 120),
    userEmail: String(currentUser.email || '').slice(0, 200),
    clientId: activeSession.clientId,
    projectId: activeSession.projectId,
    memo: memo.slice(0, 500),
    startedAt: activeSession.startedAtTs,
    durationMinutes: elapsedMin,
    billable: activeSession.billable,
    hourlyRateSnapshot: activeSession.hourlyRateSnapshot,
    avgActivityPercent: avgActivity,
    screenshotCount: Math.min(500, activeSession.screenshotCount),
    status,
    createdAt: activeSession.createdAtTs,
    updatedAt: serverTimestamp(),
  };
  if (activeSession.taskId) payload.taskId = activeSession.taskId;
  if (status === 'Completed') payload.endedAt = serverTimestamp();

  try {
    await updateDoc(doc(db, 'crm_time_sessions', activeSession.id), payload);
  } catch {
    await setDoc(doc(db, 'crm_time_sessions', activeSession.id), payload);
  }
}

function updateTrackerButtons() {
  const toggleBtn = $('toggle-track-btn');
  const stopBtn = $('stop-track-btn');
  const statusEl = $('session-status-label');
  const projSelect = $('project-select');

  if (isTracking) {
    toggleBtn.textContent = 'Pause';
    stopBtn.classList.remove('hidden');
    statusEl.textContent = 'Tracking active';
    statusEl.classList.add('active');
    projSelect.disabled = true;
  } else if (activeSession) {
    toggleBtn.textContent = 'Resume';
    stopBtn.classList.remove('hidden');
    statusEl.textContent = 'Session paused';
    statusEl.classList.remove('active');
    projSelect.disabled = true;
  } else {
    toggleBtn.textContent = 'Start Tracking';
    stopBtn.classList.add('hidden');
    statusEl.textContent = 'Ready to track';
    statusEl.classList.remove('active');
    projSelect.disabled = false;
  }
}

async function startOrResumeTracking() {
  if (!currentUser || !currentProfile) return;
  if (!activeSession) {
    const project = getSelectedProject();
    if (!project) {
      showToast('Select an assigned project first.');
      return;
    }
    const nowTs = Timestamp.now();
    const id = makeId('sess');
    activeSession = {
      id,
      projectId: project.id,
      clientId: project.clientId || `cli_${currentUser.uid}`,
      taskId: $('task-select').value || '',
      memo: $('memo-input').value.trim(),
      hourlyRateSnapshot: project.billingType === 'hourly' ? Number(project.hourlyRateUsd || 0) : 0,
      billable: true,
      startedAtTs: nowTs,
      createdAtTs: nowTs,
      accumulatedSec: 0,
      segmentStartMs: Date.now(),
      screenshotCount: 0,
      activitySum: 0,
      status: 'Active',
    };
    try {
      await setDoc(doc(db, 'crm_time_sessions', id), {
        id,
        userUid: currentUser.uid,
        userName: String(currentProfile.displayName || currentUser.displayName || currentUser.email || 'Team Member').slice(0, 120),
        userEmail: String(currentUser.email || '').slice(0, 200),
        clientId: activeSession.clientId,
        projectId: activeSession.projectId,
        ...(activeSession.taskId ? { taskId: activeSession.taskId } : {}),
        memo: activeSession.memo.slice(0, 500),
        startedAt: nowTs,
        durationMinutes: 0,
        billable: activeSession.billable,
        hourlyRateSnapshot: activeSession.hourlyRateSnapshot,
        avgActivityPercent: 0,
        screenshotCount: 0,
        status: 'Active',
        createdAt: nowTs,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      activeSession = null;
      showToast(`Could not start session: ${err.message}`);
      return;
    }
    $('shots-readout').textContent = '0';
    $('activity-readout').textContent = '—';
  } else {
    activeSession.segmentStartMs = Date.now();
    activeSession.status = 'Active';
    await persistSession('Active');
  }

  isTracking = true;
  idleTriggered = false;
  await window.igdmaTracker.setTrackingState(true);
  updateTrackerButtons();
  scheduleNextScreenshot();

  clearInterval(timerInterval);
  timerInterval = setInterval(async () => {
    $('timer-display').textContent = formatClock(getElapsedSeconds());
    if (isTracking) {
      try {
        const livePct = await window.igdmaTracker.peekActivity();
        if (activeSession.screenshotCount === 0) {
          $('activity-readout').textContent = `${livePct}%`;
        }
        const idleSec = await window.igdmaTracker.getIdleSeconds();
        if (idleSec >= IDLE_THRESHOLD_SECONDS && !idleTriggered) {
          idleTriggered = true;
          idleStartedAtMs = Date.now() - idleSec * 1000;
          const idleMins = Math.round(idleSec / 60);
          $('idle-minutes-text').textContent = String(idleMins);
          await pauseTracking();
          $('idle-modal').classList.remove('hidden');
        }
      } catch {
        // Non-fatal
      }
    }
    updateProjectMetaUI();
  }, 1000);

  clearInterval(syncInterval);
  syncInterval = setInterval(() => {
    if (isTracking && activeSession) {
      persistSession('Active').catch(() => {});
      flushOfflineQueue().catch(() => {});
    }
  }, 60000);
}

async function pauseTracking() {
  if (!activeSession) return;
  if (isTracking && activeSession.segmentStartMs) {
    activeSession.accumulatedSec += Math.floor((Date.now() - activeSession.segmentStartMs) / 1000);
  }
  activeSession.segmentStartMs = null;
  activeSession.status = 'Paused';
  isTracking = false;
  clearTimeout(shotTimeout);
  await window.igdmaTracker.setTrackingState(false);
  updateTrackerButtons();
  await persistSession('Paused').catch(() => {});
}

async function stopTrackingSession(saveToFirestore = true) {
  clearTimeout(shotTimeout);
  clearInterval(timerInterval);
  clearInterval(syncInterval);
  if (activeSession && isTracking && activeSession.segmentStartMs) {
    activeSession.accumulatedSec += Math.floor((Date.now() - activeSession.segmentStartMs) / 1000);
  }
  isTracking = false;
  await window.igdmaTracker.setTrackingState(false).catch(() => {});

  if (activeSession && saveToFirestore) {
    await persistSession('Completed').catch(() => {});
    showToast(`Session saved (${formatClock(activeSession.accumulatedSec)}).`);
  }
  activeSession = null;
  $('timer-display').textContent = '00:00:00';
  $('idle-modal').classList.add('hidden');
  updateTrackerButtons();
  if (saveToFirestore) {
    await loadWeeklyHours();
    updateProjectMetaUI();
  }
}

function wireEvents() {
  $('theme-toggle').addEventListener('click', toggleTheme);

  $('signout-btn').addEventListener('click', async () => {
    await stopTrackingSession(true);
    await signOut(auth);
  });

  $('verify-signout-btn').addEventListener('click', () => signOut(auth));
  $('gate-signout-btn').addEventListener('click', () => signOut(auth));

  $('signup-toggle-btn').addEventListener('click', () => {
    isSignUpMode = !isSignUpMode;
    $('login-submit').textContent = isSignUpMode ? 'Create Account' : 'Sign In';
    $('signup-toggle-btn').textContent = isSignUpMode ? 'Back to sign in' : 'Create account';
    $('login-error').classList.add('hidden');
  });

  $('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = $('login-error');
    errEl.classList.add('hidden');
    const email = $('login-email').value.trim();
    const password = $('login-password').value;
    const btn = $('login-submit');
    btn.disabled = true;
    try {
      if (isSignUpMode) {
        const cred = await createUserWithEmailAndPassword(auth, email, password);
        await updateProfile(cred.user, { displayName: email.split('@')[0] });
        await sendEmailVerification(cred.user).catch(() => {});
        showToast('Account created! Please verify your email.');
      } else {
        await signInWithEmailAndPassword(auth, email, password);
      }
    } catch (err) {
      errEl.textContent = err.message || 'Sign-in failed.';
      errEl.classList.remove('hidden');
    } finally {
      btn.disabled = false;
    }
  });

  let resetCooldownUntil = 0;
  $('reset-password-btn').addEventListener('click', async () => {
    const email = $('login-email').value.trim();
    if (!email) {
      showToast('Enter your email address above first.');
      return;
    }
    const now = Date.now();
    if (now < resetCooldownUntil) {
      const waitSec = Math.ceil((resetCooldownUntil - now) / 1000);
      showToast(`Wait ${waitSec}s — open the newest email only, or set password inside CRM → Work Diary.`);
      return;
    }
    const btn = $('reset-password-btn');
    btn.disabled = true;
    try {
      await sendPasswordResetEmail(auth, email);
      resetCooldownUntil = Date.now() + 30000;
      showToast(`Reset link sent to ${email}. Open only the newest email (or set password directly in CRM → Work Diary).`);
    } catch (err) {
      $('login-error').textContent = `${err.message} — Tip: You can also set your iTracker password directly in the CRM under Work Diary → iTracker (.exe).`;
      $('login-error').classList.remove('hidden');
    } finally {
      btn.disabled = false;
    }
  });

  $('drive-connect-btn').addEventListener('click', connectGoogleDriveOnly);

  $('resend-verify-btn').addEventListener('click', async () => {
    if (!currentUser) return;
    try {
      await sendEmailVerification(currentUser);
      showToast('Verification email sent.');
    } catch (err) {
      showToast(err.message);
    }
  });

  $('recheck-verify-btn').addEventListener('click', async () => {
    if (currentUser) await resolveProfileAndRoute(currentUser);
  });

  $('gate-recheck-btn').addEventListener('click', async () => {
    if (currentUser) await resolveProfileAndRoute(currentUser);
  });

  $('role-request-form').addEventListener('submit', handleRoleRequestSubmit);

  $('project-select').addEventListener('change', async () => {
    await loadTasksForSelectedProject();
    updateProjectMetaUI();
  });

  $('toggle-track-btn').addEventListener('click', async () => {
    if (isTracking) {
      await pauseTracking();
    } else {
      await startOrResumeTracking();
    }
  });

  $('stop-track-btn').addEventListener('click', async () => {
    await stopTrackingSession(true);
  });

  $('open-diary-btn').addEventListener('click', () => {
    window.igdmaTracker.openExternal(appConfig.crmBaseUrl || 'https://app.igdma.com');
  });

  $('check-update-btn').addEventListener('click', async () => {
    await runSafeUpdateCheck(true);
  });

  $('rollback-dismiss-btn').addEventListener('click', async () => {
    $('rollback-banner').classList.add('hidden');
    await window.igdmaTracker.updaterClearNotice().catch(() => {});
  });

  $('update-apply-btn').addEventListener('click', async () => {
    if (!pendingUpdateManifest) return;
    const btn = $('update-apply-btn');
    btn.disabled = true;
    btn.textContent = 'Installing safely...';
    try {
      await window.igdmaTracker.updaterApplyBundle(pendingUpdateManifest);
      showToast(`Switching to v${pendingUpdateManifest.version} (previous version backed up)...`);
    } catch (err) {
      showToast(`Update aborted safely: ${err.message}`);
      btn.disabled = false;
      btn.textContent = 'Update Now';
    }
  });

  $('update-exe-btn').addEventListener('click', () => {
    if (pendingUpdateManifest?.exeUrl) {
      window.igdmaTracker.openExternal(pendingUpdateManifest.exeUrl);
    }
    $('update-modal').classList.add('hidden');
  });

  $('update-later-btn').addEventListener('click', async () => {
    if (pendingUpdateManifest?.latestVersion) {
      await window.igdmaTracker.updaterDismissVersion(pendingUpdateManifest.latestVersion).catch(() => {});
    }
    $('update-modal').classList.add('hidden');
    showToast(`Staying on working version v${appVersion}.`);
  });

  $('update-rollback-btn').addEventListener('click', async () => {
    const btn = $('update-rollback-btn');
    btn.disabled = true;
    btn.textContent = 'Restoring previous version...';
    await window.igdmaTracker.updaterRollbackManual().catch(() => {});
  });

  $('refresh-projects-btn').addEventListener('click', async () => {
    await loadProjectsAndWeeklyHours();
    await flushOfflineQueue();
    showToast('Projects refreshed.');
  });

  // Idle auto-pause actions
  $('idle-discard-resume-btn').addEventListener('click', async () => {
    if (activeSession && idleStartedAtMs > 0) {
      const idleSec = Math.max(0, Math.floor((Date.now() - idleStartedAtMs) / 1000));
      activeSession.accumulatedSec = Math.max(0, activeSession.accumulatedSec - idleSec);
      $('timer-display').textContent = formatClock(activeSession.accumulatedSec);
    }
    $('idle-modal').classList.add('hidden');
    await startOrResumeTracking();
    showToast('Idle time discarded and tracking resumed.');
  });

  $('idle-keep-paused-btn').addEventListener('click', () => {
    $('idle-modal').classList.add('hidden');
  });

  $('idle-stop-btn').addEventListener('click', async () => {
    $('idle-modal').classList.add('hidden');
    await stopTrackingSession(true);
  });

  window.igdmaTracker.onTrayToggle(async () => {
    if (!currentProfile || !STAFF_ROLES.includes(currentProfile.role)) return;
    if (isTracking) {
      await pauseTracking();
    } else {
      await startOrResumeTracking();
    }
  });
}

function renderRollbackBanner(status) {
  const banner = $('rollback-banner');
  const textEl = $('rollback-banner-text');
  if (!banner || !textEl) return;
  if (status?.rollbackNotice?.fromVersion) {
    textEl.textContent = `Update v${status.rollbackNotice.fromVersion} failed and was rolled back safely. You are running v${status.rollbackNotice.toVersion}.`;
    banner.classList.remove('hidden');
  } else {
    banner.classList.add('hidden');
  }
}

function showUpdateModal(result) {
  pendingUpdateManifest = {
    version: result.latestVersion,
    latestVersion: result.latestVersion,
    bundleUrl: result.bundleUrl,
    bundleSha256: result.bundleSha256,
    exeUrl: result.exeUrl,
  };
  const sizeKb = result.bundleSizeBytes ? Math.round(result.bundleSizeBytes / 1024) : 0;
  $('update-title').textContent = `Update to iTracker v${result.latestVersion}?`;
  $('update-summary-text').textContent = result.wasBlocked
    ? `v${result.latestVersion} previously had a problem and was rolled back. You are safely on v${result.currentVersion}. Only retry if a fix was released.`
    : `Current working version: v${result.currentVersion}. ${sizeKb ? `Tiny ${sizeKb} KB update.` : ''} Your working version is kept as a backup — if the update crashes, iTracker restores it automatically.`;

  const notesBox = $('update-notes-box');
  if (result.notes) {
    notesBox.textContent = result.notes;
    notesBox.classList.remove('hidden');
  } else {
    notesBox.classList.add('hidden');
  }

  const applyBtn = $('update-apply-btn');
  applyBtn.disabled = false;
  applyBtn.textContent = result.wasBlocked ? 'Retry Update Safely' : 'Update Now';
  applyBtn.classList.toggle('hidden', !result.supportsHotBundle);

  const exeBtn = $('update-exe-btn');
  exeBtn.classList.toggle('hidden', !result.exeUrl);

  const rollbackBtn = $('update-rollback-btn');
  if (updaterStatus?.canRollback && updaterStatus.rollbackTargetVersion) {
    rollbackBtn.disabled = false;
    rollbackBtn.textContent = `Restore v${updaterStatus.rollbackTargetVersion}`;
    rollbackBtn.classList.remove('hidden');
  } else {
    rollbackBtn.classList.add('hidden');
  }

  $('update-modal').classList.remove('hidden');
}

async function runSafeUpdateCheck(manual = false) {
  try {
    updaterStatus = await window.igdmaTracker.updaterGetStatus();
    const res = await window.igdmaTracker.updaterCheck({ manual });
    if (res.status === 'update_available') {
      showUpdateModal(res);
      return;
    }
    if (manual) {
      if (res.status === 'up_to_date' && updaterStatus?.canRollback && updaterStatus.rollbackTargetVersion) {
        showToast(`${res.message} (Backup v${updaterStatus.rollbackTargetVersion} available.)`);
      } else {
        showToast(res.message || `iTracker v${appVersion} is up to date.`);
      }
    }
  } catch (err) {
    if (manual) {
      showToast(`Current version: v${appVersion}. Could not reach update feed (${err.message}).`);
    }
  }
}

// Report fatal startup errors back to main process so unverified updates roll back automatically
window.addEventListener('error', (event) => {
  if (!bootCompleted && window.igdmaTracker?.updaterReportFatalError) {
    window.igdmaTracker.updaterReportFatalError(event.message || 'Startup script error');
  }
});

window.addEventListener('unhandledrejection', (event) => {
  if (!bootCompleted && window.igdmaTracker?.updaterReportFatalError) {
    const reason = event.reason?.message || String(event.reason || 'Startup rejection');
    window.igdmaTracker.updaterReportFatalError(reason);
  }
});

async function boot() {
  applySavedTheme();
  const info = await window.igdmaTracker.getAppInfo();
  appConfig = info.firebaseConfig;
  appVersion = info.version || '1.0.4';
  $('version-label').textContent = `v${appVersion} · Portable`;

  updaterStatus = await window.igdmaTracker.updaterGetStatus().catch(() => null);
  renderRollbackBanner(updaterStatus);

  const fbApp = initializeApp({
    apiKey: appConfig.apiKey,
    authDomain: appConfig.authDomain,
    projectId: appConfig.projectId,
    storageBucket: appConfig.storageBucket,
    messagingSenderId: appConfig.messagingSenderId,
    appId: appConfig.appId,
  });

  auth = getAuth(fbApp);
  db = getFirestore(fbApp, appConfig.firestoreDatabaseId);
  loadStoredDriveToken();
  updateDriveStatusUI();

  wireEvents();
  onAuthStateChanged(auth, (user) => {
    resolveProfileAndRoute(user);
  });

  // Mark this version healthy so auto-rollback watchdog clears
  bootCompleted = true;
  const health = await window.igdmaTracker.updaterMarkHealthy().catch(() => null);
  if (health?.justUpdated) {
    showToast(`Updated safely to iTracker v${health.version}. Previous version backed up.`);
  }

  // Quietly check for updates after startup — asks user before applying anything
  setTimeout(() => {
    runSafeUpdateCheck(false);
  }, 4000);
}

boot().catch((err) => {
  console.error('Boot failed:', err);
  if (window.igdmaTracker?.updaterReportFatalError) {
    window.igdmaTracker.updaterReportFatalError(err.message || 'Boot failed');
  }
  showToast(`Initialization failed: ${err.message}`);
});
