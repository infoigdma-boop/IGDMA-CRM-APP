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
const FIRST_SHOT_MIN_MS = 30 * 1000; // Capture initial screenshot 30–60s after starting
const FIRST_SHOT_MAX_MS = 60 * 1000;
const MIN_SHOT_GAP_MS = 4 * 60 * 1000; // 4 minutes minimum gap for subsequent automated captures
const MANUAL_SHOT_COOLDOWN_MS = 20 * 1000;

const $ = (id) => document.getElementById(id);

let appConfig = null;
let appVersion = '1.0.6';
let auth = null;
let db = null;
let pendingUpdateManifest = null;
let updaterStatus = null;
let bootCompleted = false;

let currentUser = null;
let currentProfile = null;
let isSignUpMode = false;

let projects = [];
let clientsById = {};
let tasks = [];
let recentShots = [];
let weeklyHoursByProject = {};

// Tracking session state
let activeSession = null; // { id, projectId, clientId, taskId, memo, hourlyRateSnapshot, billable, createdAtTs, startedAtMs, accumulatedSec, segmentStartMs, screenshotCount, activitySum, status }
let isTracking = false;
let timerInterval = null;
let syncInterval = null;
let shotTimeout = null;
let memoSyncTimer = null;
let manualShotCooldownUntil = 0;
let idleTriggered = false;
let idleStartedAtMs = 0;

// 3-Tier Cascade & Dual-Size mode state
let selectedClientId = '';
let isCompactMode = false;
let countdownInterval = null;
let countdownSec = 0;
let isCountdownActive = false;
let notificationToastTimer = null;

function showView(viewId) {
  ['view-loading', 'view-login', 'view-verify-email', 'view-role-gate', 'view-tracker'].forEach((id) => {
    const el = $(id);
    if (el) el.classList.toggle('hidden', id !== viewId);
  });
  const signoutBtn = $('signout-btn');
  if (signoutBtn) {
    signoutBtn.classList.toggle('hidden', viewId === 'view-loading' || viewId === 'view-login');
  }
  const compactToggleBtn = $('compact-toggle-btn');
  if (compactToggleBtn) {
    compactToggleBtn.classList.toggle('hidden', viewId !== 'view-tracker');
  }
  if (viewId !== 'view-tracker' && isCompactMode) {
    setDualSizeMode(false);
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

function getClientDisplayName(cid) {
  if (!cid) return 'All Clients';
  const c = clientsById[cid];
  return c?.name || c?.company || (String(cid).startsWith('cli_') ? 'Client Workspace' : cid);
}

function formatClientWithEmail(cid) {
  if (!cid) return 'All Clients';
  const name = getClientDisplayName(cid);
  const email = clientsById[cid]?.primaryEmail;
  return email ? `${name} (${email})` : name;
}

function getShotBounds(project) {
  const minRaw = Number(project?.screenshotFrequencyMin) || DEFAULT_SHOTS_MIN;
  const maxRaw = Number(project?.screenshotFrequencyMax) || DEFAULT_SHOTS_MAX;
  const min = Math.max(1, Math.min(30, minRaw));
  const max = Math.max(min, Math.min(30, maxRaw));
  return { min, max };
}

function computeNextShotDelayMs(project, isFirstShot = false) {
  if (isFirstShot) {
    return FIRST_SHOT_MIN_MS + Math.floor(Math.random() * (FIRST_SHOT_MAX_MS - FIRST_SHOT_MIN_MS + 1));
  }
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

function updateCloudStatusUI(queuedCount = 0) {
  const titleEl = $('cloud-status-label');
  const subEl = $('cloud-status-sub');
  const btn = $('cloud-sync-btn');
  if (!titleEl || !subEl || !btn) return;
  titleEl.textContent = 'Private CRM Cloud · Ready';
  titleEl.classList.add('connected');
  if (queuedCount > 0) {
    subEl.textContent = `${queuedCount} screenshot${queuedCount === 1 ? '' : 's'} queued offline · Will auto-sync`;
    btn.classList.remove('hidden');
  } else {
    subEl.textContent = 'Encrypted role-based storage · No Drive setup needed';
    btn.classList.add('hidden');
  }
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
    updateCloudStatusUI(items.length);
  } catch {
    // Ignore queue read error
  }
}

async function saveScreenshotToCrmCloud({
  shotId,
  sessionId,
  projectId,
  clientId,
  userUid,
  userName,
  memo,
  activityPercent,
  activeApp,
  activeWindowTitle,
  slotMinutes,
  visibleToClient,
  capturedAtIso,
  fullBase64,
  thumbBase64,
}) {
  if (!currentUser || !db) {
    throw new Error('Workspace not signed in.');
  }
  if (!fullBase64 || fullBase64.length > 450000) {
    throw new Error('Screenshot payload exceeds safe size limit.');
  }
  const ts = Timestamp.fromDate(capturedAtIso ? new Date(capturedAtIso) : new Date());
  const thumbCandidate = thumbBase64 ? `data:image/jpeg;base64,${thumbBase64}` : '';
  const safeImageUrl = thumbCandidate.length <= 59800 ? thumbCandidate : '';

  // 1. Write crisp private full-resolution JPEG into role-protected crm_screenshot_images
  await setDoc(doc(db, 'crm_screenshot_images', shotId), {
    id: shotId,
    screenshotId: shotId,
    projectId,
    clientId,
    userUid,
    visibleToClient: Boolean(visibleToClient),
    mimeType: 'image/jpeg',
    imageBase64: fullBase64,
    createdAt: ts,
  });

  // 2. Write lightweight Work Diary metadata + compact thumbnail into crm_screenshots
  await setDoc(doc(db, 'crm_screenshots', shotId), {
    id: shotId,
    sessionId,
    projectId,
    clientId,
    userUid,
    userName: String(userName || 'Team Member').slice(0, 120),
    storagePath: `firestore:${shotId}`,
    imageUrl: safeImageUrl,
    memo: String(memo || '').slice(0, 500),
    activityPercent: Math.max(0, Math.min(100, Number(activityPercent) || 0)),
    activeApp: String(activeApp || 'Desktop').slice(0, 160),
    activeWindowTitle: String(activeWindowTitle || '').slice(0, 300),
    slotMinutes: Math.max(0, Math.min(60, Number(slotMinutes) || 8)),
    visibleToClient: Boolean(visibleToClient),
    flagged: false,
    deleted: false,
    capturedAt: ts,
    createdAt: ts,
  });
}

async function flushOfflineQueue() {
  if (!currentUser || !db) return;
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
      const fullBase64 = await window.igdmaTracker.queueReadImage(item.id);
      if (!fullBase64) {
        await window.igdmaTracker.queueRemove(item.id);
        continue;
      }
      const thumbBase64 = (await window.igdmaTracker.queueReadThumb(item.id)) || '';

      await saveScreenshotToCrmCloud({
        shotId: item.id,
        sessionId: item.sessionId,
        projectId: item.projectId,
        clientId: item.clientId,
        userUid: item.userUid,
        userName: item.userName,
        memo: item.memo,
        activityPercent: item.activityPercent,
        activeApp: item.activeApp,
        activeWindowTitle: item.activeWindowTitle,
        slotMinutes: item.slotMinutes,
        visibleToClient: item.visibleToClient !== false,
        capturedAtIso: item.capturedAtIso,
        fullBase64,
        thumbBase64,
      });

      await window.igdmaTracker.queueRemove(item.id);
      uploaded += 1;
    } catch {
      // Stop on first failure (offline or transient Firestore error)
      break;
    }
  }
  await refreshOfflineBadge();
  if (uploaded > 0) {
    showToast(`Synced ${uploaded} queued screenshot${uploaded > 1 ? 's' : ''} to Private CRM Cloud.`);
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
  const savedCompact = localStorage.getItem('igdma_tracker_compact') === 'true';
  if (savedCompact) {
    setDualSizeMode(true);
  }
  await loadProjectsAndWeeklyHours();
  await loadRecentCaptures();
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
    const [projSnap, clientSnap] = await Promise.all([
      getDocs(collection(db, 'crm_projects')),
      getDocs(collection(db, 'crm_clients')).catch(() => null),
    ]);
    if (clientSnap) {
      const nextClients = {};
      clientSnap.docs.forEach((d) => {
        const c = d.data();
        nextClients[d.id] = c;
      });
      clientsById = nextClients;
    }
    const all = projSnap.docs.map((d) => d.data());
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

    populateClientSelect();
    populateProjectSelect(prevId);
  } catch (err) {
    console.error('Failed to load projects:', err);
    $('project-select').innerHTML = '<option value="">Unable to load projects</option>';
  }

  await loadWeeklyHours();
  await loadTasksForSelectedProject();
  updateProjectMetaUI();
  syncCompactBar();
}

function populateClientSelect() {
  const clientSelect = $('client-select');
  if (!clientSelect) return;
  const prevVal = selectedClientId || clientSelect.value || '';

  const clientMap = new Map();
  for (const p of projects) {
    const cid = p.clientId;
    if (cid && !clientMap.has(cid)) {
      clientMap.set(cid, formatClientWithEmail(cid));
    }
  }

  if (isOwnerOrAdmin()) {
    for (const cid of Object.keys(clientsById)) {
      if (!clientMap.has(cid)) {
        clientMap.set(cid, formatClientWithEmail(cid));
      }
    }
  }

  const sortedClients = Array.from(clientMap.entries()).sort((a, b) => a[1].localeCompare(b[1]));

  clientSelect.innerHTML = '<option value="">All Clients</option>';
  for (const [cid, label] of sortedClients) {
    const opt = document.createElement('option');
    opt.value = cid;
    const projCount = projects.filter((p) => p.clientId === cid).length;
    opt.textContent = projCount > 0 ? `${label} · ${projCount} project${projCount === 1 ? '' : 's'}` : label;
    clientSelect.appendChild(opt);
  }

  const clientCountBadge = $('client-count-badge');
  if (clientCountBadge) {
    clientCountBadge.textContent = `${sortedClients.length} clients`;
  }

  if (prevVal && clientMap.has(prevVal)) {
    clientSelect.value = prevVal;
    selectedClientId = prevVal;
  } else {
    clientSelect.value = '';
    selectedClientId = '';
  }
}

function populateProjectSelect(preferredProjectId = '') {
  const select = $('project-select');
  if (!select) return;
  const prevId = preferredProjectId || select.value;

  const filtered = selectedClientId
    ? projects.filter((p) => p.clientId === selectedClientId)
    : projects;

  const projectCountBadge = $('project-count-badge');
  if (projectCountBadge) {
    projectCountBadge.textContent = `${filtered.length} project${filtered.length === 1 ? '' : 's'}`;
  }

  select.innerHTML = '';
  if (filtered.length === 0) {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = selectedClientId ? 'No projects for this client' : 'No projects assigned yet';
    select.appendChild(opt);
  } else if (selectedClientId) {
    // Specific client selected: list projects directly for this client
    for (const p of filtered) {
      const opt = document.createElement('option');
      opt.value = p.id;
      const tag = p.billingType === 'hourly' ? `Hourly $${Number(p.hourlyRateUsd || 0)}/hr` : p.billingType || 'Fixed';
      opt.textContent = `${p.name} (${tag})`;
      select.appendChild(opt);
    }
  } else {
    // "All Clients" mode: group projects according to Client using <optgroup>
    const projectsByClient = new Map();
    for (const p of filtered) {
      const cid = p.clientId || 'unassigned';
      if (!projectsByClient.has(cid)) {
        projectsByClient.set(cid, []);
      }
      projectsByClient.get(cid).push(p);
    }

    const clientEntries = Array.from(projectsByClient.entries()).sort((a, b) => {
      const nameA = a[0] === 'unassigned' ? 'Direct / Internal' : formatClientWithEmail(a[0]);
      const nameB = b[0] === 'unassigned' ? 'Direct / Internal' : formatClientWithEmail(b[0]);
      return nameA.localeCompare(nameB);
    });

    for (const [cid, projs] of clientEntries) {
      const cLabel = cid === 'unassigned' ? 'Direct / Internal Projects' : formatClientWithEmail(cid);
      const group = document.createElement('optgroup');
      group.label = `Client: ${cLabel}`;
      for (const p of projs) {
        const opt = document.createElement('option');
        opt.value = p.id;
        const tag = p.billingType === 'hourly' ? `Hourly $${Number(p.hourlyRateUsd || 0)}/hr` : p.billingType || 'Fixed';
        opt.textContent = `${p.name} (${tag})`;
        group.appendChild(opt);
      }
      select.appendChild(group);
    }
  }

  if (prevId && filtered.some((p) => p.id === prevId)) {
    select.value = prevId;
  } else if (filtered.length > 0) {
    select.value = filtered[0].id;
  }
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

function syncTaskStatusSelect() {
  const taskId = $('task-select').value;
  const statusEl = $('task-status-select');
  if (!statusEl) return;
  const task = tasks.find((t) => t.id === taskId);
  if (!task) {
    statusEl.value = 'To Do';
    statusEl.disabled = true;
    return;
  }
  statusEl.disabled = false;
  statusEl.value = task.status || 'To Do';
}

async function loadTasksForSelectedProject(preferredTaskId = '') {
  const select = $('task-select');
  const prevValue = preferredTaskId || select.value;
  select.innerHTML = '<option value="">No specific task</option>';
  const project = getSelectedProject();
  if (!project) {
    tasks = [];
    syncTaskStatusSelect();
    return;
  }
  try {
    const q = query(collection(db, 'crm_tasks'), where('projectId', '==', project.id));
    const snap = await getDocs(q);
    tasks = snap.docs.map((d) => d.data());
    tasks.sort((a, b) => {
      const aDone = a.status === 'Done' ? 1 : 0;
      const bDone = b.status === 'Done' ? 1 : 0;
      if (aDone !== bDone) return aDone - bDone;
      return String(a.title || '').localeCompare(String(b.title || ''));
    });
    for (const t of tasks) {
      const opt = document.createElement('option');
      opt.value = t.id;
      opt.textContent = t.status === 'Done' ? `${t.title} [Done]` : `${t.title} (${t.status || 'To Do'})`;
      select.appendChild(opt);
    }
    if (prevValue && tasks.some((t) => t.id === prevValue)) {
      select.value = prevValue;
    }
  } catch {
    // Non-fatal
  }
  const taskCountBadge = $('task-count-badge');
  if (taskCountBadge) {
    taskCountBadge.textContent = `${tasks.length} task${tasks.length === 1 ? '' : 's'}`;
  }
  syncTaskStatusSelect();
}

function getDefaultDueDateStr() {
  const d = new Date(Date.now() + 7 * 86400000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

async function loadRecentCaptures() {
  if (!currentUser || !db) return;
  try {
    const q = query(collection(db, 'crm_screenshots'), where('userUid', '==', currentUser.uid));
    const snap = await getDocs(q);
    const items = snap.docs
      .map((d) => d.data())
      .filter((s) => !s.deleted)
      .sort((a, b) => {
        const ta = a.capturedAt?.toMillis ? a.capturedAt.toMillis() : a.createdAt?.toMillis ? a.createdAt.toMillis() : 0;
        const tb = b.capturedAt?.toMillis ? b.capturedAt.toMillis() : b.createdAt?.toMillis ? b.createdAt.toMillis() : 0;
        return tb - ta;
      })
      .slice(0, 8)
      .map((s) => ({
        id: s.id,
        projectId: s.projectId,
        memo: s.memo || '',
        activityPercent: Math.round(Number(s.activityPercent || 0)),
        imageUrl: s.imageUrl || '',
        capturedAtMs: s.capturedAt?.toMillis ? s.capturedAt.toMillis() : Date.now(),
      }));
    recentShots = items;
    renderRecentCaptures();
  } catch (err) {
    console.warn('Could not load recent captures:', err);
  }
}

function renderRecentCaptures() {
  const panel = $('recent-captures-panel');
  const listEl = $('recent-captures-list');
  const countEl = $('recent-captures-count');
  if (!panel || !listEl || !countEl) return;

  if (!recentShots.length) {
    panel.classList.add('hidden');
    return;
  }

  panel.classList.remove('hidden');
  countEl.textContent = `${recentShots.length} recent`;
  listEl.innerHTML = '';

  for (const shot of recentShots.slice(0, 8)) {
    const row = document.createElement('div');
    row.className = 'recent-shot-row';

    const thumb = document.createElement('img');
    thumb.className = 'recent-shot-thumb';
    thumb.alt = 'Capture';
    if (shot.imageUrl) {
      thumb.src = shot.imageUrl;
    }

    const main = document.createElement('div');
    main.className = 'recent-shot-main';

    const meta = document.createElement('div');
    meta.className = 'recent-shot-meta';

    const timeSpan = document.createElement('span');
    timeSpan.className = 'mono';
    const dt = new Date(shot.capturedAtMs || Date.now());
    const projName = projects.find((p) => p.id === shot.projectId)?.name || 'Project';
    timeSpan.textContent = `${dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })} · ${projName}`;

    const actSpan = document.createElement('span');
    actSpan.className = 'mono';
    actSpan.textContent = `${shot.activityPercent}%`;

    meta.appendChild(timeSpan);
    meta.appendChild(actSpan);

    const editWrap = document.createElement('div');
    editWrap.className = 'recent-shot-edit';

    const input = document.createElement('input');
    input.type = 'text';
    input.maxLength = 500;
    input.value = shot.memo || '';
    input.placeholder = 'Add screenshot memo...';

    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'btn btn-secondary btn-sm';
    saveBtn.textContent = 'Save';
    saveBtn.addEventListener('click', async () => {
      const nextMemo = input.value.trim().slice(0, 500);
      saveBtn.disabled = true;
      saveBtn.textContent = '...';
      try {
        await updateDoc(doc(db, 'crm_screenshots', shot.id), { memo: nextMemo });
        shot.memo = nextMemo;
        showToast('Screenshot memo updated.');
        saveBtn.textContent = 'Saved';
        setTimeout(() => {
          saveBtn.textContent = 'Save';
          saveBtn.disabled = false;
        }, 1200);
      } catch (err) {
        saveBtn.textContent = 'Save';
        saveBtn.disabled = false;
        showToast(`Could not update memo: ${err.message}`);
      }
    });

    editWrap.appendChild(input);
    editWrap.appendChild(saveBtn);

    main.appendChild(meta);
    main.appendChild(editWrap);

    row.appendChild(thumb);
    row.appendChild(main);
    listEl.appendChild(row);
  }
}

function updateProjectMetaUI() {
  const project = getSelectedProject();
  const clientLine = $('project-client-line');
  const billingNote = $('project-billing-note');
  const rateLabel = $('capture-rate-label');
  const weeklyWrap = $('weekly-progress-wrap');
  const weeklyReadout = $('weekly-readout');

  // Cascade flow path elements (Client > Project > Tasks)
  const flowClient = $('flow-client-name');
  const flowProject = $('flow-project-name');
  const flowTask = $('flow-task-name');
  const contextClientTag = $('context-client-tag');
  const contextProjectTag = $('context-project-tag');

  const taskId = $('task-select')?.value;
  const currentTask = tasks.find((t) => t.id === taskId);

  if (!project) {
    if (clientLine) clientLine.textContent = 'Client: Unassigned';
    if (flowClient) flowClient.textContent = selectedClientId ? getClientDisplayName(selectedClientId) : 'All Clients';
    if (flowProject) flowProject.textContent = 'Select Project';
    if (flowTask) flowTask.textContent = 'No Task';
    if (contextClientTag) contextClientTag.textContent = selectedClientId ? `Client: ${formatClientWithEmail(selectedClientId)}` : 'Client: —';
    if (contextProjectTag) contextProjectTag.textContent = 'Project: —';
    if (billingNote) billingNote.textContent = 'Ask an Admin to assign you to a project in CRM Projects.';
    rateLabel.textContent = `${DEFAULT_SHOTS_MIN}–${DEFAULT_SHOTS_MAX} shots/hr`;
    weeklyWrap.classList.add('hidden');
    weeklyReadout.textContent = '0.0h';
    return;
  }

  const clientShortName = getClientDisplayName(project.clientId);
  const clientWithEmail = formatClientWithEmail(project.clientId);
  if (clientLine) {
    clientLine.textContent = `Client: ${clientWithEmail} · ${project.status || 'In Progress'}`;
  }
  if (contextClientTag) contextClientTag.textContent = `Client: ${clientWithEmail}`;
  if (contextProjectTag) contextProjectTag.textContent = `Project: ${project.name} (${project.status || 'In Progress'})`;

  if (flowClient) {
    flowClient.textContent = clientShortName;
    flowClient.title = clientWithEmail;
  }
  if (flowProject) flowProject.textContent = project.name;
  if (flowTask) flowTask.textContent = currentTask ? currentTask.title : 'No Task';

  const { min, max } = getShotBounds(project);
  rateLabel.textContent = `${min}–${max} shots/hr`;
  const vis = project.screenshotsVisibleToClient === false ? 'Admin-only screenshots' : 'Client can view Work Diary';
  const rateText =
    project.billingType === 'hourly'
      ? `Hourly $${Number(project.hourlyRateUsd || 0)}/hr`
      : project.billingType === 'monthly'
        ? `Monthly retainer ($${Number(project.budgetUsd || 0)})`
        : `Fixed project ($${Number(project.budgetUsd || 0)})`;
  if (billingNote) billingNote.textContent = `${rateText} · ${vis}`;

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

function setDualSizeMode(compact) {
  isCompactMode = Boolean(compact);
  document.body.classList.toggle('compact-mode', isCompactMode);

  const minIcon = $('compact-icon-minimize');
  const expIcon = $('compact-icon-expand');
  if (minIcon && expIcon) {
    minIcon.classList.toggle('hidden', isCompactMode);
    expIcon.classList.toggle('hidden', !isCompactMode);
  }

  const compactBar = $('compact-bar');
  if (compactBar) {
    compactBar.classList.toggle('hidden', !isCompactMode);
  }

  syncCompactBar();
  if (window.igdmaTracker?.setCompactMode) {
    window.igdmaTracker.setCompactMode(isCompactMode).catch(() => {});
  }
  localStorage.setItem('igdma_tracker_compact', isCompactMode ? 'true' : 'false');
}

function syncCompactBar() {
  const timerEl = $('compact-timer');
  if (timerEl) timerEl.textContent = formatClock(getElapsedSeconds());

  const projEl = $('compact-proj');
  const project = getSelectedProject();
  const clientDoc = project ? clientsById[project.clientId] : null;
  const clientName = clientDoc?.name || (project?.clientId?.startsWith('cli_') ? 'Client' : project?.clientId || '');
  if (projEl) {
    if (project) {
      projEl.textContent = clientName ? `${clientName} › ${project.name}` : project.name;
      projEl.title = clientName ? `${clientName} › ${project.name}` : project.name;
    } else {
      projEl.textContent = 'Select Client › Project';
      projEl.title = 'Select Client › Project';
    }
  }

  const taskEl = $('compact-task');
  const taskId = $('task-select')?.value;
  const currentTask = tasks.find((t) => t.id === taskId);
  if (taskEl) {
    if (currentTask) {
      taskEl.textContent = `› ${currentTask.title} (${currentTask.status || 'To Do'})`;
      taskEl.title = `${currentTask.title} (${currentTask.status || 'To Do'})`;
    } else {
      taskEl.textContent = '› No specific task';
      taskEl.title = 'No specific task';
    }
  }

  const dot = $('compact-status-dot');
  if (dot) dot.classList.toggle('active', isTracking);

  const playBtn = $('compact-start-btn');
  if (playBtn) {
    playBtn.textContent = isTracking ? 'Pause' : activeSession ? 'Resume' : 'Start';
    playBtn.className = isTracking ? 'btn btn-secondary btn-sm' : 'btn btn-primary btn-sm';
  }
}

function displayScreenshotNotification(data) {
  const toast = $('screenshot-toast');
  if (toast) {
    const imgEl = $('st-img');
    if (imgEl && data.previewDataUrl) imgEl.src = data.previewDataUrl;
    const actEl = $('st-activity');
    if (actEl) actEl.textContent = `${data.activityPercent}%`;
    const timeEl = $('st-time');
    if (timeEl) timeEl.textContent = data.timeStr;
    const projEl = $('st-proj');
    if (projEl) projEl.textContent = data.projectName;
    const subEl = $('st-sub');
    if (subEl) subEl.textContent = `${data.clientName ? data.clientName + ' · ' : ''}${data.activeApp}`;

    toast.classList.remove('hidden');
    clearTimeout(notificationToastTimer);
    notificationToastTimer = setTimeout(() => {
      toast.classList.add('hidden');
    }, 6500);
  }

  if (window.igdmaTracker?.showScreenshotNotification) {
    window.igdmaTracker.showScreenshotNotification(data).catch(() => {});
  }
}

function cancelScreenshotCountdown() {
  if (countdownInterval) {
    clearInterval(countdownInterval);
    countdownInterval = null;
  }
  isCountdownActive = false;
  $('ss-countdown-banner')?.classList.add('hidden');
  const manualBtn = $('manual-shot-btn');
  if (manualBtn) {
    manualBtn.disabled = false;
    manualBtn.textContent = '📸 Check Screen SS (5s Delay)';
  }
  const compactShotBtn = $('compact-shot-btn');
  if (compactShotBtn) {
    compactShotBtn.disabled = false;
    compactShotBtn.textContent = '📸 5s';
  }
}

async function startScreenshotCountdown() {
  if (!isTracking || !activeSession) {
    showToast('Start tracking first before taking a check-in screenshot.');
    return;
  }
  const now = Date.now();
  if (now < manualShotCooldownUntil) {
    const waitSec = Math.ceil((manualShotCooldownUntil - now) / 1000);
    showToast(`Please wait ${waitSec}s before taking another check-in screenshot.`);
    return;
  }
  if (isCountdownActive) {
    cancelScreenshotCountdown();
    showToast('Screenshot capture cancelled.');
    return;
  }

  isCountdownActive = true;
  countdownSec = 5;

  const banner = $('ss-countdown-banner');
  const numEl = $('ss-countdown-num');
  const textEl = $('ss-countdown-text');
  const manualBtn = $('manual-shot-btn');
  const compactShotBtn = $('compact-shot-btn');

  if (banner) banner.classList.remove('hidden');
  if (numEl) numEl.textContent = '5';
  if (textEl) textEl.textContent = '5s';
  if (manualBtn) manualBtn.textContent = 'Capturing in 5s... (Click to Cancel)';
  if (compactShotBtn) compactShotBtn.textContent = '5s...';

  countdownInterval = setInterval(async () => {
    countdownSec -= 1;
    if (countdownSec > 0) {
      if (numEl) numEl.textContent = String(countdownSec);
      if (textEl) textEl.textContent = `${countdownSec}s`;
      if (manualBtn) manualBtn.textContent = `Capturing in ${countdownSec}s... (Click to Cancel)`;
      if (compactShotBtn) compactShotBtn.textContent = `${countdownSec}s...`;
    } else {
      clearInterval(countdownInterval);
      countdownInterval = null;
      isCountdownActive = false;
      if (banner) banner.classList.add('hidden');
      if (manualBtn) {
        manualBtn.disabled = true;
        manualBtn.textContent = 'Capturing Full Screen...';
      }
      if (compactShotBtn) {
        compactShotBtn.disabled = true;
        compactShotBtn.textContent = '📸...';
      }
      manualShotCooldownUntil = Date.now() + MANUAL_SHOT_COOLDOWN_MS;

      try {
        // Auto-minimize tracker to capture unobstructed full screen
        if (window.igdmaTracker?.minimize) {
          await window.igdmaTracker.minimize();
          // Wait 450ms for OS minimize animation to complete
          await new Promise((resolve) => setTimeout(resolve, 450));
        }

        await takeAndUploadScreenshot(true);
        scheduleNextScreenshot(false);
      } catch (err) {
        showToast(`Capture failed: ${err.message}`);
      } finally {
        // Restore and focus tracker window
        if (window.igdmaTracker?.restore) {
          await window.igdmaTracker.restore();
        }
        if (manualBtn) {
          manualBtn.disabled = false;
          manualBtn.textContent = '📸 Check Screen SS (5s Delay)';
        }
        if (compactShotBtn) {
          compactShotBtn.disabled = false;
          compactShotBtn.textContent = '📸 5s';
        }
      }
    }
  }, 1000);
}

function scheduleNextScreenshot(isFirstShot = false) {
  clearTimeout(shotTimeout);
  if (!isTracking || !activeSession) return;
  const project = projects.find((p) => p.id === activeSession.projectId);
  const delayMs = computeNextShotDelayMs(project, isFirstShot);
  shotTimeout = setTimeout(async () => {
    await takeAndUploadScreenshot(false);
    scheduleNextScreenshot(false);
  }, delayMs);
}

async function takeAndUploadScreenshot(isManualCheckIn = false) {
  if (!isTracking || !activeSession || !currentUser) return;
  const project = projects.find((p) => p.id === activeSession.projectId);
  const { min, max } = getShotBounds(project);
  const slotMinutes = isManualCheckIn
    ? 1
    : Math.max(1, Math.min(60, Math.round(60 / ((min + max) / 2))));

  try {
    const capture = await window.igdmaTracker.captureScreenshot();
    const activityPercent = await window.igdmaTracker.getActivityAndReset();
    const memo = $('memo-input').value.trim() || activeSession.memo || '';
    const shotId = makeId('shot');
    const visibleToClient = project?.screenshotsVisibleToClient !== false;
    const userName = String(
      currentProfile?.displayName || currentUser.displayName || currentUser.email || 'Team Member'
    ).slice(0, 120);

    const previewDataUrl = `data:image/jpeg;base64,${capture.thumbBase64 || capture.base64}`;
    // Show immediate preview to the team member for transparency
    const previewImg = $('last-capture-img');
    previewImg.src = previewDataUrl;
    $('last-capture-app').textContent = capture.activeWindowTitle
      ? `${capture.activeApp} — ${capture.activeWindowTitle}`
      : capture.activeApp || 'Desktop';
    $('last-capture-activity').textContent = `${activityPercent}% activity`;
    $('last-capture-time').textContent = new Date(capture.capturedAtIso).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    $('last-capture-card').classList.remove('hidden');

    // Trigger right-bottom Windows notification toast
    const clientName = activeSession.clientId ? formatClientWithEmail(activeSession.clientId) : 'Client';
    const projectName = project?.name || 'Project';
    const timeStr = new Date(capture.capturedAtIso).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    displayScreenshotNotification({
      previewDataUrl,
      projectName,
      clientName,
      activeApp: capture.activeWindowTitle ? `${capture.activeApp} — ${capture.activeWindowTitle}` : capture.activeApp || 'Desktop',
      activityPercent,
      timeStr,
    });

    activeSession.screenshotCount += 1;
    activeSession.activitySum += activityPercent;
    $('shots-readout').textContent = String(activeSession.screenshotCount);
    $('activity-readout').textContent = `${Math.round(activeSession.activitySum / activeSession.screenshotCount)}%`;

    recentShots.unshift({
      id: shotId,
      projectId: activeSession.projectId,
      memo,
      activityPercent,
      imageUrl: previewDataUrl,
      capturedAtMs: new Date(capture.capturedAtIso).getTime(),
    });
    recentShots = recentShots.slice(0, 8);
    renderRecentCaptures();

    try {
      await saveScreenshotToCrmCloud({
        shotId,
        sessionId: activeSession.id,
        projectId: activeSession.projectId,
        clientId: activeSession.clientId,
        userUid: currentUser.uid,
        userName,
        memo,
        activityPercent,
        activeApp: capture.activeApp,
        activeWindowTitle: capture.activeWindowTitle,
        slotMinutes,
        visibleToClient,
        capturedAtIso: capture.capturedAtIso,
        fullBase64: capture.base64,
        thumbBase64: capture.thumbBase64 || '',
      });
      showToast(
        isManualCheckIn
          ? `Check-in screenshot saved privately · ${activityPercent}% activity`
          : `Saved privately to CRM Cloud · ${activityPercent}% activity`
      );
      // Also flush any earlier offline captures while online
      flushOfflineQueue().catch(() => {});
    } catch (uploadErr) {
      console.warn('Cloud upload failed, queuing offline:', uploadErr);
      await window.igdmaTracker.queueSave({
        id: shotId,
        sessionId: activeSession.id,
        projectId: activeSession.projectId,
        projectName: project?.name || 'General',
        clientId: activeSession.clientId,
        userUid: currentUser.uid,
        userName,
        storagePath: `firestore:${shotId}`,
        memo: memo.slice(0, 500),
        activityPercent,
        activeApp: String(capture.activeApp || 'Desktop').slice(0, 160),
        activeWindowTitle: String(capture.activeWindowTitle || '').slice(0, 300),
        slotMinutes,
        visibleToClient,
        capturedAtIso: capture.capturedAtIso,
        base64: capture.base64,
        thumbBase64: capture.thumbBase64 || '',
      });
      await refreshOfflineBadge();
      showToast('Offline — screenshot queued safely and will auto-sync.');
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
  const manualShotBtn = $('manual-shot-btn');
  const statusEl = $('session-status-label');
  const projSelect = $('project-select');
  const clientSelect = $('client-select');

  if (isTracking) {
    toggleBtn.textContent = 'Pause';
    stopBtn.classList.remove('hidden');
    manualShotBtn?.classList.remove('hidden');
    statusEl.textContent = 'Tracking active';
    statusEl.classList.add('active');
    projSelect.disabled = true;
    if (clientSelect) clientSelect.disabled = true;
  } else if (activeSession) {
    toggleBtn.textContent = 'Resume';
    stopBtn.classList.remove('hidden');
    manualShotBtn?.classList.add('hidden');
    statusEl.textContent = 'Session paused';
    statusEl.classList.remove('active');
    projSelect.disabled = true;
    if (clientSelect) clientSelect.disabled = true;
  } else {
    toggleBtn.textContent = 'Start Tracking';
    stopBtn.classList.add('hidden');
    manualShotBtn?.classList.add('hidden');
    statusEl.textContent = 'Ready to track';
    statusEl.classList.remove('active');
    projSelect.disabled = false;
    if (clientSelect) clientSelect.disabled = false;
  }
  syncCompactBar();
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
  const isFirstShot = activeSession.screenshotCount === 0;
  scheduleNextScreenshot(isFirstShot);
  if (isFirstShot) {
    showToast('Tracking started — first check-in screenshot captures in 30–60s.');
  }

  clearInterval(timerInterval);
  timerInterval = setInterval(async () => {
    $('timer-display').textContent = formatClock(getElapsedSeconds());
    syncCompactBar();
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
  cancelScreenshotCountdown();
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
  syncCompactBar();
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

  $('cloud-sync-btn')?.addEventListener('click', async () => {
    const btn = $('cloud-sync-btn');
    if (btn) btn.disabled = true;
    try {
      await flushOfflineQueue();
    } finally {
      if (btn) btn.disabled = false;
    }
  });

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

  $('client-select')?.addEventListener('change', async () => {
    selectedClientId = $('client-select').value;
    populateProjectSelect();
    await loadTasksForSelectedProject();
    updateProjectMetaUI();
    syncCompactBar();
  });

  $('project-select').addEventListener('change', async () => {
    const project = getSelectedProject();
    if (project?.clientId && $('client-select')) {
      const optionExists = Array.from($('client-select').options).some((o) => o.value === project.clientId);
      if (optionExists && $('client-select').value !== project.clientId) {
        $('client-select').value = project.clientId;
        selectedClientId = project.clientId;
      }
    }
    await loadTasksForSelectedProject();
    updateProjectMetaUI();
    syncCompactBar();
  });

  $('task-select').addEventListener('change', async () => {
    syncTaskStatusSelect();
    if (activeSession) {
      activeSession.taskId = $('task-select').value || '';
      await persistSession(isTracking ? 'Active' : 'Paused').catch(() => {});
      showToast('Session linked task updated.');
    }
    updateProjectMetaUI();
    syncCompactBar();
  });

  $('task-status-select').addEventListener('change', async () => {
    const taskId = $('task-select').value;
    const nextStatus = $('task-status-select').value;
    const task = tasks.find((t) => t.id === taskId);
    if (!task) return;
    try {
      await updateDoc(doc(db, 'crm_tasks', task.id), {
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
      task.status = nextStatus;
      await loadTasksForSelectedProject(task.id);
      showToast(`Task updated to "${nextStatus}".`);
    } catch (err) {
      showToast(`Could not update task status: ${err.message}`);
      syncTaskStatusSelect();
    }
  });

  $('toggle-new-task-btn').addEventListener('click', () => {
    const project = getSelectedProject();
    if (!project) {
      showToast('Select a project first before adding a task.');
      return;
    }
    const drawer = $('new-task-drawer');
    const willOpen = drawer.classList.contains('hidden');
    drawer.classList.toggle('hidden', !willOpen);
    if (willOpen) {
      if (!$('new-task-due').value) {
        $('new-task-due').value = getDefaultDueDateStr();
      }
      $('new-task-title').focus();
    }
  });

  $('new-task-cancel-btn').addEventListener('click', () => {
    $('new-task-drawer').classList.add('hidden');
  });

  $('new-task-drawer').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!currentUser || !db) return;
    const project = getSelectedProject();
    if (!project) {
      showToast('Select a project first.');
      return;
    }
    const title = $('new-task-title').value.trim().slice(0, 200);
    if (!title) {
      showToast('Enter a task title.');
      return;
    }
    const priority = $('new-task-priority').value || 'Medium';
    const estimatedHours = Math.max(0, Number($('new-task-hours').value || 0));
    const dueDate = $('new-task-due').value || getDefaultDueDateStr();
    const description = $('new-task-desc').value.trim().slice(0, 500);
    const btn = $('new-task-submit-btn');
    btn.disabled = true;
    btn.textContent = 'Creating...';

    try {
      const taskId = makeId('tsk');
      const taskPayload = {
        id: taskId,
        projectId: project.id,
        clientId: project.clientId || `cli_${currentUser.uid}`,
        title,
        assigneeUid: currentUser.uid,
        priority,
        status: 'In Progress',
        estimatedHours,
        actualHours: 0,
        dueDate,
        clientApprovalStatus: 'Pending',
        createdBy: currentUser.uid,
        updatedAt: serverTimestamp(),
      };
      if (description) {
        taskPayload.description = description;
      }
      await setDoc(doc(db, 'crm_tasks', taskId), taskPayload);
      $('new-task-title').value = '';
      $('new-task-desc').value = '';
      $('new-task-drawer').classList.add('hidden');
      await loadTasksForSelectedProject(taskId);
      if (activeSession) {
        activeSession.taskId = taskId;
        await persistSession(isTracking ? 'Active' : 'Paused').catch(() => {});
      }
      updateProjectMetaUI();
      syncCompactBar();
      showToast(`Task "${title}" created and selected.`);
    } catch (err) {
      showToast(`Failed to create task: ${err.message}`);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Create & Select Task';
    }
  });

  $('memo-input').addEventListener('input', () => {
    const val = $('memo-input').value.trim().slice(0, 500);
    const statusEl = $('memo-sync-status');
    if (activeSession) {
      activeSession.memo = val;
      if (statusEl) statusEl.textContent = 'Saving...';
      clearTimeout(memoSyncTimer);
      memoSyncTimer = setTimeout(async () => {
        if (!activeSession) return;
        try {
          await persistSession(isTracking ? 'Active' : 'Paused');
          if (statusEl) {
            statusEl.textContent = 'Synced';
            setTimeout(() => {
              if (statusEl.textContent === 'Synced') statusEl.textContent = '';
            }, 1800);
          }
        } catch {
          if (statusEl) statusEl.textContent = '';
        }
      }, 1100);
    }
  });

  $('manual-shot-btn')?.addEventListener('click', startScreenshotCountdown);
  $('compact-shot-btn')?.addEventListener('click', startScreenshotCountdown);
  $('cancel-ss-btn')?.addEventListener('click', () => {
    cancelScreenshotCountdown();
    showToast('Screenshot capture cancelled.');
  });

  $('compact-toggle-btn')?.addEventListener('click', () => {
    setDualSizeMode(!isCompactMode);
  });
  $('compact-expand-btn')?.addEventListener('click', () => {
    setDualSizeMode(false);
  });
  $('compact-start-btn')?.addEventListener('click', async () => {
    if (isTracking) {
      await pauseTracking();
    } else {
      await startOrResumeTracking();
    }
  });

  $('st-close-btn')?.addEventListener('click', () => {
    $('screenshot-toast')?.classList.add('hidden');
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
    window.igdmaTracker.openExternal(appConfig.crmBaseUrl || 'https://igdma-agency-crm.ai.studio/');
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
    await loadRecentCaptures();
    await flushOfflineQueue();
    showToast('Projects, tasks, and recent captures refreshed.');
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
  appVersion = info.version || '1.0.6';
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
  updateCloudStatusUI(0);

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
}

boot().catch((err) => {
  console.error('Boot failed:', err);
  if (window.igdmaTracker?.updaterReportFatalError) {
    window.igdmaTracker.updaterReportFatalError(err.message || 'Boot failed');
  }
  showToast(`Initialization failed: ${err.message}`);
});
