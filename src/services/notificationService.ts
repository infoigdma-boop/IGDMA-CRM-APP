import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, db } from '../config/firebase';
import {
  clampStr,
  listCollectionPage,
  makeId,
  stripUndefined,
} from './firestoreService';
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  type AppTab,
  type CrmStaffPublic,
  type NotificationCategory,
  type NotificationEventKey,
  type NotificationSettings,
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
