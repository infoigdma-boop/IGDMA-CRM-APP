import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import nodemailer from 'nodemailer';
import { GoogleGenAI } from '@google/genai';
import { initializeApp, type FirebaseOptions } from 'firebase/app';
import { getAuth, signInWithEmailAndPassword } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  limit,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  type Firestore,
} from 'firebase/firestore';

type FeedCategory =
  | 'Trend'
  | 'Business Tip'
  | 'SEO'
  | 'Paid Ads'
  | 'AI & Automation'
  | 'CRO'
  | 'Social Media';

type AiContentMixType = 'Trend' | 'Business Tip' | 'Tactical';
type FeedPostStatus = 'Published' | 'Draft' | 'Archived';

interface FeedSource {
  title: string;
  url: string;
}

interface AiFeedConfigDoc {
  id: string;
  enabled: boolean;
  postMode: 'auto_publish' | 'draft_review';
  frequency: 'daily' | 'twice_daily' | 'weekly';
  dailyPostCount?: number;
  postAsMainProfile?: boolean;
  mainProfileUid?: string;
  mainProfileName?: string;
  mainProfilePhotoUrl?: string;
  lastRunDate?: string;
  postsCreatedToday?: number;
  contentMix: {
    trends: number;
    businessTips: number;
    tactical: number;
  };
  focusIndustries: string[];
  excludedDomains: string[];
  lastRunAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
  updatedBy?: string;
}

interface CrmUserDoc {
  uid: string;
  email: string;
  displayName?: string;
  photoURL?: string;
  active?: boolean;
}

interface GeneratedFeedPayload {
  title: string;
  summary: string;
  body: string;
  category: FeedCategory;
  actionableTakeaway: string;
  tags: string[];
}

const VALID_CATEGORIES: FeedCategory[] = [
  'Trend',
  'Business Tip',
  'SEO',
  'Paid Ads',
  'AI & Automation',
  'CRO',
  'Social Media',
];

const MODEL_NAME = 'gemini-helium';

function clampStr(val: unknown, maxLen: number): string {
  return String(val ?? '').trim().slice(0, maxLen);
}

function makeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function loadFirebaseConfig(): FirebaseOptions & { firestoreDatabaseId: string } {
  const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  let raw: Record<string, string> = {};
  if (fs.existsSync(cfgPath)) {
    try {
      raw = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as Record<string, string>;
    } catch {
      raw = {};
    }
  }

  const projectId = process.env.VITE_FIREBASE_PROJECT_ID || raw.projectId || '';
  const apiKey = process.env.VITE_FIREBASE_API_KEY || raw.apiKey || '';
  const appId = process.env.VITE_FIREBASE_APP_ID || raw.appId || '';
  const authDomain = process.env.VITE_FIREBASE_AUTH_DOMAIN || raw.authDomain || '';
  const storageBucket = process.env.VITE_FIREBASE_STORAGE_BUCKET || raw.storageBucket || '';
  const messagingSenderId =
    process.env.VITE_FIREBASE_MESSAGING_SENDER_ID || raw.messagingSenderId || '';
  const firestoreDatabaseId =
    process.env.VITE_FIREBASE_DATABASE_ID || raw.firestoreDatabaseId || '(default)';

  if (!projectId || !apiKey || !appId) {
    throw new Error(
      'Missing Firebase configuration. Ensure firebase-applet-config.json or VITE_FIREBASE_* env vars are set.',
    );
  }

  return {
    projectId,
    apiKey,
    appId,
    authDomain,
    storageBucket,
    messagingSenderId,
    firestoreDatabaseId,
  };
}

function selectContentType(mix: AiFeedConfigDoc['contentMix']): AiContentMixType {
  const trends = Math.max(0, Number(mix?.trends) || 0);
  const tips = Math.max(0, Number(mix?.businessTips) || 0);
  const tactical = Math.max(0, Number(mix?.tactical) || 0);
  const total = trends + tips + tactical;
  if (total <= 0) return 'Trend';

  const roll = Math.random() * total;
  if (roll < trends) return 'Trend';
  if (roll < trends + tips) return 'Business Tip';
  return 'Tactical';
}

function computePostsToRun(
  config: AiFeedConfigDoc,
  todayStr: string,
  forceRun: boolean,
): { postsToGenerate: number; skipReason?: string; alreadyToday: number } {
  const dailyTarget = Math.max(1, Math.min(20, Math.round(Number(config.dailyPostCount) || 1)));
  const alreadyToday =
    config.lastRunDate === todayStr ? Math.max(0, Math.round(Number(config.postsCreatedToday) || 0)) : 0;

  if (forceRun) {
    return { postsToGenerate: dailyTarget, alreadyToday };
  }

  const lastMs =
    config.lastRunAt && typeof config.lastRunAt.toMillis === 'function'
      ? config.lastRunAt.toMillis()
      : 0;
  const elapsedHours = lastMs > 0 ? (Date.now() - lastMs) / (1000 * 60 * 60) : 999;

  if (config.frequency === 'weekly') {
    if (elapsedHours < 156) {
      return {
        postsToGenerate: 0,
        alreadyToday,
        skipReason: `Weekly schedule: last run was ${elapsedHours.toFixed(1)}h ago (< 156h).`,
      };
    }
    return { postsToGenerate: dailyTarget, alreadyToday };
  }

  if (config.frequency === 'twice_daily') {
    if (elapsedHours < 10) {
      return {
        postsToGenerate: 0,
        alreadyToday,
        skipReason: `Twice-daily schedule: last run was ${elapsedHours.toFixed(1)}h ago (< 10h).`,
      };
    }
    const remaining = Math.max(0, dailyTarget - alreadyToday);
    if (remaining === 0) {
      return {
        postsToGenerate: 0,
        alreadyToday,
        skipReason: `Daily quota (${dailyTarget}/${dailyTarget}) already reached for ${todayStr}.`,
      };
    }
    return {
      postsToGenerate: Math.max(1, Math.min(remaining, Math.ceil(dailyTarget / 2))),
      alreadyToday,
    };
  }

  // Daily schedule: fulfill remaining quota up to dailyTarget
  const remaining = Math.max(0, dailyTarget - alreadyToday);
  if (remaining <= 0) {
    return {
      postsToGenerate: 0,
      alreadyToday,
      skipReason: `Daily quota (${alreadyToday}/${dailyTarget}) already completed for ${todayStr}.`,
    };
  }

  return { postsToGenerate: remaining, alreadyToday };
}

function isDomainExcluded(hostname: string, excludedDomains: string[]): boolean {
  const host = hostname.toLowerCase().replace(/^www\./, '');
  return excludedDomains.some((raw) => {
    const clean = raw
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/^www\./, '')
      .split('/')[0];
    return Boolean(clean) && (host === clean || host.endsWith(`.${clean}`));
  });
}

function extractJsonObject(rawText: string): GeneratedFeedPayload {
  const trimmed = rawText.trim();
  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fencedMatch ? fencedMatch[1].trim() : trimmed;
  const startIdx = candidate.indexOf('{');
  const endIdx = candidate.lastIndexOf('}');
  if (startIdx === -1 || endIdx <= startIdx) {
    throw new Error('Gemini output did not contain a valid JSON object.');
  }
  const parsed = JSON.parse(candidate.slice(startIdx, endIdx + 1)) as Partial<GeneratedFeedPayload>;

  const title = clampStr(parsed.title, 200);
  const summary = clampStr(parsed.summary, 800);
  const body = clampStr(parsed.body, 5000);
  const actionableTakeaway = clampStr(parsed.actionableTakeaway, 1200);
  const category: FeedCategory = VALID_CATEGORIES.includes(parsed.category as FeedCategory)
    ? (parsed.category as FeedCategory)
    : 'Trend';
  const tags = Array.isArray(parsed.tags)
    ? parsed.tags
        .map((t) => clampStr(t, 40).replace(/^#/, ''))
        .filter(Boolean)
        .slice(0, 8)
    : [];

  if (!title || !summary || !body || !actionableTakeaway) {
    throw new Error('Parsed JSON is missing required fields (title, summary, body, actionableTakeaway).');
  }

  return { title, summary, body, category, actionableTakeaway, tags };
}

function mapCategoryToGroup(category: FeedCategory): { groupId: string; groupLabel: string } {
  if (category === 'SEO') return { groupId: 'seo', groupLabel: 'SEO' };
  if (category === 'Paid Ads') return { groupId: 'paid_ads', groupLabel: 'Paid Ads' };
  return { groupId: 'updates', groupLabel: 'Updates' };
}

async function notifyEveryonePublished(
  db: Firestore,
  params: {
    postTitle: string;
    summary: string;
    actionableTakeaway: string;
    category: FeedCategory;
    authorUid: string;
    authorName: string;
  },
): Promise<{ inAppCount: number; emailCount: number }> {
  let inAppCount = 0;
  let emailCount = 0;

  try {
    const usersSnap = await getDocs(query(collection(db, 'crm_users'), limit(250)));
    const activeUsers = usersSnap.docs
      .map((d) => d.data() as CrmUserDoc)
      .filter((u) => Boolean(u.uid) && u.active !== false);

    const notifTitle = clampStr(`New AI Feed Briefing: ${params.postTitle}`, 160);
    const notifBody = clampStr(params.summary, 600);

    const writes = await Promise.allSettled(
      activeUsers.map((recipient) => {
        const notifId = makeId('ntf');
        return setDoc(doc(db, 'crm_notifications', notifId), {
          id: notifId,
          recipientUid: recipient.uid,
          title: notifTitle,
          body: notifBody,
          read: false,
          linkTab: 'feed',
          category: 'announcement',
          priority: 'normal',
          actorUid: params.authorUid,
          actorName: clampStr(params.authorName, 120),
          createdAt: serverTimestamp(),
        });
      }),
    );
    inAppCount = writes.filter((w) => w.status === 'fulfilled').length;

    // Optional SMTP broadcast if configured in GitHub Secrets / env
    const smtpHost = (process.env.SMTP_HOST || '').trim();
    const smtpUser = (process.env.SMTP_USER || '').trim();
    const smtpPass = (process.env.SMTP_PASS || '').trim();
    const smtpPort = Number(process.env.SMTP_PORT || 465) || 465;
    const smtpSecure = String(process.env.SMTP_SECURE || (smtpPort === 465 ? 'true' : 'false')) === 'true';
    const fromName = clampStr(process.env.SMTP_FROM_NAME || 'IGDMA Workspace', 80);
    const fromEmail = (process.env.SMTP_FROM_EMAIL || smtpUser).trim();

    if (smtpHost && smtpUser && smtpPass && fromEmail) {
      let allowFeedEmail = true;
      try {
        const notifSettingsSnap = await getDoc(doc(db, 'crm_settings', 'notifications'));
        if (notifSettingsSnap.exists()) {
          const ns = notifSettingsSnap.data() as {
            emailEnabled?: boolean;
            events?: { feed_published?: boolean };
          };
          if (ns.emailEnabled === false || ns.events?.feed_published === false) {
            allowFeedEmail = false;
          }
        }
      } catch {
        // Default to allowed
      }

      if (allowFeedEmail) {
        const emails = Array.from(
          new Set(
            activeUsers
              .map((u) => (u.email || '').trim().toLowerCase())
              .filter((e) => e.includes('@')),
          ),
        );
        if (emails.length > 0) {
          const appUrlRaw = (process.env.PUBLIC_APP_URL || 'https://igdma-agency-crm.ai.studio').trim();
          const feedUrl = `${appUrlRaw.replace(/\/+$/, '')}/#/feed`;
          const transporter = nodemailer.createTransport({
            host: smtpHost,
            port: smtpPort,
            secure: smtpSecure,
            auth: { user: smtpUser, pass: smtpPass },
          });

          const html = `<!doctype html><html><body style="font-family:Arial,sans-serif;background:#f1f5f9;padding:24px;color:#0f172a;">
            <div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
              <div style="padding:16px 24px;background:#0f172a;color:#ffffff;font-weight:700;">${escapeHtml(fromName)} · ${escapeHtml(params.category)}</div>
              <div style="padding:24px;">
                <h2 style="margin:0 0 12px;font-size:19px;">${escapeHtml(params.postTitle)}</h2>
                <p style="margin:0 0 14px;font-size:14px;line-height:1.6;color:#334155;">${escapeHtml(params.summary)}</p>
                <div style="padding:12px 14px;background:#fffbeb;border:1px solid #fde68a;border-radius:8px;font-size:13px;margin-bottom:18px;">
                  <strong>Actionable Takeaway:</strong> ${escapeHtml(params.actionableTakeaway)}
                </div>
                <a href="${escapeHtml(feedUrl)}" style="display:inline-block;padding:11px 20px;background:#2563eb;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:600;font-size:13px;">Read Full Briefing in Feed →</a>
              </div>
              <div style="padding:12px 24px;background:#f8fafc;border-top:1px solid #e2e8f0;font-size:11px;color:#64748b;">
                Published by ${escapeHtml(params.authorName)} · ${escapeHtml(fromName)}
              </div>
            </div>
          </body></html>`;

          const chunkSize = 45;
          for (let i = 0; i < emails.length; i += chunkSize) {
            const chunk = emails.slice(i, i + chunkSize);
            await transporter.sendMail({
              from: `"${fromName.replace(/"/g, '')}" <${fromEmail}>`,
              to: chunk.length === 1 ? chunk[0] : fromEmail,
              bcc: chunk.length > 1 ? chunk.join(', ') : undefined,
              replyTo: fromEmail,
              subject: `[${params.category}] ${params.postTitle}`.slice(0, 160),
              text: `${params.postTitle}\n\n${params.summary}\n\nActionable Takeaway: ${params.actionableTakeaway}\n\nRead in Feed: ${feedUrl}`,
              html,
            });
            emailCount += chunk.length;
          }
        }
      }
    }
  } catch (err) {
    console.warn('Feed publish notification warning:', err);
  }

  return { inAppCount, emailCount };
}

async function main() {
  const startedAt = Date.now();
  const forceRun =
    process.argv.includes('--force') ||
    String(process.env.FORCE_RUN || '').toLowerCase() === 'true';
  const overrideTypeRaw = (process.env.CONTENT_TYPE_OVERRIDE || '').trim();

  const geminiApiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!geminiApiKey) {
    throw new Error('GEMINI_API_KEY environment variable is required.');
  }

  const workerEmail = (process.env.FIREBASE_WORKER_EMAIL || '').trim();
  const workerPassword = (process.env.FIREBASE_WORKER_PASSWORD || '').trim();
  if (!workerEmail || !workerPassword) {
    throw new Error(
      'FIREBASE_WORKER_EMAIL and FIREBASE_WORKER_PASSWORD environment variables are required for Firestore write authentication.',
    );
  }

  const fbConfig = loadFirebaseConfig();
  const app = initializeApp(fbConfig);
  const auth = getAuth(app);
  const db =
    fbConfig.firestoreDatabaseId && fbConfig.firestoreDatabaseId !== '(default)'
      ? getFirestore(app, fbConfig.firestoreDatabaseId)
      : getFirestore(app);

  const cred = await signInWithEmailAndPassword(auth, workerEmail, workerPassword);
  const workerUid = cred.user.uid;
  const workerProfileSnap = await getDoc(doc(db, 'crm_users', workerUid)).catch(() => null);
  const workerProfile = workerProfileSnap?.exists()
    ? (workerProfileSnap.data() as CrmUserDoc)
    : null;

  const configRef = doc(db, 'crm_ai_feed_config', 'default');
  const configSnap = await getDoc(configRef);
  const config: AiFeedConfigDoc = configSnap.exists()
    ? ({ id: 'default', ...configSnap.data() } as AiFeedConfigDoc)
    : {
        id: 'default',
        enabled: false,
        postMode: 'draft_review',
        frequency: 'daily',
        dailyPostCount: 1,
        postAsMainProfile: true,
        contentMix: { trends: 40, businessTips: 30, tactical: 30 },
        focusIndustries: ['E-commerce', 'SaaS & B2B', 'Local Service Businesses'],
        excludedDomains: [],
        lastRunAt: null,
      };

  const writeRunLog = async (entry: {
    status: 'success' | 'skipped' | 'error';
    contentType?: AiContentMixType;
    category?: FeedCategory;
    postId?: string;
    postTitle?: string;
    postStatus?: FeedPostStatus;
    sourcesCount?: number;
    message: string;
  }) => {
    const logId = makeId('ailog');
    const payload: Record<string, unknown> = {
      id: logId,
      runAt: serverTimestamp(),
      status: entry.status,
      message: clampStr(entry.message, 1000),
      model: MODEL_NAME,
      trigger: forceRun ? 'manual' : 'cron',
      durationMs: Math.max(0, Date.now() - startedAt),
    };
    if (entry.contentType) payload.contentType = entry.contentType;
    if (entry.category) payload.category = entry.category;
    if (entry.postId) payload.postId = entry.postId;
    if (entry.postTitle) payload.postTitle = clampStr(entry.postTitle, 200);
    if (entry.postStatus) payload.postStatus = entry.postStatus;
    if (typeof entry.sourcesCount === 'number') payload.sourcesCount = entry.sourcesCount;

    await setDoc(doc(db, 'crm_ai_run_logs', logId), payload);
  };

  if (!config.enabled && !forceRun) {
    await writeRunLog({
      status: 'skipped',
      message: 'Auto-posting is turned OFF in crm_ai_feed_config/default.',
    });
    console.log('AI Feed Worker skipped: auto-posting disabled.');
    process.exit(0);
  }

  const todayStr = new Date().toISOString().slice(0, 10);
  const { postsToGenerate, skipReason, alreadyToday } = computePostsToRun(
    config,
    todayStr,
    forceRun,
  );
  if (postsToGenerate <= 0) {
    await writeRunLog({
      status: 'skipped',
      message: skipReason || 'Skipped by daily post quota / schedule window.',
    });
    console.log(`AI Feed Worker skipped: ${skipReason}`);
    process.exit(0);
  }

  const useMainProfile = config.postAsMainProfile !== false;
  const resolvedAuthorUid =
    useMainProfile && config.mainProfileUid ? config.mainProfileUid : workerUid;
  const resolvedAuthorName = useMainProfile
    ? clampStr(
        config.mainProfileName ||
          workerProfile?.displayName ||
          workerEmail.split('@')[0] ||
          'IGDMA',
        140,
      )
    : 'IGDMA AI Research';
  const resolvedAuthorPhotoUrl = useMainProfile
    ? clampStr(config.mainProfilePhotoUrl || workerProfile?.photoURL || '', 32000) || undefined
    : undefined;

  const ai = new GoogleGenAI({
    apiKey: geminiApiKey,
    httpOptions: {
      headers: { 'User-Agent': 'aistudio-build' },
    },
  });

  const industriesText =
    Array.isArray(config.focusIndustries) && config.focusIndustries.length > 0
      ? config.focusIndustries.join(', ')
      : 'E-commerce, B2B SaaS, Local Services';

  const excludedText =
    Array.isArray(config.excludedDomains) && config.excludedDomains.length > 0
      ? `Avoid citing or relying on these excluded domains: ${config.excludedDomains.join(', ')}.`
      : '';

  const generatedTopicsToday: string[] = [];
  let createdCount = 0;

  for (let idx = 0; idx < postsToGenerate; idx++) {
    const contentType: AiContentMixType =
      overrideTypeRaw === 'Trend' ||
      overrideTypeRaw === 'Business Tip' ||
      overrideTypeRaw === 'Tactical'
        ? overrideTypeRaw
        : selectContentType(config.contentMix);

    try {
      const typeInstruction =
        contentType === 'Trend'
          ? 'Focus on a recent, high-signal 2025/2026 digital marketing, search, ad-platform, or AI shift verified via live search.'
          : contentType === 'Business Tip'
            ? 'Focus on an executive agency/business growth tip backed by fresh industry benchmarks, ROI studies, or buyer behavior shifts.'
            : 'Focus on a tactical, step-by-step execution playbook (SEO, Paid Ads, CRO, AI automation, or Social Media) backed by recent platform updates or data.';

      const avoidText =
        generatedTopicsToday.length > 0
          ? `Do NOT repeat or closely overlap these already-generated topics today: ${generatedTopicsToday.join(' | ')}.`
          : '';

      const prompt = [
        'You are the Senior Growth Strategist for IGDMA Digital Marketing Agency.',
        'Research the live web using Google Search and produce one original, high-value feed briefing for agency staff and growth clients.',
        `Post ${idx + 1} of ${postsToGenerate} in today's batch. Content focus type: ${contentType}.`,
        typeInstruction,
        `Target industries: ${industriesText}.`,
        excludedText,
        avoidText,
        '',
        'Return ONLY a single valid JSON object (no markdown commentary outside the JSON) with these exact keys:',
        '{',
        '  "title": "Crisp, specific headline under 110 characters",',
        '  "summary": "2-sentence executive summary under 280 characters explaining why this matters now",',
        '  "body": "Well-structured 2 to 4 short paragraphs with concrete metrics, platform nuances, or execution steps (no hallucinated stats)",',
        '  "category": "One exact value from: Trend | Business Tip | SEO | Paid Ads | AI & Automation | CRO | Social Media",',
        '  "actionableTakeaway": "1-2 concrete next steps a marketing team or client business can apply this week",',
        '  "tags": ["3 to 5 concise lowercase topic tags"]',
        '}',
      ]
        .filter(Boolean)
        .join('\n');

      const interaction = await ai.interactions.create({
        model: MODEL_NAME,
        input: prompt,
        tools: [{ type: 'google_search' }],
        store: false,
      });

      const outputText = interaction.output_text || '';
      const generated = extractJsonObject(outputText);
      generatedTopicsToday.push(generated.title);

      const sources: FeedSource[] = [];
      const seenUrls = new Set<string>();
      for (const step of interaction.steps ?? []) {
        if (step.type === 'model_output') {
          for (const block of step.content ?? []) {
            if (block.type === 'text') {
              for (const ann of block.annotations ?? []) {
                if (ann.type === 'url_citation' && ann.url) {
                  try {
                    const parsedUrl = new URL(ann.url);
                    if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') continue;
                    if (isDomainExcluded(parsedUrl.hostname, config.excludedDomains || [])) continue;
                    const cleanUrl = parsedUrl.toString().slice(0, 600);
                    if (seenUrls.has(cleanUrl)) continue;
                    seenUrls.add(cleanUrl);
                    sources.push({
                      title: clampStr(ann.title || parsedUrl.hostname.replace(/^www\./, ''), 140),
                      url: cleanUrl,
                    });
                  } catch {
                    // Ignore malformed URL citations
                  }
                }
              }
            }
          }
        }
      }

      const postId = makeId('ai');
      const postStatus: FeedPostStatus =
        config.postMode === 'auto_publish' ? 'Published' : 'Draft';
      const { groupId, groupLabel } = mapCategoryToGroup(generated.category);

      const postDoc: Record<string, unknown> = {
        id: postId,
        authorUid: resolvedAuthorUid,
        authorName: resolvedAuthorName,
        authorRole: 'Agency',
        groupId,
        groupLabel,
        title: generated.title,
        summary: generated.summary,
        body: generated.body,
        category: generated.category,
        contentType,
        actionableTakeaway: generated.actionableTakeaway,
        sources: sources.slice(0, 10),
        tags: generated.tags,
        status: postStatus,
        isAiGenerated: true,
        aiModel: MODEL_NAME,
        pinned: false,
        likesCount: 0,
        likedBy: [],
        reactionCount: 0,
        reactionBreakdown: {},
        commentCount: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (resolvedAuthorPhotoUrl) {
        postDoc.authorPhotoUrl = resolvedAuthorPhotoUrl;
      }

      await setDoc(doc(db, 'crm_feed_posts', postId), postDoc);
      createdCount += 1;

      let notifySummary = '';
      if (postStatus === 'Published') {
        const notifyStats = await notifyEveryonePublished(db, {
          postTitle: generated.title,
          summary: generated.summary,
          actionableTakeaway: generated.actionableTakeaway,
          category: generated.category,
          authorUid: resolvedAuthorUid,
          authorName: resolvedAuthorName,
        });
        notifySummary = ` Notified ${notifyStats.inAppCount} app/web & ${notifyStats.emailCount} email recipients.`;
      }

      await writeRunLog({
        status: 'success',
        contentType,
        category: generated.category,
        postId,
        postTitle: generated.title,
        postStatus,
        sourcesCount: Math.min(sources.length, 10),
        message: `(${idx + 1}/${postsToGenerate}) Generated "${generated.title}" (${postStatus}) as ${resolvedAuthorName} with ${Math.min(sources.length, 10)} sources.${notifySummary}`,
      });

      console.log(
        `AI Feed Worker (${idx + 1}/${postsToGenerate}) success: post=${postId} status=${postStatus} category=${generated.category} author="${resolvedAuthorName}"`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await writeRunLog({
        status: 'error',
        contentType,
        message: `(${idx + 1}/${postsToGenerate}) Worker post failed: ${msg}`,
      });
      console.error(`AI Feed Worker post ${idx + 1} failed:`, msg);
    }
  }

  const nextTodayCount = Math.min(50, alreadyToday + createdCount);
  if (configSnap.exists()) {
    await updateDoc(configRef, {
      lastRunAt: serverTimestamp(),
      lastRunDate: todayStr,
      postsCreatedToday: nextTodayCount,
      updatedAt: serverTimestamp(),
    });
  } else {
    await setDoc(configRef, {
      ...config,
      dailyPostCount: Math.max(1, Math.min(20, Math.round(Number(config.dailyPostCount) || 1))),
      postAsMainProfile: useMainProfile,
      lastRunAt: serverTimestamp(),
      lastRunDate: todayStr,
      postsCreatedToday: nextTodayCount,
      updatedAt: serverTimestamp(),
      updatedBy: workerEmail,
    });
  }

  if (createdCount === 0) {
    process.exit(1);
  }
  process.exit(0);
}

void main();
