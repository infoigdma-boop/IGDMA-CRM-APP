import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import nodemailer from 'nodemailer';
import type { Request, Response, NextFunction } from 'express';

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

    if (role !== 'Owner') {
      const dbId = FIREBASE_CFG.firestoreDatabaseId || '(default)';
      const docUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
        FIREBASE_CFG.projectId,
      )}/databases/${encodeURIComponent(dbId)}/documents/crm_users/${encodeURIComponent(uid)}`;
      const roleRes = await fetch(docUrl, {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      if (roleRes.ok) {
        const docJson = (await roleRes.json()) as {
          fields?: { role?: { stringValue?: string } };
        };
        const fetchedRole = docJson.fields?.role?.stringValue;
        if (fetchedRole) role = fetchedRole;
      }
    }

    const isOwnerOrAdmin = role === 'Owner' || role === 'Admin';
    const isStaff = role !== 'Client';
    return {
      caller: { uid, email, role, isOwnerOrAdmin, isStaff },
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
    res.status(403).json({ ok: false, error: 'Only Owner and Admin roles can manage SMTP.' });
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
    res.status(403).json({ ok: false, error: 'Only staff accounts can send agency emails.' });
    return;
  }
  res.locals.caller = result.caller;
  next();
}

async function bootstrap() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '256kb' }));

  // Health check
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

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
    admin_broadcast: { badge: 'Announcement', accent: '#2563eb' },
  };

  const ALLOWED_CTA_TABS = new Set([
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

  const DEFAULT_WORKSPACE_URL = 'https://igdma-agency-crm.ai.studio';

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
    return `${origin}/#/${tabSlug}`;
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

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`IGDMA server listening on http://localhost:${PORT}`);
  });
}

void bootstrap();
