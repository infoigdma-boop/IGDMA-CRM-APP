import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, db } from '../config/firebase';
import {
  clampStr,
  listCollectionPage,
  makeId,
  stripUndefined,
  writeAuditLog,
} from './firestoreService';
import { isClientApkRuntime } from '../utils/androidBridge';
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  type AppTab,
  type BroadcastTone,
  type CrmStaffPublic,
  type CrmUser,
  type NotificationCategory,
  type NotificationEventKey,
  type NotificationPriority,
  type NotificationSettings,
  type UserRole,
} from '../types/crm';

export interface LocalAlertPrefs {
  toastEnabled: boolean;
  browserPushEnabled: boolean;
  soundEnabled: boolean;
}

const LOCAL_PREFS_KEY = 'igdma_alert_prefs_v1';

const DEFAULT_LOCAL_PREFS: LocalAlertPrefs = {
  toastEnabled: true,
  browserPushEnabled: true,
  soundEnabled: true,
};

export function getLocalAlertPrefs(): LocalAlertPrefs {
  try {
    const raw = localStorage.getItem(LOCAL_PREFS_KEY);
    if (!raw) return DEFAULT_LOCAL_PREFS;
    const parsed = JSON.parse(raw) as Partial<LocalAlertPrefs>;
    return {
      toastEnabled: parsed.toastEnabled !== false,
      browserPushEnabled: parsed.browserPushEnabled !== false,
      soundEnabled: parsed.soundEnabled !== false,
    };
  } catch {
    return DEFAULT_LOCAL_PREFS;
  }
}

export function saveLocalAlertPrefs(prefs: LocalAlertPrefs): void {
  try {
    localStorage.setItem(LOCAL_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage errors
  }
}

export function isBrowserNotificationSupported(): boolean {
  if (isClientApkRuntime()) return false;
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function getBrowserNotificationPermission(): NotificationPermission | 'unsupported' {
  if (!isBrowserNotificationSupported()) return 'unsupported';
  return window.Notification.permission;
}

export async function requestBrowserNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (!isBrowserNotificationSupported()) return 'unsupported';
  try {
    return await window.Notification.requestPermission();
  } catch {
    return 'denied';
  }
}

export function showBrowserNotification(title: string, body: string, onClick?: () => void): void {
  if (!isBrowserNotificationSupported()) return;
  if (window.Notification.permission !== 'granted') return;
  try {
    const n = new window.Notification(title, {
      body,
      tag: `igdma-${Date.now()}`,
      silent: true,
    });
    if (onClick) {
      n.onclick = () => {
        try {
          window.focus();
        } catch {
          // ignore
        }
        onClick();
        n.close();
      };
    }
  } catch {
    // iframe or browser may block direct Notification construction
  }
}

export function playNotificationChime(): void {
  if (typeof window === 'undefined') return;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return;
  try {
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const playTone = (freq: number, start: number, dur: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.06, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + dur);
    };
    playTone(660, now, 0.14);
    playTone(880, now + 0.11, 0.22);
    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 500);
  } catch {
    // autoplay policy may silence before first user interaction
  }
}

let cachedCloudSettings: { value: NotificationSettings; loadedAt: number } | null = null;

export async function loadNotificationSettings(forceRefresh = false): Promise<NotificationSettings> {
  if (!forceRefresh && cachedCloudSettings && Date.now() - cachedCloudSettings.loadedAt < 60_000) {
    return cachedCloudSettings.value;
  }
  try {
    const snap = await getDoc(doc(db, 'crm_settings', 'notifications'));
    if (snap.exists()) {
      const data = snap.data() as Partial<NotificationSettings>;
      const merged: NotificationSettings = {
        emailEnabled: data.emailEnabled !== false,
        events: {
          ...DEFAULT_NOTIFICATION_SETTINGS.events,
          ...(data.events || {}),
        },
        updatedAt: data.updatedAt ?? null,
        updatedBy: data.updatedBy,
      };
      cachedCloudSettings = { value: merged, loadedAt: Date.now() };
      return merged;
    }
  } catch {
    // Fall back to defaults safely
  }
  return DEFAULT_NOTIFICATION_SETTINGS;
}

export async function saveNotificationSettings(
  next: Pick<NotificationSettings, 'emailEnabled' | 'events'>,
  updatedBy: string
): Promise<void> {
  await setDoc(doc(db, 'crm_settings', 'notifications'), {
    emailEnabled: Boolean(next.emailEnabled),
    events: next.events,
    updatedAt: serverTimestamp(),
    updatedBy: clampStr(updatedBy, 200),
  });
  cachedCloudSettings = {
    value: {
      emailEnabled: Boolean(next.emailEnabled),
      events: next.events,
      updatedBy,
    },
    loadedAt: Date.now(),
  };
}

async function fetchAgencyStaffRecipientUids(excludeUid: string, onlyLeadership = true): Promise<string[]> {
  try {
    const res = await listCollectionPage<CrmStaffPublic>('crm_staff_public', [], 50);
    const filtered = onlyLeadership
      ? res.items.filter((s) => ['Owner', 'Admin', 'Manager'].includes(s.role))
      : res.items;
    const list = (filtered.length > 0 ? filtered : res.items)
      .map((s) => s.uid)
      .filter((uid) => uid && uid !== excludeUid);
    return Array.from(new Set(list)).slice(0, 10);
  } catch {
    return [];
  }
}

export interface NotifyActivityParams {
  eventType: NotificationEventKey;
  category: NotificationCategory;
  title: string;
  body: string;
  linkTab: AppTab;
  actorUid: string;
  actorName: string;
  priority?: NotificationPriority;
  broadcastId?: string;
  targetRole?: string;
  recipientUids?: string[];
  notifyAgencyLeadership?: boolean;
  recipientEmails?: string[];
  clientName?: string;
  projectName?: string;
  amountLabel?: string;
  dueDate?: string;
  skipEmail?: boolean;
}

/**
 * Best-effort unified notification dispatcher:
 * 1) Writes real-time in-app notifications (`crm_notifications`)
 * 2) Sends a branded Company Gmail alert via `/api/notifications/email`
 * Never throws so primary CRM actions always succeed smoothly.
 */
export async function notifyActivity(params: NotifyActivityParams): Promise<void> {
  try {
    const targetUids = new Set<string>();
    if (Array.isArray(params.recipientUids)) {
      for (const uid of params.recipientUids) {
        if (uid && uid !== params.actorUid) targetUids.add(uid);
      }
    }
    if (params.notifyAgencyLeadership) {
      const leaders = await fetchAgencyStaffRecipientUids(params.actorUid, true);
      for (const uid of leaders) targetUids.add(uid);
    }

    // 1. In-app notification documents (parallel, non-blocking per recipient)
    await Promise.allSettled(
      Array.from(targetUids)
        .slice(0, 12)
        .map((recipientUid) => {
          const notifId = makeId('ntf');
          return setDoc(
            doc(db, 'crm_notifications', notifId),
            stripUndefined({
              id: notifId,
              recipientUid,
              title: clampStr(params.title, 160),
              body: clampStr(params.body, 600),
              read: false,
              linkTab: params.linkTab,
              category: params.category,
              priority: params.priority || 'normal',
              broadcastId: params.broadcastId,
              targetRole: params.targetRole ? clampStr(params.targetRole, 40) : undefined,
              actorUid: params.actorUid,
              actorName: clampStr(params.actorName, 120),
              createdAt: serverTimestamp(),
            }),
          );
        }),
    );

    // 2. Company Gmail notification via server endpoint
    if (params.skipEmail) return;
    const cloudSettings = await loadNotificationSettings();
    if (!cloudSettings.emailEnabled || cloudSettings.events[params.eventType] === false) return;

    const user = auth.currentUser;
    if (!user) return;
    const token = await user.getIdToken();

    await fetch('/api/notifications/email', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        eventType: params.eventType,
        priority: params.priority || 'normal',
        title: params.title,
        summary: params.body,
        actorName: params.actorName,
        linkTab: params.linkTab,
        clientName: params.clientName,
        projectName: params.projectName,
        amountLabel: params.amountLabel,
        dueDate: params.dueDate,
        recipientEmails: params.recipientEmails,
      }),
    });
  } catch {
    // Non-blocking best-effort dispatch
  }
}

export interface SendInviteEmailResult {
  ok: boolean;
  skipped?: boolean;
  reason?: string;
  loginUrl?: string;
  error?: string;
}

export async function sendUserInvitationEmail(params: {
  email: string;
  role: UserRole;
  recipientName?: string;
  clientNames?: string[];
  inviterName: string;
  personalNote?: string;
}): Promise<SendInviteEmailResult> {
  try {
    const user = auth.currentUser;
    if (!user) return { ok: false, error: 'Authentication required.' };
    const token = await user.getIdToken();
    const res = await fetch('/api/notifications/invite', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        email: params.email.trim().toLowerCase(),
        role: params.role,
        recipientName: params.recipientName || '',
        clientNames: params.clientNames || [],
        inviterName: params.inviterName,
        personalNote: params.personalNote || '',
      }),
    });
    const data = (await res.json()) as {
      ok?: boolean;
      skipped?: boolean;
      reason?: string;
      loginUrl?: string;
      error?: string;
    };
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error || 'Failed to send invite email.' };
    }
    return {
      ok: true,
      skipped: data.skipped,
      reason: data.reason,
      loginUrl: data.loginUrl,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Network error sending invite email.',
    };
  }
}

export interface SendRoleBroadcastParams {
  title: string;
  message: string;
  tone: BroadcastTone;
  targetRoles: UserRole[];
  targetUserUids?: string[];
  linkTab?: AppTab;
  sendInApp: boolean;
  sendEmail: boolean;
  sender: { uid: string; displayName: string; email: string };
  users: CrmUser[];
}

export interface SendRoleBroadcastResult {
  broadcastId: string;
  inAppCount: number;
  emailSentCount: number;
  emailSkippedReason?: string;
}

export async function sendRoleBroadcast(params: SendRoleBroadcastParams): Promise<SendRoleBroadcastResult> {
  const broadcastId = makeId('brd');
  const title = clampStr(params.title, 160);
  const message = clampStr(params.message, 2000);
  const roleSet = new Set<UserRole>(params.targetRoles);
  const explicitUidSet = new Set<string>(params.targetUserUids || []);

  const matchedUsers = params.users.filter((u) => {
    if (!u.active) return false;
    if (explicitUidSet.size > 0 && explicitUidSet.has(u.uid)) return true;
    return roleSet.has(u.role);
  });

  const priority: NotificationPriority =
    params.tone === 'urgent' ? 'urgent' : params.tone === 'important' ? 'important' : 'normal';
  const targetRoleSummary = params.targetRoles.join(', ').slice(0, 40) || 'Selected';

  let inAppCount = 0;
  if (params.sendInApp && matchedUsers.length > 0) {
    const writes = await Promise.allSettled(
      matchedUsers.map((recipient) => {
        const notifId = makeId('ntf');
        return setDoc(
          doc(db, 'crm_notifications', notifId),
          stripUndefined({
            id: notifId,
            recipientUid: recipient.uid,
            title,
            body: clampStr(message, 600),
            read: false,
            linkTab: params.linkTab || 'notifications',
            category: 'announcement',
            priority,
            broadcastId,
            targetRole: targetRoleSummary,
            actorUid: params.sender.uid,
            actorName: clampStr(params.sender.displayName || params.sender.email, 120),
            createdAt: serverTimestamp(),
          }),
        );
      }),
    );
    inAppCount = writes.filter((w) => w.status === 'fulfilled').length;
  }

  let emailSentCount = 0;
  let emailSkippedReason: string | undefined;
  if (params.sendEmail && matchedUsers.length > 0) {
    const emails = Array.from(
      new Set(
        matchedUsers
          .map((u) => u.email.trim().toLowerCase())
          .filter((e) => e.includes('@')),
      ),
    );
    if (emails.length > 0) {
      const user = auth.currentUser;
      if (user) {
        try {
          const token = await user.getIdToken();
          const res = await fetch('/api/notifications/broadcast', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              title,
              message,
              tone: params.tone,
              targetRoles: params.targetRoles,
              recipientEmails: emails,
              linkTab: params.linkTab || 'notifications',
              senderName: params.sender.displayName || params.sender.email,
            }),
          });
          const json = (await res.json()) as {
            ok?: boolean;
            count?: number;
            skipped?: boolean;
            reason?: string;
            error?: string;
          };
          if (json.ok && !json.skipped) {
            emailSentCount = typeof json.count === 'number' ? json.count : emails.length;
          } else {
            emailSkippedReason = json.reason || json.error || 'Email delivery skipped.';
          }
        } catch (err) {
          emailSkippedReason = err instanceof Error ? err.message : 'Email request failed.';
        }
      }
    }
  }

  await setDoc(
    doc(db, 'crm_broadcasts', broadcastId),
    stripUndefined({
      id: broadcastId,
      title,
      message,
      tone: params.tone,
      targetRoles: params.targetRoles,
      targetUserUids:
        params.targetUserUids && params.targetUserUids.length > 0
          ? params.targetUserUids.slice(0, 100)
          : undefined,
      linkTab: params.linkTab || 'notifications',
      sendInApp: params.sendInApp,
      sendEmail: params.sendEmail,
      recipientCount: matchedUsers.length,
      emailSentCount,
      senderUid: params.sender.uid,
      senderName: clampStr(params.sender.displayName || params.sender.email, 120),
      senderEmail: clampStr(params.sender.email, 200),
      createdAt: serverTimestamp(),
    }),
  );

  await writeAuditLog({
    action: 'SEND_ROLE_BROADCAST',
    entityType: 'crm_broadcasts',
    entityId: broadcastId,
    summary: `Broadcast "${title}" sent to ${matchedUsers.length} user(s) [${params.targetRoles.join(', ')}]`,
  });

  return {
    broadcastId,
    inAppCount,
    emailSentCount,
    emailSkippedReason,
  };
}
