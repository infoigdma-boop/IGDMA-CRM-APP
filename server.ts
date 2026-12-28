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
