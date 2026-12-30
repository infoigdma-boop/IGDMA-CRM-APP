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
  startAfter,
  updateDoc,
  where,
  type QueryDocumentSnapshot,
  type Unsubscribe,
} from 'firebase/firestore';
import { auth, db } from '../config/firebase';
import { clampStr, listCollectionPage, makeId, stripUndefined } from './firestoreService';
import { createChatRoom, sendChatMessage } from './ichatService';
import { loadNotificationSettings } from './notificationService';
import { getEffectiveClientIds } from '../utils/clientScope';
import { sanitizeProfilePhotoInput } from '../utils/avatarImage';
import {
  DEFAULT_AI_FEED_CONFIG,
  FEED_CATEGORIES,
  isOwnerOrAdminRole,
  type AiContentMixType,
  type AiFeedChatDraft,
  type AiFeedChatTurn,
  type AiFeedConfig,
  type AiRunLog,
  type CrmClient,
  type CrmClientPublicProfile,
  type CrmFeedComment,
  type CrmFeedReaction,
  type CrmInvoice,
  type CrmProject,
  type CrmService,
  type CrmStaffPublic,
  type CrmUser,
  type Currency,
  type FeedCategory,
  type FeedPost,
  type FeedPostStatus,
  type FeedReactionType,
  type FeedSource,
  type FreeAiModelInfo,
  type IChatRoom,
} from '../types/crm';

export const FEED_PAGE_SIZE = 15;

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
const VALID_CATEGORIES_SET = new Set<FeedCategory>(FEED_CATEGORIES);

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

export function sanitizeCitationUrl(raw: string): string | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString().slice(0, 600);
    }
    return null;
  } catch {
    return null;
  }
}

export function isStaffRole(role: CrmUser['role']): boolean {
  return role !== 'Client';
}

export async function listAgencyStaffProfiles(): Promise<CrmStaffPublic[]> {
  try {
    const snap = await getDocs(query(collection(db, 'crm_staff_public'), limit(60)));
    return snap.docs.map((d) => d.data() as CrmStaffPublic);
  } catch {
    return [];
  }
}

function mapCategoryToGroup(category?: FeedCategory): { groupId: string; groupLabel: string } {
  if (category === 'SEO') return { groupId: 'seo', groupLabel: 'SEO' };
  if (category === 'Paid Ads') return { groupId: 'paid_ads', groupLabel: 'Paid Ads' };
  return { groupId: 'updates', groupLabel: 'Updates' };
}

function sortFeedPosts(list: FeedPost[]): FeedPost[] {
  return [...list].sort((a, b) => {
    const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
    if (pinDiff !== 0) return pinDiff;
    const at = a.createdAt?.toMillis?.() ?? 0;
    const bt = b.createdAt?.toMillis?.() ?? 0;
    return bt - at;
  });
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
        listCollectionPage<CrmClient>('crm_clients', [], 80).catch(() => ({
          items: [] as CrmClient[],
          lastDoc: null,
          hasMore: false,
        })),
        listCollectionPage<CrmProject>('crm_projects', [], 200).catch(() => ({
          items: [] as CrmProject[],
          lastDoc: null,
          hasMore: false,
        })),
        listCollectionPage<CrmInvoice>('crm_invoices', [], 200).catch(() => ({
          items: [] as CrmInvoice[],
          lastDoc: null,
          hasMore: false,
        })),
        listCollectionPage<CrmService>('crm_services', [], 100).catch(() => ({
          items: [] as CrmService[],
          lastDoc: null,
          hasMore: false,
        })),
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
            const pType = (
              mappedCategory ||
              (p.billingType === 'hourly'
                ? 'Hourly'
                : p.billingType === 'fixed'
                  ? 'Fixed Project'
                  : 'Project')
            ).trim();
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

          const exactInvestedUsd = Math.max(
            0,
            Math.round(
              (paidInvoiceSum > 0
                ? paidInvoiceSum
                : projectBudgetSum || Number(client.totalRetainerUsd) || 0) * 100,
            ) / 100,
          );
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
          listCollectionPage<CrmProject>('crm_projects', [where('clientId', '==', cid)], 100).catch(() => ({
            items: [] as CrmProject[],
            lastDoc: null,
            hasMore: false,
          })),
          listCollectionPage<CrmInvoice>('crm_invoices', [where('clientId', '==', cid)], 100).catch(() => ({
            items: [] as CrmInvoice[],
            lastDoc: null,
            hasMore: false,
          })),
        ]);
        const projects = projectsPage.items;
        const invoices = invoicesPage.items;

        const clientData = clientSnap?.exists() ? (clientSnap.data() as CrmClient) : null;
        const running = projects.filter((p) => RUNNING_PROJECT_STATUSES.has(p.status));
        const typeSet = new Set<string>();
        const titles: string[] = [];

        for (const p of running) {
          const mappedCategory = p.serviceId ? serviceCategoryById.get(p.serviceId) : undefined;
          const pType = (
            mappedCategory ||
            (p.billingType === 'hourly'
              ? 'Hourly'
              : p.billingType === 'fixed'
                ? 'Fixed Project'
                : 'Project')
          ).trim();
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
          Math.round(
            (paidInvoiceSum > 0
              ? paidInvoiceSum
              : projectBudgetSum || Number(clientData?.totalRetainerUsd) || 0) * 100,
          ) / 100,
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
  onData: (
    posts: FeedPost[],
    meta: { lastDoc: QueryDocumentSnapshot | null; hasMore: boolean },
  ) => void,
  onError?: (err: unknown) => void,
  pageLimit: number = FEED_PAGE_SIZE,
): Unsubscribe {
  const q = query(
    collection(db, 'crm_feed_posts'),
    orderBy('createdAt', 'desc'),
    limit(pageLimit),
  );
  return onSnapshot(
    q,
    (snap) => {
      const rawPosts = snap.docs.map((d) => ({ ...(d.data() as FeedPost), id: d.id }));
      const lastDoc = snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null;
      onData(sortFeedPosts(rawPosts), {
        lastDoc,
        hasMore: snap.docs.length >= pageLimit,
      });
    },
    (err) => {
      onError?.(err);
    },
  );
}

export async function fetchNextFeedPostsPage(
  cursorDoc: QueryDocumentSnapshot,
  pageLimit: number = FEED_PAGE_SIZE,
): Promise<{
  items: FeedPost[];
  lastDoc: QueryDocumentSnapshot | null;
  hasMore: boolean;
}> {
  const q = query(
    collection(db, 'crm_feed_posts'),
    orderBy('createdAt', 'desc'),
    startAfter(cursorDoc),
    limit(pageLimit),
  );
  const snap = await getDocs(q);
  const items = snap.docs.map((d) => ({ ...(d.data() as FeedPost), id: d.id }));
  const lastDoc = snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null;
  return {
    items,
    lastDoc,
    hasMore: snap.docs.length >= pageLimit,
  };
}

export async function notifyEveryoneOnFeedPublish(params: {
  postTitle: string;
  summary: string;
  actionableTakeaway?: string;
  category?: string;
  authorName: string;
  isAiGenerated?: boolean;
  actorProfile: CrmUser;
}): Promise<{ inAppCount: number; emailCount: number }> {
  const { postTitle, summary, actionableTakeaway, category, authorName, isAiGenerated, actorProfile } =
    params;

  let inAppCount = 0;
  let emailCount = 0;

  try {
    const staff = isStaffRole(actorProfile.role);
    const notifTitle = clampStr(
      isAiGenerated ? `New AI Feed Briefing: ${postTitle}` : `New Feed Post: ${postTitle}`,
      160,
    );
    const notifBody = clampStr(summary, 600);

    if (staff) {
      const usersSnap = await getDocs(query(collection(db, 'crm_users'), limit(250)));
      const activeUsers = usersSnap.docs
        .map((d) => d.data() as CrmUser)
        .filter((u) => Boolean(u.uid) && u.active !== false);

      const inAppTargets = activeUsers.filter((u) => u.uid !== actorProfile.uid);
      const writes = await Promise.allSettled(
        inAppTargets.map((recipient) => {
          const notifId = makeId('ntf');
          return setDoc(
            doc(db, 'crm_notifications', notifId),
            stripUndefined({
              id: notifId,
              recipientUid: recipient.uid,
              title: notifTitle,
              body: notifBody,
              read: false,
              linkTab: 'feed',
              category: 'announcement',
              priority: 'normal',
              actorUid: actorProfile.uid,
              actorName: clampStr(authorName || actorProfile.displayName || 'Agency', 120),
              createdAt: serverTimestamp(),
            }),
          );
        }),
      );
      inAppCount = writes.filter((w) => w.status === 'fulfilled').length;

      const cloudSettings = await loadNotificationSettings();
      const user = auth.currentUser;
      if (
        user &&
        cloudSettings.emailEnabled &&
        cloudSettings.events.feed_published !== false
      ) {
        const recipientEmails = Array.from(
          new Set(
            activeUsers
              .map((u) => (u.email || '').trim().toLowerCase())
              .filter((e) => e.includes('@')),
          ),
        );
        if (recipientEmails.length > 0) {
          try {
            const token = await user.getIdToken();
            const emailRes = await fetch('/api/notifications/feed-published', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({
                title: postTitle,
                summary,
                actionableTakeaway: actionableTakeaway || '',
                category: category || 'Marketing Feed',
                authorName,
                isAiGenerated: Boolean(isAiGenerated),
                recipientEmails,
              }),
            });
            const json = (await emailRes.json().catch(() => ({}))) as {
              ok?: boolean;
              skipped?: boolean;
              count?: number;
            };
            if (json.ok && !json.skipped && typeof json.count === 'number') {
              emailCount = json.count;
            }
          } catch {
            // Non-blocking email dispatch
          }
        }
      }
    } else {
      // Client-authored feed post notifies agency staff in-app & company inbox
      const staffSnap = await getDocs(query(collection(db, 'crm_staff_public'), limit(60)));
      const staffTargets = staffSnap.docs
        .map((d) => d.data() as CrmStaffPublic)
        .filter((s) => s.uid && s.uid !== actorProfile.uid);

      const writes = await Promise.allSettled(
        staffTargets.map((s) => {
          const notifId = makeId('ntf');
          return setDoc(
            doc(db, 'crm_notifications', notifId),
            stripUndefined({
              id: notifId,
              recipientUid: s.uid,
              title: notifTitle,
              body: notifBody,
              read: false,
              linkTab: 'feed',
              category: 'announcement',
              priority: 'normal',
              actorUid: actorProfile.uid,
              actorName: clampStr(authorName || actorProfile.displayName || 'Client', 120),
              createdAt: serverTimestamp(),
            }),
          );
        }),
      );
      inAppCount = writes.filter((w) => w.status === 'fulfilled').length;

      const cloudSettings = await loadNotificationSettings();
      const user = auth.currentUser;
      if (user && cloudSettings.emailEnabled && cloudSettings.events.feed_published !== false) {
        try {
          const token = await user.getIdToken();
          await fetch('/api/notifications/email', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              eventType: 'feed_published',
              priority: 'normal',
              title: postTitle,
              summary,
              actorName: authorName,
              linkTab: 'feed',
            }),
          });
          emailCount = 1;
        } catch {
          // Non-blocking
        }
      }
    }
  } catch {
    // Non-blocking unified broadcast
  }

  return { inAppCount, emailCount };
}

export async function createFeedPost(params: {
  profile: CrmUser;
  groupId: string;
  groupLabel: string;
  title?: string;
  summary?: string;
  body: string;
  category?: FeedCategory;
  contentType?: AiContentMixType;
  actionableTakeaway?: string;
  sources?: FeedSource[];
  tags?: string[];
  status?: FeedPostStatus;
  isAiGenerated?: boolean;
  aiModel?: string;
  mainProfile?: {
    uid: string;
    displayName: string;
    photoURL?: string;
  } | null;
  imageUrls?: string[];
  projectType?: string;
  clientSnapshot?: CrmClientPublicProfile | null;
  pinned?: boolean;
}): Promise<{ postId: string; inAppCount: number; emailCount: number }> {
  const {
    profile,
    groupId,
    groupLabel,
    title,
    summary,
    body,
    category,
    contentType,
    actionableTakeaway,
    sources = [],
    tags = [],
    status,
    isAiGenerated = false,
    aiModel,
    mainProfile,
    imageUrls = [],
    projectType,
    clientSnapshot,
    pinned,
  } = params;
  const cleanBody = clampStr(body.trim(), 5000);
  if (!cleanBody) {
    throw new Error('Please write something before posting.');
  }

  const cleanImages = imageUrls
    .map((u) => sanitizeHttpsUrl(u))
    .filter((u): u is string => Boolean(u))
    .slice(0, 3);

  const cleanSources = sources
    .map((s) => {
      const url = sanitizeCitationUrl(s.url);
      if (!url) return null;
      return {
        title: clampStr(s.title || url, 140),
        url,
      };
    })
    .filter((s): s is FeedSource => Boolean(s))
    .slice(0, 10);

  const cleanTags = tags
    .map((t) => clampStr(t.replace(/^#/, ''), 40))
    .filter(Boolean)
    .slice(0, 8);

  const postId = makeId('fp');
  const staff = isStaffRole(profile.role);
  const safeStatus: FeedPostStatus = staff && status === 'Draft' ? 'Draft' : 'Published';

  const canUseCustomMainUid =
    staff && mainProfile && (mainProfile.uid === profile.uid || isOwnerOrAdminRole(profile.role));
  const resolvedAuthorUid = canUseCustomMainUid ? mainProfile.uid : profile.uid;
  const resolvedAuthorName = canUseCustomMainUid
    ? mainProfile.displayName || profile.displayName || profile.email.split('@')[0] || 'Member'
    : profile.displayName || profile.email.split('@')[0] || 'Member';
  const resolvedAuthorPhoto = canUseCustomMainUid
    ? mainProfile.photoURL
      ? sanitizeProfilePhotoInput(mainProfile.photoURL) || undefined
      : undefined
    : profile.photoURL
      ? sanitizeProfilePhotoInput(profile.photoURL) || undefined
      : undefined;

  const payload = stripUndefined({
    id: postId,
    authorUid: resolvedAuthorUid,
    authorName: clampStr(resolvedAuthorName, 140),
    authorRole: staff ? 'Agency' : 'Client',
    authorPhotoUrl: resolvedAuthorPhoto,
    clientId: clientSnapshot?.clientId,
    clientName: clientSnapshot?.clientName ? clampStr(clientSnapshot.clientName, 140) : undefined,
    groupId: clampStr(groupId || 'updates', 60),
    groupLabel: clampStr(groupLabel || 'Updates', 60),
    title: title?.trim() ? clampStr(title.trim(), 200) : undefined,
    summary: summary?.trim() ? clampStr(summary.trim(), 800) : undefined,
    body: cleanBody,
    category: category && VALID_CATEGORIES_SET.has(category) ? category : undefined,
    contentType: staff ? contentType : undefined,
    actionableTakeaway: actionableTakeaway?.trim()
      ? clampStr(actionableTakeaway.trim(), 1200)
      : undefined,
    sources: cleanSources.length > 0 ? cleanSources : undefined,
    tags: cleanTags.length > 0 ? cleanTags : undefined,
    status: safeStatus,
    isAiGenerated: staff ? Boolean(isAiGenerated) : false,
    aiModel: staff && isAiGenerated && aiModel ? clampStr(aiModel, 80) : undefined,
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
    likesCount: 0,
    likedBy: [],
    reactionCount: 0,
    reactionBreakdown: {},
    commentCount: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  await setDoc(doc(db, 'crm_feed_posts', postId), payload);

  let notifyResult = { inAppCount: 0, emailCount: 0 };
  if (safeStatus === 'Published') {
    notifyResult = await notifyEveryoneOnFeedPublish({
      postTitle: title?.trim() || `${category || groupLabel} Update`,
      summary: summary?.trim() || cleanBody.slice(0, 260),
      actionableTakeaway: actionableTakeaway?.trim(),
      category: category || groupLabel,
      authorName: resolvedAuthorName,
      isAiGenerated: staff && Boolean(isAiGenerated),
      actorProfile: profile,
    });
  }

  return { postId, ...notifyResult };
}

export async function togglePinFeedPost(postId: string, pinned: boolean): Promise<void> {
  await updateDoc(doc(db, 'crm_feed_posts', postId), {
    pinned: Boolean(pinned),
    updatedAt: serverTimestamp(),
  });
}

export async function updateFeedPostStatus(
  postId: string,
  status: FeedPostStatus,
  actorProfile?: CrmUser | null,
): Promise<{ inAppCount: number; emailCount: number }> {
  const ref = doc(db, 'crm_feed_posts', postId);
  const existingSnap = status === 'Published' ? await getDoc(ref).catch(() => null) : null;
  const existingPost = existingSnap?.exists() ? (existingSnap.data() as FeedPost) : null;

  await updateDoc(ref, {
    status,
    updatedAt: serverTimestamp(),
  });

  if (status === 'Published' && existingPost && existingPost.status !== 'Published' && actorProfile) {
    return notifyEveryoneOnFeedPublish({
      postTitle: existingPost.title || `${existingPost.category || existingPost.groupLabel} Update`,
      summary: existingPost.summary || existingPost.body.slice(0, 260),
      actionableTakeaway: existingPost.actionableTakeaway,
      category: existingPost.category || existingPost.groupLabel,
      authorName: existingPost.authorName,
      isAiGenerated: existingPost.isAiGenerated,
      actorProfile,
    });
  }
  return { inAppCount: 0, emailCount: 0 };
}

export async function deleteFeedPost(postId: string): Promise<void> {
  await deleteDoc(doc(db, 'crm_feed_posts', postId));
}

export async function toggleFeedLike(
  postId: string,
  userUid: string,
): Promise<{ liked: boolean; likesCount: number }> {
  const postRef = doc(db, 'crm_feed_posts', postId);
  let liked = false;
  let likesCount = 0;

  await runTransaction(db, async (tx) => {
    const snap = await tx.get(postRef);
    if (!snap.exists()) return;
    const data = snap.data() as FeedPost;
    const currentList = Array.isArray(data.likedBy) ? data.likedBy : [];
    const currentCount = typeof data.likesCount === 'number' ? data.likesCount : currentList.length;

    if (currentList.includes(userUid)) {
      const nextList = currentList.filter((u) => u !== userUid);
      likesCount = Math.max(0, currentCount - 1);
      liked = false;
      tx.update(postRef, {
        likedBy: nextList.slice(0, 500),
        likesCount,
        updatedAt: serverTimestamp(),
      });
    } else {
      const nextList = [...currentList, userUid].slice(-500);
      likesCount = Math.max(0, currentCount + 1);
      liked = true;
      tx.update(postRef, {
        likedBy: nextList,
        likesCount,
        updatedAt: serverTimestamp(),
      });
    }
  });

  return { liked, likesCount };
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

    const postData = postSnap.data() as FeedPost;
    const breakdown: Record<string, number> = { ...(postData.reactionBreakdown || {}) };
    let total = Number(postData.reactionCount) || 0;

    const prevType = reactSnap.exists() ? (reactSnap.data() as CrmFeedReaction).type : null;

    if (prevType === nextType) {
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
  post: FeedPost,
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

/**
 * Sends a Feed post directly into #general or #sales inside iChat.
 */
export async function shareFeedPostToIChat(params: {
  post: FeedPost;
  targetChannel: '#general' | '#sales';
  profile: CrmUser;
}): Promise<{ roomId: string; roomName: string }> {
  const { post, targetChannel, profile } = params;
  if (!isStaffRole(profile.role)) {
    throw new Error('Only agency staff can share feed briefings to team iChat channels.');
  }

  const channelsSnap = await getDocs(
    query(collection(db, 'ichat_rooms'), where('type', '==', 'channel'), limit(25)),
  );
  const rooms = channelsSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<IChatRoom, 'id'>) }));
  const normalizedTarget = targetChannel.toLowerCase();
  let room = rooms.find((r) => (r.name || '').trim().toLowerCase() === normalizedTarget);

  if (!room) {
    const newRoomId = await createChatRoom({
      name: targetChannel,
      type: 'channel',
      memberUids: [profile.uid],
      createdBy: profile.uid,
    });
    room = {
      id: newRoomId,
      name: targetChannel,
      type: 'channel',
      memberUids: [profile.uid],
      createdBy: profile.uid,
    };
  }

  const headline = post.title || `${post.category || post.groupLabel} Update`;
  const summaryText = post.summary || post.body.slice(0, 320);
  const takeaway = post.actionableTakeaway
    ? `\nActionable Takeaway: ${post.actionableTakeaway}`
    : '';
  const tagLine =
    post.category || post.isAiGenerated
      ? `[${post.category || post.groupLabel}${post.isAiGenerated ? ' · AI Researched' : ''}]`
      : `[${post.groupLabel}]`;

  const messageText = [
    `${tagLine} ${headline}`,
    summaryText,
    takeaway.trim(),
  ]
    .filter(Boolean)
    .join('\n\n');

  const topSource = post.sources?.[0];
  await sendChatMessage({
    roomId: room.id,
    senderUid: profile.uid,
    senderName: clampStr(profile.displayName || profile.email.split('@')[0] || 'Staff', 120),
    text: messageText,
    attachmentLabel: topSource ? clampStr(`Source: ${topSource.title}`, 160) : undefined,
    attachmentUrl: topSource ? sanitizeCitationUrl(topSource.url) || undefined : undefined,
  });

  return { roomId: room.id, roomName: room.name || targetChannel };
}

export function subscribeAiFeedConfig(
  onData: (config: AiFeedConfig) => void,
  onError?: (err: unknown) => void,
): Unsubscribe {
  const ref = doc(db, 'crm_ai_feed_config', 'default');
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        onData({ ...DEFAULT_AI_FEED_CONFIG, updatedAt: null });
        return;
      }
      onData({ ...DEFAULT_AI_FEED_CONFIG, ...(snap.data() as Partial<AiFeedConfig>), id: 'default' } as AiFeedConfig);
    },
    (err) => {
      onError?.(err);
    },
  );
}

export async function saveAiFeedConfig(
  config: Omit<AiFeedConfig, 'id' | 'updatedAt'>,
  updatedByEmail: string,
): Promise<void> {
  const trends = Math.max(0, Math.min(100, Math.round(Number(config.contentMix.trends) || 0)));
  const tips = Math.max(0, Math.min(100, Math.round(Number(config.contentMix.businessTips) || 0)));
  const tactical = Math.max(0, Math.min(100, 100 - trends - tips));

  if (trends + tips > 100) {
    throw new Error('Content Mix percentages (Trends + Business Tips + Tactical) must total 100%.');
  }

  const dailyPostCount = Math.max(
    1,
    Math.min(20, Math.round(Number(config.dailyPostCount) || 1)),
  );

  const cleanIndustries = (config.focusIndustries || [])
    .map((item) => clampStr(item, 80))
    .filter(Boolean)
    .slice(0, 20);
  const cleanDomains = (config.excludedDomains || [])
    .map((item) =>
      clampStr(
        item
          .toLowerCase()
          .replace(/^https?:\/\//, '')
          .replace(/^www\./, '')
          .split('/')[0],
        100,
      ),
    )
    .filter(Boolean)
    .slice(0, 50);

  await setDoc(
    doc(db, 'crm_ai_feed_config', 'default'),
    stripUndefined({
      id: 'default',
      enabled: Boolean(config.enabled),
      postMode: config.postMode === 'auto_publish' ? 'auto_publish' : 'draft_review',
      frequency:
        config.frequency === 'twice_daily' || config.frequency === 'weekly'
          ? config.frequency
          : 'daily',
      dailyPostCount,
      postAsMainProfile: config.postAsMainProfile !== false,
      mainProfileUid: config.mainProfileUid ? clampStr(config.mainProfileUid, 128) : undefined,
      mainProfileName: config.mainProfileName ? clampStr(config.mainProfileName, 140) : undefined,
      mainProfilePhotoUrl: config.mainProfilePhotoUrl
        ? sanitizeProfilePhotoInput(config.mainProfilePhotoUrl) || undefined
        : undefined,
      lastRunDate: config.lastRunDate ? clampStr(config.lastRunDate, 20) : undefined,
      postsCreatedToday:
        typeof config.postsCreatedToday === 'number'
          ? Math.max(0, Math.min(50, Math.round(config.postsCreatedToday)))
          : undefined,
      contentMix: {
        trends,
        businessTips: tips,
        tactical,
      },
      focusIndustries: cleanIndustries,
      excludedDomains: cleanDomains,
      lastRunAt: config.lastRunAt ?? null,
      updatedAt: serverTimestamp(),
      updatedBy: clampStr(updatedByEmail, 200),
    }),
  );
}

export function subscribeAiRunLogs(
  onData: (logs: AiRunLog[]) => void,
  onError?: (err: unknown) => void,
  maxLogs = 15,
): Unsubscribe {
  const q = query(
    collection(db, 'crm_ai_run_logs'),
    orderBy('runAt', 'desc'),
    limit(maxLogs),
  );
  return onSnapshot(
    q,
    (snap) => {
      onData(snap.docs.map((d) => ({ ...(d.data() as AiRunLog), id: d.id })));
    },
    (err) => {
      onError?.(err);
    },
  );
}

function pickWeightedContentType(mix: AiFeedConfig['contentMix']): AiContentMixType {
  const trends = Math.max(0, Number(mix.trends) || 0);
  const tips = Math.max(0, Number(mix.businessTips) || 0);
  const tactical = Math.max(0, Number(mix.tactical) || 0);
  const total = trends + tips + tactical;
  if (total <= 0) return 'Trend';
  const r = Math.random() * total;
  if (r < trends) return 'Trend';
  if (r < trends + tips) return 'Business Tip';
  return 'Tactical';
}

export async function runAiFeedResearchNow(params: {
  profile: CrmUser;
  config: AiFeedConfig;
  contentType?: AiContentMixType;
}): Promise<{
  postId: string;
  title: string;
  status: FeedPostStatus;
  inAppCount: number;
  emailCount: number;
}> {
  const { profile, config, contentType } = params;
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Sign in required to run AI research.');
  }

  const chosenType = contentType || pickWeightedContentType(config.contentMix);
  const idToken = await user.getIdToken();
  const startedAt = Date.now();

  let res: Response;
  try {
    res = await fetch('/api/ai-feed/generate', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        contentType: chosenType,
        focusIndustries: config.focusIndustries,
        excludedDomains: config.excludedDomains,
      }),
    });
  } catch {
    throw new Error(
      'AI research endpoint is unavailable in offline/APK builds. Use the Web portal or run the GitHub Actions cron workflow.',
    );
  }

  const contentTypeHeader = res.headers.get('content-type') || '';
  if (!contentTypeHeader.includes('application/json')) {
    throw new Error(
      'On-demand AI research requires the Node server (or GitHub Actions workflow).',
    );
  }

  const data = (await res.json()) as {
    ok?: boolean;
    error?: string;
    durationMs?: number;
    model?: string;
    draft?: {
      title: string;
      summary: string;
      body: string;
      category: FeedCategory;
      contentType: AiContentMixType;
      actionableTakeaway: string;
      tags: string[];
      sources: FeedSource[];
    };
  };

  if (!res.ok || !data.ok || !data.draft) {
    const errMsg = data.error || 'AI research run failed.';
    const failLogId = makeId('ailog');
    await setDoc(doc(db, 'crm_ai_run_logs', failLogId), {
      id: failLogId,
      runAt: serverTimestamp(),
      status: 'error',
      contentType: chosenType,
      message: clampStr(errMsg, 1000),
      model: 'gemini-helium',
      trigger: 'manual',
      durationMs: Math.max(0, Date.now() - startedAt),
    }).catch(() => {});
    throw new Error(errMsg);
  }

  const draft = data.draft;
  const postId = makeId('ai');
  const postStatus: FeedPostStatus =
    config.postMode === 'auto_publish' ? 'Published' : 'Draft';
  const category: FeedCategory = VALID_CATEGORIES_SET.has(draft.category)
    ? draft.category
    : 'Trend';
  const { groupId, groupLabel } = mapCategoryToGroup(category);
  const cleanSources = (draft.sources || [])
    .map((s) => {
      const safeUrl = sanitizeCitationUrl(s.url);
      return safeUrl ? { title: clampStr(s.title || safeUrl, 140), url: safeUrl } : null;
    })
    .filter((s): s is FeedSource => Boolean(s))
    .slice(0, 10);

  const useMainProfile = config.postAsMainProfile !== false;
  const authorUid =
    useMainProfile && config.mainProfileUid ? config.mainProfileUid : profile.uid;
  const authorName = useMainProfile
    ? clampStr(
        config.mainProfileName || profile.displayName || profile.email.split('@')[0] || 'IGDMA',
        140,
      )
    : 'IGDMA AI Research';
  const authorPhotoUrl = useMainProfile
    ? sanitizeProfilePhotoInput(config.mainProfilePhotoUrl || profile.photoURL || '') || undefined
    : undefined;

  await setDoc(
    doc(db, 'crm_feed_posts', postId),
    stripUndefined({
      id: postId,
      authorUid,
      authorName,
      authorRole: 'Agency',
      authorPhotoUrl,
      groupId,
      groupLabel,
      title: clampStr(draft.title, 200),
      summary: clampStr(draft.summary, 800),
      body: clampStr(draft.body, 5000),
      category,
      contentType: chosenType,
      actionableTakeaway: clampStr(draft.actionableTakeaway, 1200),
      sources: cleanSources,
      tags: (draft.tags || []).map((t) => clampStr(t, 40)).filter(Boolean).slice(0, 8),
      status: postStatus,
      isAiGenerated: true,
      aiModel: clampStr(data.model || 'gemini-helium', 80),
      pinned: false,
      likesCount: 0,
      likedBy: [],
      reactionCount: 0,
      reactionBreakdown: {},
      commentCount: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }),
  );

  let notifyResult = { inAppCount: 0, emailCount: 0 };
  if (postStatus === 'Published') {
    notifyResult = await notifyEveryoneOnFeedPublish({
      postTitle: draft.title,
      summary: draft.summary,
      actionableTakeaway: draft.actionableTakeaway,
      category,
      authorName,
      isAiGenerated: true,
      actorProfile: profile,
    });
  }

  const logId = makeId('ailog');
  await setDoc(doc(db, 'crm_ai_run_logs', logId), {
    id: logId,
    runAt: serverTimestamp(),
    status: 'success',
    contentType: chosenType,
    category,
    postId,
    postTitle: clampStr(draft.title, 200),
    postStatus,
    sourcesCount: cleanSources.length,
    message: clampStr(
      `Generated "${draft.title}" (${postStatus}) with ${cleanSources.length} grounded sources.`,
      1000,
    ),
    model: clampStr(data.model || 'gemini-helium', 80),
    trigger: 'manual',
    durationMs: data.durationMs ?? Math.max(0, Date.now() - startedAt),
  });

  await setDoc(
    doc(db, 'crm_ai_feed_config', 'default'),
    stripUndefined({
      id: 'default',
      enabled: Boolean(config.enabled),
      postMode: config.postMode,
      frequency: config.frequency,
      dailyPostCount: Math.max(1, Math.min(20, Math.round(Number(config.dailyPostCount) || 1))),
      postAsMainProfile: useMainProfile,
      mainProfileUid: config.mainProfileUid,
      mainProfileName: config.mainProfileName,
      mainProfilePhotoUrl: config.mainProfilePhotoUrl,
      contentMix: config.contentMix,
      focusIndustries: config.focusIndustries || [],
      excludedDomains: config.excludedDomains || [],
      lastRunAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      updatedBy: clampStr(profile.email, 200),
    }),
    { merge: true },
  );

  return { postId, title: draft.title, status: postStatus, ...notifyResult };
}

export async function fetchFreeAiModels(): Promise<FreeAiModelInfo[]> {
  const user = auth.currentUser;
  if (!user) throw new Error('Sign in required.');
  const token = await user.getIdToken();
  const res = await fetch('/api/ai-feed/models', {
    headers: { Authorization: `Bearer ${token}` },
  });
  const ct = res.headers.get('content-type') || '';
  if (!ct.includes('application/json')) {
    throw new Error('AI chat service is available on the hosted Web portal.');
  }
  const json = (await res.json()) as {
    ok?: boolean;
    models?: FreeAiModelInfo[];
    error?: string;
  };
  if (!res.ok || !json.ok || !Array.isArray(json.models)) {
    throw new Error(json.error || 'Could not load free AI models.');
  }
  return json.models;
}

export async function sendAiFeedChat(params: {
  modelId: string;
  messages: Pick<AiFeedChatTurn, 'role' | 'content'>[];
  category?: FeedCategory;
  contentType?: AiContentMixType;
  generatePost?: boolean;
  focusIndustries?: string[];
  excludedDomains?: string[];
}): Promise<{
  reply: string;
  modelId: string;
  modelLabel: string;
  draftPost?: AiFeedChatDraft;
}> {
  const user = auth.currentUser;
  if (!user) throw new Error('Sign in required.');
  const token = await user.getIdToken();

  let res: Response;
  try {
    res = await fetch('/api/ai-feed/chat', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(params),
    });
  } catch {
    throw new Error('AI Post Chatbox requires an active connection to the web server.');
  }

  const ct = res.headers.get('content-type') || '';
  if (!ct.includes('application/json')) {
    throw new Error('AI Post Chatbox requires the Node server environment.');
  }

  const json = (await res.json()) as {
    ok?: boolean;
    error?: string;
    reply?: string;
    modelId?: string;
    modelLabel?: string;
    draftPost?: AiFeedChatDraft;
  };
  if (!res.ok || !json.ok || !json.reply) {
    throw new Error(json.error || 'AI model did not respond.');
  }
  return {
    reply: json.reply,
    modelId: json.modelId || params.modelId,
    modelLabel: json.modelLabel || params.modelId,
    draftPost: json.draftPost,
  };
}
