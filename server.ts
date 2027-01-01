import 'dotenv/config';
import express from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import nodemailer from 'nodemailer';
import { GoogleGenAI } from '@google/genai';
import type { Request, Response, NextFunction } from 'express';
import { mountMysqlRoutes } from './server/mysqlRoutes.ts';
import { getDbProvider, readActiveSqlConfigStatus } from './server/mysqlDb.ts';

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

interface FirebaseAppletConfig {
  projectId: string;
  apiKey: string;
  firestoreDatabaseId?: string;
}

function loadFirebaseConfig(): FirebaseAppletConfig {
  const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (fs.existsSync(cfgPath)) {
    try {
      const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as Partial<FirebaseAppletConfig>;
      return {
        projectId: raw.projectId || process.env.VITE_FIREBASE_PROJECT_ID || '',
        apiKey: raw.apiKey || process.env.VITE_FIREBASE_API_KEY || '',
        firestoreDatabaseId:
          raw.firestoreDatabaseId || process.env.VITE_FIREBASE_DATABASE_ID || '(default)',
      };
    } catch {
      // Fallback to env vars below
    }
  }
  return {
    projectId: process.env.VITE_FIREBASE_PROJECT_ID || '',
    apiKey: process.env.VITE_FIREBASE_API_KEY || '',
    firestoreDatabaseId: process.env.VITE_FIREBASE_DATABASE_ID || '(default)',
  };
}

const FIREBASE_CFG = loadFirebaseConfig();
const BOOTSTRAP_ADMIN_EMAIL = (
  process.env.VITE_BOOTSTRAP_ADMIN_EMAIL || 'info.igdma@gmail.com'
)
  .trim()
  .toLowerCase();

interface SmtpSettings {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  fromName: string;
  fromEmail: string;
}

function readSmtpSettings(): { settings: SmtpSettings; missingFields: string[]; configured: boolean } {
  const host = (process.env.SMTP_HOST || '').trim();
  const portRaw = Number(process.env.SMTP_PORT || 465);
  const port = Number.isFinite(portRaw) && portRaw >= 1 && portRaw <= 65535 ? portRaw : 465;
  const secureEnv = (process.env.SMTP_SECURE || '').trim().toLowerCase();
  const rawSecure = secureEnv ? secureEnv === 'true' || secureEnv === '1' : port === 465;
  // Standard ports require exact TLS mode to avoid handshake errors
  const secure = port === 465 ? true : port === 587 ? false : rawSecure;
  const user = (process.env.SMTP_USER || '').trim();
  const rawPass = (process.env.SMTP_PASS || '').trim();
  // Gmail displays 16-char App Passwords with spaces (xxxx xxxx xxxx xxxx)
  const isGmailHost = host.toLowerCase().includes('gmail') || host.toLowerCase().includes('googlemail');
  const pass = isGmailHost ? rawPass.replace(/\s+/g, '') : rawPass;
  const fromName = sanitizeHeaderText(process.env.SMTP_FROM_NAME || 'IGDMA Workspace', 80);
  const fromEmail = (process.env.SMTP_FROM_EMAIL || user).trim();

  const missingFields: string[] = [];
  if (!host) missingFields.push('SMTP_HOST');
  if (!user) missingFields.push('SMTP_USER');
  if (!pass) missingFields.push('SMTP_PASS');
  if (!fromEmail || !isValidEmail(fromEmail)) missingFields.push('SMTP_FROM_EMAIL');

  return {
    settings: { host, port, secure, user, pass, fromName, fromEmail },
    missingFields,
    configured: missingFields.length === 0,
  };
}

function formatSmtpError(err: unknown, host: string): string {
  const raw = err instanceof Error ? err.message : 'SMTP delivery failed.';
  const lower = raw.toLowerCase();
  if (lower.includes('invalid login') || lower.includes('535') || lower.includes('eauth') || lower.includes('username and password not accepted')) {
    if (host.toLowerCase().includes('gmail')) {
      return 'Gmail rejected the login. Turn on 2-Step Verification and use a 16-character Google App Password (not your regular Gmail password) for SMTP_PASS.';
    }
    return 'SMTP login rejected. Double-check SMTP_USER and SMTP_PASS in Settings → Secrets.';
  }
  if (lower.includes('wrong version number') || lower.includes('eproto')) {
    return 'TLS mismatch. Use port 465 with SMTP_SECURE=true, or port 587 with SMTP_SECURE=false.';
  }
  if (lower.includes('etimedout') || lower.includes('econnrefused') || lower.includes('enotfound')) {
    return `Could not reach SMTP server ${host}. Check SMTP_HOST and SMTP_PORT in Settings → Secrets.`;
  }
  return raw.slice(0, 240);
}

function sanitizeHeaderText(value: unknown, maxLen: number): string {
  return String(value ?? '')
    .replace(/[\r\n\0\t]+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeEmailHtml(rawHtml: string): string {
  return rawHtml
    .slice(0, 65000)
    // Remove dangerous active-content elements and their contents
    .replace(/<(script|iframe|object|embed|applet|form|svg|math|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(script|iframe|object|embed|applet|form|input|textarea|select|button|base|link|meta)\b[^>]*\/?>/gi, '')
    // Strip inline event handler attributes (onload, onerror, onclick, etc.)
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    // Strip javascript:, vbscript:, and data:text/html URLs in href/src/action
    .replace(/\s+(href|src|action|background)\s*=\s*("|\')\s*(?:javascript:|vbscript:|data:\s*text\/html)[^"']*\2/gi, '')
    .replace(/\s+(href|src|action|background)\s*=\s*(?:javascript:|vbscript:|data:\s*text\/html)[^\s>]+/gi, '')
    // Block CSS expression() / javascript: in inline styles
    .replace(/expression\s*\([^)]*\)/gi, '')
    .replace(/url\s*\(\s*(['"]?)\s*javascript:[^)]*\)/gi, '');
}

function stripHtmlToText(html: string): string {
  return html
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<head\b[^>]*>[\s\S]*?<\/head>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|h1|h2|h3|h4|li)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 10000);
}

const EMAIL_REGEX = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

function isValidEmail(email: string): boolean {
  const clean = email.trim();
  return clean.length >= 5 && clean.length <= 200 && EMAIL_REGEX.test(clean);
}

function buildHtmlEmail(subject: string, textBody: string, fromName: string): string {
  const paragraphs = textBody
    .split(/\n{2,}/)
    .map((block) => `<p style="margin:0 0 14px;line-height:1.6;color:#334155;">${escapeHtml(block).replace(/\n/g, '<br/>')}</p>`)
    .join('');

  return `<!doctype html>
<html>
  <body style="margin:0;padding:24px;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
    <div style="max-width:580px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
      <div style="padding:18px 24px;border-bottom:1px solid #e2e8f0;background:#0f172a;color:#ffffff;">
        <div style="font-size:14px;font-weight:700;letter-spacing:0.01em;">${escapeHtml(fromName)}</div>
      </div>
      <div style="padding:24px;">
        <h2 style="margin:0 0 16px;font-size:18px;color:#0f172a;">${escapeHtml(subject)}</h2>
        ${paragraphs}
      </div>
      <div style="padding:14px 24px;border-top:1px solid #e2e8f0;background:#f8fafc;font-size:12px;color:#64748b;">
        Sent via ${escapeHtml(fromName)}
      </div>
    </div>
  </body>
</html>`;
}

function createTransporter(settings: SmtpSettings) {
  return nodemailer.createTransport({
    host: settings.host,
    port: settings.port,
    secure: settings.secure,
    auth: {
      user: settings.user,
      pass: settings.pass,
    },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
  });
}

// Simple per-user in-memory rate limiter (20 emails per 10 minutes)
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

function checkRateLimit(uid: string): boolean {
  const now = Date.now();
  const windowMs = 10 * 60 * 1000;
  const maxRequests = 20;
  const current = rateBuckets.get(uid);
  if (!current || current.resetAt <= now) {
    rateBuckets.set(uid, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (current.count >= maxRequests) return false;
  current.count += 1;
  return true;
}

interface VerifiedCaller {
  uid: string;
  email: string;
  role: string;
  isOwnerOrAdmin: boolean;
  isStaff: boolean;
  active: boolean;
  aiAssistantEnabled: boolean;
}

async function verifyCaller(req: Request): Promise<{ caller?: VerifiedCaller; status: number; message: string }> {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) {
    return { status: 401, message: 'Sign in required.' };
  }
  const idToken = header.slice('Bearer '.length).trim();
  if (!idToken || idToken.length > 4096) {
    return { status: 401, message: 'Invalid authorization token.' };
  }
  if (!FIREBASE_CFG.apiKey || !FIREBASE_CFG.projectId) {
    return { status: 500, message: 'Firebase configuration missing on server.' };
  }

  try {
    const lookupRes = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(FIREBASE_CFG.apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      },
    );
    if (!lookupRes.ok) {
      return { status: 401, message: 'Session token could not be verified.' };
    }
    const lookupData = (await lookupRes.json()) as {
      users?: { localId?: string; email?: string; emailVerified?: boolean }[];
    };
    const account = lookupData.users?.[0];
    if (!account?.localId || !account.email || account.emailVerified !== true) {
      return { status: 403, message: 'A verified email account is required.' };
    }

    const uid = account.localId;
    const email = account.email.trim().toLowerCase();
    let role = email === BOOTSTRAP_ADMIN_EMAIL ? 'Owner' : 'Client';
    let active = true;
    let aiAssistantEnabled = email === BOOTSTRAP_ADMIN_EMAIL;

    const dbId = FIREBASE_CFG.firestoreDatabaseId || '(default)';
    const docUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      FIREBASE_CFG.projectId,
    )}/databases/${encodeURIComponent(dbId)}/documents/crm_users/${encodeURIComponent(uid)}`;
    const roleRes = await fetch(docUrl, {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (roleRes.ok) {
      const docJson = (await roleRes.json()) as {
        fields?: {
          role?: { stringValue?: string };
          active?: { booleanValue?: boolean };
          aiAssistantEnabled?: { booleanValue?: boolean };
        };
      };
      const fetchedRole = docJson.fields?.role?.stringValue;
      if (fetchedRole) role = fetchedRole;
      if (docJson.fields?.active?.booleanValue === false) active = false;
      if (docJson.fields?.aiAssistantEnabled?.booleanValue === true) aiAssistantEnabled = true;
    }

    const isOwnerOrAdmin = role === 'Owner' || role === 'Admin';
    const isStaff = role !== 'Client';
    if (isOwnerOrAdmin) aiAssistantEnabled = true;

    return {
      caller: { uid, email, role, isOwnerOrAdmin, isStaff, active, aiAssistantEnabled },
      status: 200,
      message: 'OK',
    };
  } catch {
    return { status: 500, message: 'Authentication verification failed.' };
  }
}

async function requireAdmin(req: Request, res: Response, next: NextFunction) {
  const result = await verifyCaller(req);
  if (!result.caller) {
    res.status(result.status).json({ ok: false, error: result.message });
    return;
  }
  if (!result.caller.isOwnerOrAdmin) {
    res.status(403).json({ ok: false, error: 'Only Owner and Admin roles can perform this action.' });
    return;
  }
  res.locals.caller = result.caller;
  next();
}

async function requireStaff(req: Request, res: Response, next: NextFunction) {
  const result = await verifyCaller(req);
  if (!result.caller) {
    res.status(result.status).json({ ok: false, error: result.message });
    return;
  }
  if (!result.caller.isStaff) {
    res.status(403).json({ ok: false, error: 'Only staff accounts can perform this action.' });
    return;
  }
  res.locals.caller = result.caller;
  next();
}

async function requireVerifiedApprovedClient(req: Request, res: Response, next: NextFunction) {
  const result = await verifyCaller(req);
  if (!result.caller) {
    res.status(result.status).json({ ok: false, error: result.message });
    return;
  }
  if (result.caller.active === false) {
    res.status(403).json({ ok: false, error: 'Your account is currently inactive.' });
    return;
  }
  if (!result.caller.isStaff && !result.caller.aiAssistantEnabled) {
    res.status(403).json({
      ok: false,
      error: 'AI Assistant access is not enabled for your verified client account. Ask your agency admin to grant access from the Admin Dashboard.',
    });
    return;
  }
  res.locals.caller = result.caller;
  next();
}

async function bootstrap() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Baseline production security headers
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // Strict CORS allowlist so main site (igdma.com) can safely read public data from crm.igdma.com
  const defaultOrigins = [
    'https://crm.igdma.com',
    'https://igdma.com',
    'https://www.igdma.com',
  ];
  const envOrigins = (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  const appUrlOrigin = (process.env.PUBLIC_APP_URL || process.env.APP_URL || '').trim().replace(/\/+$/, '');
  const allowedOriginSet = new Set<string>([
    ...defaultOrigins,
    ...envOrigins,
    ...(appUrlOrigin.startsWith('http') ? [appUrlOrigin] : []),
  ]);

  app.use('/api', (req, res, next) => {
    const origin = String(req.headers.origin || '').trim().replace(/\/+$/, '');
    if (origin && allowedOriginSet.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  const defaultJsonParser = express.json({ limit: '256kb' });
  app.use((req, res, next) => {
    if (req.path === '/api/admin/media/upload') {
      next();
      return;
    }
    defaultJsonParser(req, res, next);
  });

  // Health check (non-sensitive: reports active DB provider and configuration flag only)
  app.get('/api/health', (_req, res) => {
    const provider = getDbProvider();
    const sqlStatus = readActiveSqlConfigStatus();
    res.json({
      ok: true,
      mode: IS_PROD ? 'production' : 'development',
      provider,
      databaseConfigured: provider === 'firebase' ? true : sqlStatus.configured,
    });
  });

  // Multi-Database Layer (cPanel PostgreSQL primary when DB_PROVIDER=postgres, MySQL or Firebase supported)
  mountMysqlRoutes(app, { requireAdmin });

  // Safe SMTP configuration status (never returns passwords or credentials)
  app.get('/api/smtp/status', requireAdmin, (_req, res) => {
    const { settings, missingFields, configured } = readSmtpSettings();
    res.json({
      ok: true,
      configured,
      missingFields,
      host: settings.host || '',
      port: settings.port,
      secure: settings.secure,
      fromName: settings.fromName,
      fromEmail: configured ? settings.fromEmail : '',
    });
  });

  // Live SMTP handshake & login verification
  app.post('/api/smtp/verify', requireAdmin, async (_req, res) => {
    const { settings, missingFields, configured } = readSmtpSettings();
    if (!configured) {
      res.status(400).json({
        ok: false,
        error: `Missing SMTP secrets: ${missingFields.join(', ')}. Add them in Settings → Secrets.`,
      });
      return;
    }

    try {
      const transporter = createTransporter(settings);
      await transporter.verify();
      res.json({
        ok: true,
        message: `Connected to ${settings.host}:${settings.port} (${settings.secure ? 'SSL/TLS' : 'STARTTLS'}).`,
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: formatSmtpError(err, settings.host),
      });
    }
  });

  // Send a test email (Owner/Admin only)
  app.post('/api/smtp/test', requireAdmin, async (req, res) => {
    const caller = res.locals.caller as VerifiedCaller;
    if (!checkRateLimit(caller.uid)) {
      res.status(429).json({ ok: false, error: 'Too many emails sent recently. Try again shortly.' });
      return;
    }

    const { settings, missingFields, configured } = readSmtpSettings();
    if (!configured) {
      res.status(400).json({
        ok: false,
        error: `Missing SMTP secrets: ${missingFields.join(', ')}. Add them in Settings → Secrets.`,
      });
      return;
    }

    const body = (req.body ?? {}) as {
      to?: unknown;
      subject?: unknown;
      message?: unknown;
      html?: unknown;
    };
    const to = sanitizeHeaderText(body.to || caller.email, 200);
    if (!isValidEmail(to)) {
      res.status(400).json({ ok: false, error: 'Please provide a valid recipient email address.' });
      return;
    }

    const subject = sanitizeHeaderText(
      body.subject || `SMTP Test from ${settings.fromName}`,
      140,
    );
    const customHtml =
      typeof body.html === 'string' && body.html.trim()
        ? sanitizeEmailHtml(body.html.trim())
        : '';
    const fallbackText = customHtml
      ? stripHtmlToText(customHtml)
      : `Your SMTP email connection is working properly.\n\nSent from: ${settings.fromName} <${settings.fromEmail}>\nServer: ${settings.host}:${settings.port}\nTriggered by: ${caller.email}`;
    const text = String(body.message || fallbackText).trim().slice(0, 10000);
    const html = customHtml || buildHtmlEmail(subject, text, settings.fromName);

    try {
      const transporter = createTransporter(settings);
      const info = await transporter.sendMail({
        from: `"${settings.fromName.replace(/"/g, '')}" <${settings.fromEmail}>`,
        to,
        replyTo: settings.fromEmail,
        subject,
        text,
        html,
      });
      res.json({
        ok: true,
        messageId: info.messageId,
        accepted: info.accepted,
      });
    } catch (err) {
      res.status(502).json({ ok: false, error: formatSmtpError(err, settings.host) });
    }
  });

  // Send agency email (staff roles only)
  app.post('/api/smtp/send', requireStaff, async (req, res) => {
    const caller = res.locals.caller as VerifiedCaller;
    if (!checkRateLimit(caller.uid)) {
      res.status(429).json({ ok: false, error: 'Email rate limit reached. Please wait a few minutes.' });
      return;
    }

    const { settings, missingFields, configured } = readSmtpSettings();
    if (!configured) {
      res.status(400).json({
        ok: false,
        error: `SMTP is not configured yet. Ask an Owner/Admin to add: ${missingFields.join(', ')}.`,
      });
      return;
    }

    const body = (req.body ?? {}) as {
      to?: unknown;
      subject?: unknown;
      message?: unknown;
      html?: unknown;
      replyTo?: unknown;
    };
    const to = sanitizeHeaderText(body.to, 200);
    if (!isValidEmail(to)) {
      res.status(400).json({ ok: false, error: 'Enter a valid recipient email address.' });
      return;
    }

    const subject = sanitizeHeaderText(body.subject, 160);
    if (!subject) {
      res.status(400).json({ ok: false, error: 'Email subject is required.' });
      return;
    }

    const customHtml =
      typeof body.html === 'string' && body.html.trim()
        ? sanitizeEmailHtml(body.html.trim())
        : '';
    const rawText = String(body.message ?? '').trim().slice(0, 10000);
    const text = rawText || (customHtml ? stripHtmlToText(customHtml) : '');
    if (!text && !customHtml) {
      res.status(400).json({ ok: false, error: 'Email message body or HTML template is required.' });
      return;
    }

    const html = customHtml || buildHtmlEmail(subject, text, settings.fromName);
    const requestedReplyTo = sanitizeHeaderText(body.replyTo || caller.email, 200);
    const replyTo = isValidEmail(requestedReplyTo) ? requestedReplyTo : settings.fromEmail;

    try {
      const transporter = createTransporter(settings);
      const info = await transporter.sendMail({
        from: `"${settings.fromName.replace(/"/g, '')}" <${settings.fromEmail}>`,
        to,
        replyTo,
        subject,
        text,
        html,
      });
      res.json({
        ok: true,
        messageId: info.messageId,
      });
    } catch (err) {
      res.status(502).json({ ok: false, error: formatSmtpError(err, settings.host) });
    }
  });

  // Marketplace-style automatic activity notifications via Company Gmail
  // Strict anti-relay rules: Clients can ONLY trigger notifications to the company inbox.
  const notifRateBuckets = new Map<string, { count: number; resetAt: number }>();
  const ALLOWED_EVENT_LABELS: Record<string, { badge: string; accent: string }> = {
    chat_message: { badge: 'New Message', accent: '#2563eb' },
    task_created: { badge: 'New Task', accent: '#4f46e5' },
    task_approval: { badge: 'Deliverable Review', accent: '#059669' },
    project_created: { badge: 'New Project', accent: '#0d9488' },
    order_placed: { badge: 'New Order', accent: '#2563eb' },
    order_updated: { badge: 'Order Update', accent: '#0d9488' },
    approval_update: { badge: 'Approval Queue', accent: '#d97706' },
    user_invited: { badge: 'Team & Onboarding', accent: '#4f46e5' },
    invoice_sent: { badge: 'Invoice', accent: '#b45309' },
    payment_recorded: { badge: 'Payment', accent: '#059669' },
    file_shared: { badge: 'Shared Asset', accent: '#334155' },
    feed_published: { badge: 'New Feed Post', accent: '#2563eb' },
    admin_broadcast: { badge: 'Announcement', accent: '#2563eb' },
  };

  const ALLOWED_CTA_TABS = new Set([
    'feed',
    'dashboard',
    'ichat',
    'notifications',
    'leads',
    'audits',
    'proposals',
    'deals',
    'services',
    'orders',
    'clients',
    'projects',
    'tasks',
    'reports',
    'workdiary',
    'files',
    'finance',
    'approvals',
    'team',
    'admin',
    'settings',
  ]);

  const DEFAULT_WORKSPACE_URL = 'https://crm.igdma.com';

  function resolveWorkspaceOrigin(): string {
    const candidate = sanitizeHeaderText(
      process.env.PUBLIC_APP_URL || DEFAULT_WORKSPACE_URL,
      300,
    );
    try {
      const parsed = new URL(candidate);
      if (parsed.protocol === 'https:') {
        return parsed.origin;
      }
    } catch {
      // Fall back to canonical production login URL
    }
    return DEFAULT_WORKSPACE_URL;
  }

  function buildWorkspaceCtaUrl(rawTab: unknown): string {
    const origin = resolveWorkspaceOrigin();
    const linkTab = sanitizeHeaderText(rawTab || 'dashboard', 30);
    const tabSlug = ALLOWED_CTA_TABS.has(linkTab) ? linkTab : 'dashboard';
    if (tabSlug === 'dashboard') {
      return `${origin}/`;
    }
    return `${origin}/${tabSlug}`;
  }

  function formatSummaryHtml(summary: string): string {
    const blocks = String(summary || '')
      .replace(/\r\n/g, '\n')
      .split(/\n{2,}/)
      .map((b) => b.trim())
      .filter(Boolean);
    if (blocks.length === 0) return '';
    return blocks
      .map((block, idx) => {
        const mb = idx === blocks.length - 1 ? '0' : '12px';
        const lines = block
          .split('\n')
          .map((line) => escapeHtml(line))
          .join('<br/>');
        return `<p style="margin:0 0 ${mb};">${lines}</p>`;
      })
      .join('');
  }

  function checkNotifRateLimit(uid: string): boolean {
    const now = Date.now();
    const windowMs = 10 * 60 * 1000;
    const current = notifRateBuckets.get(uid);
    if (!current || current.resetAt <= now) {
      notifRateBuckets.set(uid, { count: 1, resetAt: now + windowMs });
      return true;
    }
    if (current.count >= 40) return false;
    current.count += 1;
    return true;
  }

  function buildNotificationEmailHtml(opts: {
    agencyName: string;
    badge: string;
    accentHex: string;
    title: string;
    summary: string;
    actorName: string;
    details: { label: string; value: string }[];
    ctaUrl?: string;
    ctaLabel?: string;
    showDirectLoginUrl?: boolean;
    footerNote?: string;
  }): string {
    const detailRows = opts.details
      .filter((d) => d.value.trim())
      .map(
        (d, i) => `
          <tr style="background:${i % 2 === 0 ? '#f8fafc' : '#ffffff'};">
            <td style="padding:10px 14px;font-size:12px;color:#64748b;border-bottom:1px solid #e2e8f0;">${escapeHtml(d.label)}</td>
            <td style="padding:10px 14px;font-size:13px;font-weight:600;color:#0f172a;text-align:right;border-bottom:1px solid #e2e8f0;">${escapeHtml(d.value)}</td>
          </tr>`,
      )
      .join('');

    const ctaText = opts.ctaLabel || 'Open Workspace';
    const loginUrlNote =
      opts.showDirectLoginUrl && opts.ctaUrl
        ? `<p style="margin:12px 0 0;font-size:12px;line-height:1.5;color:#64748b;">Direct login link: <a href="${escapeHtml(opts.ctaUrl)}" target="_blank" rel="noopener noreferrer" style="color:${opts.accentHex};text-decoration:underline;word-break:break-all;">${escapeHtml(opts.ctaUrl)}</a></p>`
        : '';

    const ctaHtml = opts.ctaUrl
      ? `<tr>
          <td style="padding:6px 28px 26px;">
            <a href="${escapeHtml(opts.ctaUrl)}" target="_blank" rel="noopener noreferrer"
               style="display:inline-block;padding:12px 24px;background:${opts.accentHex};color:#ffffff;text-decoration:none;font-size:13px;font-weight:600;border-radius:8px;">
              ${escapeHtml(ctaText)}
            </a>
            ${loginUrlNote}
          </td>
        </tr>`
      : '';

    const footerLine =
      opts.footerNote ||
      `Activity notification triggered by ${opts.actorName} · ${opts.agencyName}`;

    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtml(opts.title)}</title>
</head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f1f5f9;padding:28px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:580px;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
          <tr>
            <td style="padding:18px 28px;background:#0f172a;color:#ffffff;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                <tr>
                  <td style="font-size:14px;font-weight:700;color:#ffffff;">${escapeHtml(opts.agencyName)}</td>
                  <td align="right" style="font-size:11px;font-weight:600;letter-spacing:0.05em;text-transform:uppercase;color:#93c5fd;">${escapeHtml(opts.badge)}</td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:26px 28px 10px;">
              <h1 style="margin:0;font-size:20px;line-height:1.3;font-weight:700;color:#0f172a;">${escapeHtml(opts.title)}</h1>
            </td>
          </tr>
          <tr>
            <td style="padding:4px 28px 18px;font-size:14px;line-height:1.65;color:#334155;">
              ${formatSummaryHtml(opts.summary)}
              ${detailRows ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:18px 0 0;border:1px solid #e2e8f0;border-radius:8px;overflow:hidden;">${detailRows}</table>` : ''}
            </td>
          </tr>
          ${ctaHtml}
          <tr>
            <td style="padding:14px 28px;background:#f8fafc;border-top:1px solid #e2e8f0;font-size:11px;line-height:1.5;color:#64748b;">
              ${escapeHtml(footerLine)}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
  }

  app.post('/api/notifications/email', async (req, res) => {
    const authResult = await verifyCaller(req);
    if (!authResult.caller) {
      res.status(authResult.status).json({ ok: false, error: authResult.message });
      return;
    }
    const caller = authResult.caller;
    if (!checkNotifRateLimit(caller.uid)) {
      res.status(429).json({ ok: false, error: 'Notification rate limit reached.' });
      return;
    }

    const { settings, configured } = readSmtpSettings();
    if (!configured) {
      res.json({ ok: true, skipped: true, reason: 'SMTP not configured.' });
      return;
    }

    const body = (req.body ?? {}) as {
      eventType?: unknown;
      priority?: unknown;
      title?: unknown;
      summary?: unknown;
      actorName?: unknown;
      clientName?: unknown;
      projectName?: unknown;
      amountLabel?: unknown;
      dueDate?: unknown;
      linkTab?: unknown;
      recipientEmails?: unknown;
      notifyCompany?: unknown;
    };

    const eventKey = sanitizeHeaderText(body.eventType || 'task_created', 40);
    const meta = ALLOWED_EVENT_LABELS[eventKey] || { badge: 'Activity Alert', accent: '#2563eb' };
    const priority = sanitizeHeaderText(body.priority || 'normal', 20);
    const badgeText = priority === 'urgent' ? `URGENT · ${meta.badge}` : meta.badge;
    const accentHex = priority === 'urgent' ? '#dc2626' : meta.accent;

    const title = sanitizeHeaderText(body.title, 140);
    const summary = String(body.summary ?? '').trim().slice(0, 1400);
    if (!title || !summary) {
      res.status(400).json({ ok: false, error: 'Notification title and summary are required.' });
      return;
    }

    const actorName = sanitizeHeaderText(body.actorName || caller.email, 100);
    const safeTargets = new Set<string>();

    // Strict anti-relay rule: Clients only ever email the company inbox
    if (!caller.isStaff) {
      safeTargets.add(settings.fromEmail.toLowerCase());
      if (isValidEmail(BOOTSTRAP_ADMIN_EMAIL)) safeTargets.add(BOOTSTRAP_ADMIN_EMAIL);
    } else {
      if (body.notifyCompany !== false) {
        safeTargets.add(settings.fromEmail.toLowerCase());
      }
      if (Array.isArray(body.recipientEmails)) {
        for (const raw of body.recipientEmails.slice(0, 8)) {
          const email = sanitizeHeaderText(raw, 200).toLowerCase();
          if (isValidEmail(email)) safeTargets.add(email);
        }
      }
    }

    // Avoid emailing the person who performed the action when other recipients exist
    if (safeTargets.size > 1) safeTargets.delete(caller.email.toLowerCase());

    const recipients = Array.from(safeTargets).slice(0, 8);
    if (recipients.length === 0) {
      res.json({ ok: true, skipped: true, reason: 'No target recipients.' });
      return;
    }

    const ctaUrl = buildWorkspaceCtaUrl(body.linkTab);
    const loginUrl = buildWorkspaceCtaUrl('dashboard');

    const details = [
      { label: 'Triggered By', value: actorName },
      { label: 'Client Account', value: sanitizeHeaderText(body.clientName || '', 120) },
      { label: 'Project / Service', value: sanitizeHeaderText(body.projectName || '', 140) },
      { label: 'Amount', value: sanitizeHeaderText(body.amountLabel || '', 60) },
      { label: 'Target Date', value: sanitizeHeaderText(body.dueDate || '', 40) },
    ];

    const subject = sanitizeHeaderText(`[${badgeText}] ${title}`, 160);
    const html = buildNotificationEmailHtml({
      agencyName: settings.fromName,
      badge: badgeText,
      accentHex,
      title,
      summary,
      actorName,
      details,
      ctaUrl,
      ctaLabel: 'Open in Workspace →',
      footerNote: `Automated activity notification · ${settings.fromName} (${loginUrl})`,
    });
    const detailLines = details
      .filter((d) => d.value.trim())
      .map((d) => `${d.label}: ${d.value}`)
      .join('\n');
    const text = `${badgeText}: ${title}\n\n${summary}\n\n${detailLines}\n\nOpen workspace: ${ctaUrl}\nLogin portal: ${loginUrl}`;

    try {
      const transporter = createTransporter(settings);
      const info = await transporter.sendMail({
        from: `"${settings.fromName.replace(/"/g, '')}" <${settings.fromEmail}>`,
        to: recipients.join(', '),
        replyTo: settings.fromEmail,
        subject,
        text,
        html,
      });
      res.json({ ok: true, messageId: info.messageId, count: recipients.length });
    } catch (err) {
      res.status(502).json({ ok: false, error: formatSmtpError(err, settings.host) });
    }
  });

  // Branded Welcome & Login email when Owner/Admin adds or invites a user by email
  app.post('/api/notifications/invite', requireAdmin, async (req, res) => {
    const caller = res.locals.caller as VerifiedCaller;
    if (!checkRateLimit(caller.uid)) {
      res.status(429).json({ ok: false, error: 'Too many invitations sent recently. Try again shortly.' });
      return;
    }

    const { settings, configured } = readSmtpSettings();
    if (!configured) {
      res.json({ ok: true, skipped: true, reason: 'SMTP not configured.' });
      return;
    }

    const body = (req.body ?? {}) as {
      email?: unknown;
      role?: unknown;
      clientNames?: unknown;
      inviterName?: unknown;
      personalNote?: unknown;
      recipientName?: unknown;
    };
    const email = sanitizeHeaderText(body.email, 200).toLowerCase();
    if (!isValidEmail(email)) {
      res.status(400).json({ ok: false, error: 'Please provide a valid email address.' });
      return;
    }

    const validRoles = new Set(['Owner', 'Admin', 'Manager', 'Sales', 'Team Member', 'Finance', 'Client']);
    const roleRaw = sanitizeHeaderText(body.role || 'Client', 40);
    const role = validRoles.has(roleRaw) ? roleRaw : 'Client';
    const inviterName = sanitizeHeaderText(body.inviterName || caller.email, 100);
    const recipientName = sanitizeHeaderText(body.recipientName || '', 100);
    const personalNote = String(body.personalNote ?? '').trim().slice(0, 600);
    const clientList = Array.isArray(body.clientNames)
      ? body.clientNames
          .slice(0, 8)
          .map((c) => sanitizeHeaderText(c, 80))
          .filter(Boolean)
      : [];

    const loginUrl = buildWorkspaceCtaUrl('dashboard');
    const greeting = recipientName ? `Hello ${recipientName},` : 'Hello,';
    const roleSummary =
      role === 'Client'
        ? 'You now have access to your Client Workspace to place service orders, create projects, review deliverables, message our team in iChat, and track invoices.'
        : `You have been provisioned with the ${role} role inside ${settings.fromName}, giving you access to manage assigned projects, tasks, client updates, and team collaboration.`;

    const summaryParts = [
      `${greeting}\nWelcome to ${settings.fromName}! ${inviterName} has added your account (${email}) with the ${role} role.`,
      roleSummary,
      personalNote ? `Personal note from ${inviterName}: "${personalNote}"` : '',
      `How to sign in:\n1. Open the login portal: ${loginUrl}\n2. Sign in with Google or create your password account using this exact email address (${email}).\n3. Your ${role} permissions and workspace access unlock automatically upon verification.`,
    ].filter(Boolean);

    const summary = summaryParts.join('\n\n');
    const details = [
      { label: 'Login URL', value: loginUrl },
      { label: 'Account Email', value: email },
      { label: 'Assigned Role', value: role },
      {
        label: 'Workspace Access',
        value:
          clientList.length > 0
            ? clientList.join(', ')
            : role === 'Client'
            ? 'Client Portal Ready'
            : 'Agency Workspace',
      },
      { label: 'Added By', value: inviterName },
    ];

    const title = `Welcome to ${settings.fromName}`;
    const subject = sanitizeHeaderText(
      `Welcome to ${settings.fromName} — Sign In to Your ${role} Account`,
      160,
    );
    const html = buildNotificationEmailHtml({
      agencyName: settings.fromName,
      badge: 'Welcome & Login',
      accentHex: '#2563eb',
      title,
      summary,
      actorName: inviterName,
      details,
      ctaUrl: loginUrl,
      ctaLabel: 'Sign In to Workspace →',
      showDirectLoginUrl: true,
      footerNote: `Invited by ${inviterName} · ${settings.fromName} · Reply directly to this email if you need onboarding assistance.`,
    });
    const text = `${title}\n\n${summary}\n\nLogin URL: ${loginUrl}\nEmail: ${email}\nRole: ${role}${
      clientList.length > 0 ? `\nWorkspace Access: ${clientList.join(', ')}` : ''
    }`;

    try {
      const transporter = createTransporter(settings);
      const info = await transporter.sendMail({
        from: `"${settings.fromName.replace(/"/g, '')}" <${settings.fromEmail}>`,
        to: email,
        replyTo: caller.email,
        subject,
        text,
        html,
      });
      res.json({ ok: true, messageId: info.messageId, count: 1, loginUrl });
    } catch (err) {
      res.status(502).json({ ok: false, error: formatSmtpError(err, settings.host) });
    }
  });

  // Role-targeted Admin Broadcast via SMTP (BCC batching for privacy)
  app.post('/api/notifications/broadcast', requireAdmin, async (req, res) => {
    const caller = res.locals.caller as VerifiedCaller;
    if (!checkRateLimit(caller.uid)) {
      res.status(429).json({ ok: false, error: 'Email rate limit reached. Try again shortly.' });
      return;
    }

    const { settings, configured } = readSmtpSettings();
    if (!configured) {
      res.json({ ok: true, skipped: true, reason: 'SMTP not configured.' });
      return;
    }

    const body = (req.body ?? {}) as {
      title?: unknown;
      message?: unknown;
      tone?: unknown;
      targetRoles?: unknown;
      recipientEmails?: unknown;
      linkTab?: unknown;
      senderName?: unknown;
    };

    const title = sanitizeHeaderText(body.title, 150);
    const message = String(body.message ?? '').trim().slice(0, 2000);
    if (!title || !message) {
      res.status(400).json({ ok: false, error: 'Broadcast title and message are required.' });
      return;
    }

    const toneMap: Record<string, { badge: string; accent: string }> = {
      update: { badge: 'Workspace Update', accent: '#2563eb' },
      important: { badge: 'Important Notice', accent: '#d97706' },
      urgent: { badge: 'Urgent Action', accent: '#dc2626' },
      celebration: { badge: 'Milestone', accent: '#059669' },
    };
    const toneKey = sanitizeHeaderText(body.tone || 'update', 24);
    const toneMeta = toneMap[toneKey] || toneMap.update;

    const targetRoles = Array.isArray(body.targetRoles)
      ? body.targetRoles.slice(0, 10).map((r) => sanitizeHeaderText(r, 40)).filter(Boolean)
      : [];

    const emailSet = new Set<string>();
    if (Array.isArray(body.recipientEmails)) {
      for (const raw of body.recipientEmails.slice(0, 100)) {
        const cleaned = sanitizeHeaderText(raw, 200).toLowerCase();
        if (isValidEmail(cleaned)) emailSet.add(cleaned);
      }
    }

    const allRecipients = Array.from(emailSet);
    if (allRecipients.length === 0) {
      res.json({ ok: true, skipped: true, reason: 'No valid email recipients matched.' });
      return;
    }

    const senderName = sanitizeHeaderText(body.senderName || caller.email, 100);
    const ctaUrl = buildWorkspaceCtaUrl(body.linkTab || 'notifications');
    const loginUrl = buildWorkspaceCtaUrl('dashboard');
    const details = [
      { label: 'Sent By', value: senderName },
      { label: 'Audience', value: targetRoles.length > 0 ? targetRoles.join(', ') : 'Selected Members' },
    ];

    const subject = sanitizeHeaderText(`[${toneMeta.badge}] ${title}`, 160);
    const html = buildNotificationEmailHtml({
      agencyName: settings.fromName,
      badge: toneMeta.badge,
      accentHex: toneMeta.accent,
      title,
      summary: message,
      actorName: senderName,
      details,
      ctaUrl,
      ctaLabel: 'View in Workspace →',
      footerNote: `Announcement from ${senderName} · ${settings.fromName} (${loginUrl})`,
    });
    const text = `${toneMeta.badge}: ${title}\n\n${message}\n\nSent by: ${senderName}\nOpen workspace: ${ctaUrl}\nLogin portal: ${loginUrl}`;

    try {
      const transporter = createTransporter(settings);
      const chunkSize = 45;
      let sentCount = 0;
      for (let i = 0; i < allRecipients.length; i += chunkSize) {
        const chunk = allRecipients.slice(i, i + chunkSize);
        await transporter.sendMail({
          from: `"${settings.fromName.replace(/"/g, '')}" <${settings.fromEmail}>`,
          to: chunk.length === 1 ? chunk[0] : settings.fromEmail,
          bcc: chunk.length > 1 ? chunk.join(', ') : undefined,
          replyTo: caller.email,
          subject,
          text,
          html,
        });
        sentCount += chunk.length;
      }
      res.json({ ok: true, count: sentCount });
    } catch (err) {
      res.status(502).json({ ok: false, error: formatSmtpError(err, settings.host) });
    }
  });

  // Rate-limited public email confirmation when a visitor requests a free Website Audit
  const publicAuditRateBuckets = new Map<string, { count: number; resetAt: number }>();
  function checkPublicAuditRateLimit(ip: string): boolean {
    const now = Date.now();
    const windowMs = 15 * 60 * 1000;
    const key = ip || 'unknown';
    const current = publicAuditRateBuckets.get(key);
    if (!current || current.resetAt <= now) {
      publicAuditRateBuckets.set(key, { count: 1, resetAt: now + windowMs });
      return true;
    }
    if (current.count >= 5) return false;
    current.count += 1;
    return true;
  }

  // ── Rate-Limited 6-Digit Email OTP Challenge Store (Signup & Email OTP Login) ──
  const OTP_HMAC_SECRET = process.env.OTP_HMAC_SECRET || crypto.randomBytes(32).toString('hex');
  interface OtpChallengeRecord {
    email: string;
    purpose: 'signup' | 'login';
    salt: string;
    hashHex: string;
    expiresAt: number;
    attempts: number;
  }
  const otpChallenges = new Map<string, OtpChallengeRecord>();
  const otpSendBuckets = new Map<string, { count: number; resetAt: number }>();

  function checkOtpRateLimit(bucketKey: string, maxRequests: number): boolean {
    const now = Date.now();
    const windowMs = 10 * 60 * 1000;
    const current = otpSendBuckets.get(bucketKey);
    if (!current || current.resetAt <= now) {
      otpSendBuckets.set(bucketKey, { count: 1, resetAt: now + windowMs });
      return true;
    }
    if (current.count >= maxRequests) return false;
    current.count += 1;
    return true;
  }

  function hashOtpCode(salt: string, purpose: 'signup' | 'login', email: string, code: string): string {
    return crypto
      .createHmac('sha256', OTP_HMAC_SECRET)
      .update(`${salt}:${purpose}:${email}:${code}`)
      .digest('hex');
  }

  app.post('/api/auth/otp/send', async (req, res) => {
    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim() || 'unknown';
    const body = (req.body ?? {}) as { email?: unknown; purpose?: unknown; name?: unknown };
    const email = sanitizeHeaderText(body.email, 200).toLowerCase();
    const purpose: 'signup' | 'login' = body.purpose === 'signup' ? 'signup' : 'login';
    const recipientName = sanitizeHeaderText(body.name || '', 100);

    if (!isValidEmail(email)) {
      res.status(400).json({ ok: false, error: 'Please enter a valid email address.' });
      return;
    }

    if (!checkOtpRateLimit(`ip:${ip}`, 15) || !checkOtpRateLimit(`email:${email}`, 5)) {
      res.status(429).json({
        ok: false,
        error: 'Too many OTP requests. Please wait a few minutes and try again.',
      });
      return;
    }

    const { settings, configured, missingFields } = readSmtpSettings();
    if (!configured) {
      res.status(503).json({
        ok: false,
        smtpConfigured: false,
        error: `Email OTP requires SMTP configuration (${missingFields.join(', ')}) in Settings → Secrets.`,
      });
      return;
    }

    const code = String(crypto.randomInt(100000, 1000000));
    const salt = crypto.randomBytes(16).toString('hex');
    const hashHex = hashOtpCode(salt, purpose, email, code);
    const key = `${purpose}:${email}`;
    otpChallenges.set(key, {
      email,
      purpose,
      salt,
      hashHex,
      expiresAt: Date.now() + 10 * 60 * 1000,
      attempts: 0,
    });

    const greeting = recipientName ? `Hi ${recipientName},` : 'Hello,';
    const purposeLabel = purpose === 'signup' ? 'Create Your Client Account' : 'Email Sign-In Code';
    const subject = sanitizeHeaderText(`${code} is your ${settings.fromName} verification code`, 160);
    const html = buildNotificationEmailHtml({
      agencyName: settings.fromName,
      badge: '6-Digit Security Code',
      accentHex: '#2563eb',
      title: purposeLabel,
      summary: `${greeting}\nUse the 6-digit verification code below to ${
        purpose === 'signup' ? 'confirm your email and complete registration' : 'verify your email login'
      }. This code expires in 10 minutes.\n\nVerification Code: ${code}`,
      actorName: settings.fromName,
      details: [
        { label: 'Verification Code', value: code },
        { label: 'Email', value: email },
        { label: 'Valid For', value: '10 minutes' },
      ],
      ctaUrl: buildWorkspaceCtaUrl('feed'),
      ctaLabel: 'Return to iClient →',
      footerNote: `If you did not request this verification code, you can safely ignore this email.`,
    });
    const text = `${purposeLabel}\n\n${greeting}\nYour 6-digit verification code is: ${code}\n\nThis code expires in 10 minutes. Never share this code with anyone.`;

    try {
      const transporter = createTransporter(settings);
      await transporter.sendMail({
        from: `"${settings.fromName.replace(/"/g, '')}" <${settings.fromEmail}>`,
        to: email,
        replyTo: settings.fromEmail,
        subject,
        text,
        html,
      });
      res.json({ ok: true, expiresInSeconds: 600 });
    } catch (err) {
      otpChallenges.delete(key);
      res.status(502).json({ ok: false, error: formatSmtpError(err, settings.host) });
    }
  });

  app.post('/api/auth/otp/verify', (req, res) => {
    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim() || 'unknown';
    if (!checkOtpRateLimit(`verify-ip:${ip}`, 25)) {
      res.status(429).json({ ok: false, error: 'Too many verification attempts. Try again shortly.' });
      return;
    }

    const body = (req.body ?? {}) as { email?: unknown; code?: unknown; purpose?: unknown };
    const email = sanitizeHeaderText(body.email, 200).toLowerCase();
    const purpose: 'signup' | 'login' = body.purpose === 'signup' ? 'signup' : 'login';
    const rawCode = String(body.code ?? '').replace(/\D+/g, '').slice(0, 6);

    if (!isValidEmail(email) || rawCode.length !== 6) {
      res.status(400).json({ ok: false, error: 'Enter a valid email and 6-digit verification code.' });
      return;
    }

    const key = `${purpose}:${email}`;
    const record = otpChallenges.get(key);
    if (!record) {
      res.status(400).json({ ok: false, error: 'Verification code not found or already used. Request a new code.' });
      return;
    }
    if (record.expiresAt <= Date.now()) {
      otpChallenges.delete(key);
      res.status(400).json({ ok: false, error: 'This verification code has expired. Please request a new one.' });
      return;
    }

    record.attempts += 1;
    if (record.attempts > 5) {
      otpChallenges.delete(key);
      res.status(429).json({ ok: false, error: 'Too many incorrect attempts. Request a new 6-digit code.' });
      return;
    }

    const candidateHex = hashOtpCode(record.salt, purpose, email, rawCode);
    const a = Buffer.from(candidateHex, 'hex');
    const b = Buffer.from(record.hashHex, 'hex');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      res.status(400).json({
        ok: false,
        error: `Incorrect verification code. ${Math.max(0, 5 - record.attempts)} attempts remaining.`,
      });
      return;
    }

    otpChallenges.delete(key);
    res.json({ ok: true, email, purpose, verified: true });
  });

  app.post('/api/public/website-audit-email', async (req, res) => {
    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
    if (!checkPublicAuditRateLimit(ip)) {
      res.status(429).json({ ok: false, error: 'Too many audit requests from this connection. Please try again shortly.' });
      return;
    }

    const body = (req.body ?? {}) as {
      websiteUrl?: unknown;
      email?: unknown;
      contactName?: unknown;
      clientNotes?: unknown;
      auditId?: unknown;
    };

    const email = sanitizeHeaderText(body.email, 200).toLowerCase();
    const rawUrl = sanitizeHeaderText(body.websiteUrl, 300);
    const contactName = sanitizeHeaderText(body.contactName || '', 120);
    const clientNotes = String(body.clientNotes ?? '').trim().slice(0, 800);
    const auditId = sanitizeHeaderText(body.auditId || '', 128);

    if (!isValidEmail(email)) {
      res.status(400).json({ ok: false, error: 'Please provide a valid email address.' });
      return;
    }

    let safeUrl = '';
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        safeUrl = parsed.toString();
      }
    } catch {
      safeUrl = '';
    }
    if (!safeUrl) {
      res.status(400).json({ ok: false, error: 'Please provide a valid website URL starting with https:// or http://.' });
      return;
    }

    const { settings, configured } = readSmtpSettings();
    if (!configured) {
      res.json({ ok: true, skipped: true, reason: 'SMTP not configured.' });
      return;
    }

    const loginUrl = buildWorkspaceCtaUrl('dashboard');
    const adminAuditsUrl = buildWorkspaceCtaUrl('audits');
    const greeting = contactName ? `Hi ${contactName},` : 'Hi there,';

    const clientHtml = buildNotificationEmailHtml({
      agencyName: settings.fromName,
      badge: 'Website Audit Received',
      accentHex: '#2563eb',
      title: 'Your Website Audit Request Is Confirmed',
      summary: [
        `${greeting}\nThank you for requesting a complimentary growth & SEO website audit from ${settings.fromName}. Our strategy team has queued your website for review.`,
        `Track your live audit status & proposal:\nSign in to your Client Portal using this exact email address (${email}). Your audit status, findings, score, and custom proposal will appear directly on your dashboard.`,
      ].join('\n\n'),
      actorName: settings.fromName,
      details: [
        { label: 'Website URL', value: safeUrl },
        { label: 'Account Email', value: email },
        { label: 'Current Status', value: 'Pending Review' },
        ...(auditId ? [{ label: 'Reference ID', value: auditId }] : []),
        { label: 'Login Portal', value: loginUrl },
      ],
      ctaUrl: loginUrl,
      ctaLabel: 'Sign In to Track Audit Status →',
      showDirectLoginUrl: true,
      footerNote: `Sent by ${settings.fromName} · Reply directly to this email if you want to share extra goals or analytics access.`,
    });

    const ownerHtml = buildNotificationEmailHtml({
      agencyName: settings.fromName,
      badge: 'New Audit Lead',
      accentHex: '#059669',
      title: `New Website Audit Request: ${safeUrl}`,
      summary: [
        `A prospective client submitted their website for a free audit on the public landing page.`,
        clientNotes ? `Client notes: "${clientNotes}"` : '',
        `Open Website Audits in the main dashboard menu to review, score the site, and send a custom proposal.`,
      ]
        .filter(Boolean)
        .join('\n\n'),
      actorName: contactName || email,
      details: [
        { label: 'Website URL', value: safeUrl },
        { label: 'Prospect Email', value: email },
        ...(contactName ? [{ label: 'Contact Name', value: contactName }] : []),
        ...(auditId ? [{ label: 'Audit ID', value: auditId }] : []),
      ],
      ctaUrl: adminAuditsUrl,
      ctaLabel: 'Open Website Audits →',
      footerNote: `Automated website audit lead notification · ${settings.fromName}`,
    });

    try {
      const transporter = createTransporter(settings);
      await transporter.sendMail({
        from: `"${settings.fromName.replace(/"/g, '')}" <${settings.fromEmail}>`,
        to: email,
        replyTo: settings.fromEmail,
        subject: sanitizeHeaderText(`Your Website Audit Is Confirmed — ${settings.fromName}`, 160),
        text: `${greeting}\n\nWe received your website audit request for ${safeUrl}.\n\nSign in at ${loginUrl} with ${email} to track your audit status and view your proposal.\n\nReference ID: ${auditId || 'N/A'}`,
        html: clientHtml,
      });

      const ownerRecipients = Array.from(
        new Set([BOOTSTRAP_ADMIN_EMAIL, settings.fromEmail].filter((addr) => isValidEmail(addr))),
      );
      if (ownerRecipients.length > 0) {
        await transporter.sendMail({
          from: `"${settings.fromName.replace(/"/g, '')}" <${settings.fromEmail}>`,
          to: ownerRecipients.join(', '),
          replyTo: email,
          subject: sanitizeHeaderText(`[New Audit Lead] ${safeUrl}`, 160),
          text: `New website audit request from ${contactName || email} (${email})\nWebsite: ${safeUrl}\nNotes: ${clientNotes || 'None'}\nReview at: ${adminAuditsUrl}`,
          html: ownerHtml,
        });
      }

      res.json({ ok: true, emailed: true });
    } catch (err) {
      res.status(502).json({ ok: false, error: formatSmtpError(err, settings.host) });
    }
  });

  // Broadcast published Feed post email alert to all active workspace users (BCC batching)
  app.post('/api/notifications/feed-published', requireStaff, async (req, res) => {
    const caller = res.locals.caller as VerifiedCaller;
    if (!checkNotifRateLimit(caller.uid)) {
      res.status(429).json({ ok: false, error: 'Notification rate limit reached.' });
      return;
    }

    const { settings, configured } = readSmtpSettings();
    if (!configured) {
      res.json({ ok: true, skipped: true, reason: 'SMTP not configured.' });
      return;
    }

    const body = (req.body ?? {}) as {
      title?: unknown;
      summary?: unknown;
      actionableTakeaway?: unknown;
      category?: unknown;
      authorName?: unknown;
      isAiGenerated?: unknown;
      recipientEmails?: unknown;
    };

    const title = sanitizeHeaderText(body.title, 180) || 'New Growth Briefing Published';
    const summary = String(body.summary ?? '').trim().slice(0, 1200);
    if (!summary) {
      res.status(400).json({ ok: false, error: 'Post summary is required.' });
      return;
    }
    const takeaway = String(body.actionableTakeaway ?? '').trim().slice(0, 500);
    const category = sanitizeHeaderText(body.category || 'Marketing Feed', 60);
    const authorName = sanitizeHeaderText(body.authorName || caller.email, 120);
    const isAiGenerated = Boolean(body.isAiGenerated);

    const emailSet = new Set<string>();
    if (Array.isArray(body.recipientEmails)) {
      for (const raw of body.recipientEmails.slice(0, 200)) {
        const cleaned = sanitizeHeaderText(raw, 200).toLowerCase();
        if (isValidEmail(cleaned)) emailSet.add(cleaned);
      }
    }
    if (isValidEmail(settings.fromEmail)) {
      emailSet.add(settings.fromEmail.toLowerCase());
    }

    const allRecipients = Array.from(emailSet);
    if (allRecipients.length === 0) {
      res.json({ ok: true, skipped: true, reason: 'No valid email recipients matched.' });
      return;
    }

    const feedUrl = buildWorkspaceCtaUrl('feed');
    const loginUrl = buildWorkspaceCtaUrl('dashboard');
    const summaryBlocks = [
      summary,
      takeaway ? `Actionable Takeaway: ${takeaway}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');

    const details = [
      { label: 'Published By', value: authorName },
      { label: 'Category', value: category },
      { label: 'Source', value: isAiGenerated ? 'AI Assisted & Verified' : 'Workspace Post' },
    ];

    const badge = isAiGenerated ? 'AI Feed Briefing' : 'New Feed Post';
    const subject = sanitizeHeaderText(`[${category}] ${title}`, 160);
    const html = buildNotificationEmailHtml({
      agencyName: settings.fromName,
      badge,
      accentHex: '#2563eb',
      title,
      summary: summaryBlocks,
      actorName: authorName,
      details,
      ctaUrl: feedUrl,
      ctaLabel: 'Read Full Post in Feed →',
      footerNote: `Published in ${settings.fromName} Feed · Open directly at ${feedUrl} (${loginUrl})`,
    });
    const text = `${badge}: ${title}\n\n${summaryBlocks}\n\nPublished by: ${authorName} (${category})\nRead in Feed: ${feedUrl}`;

    try {
      const transporter = createTransporter(settings);
      const chunkSize = 45;
      let sentCount = 0;
      for (let i = 0; i < allRecipients.length; i += chunkSize) {
        const chunk = allRecipients.slice(i, i + chunkSize);
        await transporter.sendMail({
          from: `"${settings.fromName.replace(/"/g, '')}" <${settings.fromEmail}>`,
          to: chunk.length === 1 ? chunk[0] : settings.fromEmail,
          bcc: chunk.length > 1 ? chunk.join(', ') : undefined,
          replyTo: settings.fromEmail,
          subject,
          text,
          html,
        });
        sentCount += chunk.length;
      }
      res.json({ ok: true, count: sentCount });
    } catch (err) {
      res.status(502).json({ ok: false, error: formatSmtpError(err, settings.host) });
    }
  });

  type FreeProviderKey =
    | 'Google Gemini'
    | 'OpenRouter Free'
    | 'Groq Free'
    | 'Hugging Face Free'
    | 'GitHub Models';

  interface ServerFreeAiModelDef {
    id: string;
    label: string;
    provider: FreeProviderKey;
    description: string;
    supportsSearch: boolean;
    envSecretName: 'GEMINI_API_KEY' | 'OPENROUTER_API_KEY' | 'GROQ_API_KEY' | 'HF_TOKEN' | 'GITHUB_MODELS_TOKEN';
    endpoint?: string;
  }

  const FREE_AI_MODEL_CATALOG: ServerFreeAiModelDef[] = [
    {
      id: 'gemini-helium',
      label: 'Gemini 4 Flash',
      provider: 'Google Gemini',
      description: 'Fast AI strategist with live Google Search web grounding & citations.',
      supportsSearch: true,
      envSecretName: 'GEMINI_API_KEY',
    },
    {
      id: 'gemini-4-hydrogen',
      label: 'Gemini 4 Hydrogen',
      provider: 'Google Gemini',
      description: 'Deeper reasoning & strategy synthesis with live Google Search citations.',
      supportsSearch: true,
      envSecretName: 'GEMINI_API_KEY',
    },
    {
      id: 'gemini-3.5-flash-lite',
      label: 'Gemini 3.5 Flash Lite',
      provider: 'Google Gemini',
      description: 'Ultra-fast copywriting, hooks & rapid post ideation.',
      supportsSearch: false,
      envSecretName: 'GEMINI_API_KEY',
    },
    {
      id: 'meta-llama/llama-3.3-70b-instruct:free',
      label: 'Llama 3.3 70B Instruct (Free)',
      provider: 'OpenRouter Free',
      description: 'Meta Llama 3.3 70B via OpenRouter zero-cost :free route.',
      supportsSearch: false,
      envSecretName: 'OPENROUTER_API_KEY',
      endpoint: 'https://openrouter.ai/api/v1/chat/completions',
    },
    {
      id: 'deepseek/deepseek-r1:free',
      label: 'DeepSeek R1 Reasoning (Free)',
      provider: 'OpenRouter Free',
      description: 'Structured strategic reasoning model via OpenRouter :free.',
      supportsSearch: false,
      envSecretName: 'OPENROUTER_API_KEY',
      endpoint: 'https://openrouter.ai/api/v1/chat/completions',
    },
    {
      id: 'qwen/qwen-2.5-72b-instruct:free',
      label: 'Qwen 2.5 72B Instruct (Free)',
      provider: 'OpenRouter Free',
      description: 'Alibaba Qwen 2.5 72B multilingual marketing strategist via OpenRouter :free.',
      supportsSearch: false,
      envSecretName: 'OPENROUTER_API_KEY',
      endpoint: 'https://openrouter.ai/api/v1/chat/completions',
    },
    {
      id: 'mistralai/mistral-small-3.1-24b-instruct:free',
      label: 'Mistral Small 3.1 24B (Free)',
      provider: 'OpenRouter Free',
      description: 'Concise editorial & copywriting model via OpenRouter :free.',
      supportsSearch: false,
      envSecretName: 'OPENROUTER_API_KEY',
      endpoint: 'https://openrouter.ai/api/v1/chat/completions',
    },
    {
      id: 'openrouter/free',
      label: 'OpenRouter Auto Free Router',
      provider: 'OpenRouter Free',
      description: 'Automatically selects the best online free OpenRouter model.',
      supportsSearch: false,
      envSecretName: 'OPENROUTER_API_KEY',
      endpoint: 'https://openrouter.ai/api/v1/chat/completions',
    },
    {
      id: 'llama-3.3-70b-versatile',
      label: 'Llama 3.3 70B Versatile (Groq)',
      provider: 'Groq Free',
      description: 'High-speed LPU inference on Groq free tier.',
      supportsSearch: false,
      envSecretName: 'GROQ_API_KEY',
      endpoint: 'https://api.groq.com/openai/v1/chat/completions',
    },
    {
      id: 'llama-3.1-8b-instant',
      label: 'Llama 3.1 8B Instant (Groq)',
      provider: 'Groq Free',
      description: 'Sub-second brainstorming & quick post rewrites on Groq.',
      supportsSearch: false,
      envSecretName: 'GROQ_API_KEY',
      endpoint: 'https://api.groq.com/openai/v1/chat/completions',
    },
    {
      id: 'meta-llama/Llama-3.3-70B-Instruct',
      label: 'Llama 3.3 70B (Hugging Face)',
      provider: 'Hugging Face Free',
      description: 'Serverless Llama 3.3 70B via Hugging Face Inference Router.',
      supportsSearch: false,
      envSecretName: 'HF_TOKEN',
      endpoint: 'https://router.huggingface.co/v1/chat/completions',
    },
    {
      id: 'Qwen/Qwen2.5-72B-Instruct',
      label: 'Qwen 2.5 72B (Hugging Face)',
      provider: 'Hugging Face Free',
      description: 'Serverless Qwen 2.5 72B via Hugging Face Inference Router.',
      supportsSearch: false,
      envSecretName: 'HF_TOKEN',
      endpoint: 'https://router.huggingface.co/v1/chat/completions',
    },
    {
      id: 'gpt-4o-mini',
      label: 'GPT-4o mini (GitHub Models)',
      provider: 'GitHub Models',
      description: 'OpenAI GPT-4o mini on GitHub Models free developer tier.',
      supportsSearch: false,
      envSecretName: 'GITHUB_MODELS_TOKEN',
      endpoint: 'https://models.inference.ai.azure.com/chat/completions',
    },
  ];

  function readEnvSecret(name: ServerFreeAiModelDef['envSecretName']): string {
    const val = (process.env[name] || '').trim();
    if (!val || val === 'MY_GEMINI_API_KEY') return '';
    return val;
  }

  function parsePostDraftFromRaw(
    raw: string,
    fallbackCategory: string,
    fallbackContentType: string,
  ): {
    title: string;
    summary: string;
    body: string;
    category: string;
    contentType: string;
    actionableTakeaway: string;
    tags: string[];
  } | null {
    const fencedJson =
      raw.match(/```(?:feed_post_json|json)\s*([\s\S]*?)```/i) ||
      raw.match(/<post_json>\s*([\s\S]*?)<\/post_json>/i);
    const candidate = fencedJson ? fencedJson[1].trim() : raw.trim();
    const startIdx = candidate.indexOf('{');
    const endIdx = candidate.lastIndexOf('}');
    if (startIdx === -1 || endIdx <= startIdx) return null;

    try {
      const parsed = JSON.parse(candidate.slice(startIdx, endIdx + 1)) as {
        title?: unknown;
        summary?: unknown;
        body?: unknown;
        category?: unknown;
        contentType?: unknown;
        actionableTakeaway?: unknown;
        tags?: unknown;
      };
      const validCategories = new Set([
        'Trend',
        'Business Tip',
        'SEO',
        'Paid Ads',
        'AI & Automation',
        'CRO',
        'Social Media',
      ]);
      const validContentTypes = new Set(['Trend', 'Business Tip', 'Tactical']);

      const title = String(parsed.title ?? '').trim().slice(0, 200);
      const summary = String(parsed.summary ?? '').trim().slice(0, 800);
      const body = String(parsed.body ?? '').trim().slice(0, 5000);
      const actionableTakeaway = String(parsed.actionableTakeaway ?? '').trim().slice(0, 1200);
      if (!title || !body) return null;

      const catRaw = typeof parsed.category === 'string' ? parsed.category.trim() : fallbackCategory;
      const category = validCategories.has(catRaw) ? catRaw : 'Trend';
      const ctRaw =
        typeof parsed.contentType === 'string' ? parsed.contentType.trim() : fallbackContentType;
      const contentType = validContentTypes.has(ctRaw) ? ctRaw : 'Trend';
      const tags = Array.isArray(parsed.tags)
        ? parsed.tags
            .map((t) => String(t ?? '').trim().replace(/^#/, '').slice(0, 40))
            .filter(Boolean)
            .slice(0, 8)
        : [];

      return {
        title,
        summary: summary || body.slice(0, 240),
        body,
        category,
        contentType,
        actionableTakeaway:
          actionableTakeaway || 'Review with your account team and schedule a quick test this week.',
        tags,
      };
    } catch {
      return null;
    }
  }

  // List all supported Free AI Models and live server readiness (no keys exposed)
  app.get('/api/ai-feed/models', requireStaff, (_req, res) => {
    const models = FREE_AI_MODEL_CATALOG.map((m) => ({
      id: m.id,
      label: m.label,
      provider: m.provider,
      description: m.description,
      supportsSearch: m.supportsSearch,
      available: Boolean(readEnvSecret(m.envSecretName)),
      envSecretName: m.envSecretName,
    }));
    res.json({ ok: true, models });
  });

  // Multi-turn AI Post Creator Chatbox across all configured free AI models
  const aiChatRateBuckets = new Map<string, { count: number; resetAt: number }>();
  function checkAiChatRateLimit(uid: string): boolean {
    const now = Date.now();
    const windowMs = 10 * 60 * 1000;
    const current = aiChatRateBuckets.get(uid);
    if (!current || current.resetAt <= now) {
      aiChatRateBuckets.set(uid, { count: 1, resetAt: now + windowMs });
      return true;
    }
    if (current.count >= 40) return false;
    current.count += 1;
    return true;
  }

  app.post('/api/ai-feed/chat', requireStaff, async (req, res) => {
    const caller = res.locals.caller as VerifiedCaller;
    if (!checkAiChatRateLimit(caller.uid)) {
      res.status(429).json({ ok: false, error: 'AI Chat rate limit reached. Try again in a few minutes.' });
      return;
    }

    const body = (req.body ?? {}) as {
      modelId?: unknown;
      messages?: unknown;
      category?: unknown;
      contentType?: unknown;
      generatePost?: unknown;
      focusIndustries?: unknown;
      excludedDomains?: unknown;
    };

    const requestedModelId = typeof body.modelId === 'string' ? body.modelId.trim() : 'gemini-helium';
    const modelMeta =
      FREE_AI_MODEL_CATALOG.find((m) => m.id === requestedModelId) || FREE_AI_MODEL_CATALOG[0];
    const apiKey = readEnvSecret(modelMeta.envSecretName);
    if (!apiKey) {
      res.status(400).json({
        ok: false,
        error: `${modelMeta.label} requires ${modelMeta.envSecretName} in server Secrets. Pick another ready free model or add ${modelMeta.envSecretName} in Settings → Secrets.`,
      });
      return;
    }

    const rawMessages = Array.isArray(body.messages) ? body.messages : [];
    const messages = rawMessages
      .slice(-14)
      .map((item) => {
        const msg = (item ?? {}) as { role?: unknown; content?: unknown };
        const role = msg.role === 'assistant' ? ('assistant' as const) : ('user' as const);
        const content = String(msg.content ?? '').trim().slice(0, 3000);
        return { role, content };
      })
      .filter((m) => m.content.length > 0);

    if (messages.length === 0) {
      res.status(400).json({ ok: false, error: 'Write a message or topic to start chatting.' });
      return;
    }

    const preferredCategory = sanitizeHeaderText(body.category || 'Trend', 40);
    const preferredType = sanitizeHeaderText(body.contentType || 'Trend', 40);
    const generatePost = Boolean(body.generatePost);

    const focusIndustries = Array.isArray(body.focusIndustries)
      ? body.focusIndustries.map((x) => sanitizeHeaderText(x, 80)).filter(Boolean).slice(0, 10)
      : [];
    const excludedDomains = Array.isArray(body.excludedDomains)
      ? body.excludedDomains
          .map((x) =>
            sanitizeHeaderText(x, 120)
              .toLowerCase()
              .replace(/^https?:\/\//, '')
              .replace(/^www\./, '')
              .split('/')[0],
          )
          .filter(Boolean)
          .slice(0, 30)
      : [];

    const systemInstructions = [
      'You are the IGDMA AI Post Strategist helping agency staff craft authoritative, high-engagement marketing & business posts.',
      focusIndustries.length > 0 ? `Agency focus industries: ${focusIndustries.join(', ')}.` : '',
      excludedDomains.length > 0 ? `Avoid citing these excluded domains: ${excludedDomains.join(', ')}.` : '',
      `Preferred default category: ${preferredCategory} (${preferredType}).`,
      generatePost
        ? 'The user wants a publish-ready Feed Post right now. Write a short helpful note first (1-2 sentences), then include a fenced ```feed_post_json code block with a valid JSON object containing exact keys: {"title", "summary", "body", "category", "contentType", "actionableTakeaway", "tags"}. Allowed categories: Trend | Business Tip | SEO | Paid Ads | AI & Automation | CRO | Social Media. Allowed contentType: Trend | Business Tip | Tactical.'
        : 'Answer concisely and practically. Whenever the user asks to draft, write, refine, or turn an idea into a Feed post, include a fenced ```feed_post_json code block with exact keys: {"title", "summary", "body", "category", "contentType", "actionableTakeaway", "tags"} so the UI can render a one-click Publish preview card.',
    ]
      .filter(Boolean)
      .join('\n');

    const startedAt = Date.now();
    try {
      let rawReply = '';
      const sources: Array<{ title: string; url: string }> = [];

      if (modelMeta.provider === 'Google Gemini') {
        const ai = new GoogleGenAI({
          apiKey,
          httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
        });
        const transcript = messages
          .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content}`)
          .join('\n\n');
        const fullPrompt = `${systemInstructions}\n\nConversation:\n${transcript}\n\nAssistant:`;

        const interaction = await ai.interactions.create({
          model: modelMeta.id,
          input: fullPrompt,
          ...(modelMeta.supportsSearch ? { tools: [{ type: 'google_search' }] } : {}),
          store: false,
        });
        rawReply = (interaction.output_text || '').trim();

        const seenUrls = new Set<string>();
        for (const step of interaction.steps ?? []) {
          if (step.type === 'model_output') {
            for (const block of step.content ?? []) {
              if (block.type === 'text') {
                for (const ann of block.annotations ?? []) {
                  if (ann.type === 'url_citation' && ann.url) {
                    try {
                      const u = new URL(ann.url);
                      if (u.protocol !== 'https:' && u.protocol !== 'http:') continue;
                      const host = u.hostname.toLowerCase().replace(/^www\./, '');
                      if (excludedDomains.some((d) => host === d || host.endsWith(`.${d}`))) continue;
                      const cleanUrl = u.toString().slice(0, 600);
                      if (seenUrls.has(cleanUrl)) continue;
                      seenUrls.add(cleanUrl);
                      sources.push({
                        title: String(ann.title || host).trim().slice(0, 140),
                        url: cleanUrl,
                      });
                    } catch {
                      // ignore invalid URL
                    }
                  }
                }
              }
            }
          }
        }
      } else {
        if (!modelMeta.endpoint) {
          res.status(400).json({ ok: false, error: 'Invalid model endpoint.' });
          return;
        }
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        };
        if (modelMeta.provider === 'OpenRouter Free') {
          headers['HTTP-Referer'] = resolveWorkspaceOrigin();
          headers['X-Title'] = 'IGDMA CRM AI Feed';
        }
        const apiRes = await fetch(modelMeta.endpoint, {
          method: 'POST',
          headers,
          signal: AbortSignal.timeout(45_000),
          body: JSON.stringify({
            model: modelMeta.id,
            messages: [
              { role: 'system', content: systemInstructions },
              ...messages.map((m) => ({ role: m.role, content: m.content })),
            ],
            temperature: 0.7,
            max_tokens: 1800,
          }),
        });
        const json = (await apiRes.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
          error?: { message?: string } | string;
        };
        if (!apiRes.ok) {
          const errDetail =
            typeof json.error === 'string'
              ? json.error
              : json.error?.message || `Provider returned HTTP ${apiRes.status}`;
          res.status(502).json({ ok: false, error: `${modelMeta.label}: ${errDetail.slice(0, 220)}` });
          return;
        }
        rawReply = (json.choices?.[0]?.message?.content || '').trim();
      }

      if (!rawReply) {
        res.status(502).json({ ok: false, error: `${modelMeta.label} returned an empty response.` });
        return;
      }

      const parsedDraft = parsePostDraftFromRaw(rawReply, preferredCategory, preferredType);
      const cleanedDisplayReply = rawReply
        .replace(/```(?:feed_post_json|json)\s*[\s\S]*?```/gi, '')
        .replace(/<post_json>\s*[\s\S]*?<\/post_json>/gi, '')
        .trim();

      res.json({
        ok: true,
        modelId: modelMeta.id,
        modelLabel: modelMeta.label,
        durationMs: Math.max(0, Date.now() - startedAt),
        reply:
          cleanedDisplayReply ||
          (parsedDraft
            ? `Draft ready: "${parsedDraft.title}". Review and publish below whenever you're ready.`
            : rawReply),
        draftPost: parsedDraft
          ? {
              ...parsedDraft,
              sources: sources.slice(0, 10),
            }
          : undefined,
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message.slice(0, 240) : 'AI chat request failed.',
      });
    }
  });

  // On-demand AI Marketing Feed Research (Owner/Admin only, strictly server-side GEMINI_API_KEY)
  app.post('/api/ai-feed/generate', requireAdmin, async (req, res) => {
    const geminiApiKey = (process.env.GEMINI_API_KEY || '').trim();
    if (!geminiApiKey || geminiApiKey === 'MY_GEMINI_API_KEY') {
      res.status(400).json({
        ok: false,
        error: 'GEMINI_API_KEY is not configured in server Secrets.',
      });
      return;
    }

    const body = (req.body ?? {}) as {
      contentType?: unknown;
      focusIndustries?: unknown;
      excludedDomains?: unknown;
      avoidTopics?: unknown;
    };

    const allowedContentTypes = new Set(['Trend', 'Business Tip', 'Tactical']);
    const rawType = typeof body.contentType === 'string' ? body.contentType.trim() : 'Trend';
    const contentType = allowedContentTypes.has(rawType) ? rawType : 'Trend';

    const focusIndustries = Array.isArray(body.focusIndustries)
      ? body.focusIndustries
          .map((item) => sanitizeHeaderText(item, 80))
          .filter(Boolean)
          .slice(0, 12)
      : ['E-commerce', 'SaaS & B2B', 'Local Service Businesses'];

    const excludedDomains = Array.isArray(body.excludedDomains)
      ? body.excludedDomains
          .map((item) =>
            sanitizeHeaderText(item, 120)
              .toLowerCase()
              .replace(/^https?:\/\//, '')
              .replace(/^www\./, '')
              .split('/')[0],
          )
          .filter(Boolean)
          .slice(0, 40)
      : [];

    const avoidTopics = Array.isArray(body.avoidTopics)
      ? body.avoidTopics.map((item) => sanitizeHeaderText(item, 120)).filter(Boolean).slice(0, 15)
      : [];

    const industriesText =
      focusIndustries.length > 0
        ? focusIndustries.join(', ')
        : 'E-commerce, SaaS & B2B, Local Service Businesses';
    const excludedText =
      excludedDomains.length > 0
        ? `Avoid citing or relying on these excluded domains: ${excludedDomains.join(', ')}.`
        : '';
    const avoidText =
      avoidTopics.length > 0
        ? `Do NOT repeat or closely overlap these already-covered angles/headlines today: ${avoidTopics.join(' | ')}.`
        : '';

    const typeInstruction =
      contentType === 'Trend'
        ? 'Focus on a recent, high-signal 2025/2026 digital marketing, search, ad-platform, or AI shift verified via live search.'
        : contentType === 'Business Tip'
          ? 'Focus on an executive agency/business growth tip backed by fresh industry benchmarks, ROI studies, or buyer behavior shifts.'
          : 'Focus on a tactical, step-by-step execution playbook (SEO, Paid Ads, CRO, AI automation, or Social Media) backed by recent platform updates or data.';

    const prompt = [
      'You are the Senior Growth Strategist for IGDMA Digital Marketing Agency.',
      'Research the live web using Google Search and produce one original, high-value feed briefing for agency staff and growth clients.',
      `Content focus type: ${contentType}.`,
      typeInstruction,
      `Target industries: ${industriesText}.`,
      excludedText,
      avoidText,
      '',
      'Return ONLY a single valid JSON object (no commentary outside JSON) with these exact keys:',
      '{',
      '  "title": "Crisp, specific headline under 110 characters",',
      '  "summary": "2-sentence executive summary under 280 characters explaining why this matters now",',
      '  "body": "Well-structured 2 to 4 short paragraphs with concrete metrics, platform nuances, or execution steps",',
      '  "category": "One exact value from: Trend | Business Tip | SEO | Paid Ads | AI & Automation | CRO | Social Media",',
      '  "actionableTakeaway": "1-2 concrete next steps a marketing team or client business can apply this week",',
      '  "tags": ["3 to 5 concise lowercase topic tags"]',
      '}',
    ]
      .filter(Boolean)
      .join('\n');

    const startedAt = Date.now();
    try {
      const ai = new GoogleGenAI({
        apiKey: geminiApiKey,
        httpOptions: {
          headers: { 'User-Agent': 'aistudio-build' },
        },
      });

      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        input: prompt,
        tools: [{ type: 'google_search' }],
        store: false,
      });

      const rawText = (interaction.output_text || '').trim();
      const fenced = rawText.match(/```(?:json)?\s*([\s\S]*?)```/i);
      const candidate = fenced ? fenced[1].trim() : rawText;
      const startIdx = candidate.indexOf('{');
      const endIdx = candidate.lastIndexOf('}');
      if (startIdx === -1 || endIdx <= startIdx) {
        res.status(502).json({ ok: false, error: 'AI response did not return structured JSON.' });
        return;
      }

      const parsed = JSON.parse(candidate.slice(startIdx, endIdx + 1)) as {
        title?: unknown;
        summary?: unknown;
        body?: unknown;
        category?: unknown;
        actionableTakeaway?: unknown;
        tags?: unknown;
      };

      const validCategories = new Set([
        'Trend',
        'Business Tip',
        'SEO',
        'Paid Ads',
        'AI & Automation',
        'CRO',
        'Social Media',
      ]);
      const categoryStr = typeof parsed.category === 'string' ? parsed.category.trim() : 'Trend';
      const category = validCategories.has(categoryStr) ? categoryStr : 'Trend';

      const title = String(parsed.title ?? '').trim().slice(0, 200);
      const summary = String(parsed.summary ?? '').trim().slice(0, 800);
      const postBody = String(parsed.body ?? '').trim().slice(0, 5000);
      const actionableTakeaway = String(parsed.actionableTakeaway ?? '').trim().slice(0, 1200);
      const tags = Array.isArray(parsed.tags)
        ? parsed.tags
            .map((t) => String(t ?? '').trim().replace(/^#/, '').slice(0, 40))
            .filter(Boolean)
            .slice(0, 8)
        : [];

      if (!title || !summary || !postBody || !actionableTakeaway) {
        res.status(502).json({ ok: false, error: 'Generated briefing was incomplete. Please try again.' });
        return;
      }

      const sources: Array<{ title: string; url: string }> = [];
      const seenUrls = new Set<string>();
      for (const step of interaction.steps ?? []) {
        if (step.type === 'model_output') {
          for (const block of step.content ?? []) {
            if (block.type === 'text') {
              for (const ann of block.annotations ?? []) {
                if (ann.type === 'url_citation' && ann.url) {
                  try {
                    const u = new URL(ann.url);
                    if (u.protocol !== 'https:' && u.protocol !== 'http:') continue;
                    const host = u.hostname.toLowerCase().replace(/^www\./, '');
                    const isExcluded = excludedDomains.some(
                      (d) => host === d || host.endsWith(`.${d}`),
                    );
                    if (isExcluded) continue;
                    const cleanUrl = u.toString().slice(0, 600);
                    if (seenUrls.has(cleanUrl)) continue;
                    seenUrls.add(cleanUrl);
                    sources.push({
                      title: String(ann.title || host).trim().slice(0, 140),
                      url: cleanUrl,
                    });
                  } catch {
                    // ignore invalid citation URL
                  }
                }
              }
            }
          }
        }
      }

      res.json({
        ok: true,
        durationMs: Math.max(0, Date.now() - startedAt),
        model: 'gemini-helium',
        draft: {
          title,
          summary,
          body: postBody,
          category,
          contentType,
          actionableTakeaway,
          tags,
          sources: sources.slice(0, 10),
        },
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message.slice(0, 240) : 'Gemini research request failed.',
      });
    }
  });

  // Admin Main AI Assistant endpoint
  app.post('/api/ai-assistant/admin/chat', requireAdmin, async (req, res) => {
    const geminiApiKey = (process.env.GEMINI_API_KEY || '').trim();
    if (!geminiApiKey || geminiApiKey === 'MY_GEMINI_API_KEY') {
      res.status(400).json({ ok: false, error: 'GEMINI_API_KEY is not configured in server Secrets.' });
      return;
    }
    const body = (req.body ?? {}) as { modelId?: unknown; messages?: unknown };
    const modelId = typeof body.modelId === 'string' && body.modelId.trim() ? body.modelId.trim() : 'gemini-4-hydrogen';
    const rawMessages = Array.isArray(body.messages) ? body.messages : [];
    const messages = rawMessages.slice(-12).map((m: any) => ({
      role: m.role === 'user' ? 'user' : 'assistant',
      content: String(m.content || '').trim().slice(0, 4000),
    }));

    const systemPrompt = [
      'You are the Executive AI Chief of Staff for IGDMA Agency CRM.',
      'You have complete oversight of agency live operations, clients, projects, tasks, leads, deals, orders, invoices, and team metrics.',
      'Answer clearly, professionally, and provide precise data insights and actionable next steps.',
      'If the user asks to create or update CRM entities (projects, tasks, leads, deals, orders, feed posts, client AI access, or notifications), include a fenced ```crm_actions_json code block containing an array of action objects:',
      '[',
      '  {',
      '    "actionType": "create_project" | "create_task" | "update_project_status" | "update_task_status" | "create_lead" | "create_deal" | "update_order_status" | "set_client_ai_access" | "publish_feed_post" | "broadcast_notification",',
      '    "params": { ... }',
      '  }',
      ']',
    ].join('\n');

    try {
      const ai = new GoogleGenAI({
        apiKey: geminiApiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });
      const transcript = messages.map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content}`).join('\n\n');
      const fullInput = `${systemPrompt}\n\nConversation:\n${transcript}\n\nAssistant:`;

      const interaction = await ai.interactions.create({
        model: modelId.includes('gemini') ? modelId : 'gemini-4-hydrogen',
        input: fullInput,
        tools: [{ type: 'google_search' }],
        store: false,
      });

      const reply = (interaction.output_text || '').trim();
      let actions: any[] = [];
      const fenced = reply.match(/```(?:crm_actions_json|json)\s*([\s\S]*?)```/i);
      if (fenced) {
        try {
          const parsed = JSON.parse(fenced[1].trim());
          if (Array.isArray(parsed)) actions = parsed;
        } catch {
          // ignore parse error
        }
      }

      res.json({
        ok: true,
        reply,
        modelLabel: modelId.includes('hydrogen') ? 'Gemini 4 Hydrogen' : 'Gemini 4 Flash',
        actions,
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message.slice(0, 240) : 'Admin AI Assistant error.',
      });
    }
  });

  // Client Free-Model AI Assistant endpoint
  app.post('/api/ai-assistant/client/chat', requireVerifiedApprovedClient, async (req, res) => {
    const geminiApiKey = (process.env.GEMINI_API_KEY || '').trim();
    if (!geminiApiKey || geminiApiKey === 'MY_GEMINI_API_KEY') {
      res.status(400).json({ ok: false, error: 'GEMINI_API_KEY is not configured in server Secrets.' });
      return;
    }
    const body = (req.body ?? {}) as { modelId?: unknown; messages?: unknown };
    const requestedModel = typeof body.modelId === 'string' && body.modelId.trim() ? body.modelId.trim() : 'gemini-helium';
    const freeModels = new Set(['gemini-helium', 'gemini-4-hydrogen', 'gemini-3.5-flash-lite']);
    const modelId = freeModels.has(requestedModel) ? requestedModel : 'gemini-helium';

    const rawMessages = Array.isArray(body.messages) ? body.messages : [];
    const messages = rawMessages.slice(-12).map((m: any) => ({
      role: m.role === 'user' ? 'user' : 'assistant',
      content: String(m.content || '').trim().slice(0, 4000),
    }));

    const systemPrompt = [
      'You are the Free Client AI Assistant for IGDMA Agency clients.',
      'Your job is to help verified clients effortlessly create projects (which are submitted for agency approval), create action tasks, draft messages for iChat support, and explain their deliverables clearly.',
      'Keep answers helpful, friendly, and practical.',
      'Whenever the client wants to create a project, task, or send a message, include a fenced ```client_actions_json code block with an array of action objects:',
      '[',
      '  {',
      '    "actionType": "create_project" | "create_task" | "send_message",',
      '    "title": "...",',
      '    "description": "...",',
      '    "budgetUsd": 500,',
      '    "billingCycle": "one-time" | "monthly",',
      '    "priority": "Medium" | "High",',
      '    "dueDate": "YYYY-MM-DD",',
      '    "messageText": "..."',
      '  }',
      ']',
    ].join('\n');

    try {
      const ai = new GoogleGenAI({
        apiKey: geminiApiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });
      const transcript = messages.map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content}`).join('\n\n');
      const fullInput = `${systemPrompt}\n\nConversation:\n${transcript}\n\nAssistant:`;

      const interaction = await ai.interactions.create({
        model: modelId,
        input: fullInput,
        store: false,
      });

      const reply = (interaction.output_text || '').trim();
      let actions: any[] = [];
      const fenced = reply.match(/```(?:client_actions_json|json)\s*([\s\S]*?)```/i);
      if (fenced) {
        try {
          const parsed = JSON.parse(fenced[1].trim());
          if (Array.isArray(parsed)) actions = parsed;
        } catch {
          // ignore parse error
        }
      }

      res.json({
        ok: true,
        reply,
        modelLabel: modelId === 'gemini-4-hydrogen' ? 'Gemini 4 Hydrogen' : modelId === 'gemini-3.5-flash-lite' ? 'Gemini 3.5 Flash Lite' : 'Gemini 4 Flash',
        actions,
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message.slice(0, 240) : 'Client AI Assistant error.',
      });
    }
  });

  // Smart shareable Feed post URL: opens iClient APK on Android if installed, otherwise opens browser
  app.get('/post/:postId', (req: Request, res: Response) => {
    const rawId = String(req.params.postId || '').trim();
    if (!/^[A-Za-z0-9_-]{3,120}$/.test(rawId)) {
      res.redirect(302, '/feed');
      return;
    }

    const encodedId = encodeURIComponent(rawId);
    const configuredBase = (process.env.PUBLIC_APP_URL || process.env.APP_URL || '').trim().replace(/\/+$/, '');
    const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
    const host = String(req.headers['x-forwarded-host'] || req.get('host') || '').split(',')[0].trim();
    const safeOrigin = /^https?:\/\/[A-Za-z0-9.:-]+$/.test(configuredBase)
      ? configuredBase
      : `${proto === 'http' ? 'http' : 'https'}://${host}`;
    const browserUrl = `${safeOrigin}/feed?post=${encodedId}`;
    const apkSchemeUrl = `iclient://feed?post=${encodedId}`;
    const intentUrl = `intent://feed?post=${encodedId}#Intent;scheme=iclient;package=com.igdma.client;S.browser_fallback_url=${encodeURIComponent(browserUrl)};end`;

    const escapeHtml = (s: string) =>
      s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

    const safeBrowserAttr = escapeHtml(browserUrl);
    const safeApkAttr = escapeHtml(apkSchemeUrl);
    const safeIntentJson = JSON.stringify(intentUrl);
    const safeBrowserJson = JSON.stringify(browserUrl);

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.send(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>IGDMA Feed Post · iClient</title>
  <meta name="description" content="View this shared insight in the iClient app or in your browser." />
  <meta property="og:title" content="IGDMA Feed Post" />
  <meta property="og:description" content="Tap to open this post in the iClient app or continue in your browser." />
  <meta property="og:type" content="article" />
  <meta property="og:url" content="${escapeHtml(`${safeOrigin}/post/${encodedId}`)}" />
  <style>
    body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#f8fafc;color:#0f172a;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;padding:20px;box-sizing:border-box}
    .card{width:100%;max-width:380px;background:#fff;border:1px solid #e2e8f0;border-radius:20px;padding:28px 24px;text-align:center;box-shadow:0 8px 24px rgba(15,23,42,.06)}
    .badge{display:inline-flex;align-items:center;justify-content:center;width:48px;height:48px;border-radius:14px;background:#2563eb;color:#fff;font-weight:800;font-size:16px;margin-bottom:16px}
    h1{font-size:18px;margin:0 0 8px}
    p{font-size:13px;color:#64748b;margin:0 0 22px;line-height:1.5}
    .btn{display:flex;align-items:center;justify-content:center;height:44px;border-radius:999px;text-decoration:none;font-size:13px;font-weight:600;margin-bottom:10px}
    .btn-primary{background:#2563eb;color:#fff}
    .btn-secondary{background:#f1f5f9;color:#0f172a;border:1px solid #e2e8f0}
  </style>
</head>
<body>
  <div class="card">
    <div class="badge">IG</div>
    <h1>Opening Shared Post</h1>
    <p>If you have the iClient app installed on Android, it will open automatically. Otherwise, continue in your browser.</p>
    <a class="btn btn-primary" href="${safeApkAttr}">Open in iClient App</a>
    <a class="btn btn-secondary" href="${safeBrowserAttr}">Continue in Browser</a>
  </div>
  <script>
    (function () {
      var ua = navigator.userAgent || '';
      var isAndroid = /Android/i.test(ua);
      var browserUrl = ${safeBrowserJson};
      if (isAndroid) {
        window.location.replace(${safeIntentJson});
        setTimeout(function () {
          if (!document.hidden) window.location.replace(browserUrl);
        }, 1200);
      } else {
        window.location.replace(browserUrl);
      }
    })();
  </script>
</body>
</html>`);
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(
      express.static(distDir, {
        index: false,
        setHeaders: (res, filePath) => {
          if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          } else if (filePath.endsWith('.html')) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      }),
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const rawPort = (process.env.PORT || '').trim();
  const isSocket = Boolean(rawPort && !/^\d+$/.test(rawPort));
  const listenTarget = isSocket ? rawPort : Number(rawPort) || PORT;

  const onListening = () => {
    const provider = getDbProvider();
    console.log(
      `IGDMA server ready (${IS_PROD ? 'production' : 'development'}, db=${provider}) on ${
        isSocket ? rawPort : `http://localhost:${listenTarget}`
      }`,
    );
  };

  const server = isSocket
    ? app.listen(rawPort, onListening)
    : app.listen(Number(listenTarget), '0.0.0.0', onListening);

  const shutdown = () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

void bootstrap();
