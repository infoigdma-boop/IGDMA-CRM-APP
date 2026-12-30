import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { db } from '../config/firebase';
import {
  clampStr,
  listCollectionPage,
  makeId,
  stripUndefined,
} from './firestoreService';
import { getEffectiveClientIds } from '../utils/clientScope';
import { sanitizeProfilePhotoInput } from '../utils/avatarImage';
import type {
  CrmClient,
  CrmClientPublicProfile,
  CrmFeedComment,
  CrmFeedPost,
  CrmFeedReaction,
  CrmInvoice,
  CrmProject,
  CrmService,
  CrmUser,
  Currency,
  FeedReactionType,
} from '../types/crm';

export const FEED_REACTIONS: {
  type: FeedReactionType;
  label: string;
  emoji: string;
  colorClass: string;
}[] = [
  { type: 'like', label: 'Like', emoji: '👍', colorClass: 'text-blue-600 dark:text-blue-400' },
  { type: 'love', label: 'Love', emoji: '❤️', colorClass: 'text-rose-600 dark:text-rose-400' },
  { type: 'celebrate', label: 'Celebrate', emoji: '🎉', colorClass: 'text-amber-600 dark:text-amber-400' },
  { type: 'support', label: 'Support', emoji: '🤝', colorClass: 'text-emerald-600 dark:text-emerald-400' },
  { type: 'insightful', label: 'Insightful', emoji: '💡', colorClass: 'text-indigo-600 dark:text-indigo-400' },
];

const RUNNING_PROJECT_STATUSES = new Set(['Planning', 'In Progress', 'Review', 'On Hold']);
const VALID_CURRENCIES = new Set<Currency>(['USD', 'EUR', 'GBP', 'BDT', 'AUD', 'CAD']);

function sanitizeHttpsUrl(raw: string): string | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:') return parsed.toString().slice(0, 600);
    return null;
  } catch {
    return null;
  }
}

export function isStaffRole(role: CrmUser['role']): boolean {
  return role !== 'Client';
}

/**
 * Syncs strictly non-PII public client momentum profiles into
 * `crm_client_public_profiles/{clientId}`.
 * NEVER copies email, phone, billing address, invoices, or files.
 */
export async function syncClientPublicMomentumSnapshots(profile: CrmUser): Promise<void> {
  try {
    const staff = isStaffRole(profile.role);

    if (staff) {
      const [clientsPage, projectsPage, invoicesPage, servicesPage] = await Promise.all([
        listCollectionPage<CrmClient>('crm_clients', [], 80).catch(() => ({ items: [] as CrmClient[], lastDoc: null, hasMore: false })),
        listCollectionPage<CrmProject>('crm_projects', [], 200).catch(() => ({ items: [] as CrmProject[], lastDoc: null, hasMore: false })),
        listCollectionPage<CrmInvoice>('crm_invoices', [], 200).catch(() => ({ items: [] as CrmInvoice[], lastDoc: null, hasMore: false })),
        listCollectionPage<CrmService>('crm_services', [], 100).catch(() => ({ items: [] as CrmService[], lastDoc: null, hasMore: false })),
      ]);
      const clients = clientsPage.items;
      const projects = projectsPage.items;
      const invoices = invoicesPage.items;
      const serviceCategoryById = new Map<string, string>();
      servicesPage.items.forEach((svc) => {
        if (svc.id && (svc.category || svc.name)) {
          serviceCategoryById.set(svc.id, svc.category || svc.name);
        }
      });

      await Promise.allSettled(
        clients.map(async (client) => {
          const clientProjects = projects.filter((p) => p.clientId === client.id);
          const running = clientProjects.filter((p) => RUNNING_PROJECT_STATUSES.has(p.status));
          const typeSet = new Set<string>();
          const titles: string[] = [];

          for (const p of running) {
            const mappedCategory = p.serviceId ? serviceCategoryById.get(p.serviceId) : undefined;
            const pType = (mappedCategory || (p.billingType === 'hourly' ? 'Hourly' : p.billingType === 'fixed' ? 'Fixed Project' : 'Project')).trim();
            if (pType) typeSet.add(clampStr(pType, 48));
            if (p.name?.trim() && titles.length < 10) titles.push(clampStr(p.name.trim(), 80));
          }

          const paidInvoiceSum = invoices
            .filter((inv) => inv.clientId === client.id && inv.status === 'Paid')
            .reduce((sum, inv) => {
              const paid = Number(inv.total);
              return sum + (Number.isFinite(paid) ? paid : 0);
            }, 0);

          const projectBudgetSum = running.reduce((sum, p) => {
            const b = Number(p.budgetUsd) || 0;
            return sum + (Number.isFinite(b) ? b : 0);
          }, 0);

          const exactInvestedUsd = Math.max(0, Math.round((paidInvoiceSum > 0 ? paidInvoiceSum : projectBudgetSum || Number(client.totalRetainerUsd) || 0) * 100) / 100);
          const currency: Currency = VALID_CURRENCIES.has(client.currency) ? client.currency : 'USD';

          const payload = {
            clientId: client.id,
            clientName: clampStr(client.name || 'Client', 140),
            runningProjectCount: Math.min(running.length, 1000),
            runningProjectTypes: Array.from(typeSet).slice(0, 20),
            runningProjectTitles: titles.slice(0, 20),
            exactInvestedUsd: Math.min(exactInvestedUsd, 100000000),
            currency,
            updatedAt: serverTimestamp(),
          };
          await setDoc(doc(db, 'crm_client_public_profiles', client.id), payload);
        }),
      );
      return;
    }

    // Client role: sync ONLY their own workspace snapshot safely
    const clientIds = getEffectiveClientIds(profile);
    if (clientIds.length === 0) return;

    const servicesPage = await listCollectionPage<CrmService>('crm_services', [], 100).catch(() => ({
      items: [] as CrmService[],
      lastDoc: null,
      hasMore: false,
    }));
    const serviceCategoryById = new Map<string, string>();
    servicesPage.items.forEach((svc) => {
      if (svc.id && (svc.category || svc.name)) {
        serviceCategoryById.set(svc.id, svc.category || svc.name);
      }
    });

    await Promise.allSettled(
      clientIds.map(async (cid) => {
        const [clientSnap, projectsPage, invoicesPage] = await Promise.all([
          getDoc(doc(db, 'crm_clients', cid)).catch(() => null),
          listCollectionPage<CrmProject>('crm_projects', [where('clientId', '==', cid)], 100).catch(() => ({ items: [] as CrmProject[], lastDoc: null, hasMore: false })),
          listCollectionPage<CrmInvoice>('crm_invoices', [where('clientId', '==', cid)], 100).catch(() => ({ items: [] as CrmInvoice[], lastDoc: null, hasMore: false })),
        ]);
        const projects = projectsPage.items;
        const invoices = invoicesPage.items;

        const clientData = clientSnap?.exists() ? (clientSnap.data() as CrmClient) : null;
        const running = projects.filter((p) => RUNNING_PROJECT_STATUSES.has(p.status));
        const typeSet = new Set<string>();
        const titles: string[] = [];

        for (const p of running) {
          const mappedCategory = p.serviceId ? serviceCategoryById.get(p.serviceId) : undefined;
          const pType = (mappedCategory || (p.billingType === 'hourly' ? 'Hourly' : p.billingType === 'fixed' ? 'Fixed Project' : 'Project')).trim();
          if (pType) typeSet.add(clampStr(pType, 48));
          if (p.name?.trim() && titles.length < 10) titles.push(clampStr(p.name.trim(), 80));
        }

        const paidInvoiceSum = invoices
          .filter((inv) => inv.status === 'Paid')
          .reduce((sum, inv) => {
            const paid = Number(inv.total);
            return sum + (Number.isFinite(paid) ? paid : 0);
          }, 0);

        const projectBudgetSum = running.reduce((sum, p) => {
          const b = Number(p.budgetUsd) || 0;
          return sum + (Number.isFinite(b) ? b : 0);
        }, 0);

        const exactInvestedUsd = Math.max(
          0,
          Math.round((paidInvoiceSum > 0 ? paidInvoiceSum : projectBudgetSum || Number(clientData?.totalRetainerUsd) || 0) * 100) / 100,
        );
        const currency: Currency =
          clientData?.currency && VALID_CURRENCIES.has(clientData.currency) ? clientData.currency : 'USD';

        const fallbackName =
          clientData?.name || profile.companyName || profile.displayName || 'Client Workspace';

        await setDoc(doc(db, 'crm_client_public_profiles', cid), {
          clientId: cid,
          clientName: clampStr(fallbackName, 140),
          runningProjectCount: Math.min(running.length, 1000),
          runningProjectTypes: Array.from(typeSet).slice(0, 20),
          runningProjectTitles: titles.slice(0, 20),
          exactInvestedUsd: Math.min(exactInvestedUsd, 100000000),
          currency,
          updatedAt: serverTimestamp(),
        });
      }),
    );
  } catch {
    // Non-blocking projection sync
  }
}

export function subscribeClientPublicProfiles(
  onData: (profiles: CrmClientPublicProfile[]) => void,
  onError?: (err: unknown) => void,
): Unsubscribe {
  const q = query(collection(db, 'crm_client_public_profiles'), limit(60));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => d.data() as CrmClientPublicProfile)
        .sort(
          (a, b) =>
            (Number(b.exactInvestedUsd) || 0) - (Number(a.exactInvestedUsd) || 0) ||
            (Number(b.runningProjectCount) || 0) - (Number(a.runningProjectCount) || 0),
        );
      onData(list);
    },
    (err) => {
      onError?.(err);
    },
  );
}

export function subscribeFeedPosts(
  onData: (posts: CrmFeedPost[]) => void,
  onError?: (err: unknown) => void,
): Unsubscribe {
  const q = query(
    collection(db, 'crm_feed_posts'),
    orderBy('createdAt', 'desc'),
    limit(40),
  );
  return onSnapshot(
    q,
    (snap) => {
      const posts = snap.docs
        .map((d) => ({ ...(d.data() as CrmFeedPost), id: d.id }))
        .sort((a, b) => {
          const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
          if (pinDiff !== 0) return pinDiff;
          const at = a.createdAt?.toMillis?.() ?? 0;
          const bt = b.createdAt?.toMillis?.() ?? 0;
          return bt - at;
        });
      onData(posts);
    },
    (err) => {
      onError?.(err);
    },
  );
}

export async function createFeedPost(params: {
  profile: CrmUser;
  groupId: string;
  groupLabel: string;
  body: string;
  imageUrls?: string[];
  projectType?: string;
  clientSnapshot?: CrmClientPublicProfile | null;
  pinned?: boolean;
}): Promise<string> {
  const { profile, groupId, groupLabel, body, imageUrls = [], projectType, clientSnapshot, pinned } = params;
  const cleanBody = clampStr(body.trim(), 3000);
  if (!cleanBody) {
    throw new Error('Please write something before posting.');
  }

  const cleanImages = imageUrls
    .map((u) => sanitizeHttpsUrl(u))
    .filter((u): u is string => Boolean(u))
    .slice(0, 3);

  const postId = makeId('fp');
  const staff = isStaffRole(profile.role);

  const payload = stripUndefined({
    id: postId,
    authorUid: profile.uid,
    authorName: clampStr(profile.displayName || profile.email.split('@')[0] || 'Member', 140),
    authorRole: staff ? 'Agency' : 'Client',
    authorPhotoUrl: profile.photoURL ? sanitizeProfilePhotoInput(profile.photoURL) || undefined : undefined,
    clientId: clientSnapshot?.clientId,
    clientName: clientSnapshot?.clientName ? clampStr(clientSnapshot.clientName, 140) : undefined,
    groupId: clampStr(groupId || 'updates', 60),
    groupLabel: clampStr(groupLabel || 'Updates', 60),
    body: cleanBody,
    imageUrls: cleanImages.length > 0 ? cleanImages : undefined,
    projectType: projectType?.trim()
      ? clampStr(projectType.trim(), 120)
      : clientSnapshot?.runningProjectTypes?.[0]
        ? clampStr(clientSnapshot.runningProjectTypes[0], 120)
        : undefined,
    investedAmountUsd:
      typeof clientSnapshot?.exactInvestedUsd === 'number' && clientSnapshot.exactInvestedUsd >= 0
        ? clientSnapshot.exactInvestedUsd
        : undefined,
    runningProjectCount:
      typeof clientSnapshot?.runningProjectCount === 'number' && clientSnapshot.runningProjectCount >= 0
        ? clientSnapshot.runningProjectCount
        : undefined,
    pinned: staff && pinned ? true : undefined,
    reactionCount: 0,
    reactionBreakdown: {},
    commentCount: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  await setDoc(doc(db, 'crm_feed_posts', postId), payload);
  return postId;
}

export async function togglePinFeedPost(postId: string, pinned: boolean): Promise<void> {
  await updateDoc(doc(db, 'crm_feed_posts', postId), {
    pinned: Boolean(pinned),
    updatedAt: serverTimestamp(),
  });
}

export async function deleteFeedPost(postId: string): Promise<void> {
  await deleteDoc(doc(db, 'crm_feed_posts', postId));
}

export async function toggleFeedReaction(
  postId: string,
  profile: CrmUser,
  nextType: FeedReactionType,
): Promise<FeedReactionType | null> {
  const postRef = doc(db, 'crm_feed_posts', postId);
  const reactRef = doc(db, 'crm_feed_posts', postId, 'reactions', profile.uid);
  const staff = isStaffRole(profile.role);

  let applied: FeedReactionType | null = nextType;

  await runTransaction(db, async (tx) => {
    const [postSnap, reactSnap] = await Promise.all([tx.get(postRef), tx.get(reactRef)]);
    if (!postSnap.exists()) return;

    const postData = postSnap.data() as CrmFeedPost;
    const breakdown: Record<string, number> = { ...(postData.reactionBreakdown || {}) };
    let total = Number(postData.reactionCount) || 0;

    const prevType = reactSnap.exists() ? (reactSnap.data() as CrmFeedReaction).type : null;

    if (prevType === nextType) {
      // Remove reaction
      tx.delete(reactRef);
      breakdown[prevType] = Math.max(0, (Number(breakdown[prevType]) || 0) - 1);
      if (breakdown[prevType] === 0) delete breakdown[prevType];
      total = Math.max(0, total - 1);
      applied = null;
    } else {
      if (prevType) {
        breakdown[prevType] = Math.max(0, (Number(breakdown[prevType]) || 0) - 1);
        if (breakdown[prevType] === 0) delete breakdown[prevType];
      } else {
        total += 1;
      }
      breakdown[nextType] = (Number(breakdown[nextType]) || 0) + 1;
      tx.set(reactRef, {
        uid: profile.uid,
        displayName: clampStr(profile.displayName || profile.email.split('@')[0] || 'Member', 140),
        role: staff ? 'Agency' : 'Client',
        type: nextType,
        updatedAt: serverTimestamp(),
      });
      applied = nextType;
    }

    tx.update(postRef, {
      reactionCount: Math.max(0, total),
      reactionBreakdown: breakdown,
      updatedAt: serverTimestamp(),
    });
  });

  return applied;
}

export async function getUserReactionForPost(
  postId: string,
  uid: string,
): Promise<FeedReactionType | null> {
  try {
    const snap = await getDoc(doc(db, 'crm_feed_posts', postId, 'reactions', uid));
    if (!snap.exists()) return null;
    return (snap.data() as CrmFeedReaction).type || null;
  } catch {
    return null;
  }
}

export async function listPostReactions(postId: string): Promise<CrmFeedReaction[]> {
  const q = query(collection(db, 'crm_feed_posts', postId, 'reactions'), limit(100));
  const snap = await getDocs(q);
  return snap.docs.map((d) => d.data() as CrmFeedReaction);
}

export function subscribePostComments(
  postId: string,
  onData: (comments: CrmFeedComment[]) => void,
  onError?: (err: unknown) => void,
): Unsubscribe {
  const q = query(
    collection(db, 'crm_feed_posts', postId, 'comments'),
    orderBy('createdAt', 'asc'),
    limit(100),
  );
  return onSnapshot(
    q,
    (snap) => {
      onData(snap.docs.map((d) => ({ ...(d.data() as CrmFeedComment), id: d.id })));
    },
    (err) => {
      onError?.(err);
    },
  );
}

export async function addFeedComment(
  post: CrmFeedPost,
  profile: CrmUser,
  body: string,
): Promise<void> {
  const cleanBody = clampStr(body.trim(), 1500);
  if (!cleanBody) {
    throw new Error('Write a comment first.');
  }
  const commentId = makeId('fc');
  const postRef = doc(db, 'crm_feed_posts', post.id);
  const commentRef = doc(db, 'crm_feed_posts', post.id, 'comments', commentId);
  const staff = isStaffRole(profile.role);

  await runTransaction(db, async (tx) => {
    const postSnap = await tx.get(postRef);
    if (!postSnap.exists()) throw new Error('This post is no longer available.');
    const curCount = Number(postSnap.data().commentCount) || 0;

    tx.set(
      commentRef,
      stripUndefined({
        id: commentId,
        postId: post.id,
        authorUid: profile.uid,
        authorName: clampStr(profile.displayName || profile.email.split('@')[0] || 'Member', 140),
        authorRole: staff ? 'Agency' : 'Client',
        authorPhotoUrl: profile.photoURL ? sanitizeProfilePhotoInput(profile.photoURL) || undefined : undefined,
        body: cleanBody,
        createdAt: serverTimestamp(),
      }),
    );

    tx.update(postRef, {
      commentCount: Math.max(0, curCount + 1),
      updatedAt: serverTimestamp(),
    });
  });

  // Notify post author in real time (triggers mobile notification bar on Android APK!)
  if (post.authorUid && post.authorUid !== profile.uid) {
    try {
      const notifId = makeId('ntf');
      await setDoc(doc(db, 'crm_notifications', notifId), {
        id: notifId,
        recipientUid: post.authorUid,
        title: `${profile.displayName || 'Someone'} commented on your post`,
        body: clampStr(cleanBody, 200),
        read: false,
        linkTab: 'feed',
        category: 'announcement',
        priority: 'normal',
        actorUid: profile.uid,
        actorName: clampStr(profile.displayName || 'Member', 120),
        createdAt: serverTimestamp(),
      });
    } catch {
      // Non-blocking notification
    }
  }
}

export async function deleteFeedComment(postId: string, commentId: string): Promise<void> {
  const postRef = doc(db, 'crm_feed_posts', postId);
  const commentRef = doc(db, 'crm_feed_posts', postId, 'comments', commentId);

  await runTransaction(db, async (tx) => {
    const [postSnap, commentSnap] = await Promise.all([tx.get(postRef), tx.get(commentRef)]);
    if (!commentSnap.exists()) return;
    tx.delete(commentRef);
    if (postSnap.exists()) {
      const curCount = Number(postSnap.data().commentCount) || 0;
      tx.update(postRef, {
        commentCount: Math.max(0, curCount - 1),
        updatedAt: serverTimestamp(),
      });
    }
  });
}
