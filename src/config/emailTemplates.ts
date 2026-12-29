export interface EmailTemplateDesignRow {
  label: string;
  value: string;
}

export interface EmailTemplateDesign {
  badge: string;
  accentHex: string;
  headerBgHex: string;
  heading: string;
  bodyText: string;
  calloutTitle: string;
  calloutText: string;
  rows: EmailTemplateDesignRow[];
  showCta: boolean;
  ctaLabel: string;
  ctaUrl: string;
  footerNote: string;
}

export interface EmailTemplate {
  id: string;
  name: string;
  category: string;
  subject: string;
  html: string;
  plainText: string;
  isCustom?: boolean;
  design?: EmailTemplateDesign;
}

export interface EmailTemplateVars {
  recipient_name: string;
  agency_name: string;
  project_name: string;
  amount: string;
  due_date: string;
  cta_label: string;
  cta_url: string;
}

export const ACCENT_COLOR_PRESETS: { name: string; hex: string }[] = [
  { name: 'Cobalt', hex: '#2563eb' },
  { name: 'Indigo', hex: '#4f46e5' },
  { name: 'Emerald', hex: '#059669' },
  { name: 'Teal', hex: '#0d9488' },
  { name: 'Amber', hex: '#b45309' },
  { name: 'Slate', hex: '#0f172a' },
  { name: 'Rose', hex: '#be123c' },
];

export const HEADER_BG_PRESETS: { name: string; hex: string; light?: boolean }[] = [
  { name: 'Midnight', hex: '#0f172a' },
  { name: 'Charcoal', hex: '#1e293b' },
  { name: 'Navy', hex: '#1e3a8a' },
  { name: 'Forest', hex: '#064e3b' },
  { name: 'White', hex: '#ffffff', light: true },
];

export const DEFAULT_TEMPLATE_VARS: EmailTemplateVars = {
  recipient_name: 'Alex Morgan',
  agency_name: 'IGDMA Agency',
  project_name: 'Q1 Growth Campaign',
  amount: '$2,400.00',
  due_date: 'Jan 15, 2027',
  cta_label: 'Sign In to Workspace',
  cta_url: 'https://igdma-agency-crm.ai.studio/',
};

function escapeHtml(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeHexColor(hex: string, fallback: string): string {
  const clean = (hex || '').trim();
  return /^#[0-9a-fA-F]{6}$/.test(clean) ? clean : fallback;
}

function sanitizeHref(url: string): string {
  const clean = (url || '').trim();
  if (/^\{\{\s*[a-z_]+\s*\}\}$/i.test(clean)) return clean;
  try {
    const parsed = new URL(clean);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return clean;
  } catch {
    return '#';
  }
  return '#';
}

export function applyTemplateVars(raw: string, vars: EmailTemplateVars, escapeValues = false): string {
  return raw.replace(/\{\{\s*([a-z_]+)\s*\}\}/gi, (match, key: string) => {
    const k = key.toLowerCase() as keyof EmailTemplateVars;
    if (!(k in vars)) return match;
    const val = vars[k] || '';
    if (k === 'cta_url') {
      const safe = sanitizeHref(val);
      return escapeValues ? escapeHtml(safe) : safe;
    }
    return escapeValues ? escapeHtml(val) : val;
  });
}

function formatBodyTextToHtml(bodyText: string): string {
  const blocks = String(bodyText || '')
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean);

  if (!blocks.length) {
    return '<p style="margin:0;">Write your email message here.</p>';
  }

  return blocks
    .map((block, idx) => {
      const isLast = idx === blocks.length - 1;
      const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
      const isBullet = lines.length > 0 && lines.every((l) => l.startsWith('- ') || l.startsWith('* '));
      const mb = isLast ? '0' : '14px';

      if (isBullet) {
        const items = lines
          .map((l) => `<li style="margin:0 0 6px;">${escapeHtml(l.replace(/^[-*]\s+/, ''))}</li>`)
          .join('');
        return `<ul style="margin:0 0 ${mb};padding-left:20px;color:#334155;">${items}</ul>`;
      }

      return `<p style="margin:0 0 ${mb};">${lines.map((l) => escapeHtml(l)).join('<br/>')}</p>`;
    })
    .join('\n');
}

export function createBlankTemplateDesign(agencyName = 'IGDMA Agency'): EmailTemplateDesign {
  return {
    badge: 'Update',
    accentHex: '#2563eb',
    headerBgHex: '#0f172a',
    heading: 'Hello, {{recipient_name}}',
    bodyText:
      'Thank you for working with ' +
      agencyName +
      '. Here is a quick update regarding {{project_name}}.\n\nReply directly to this email if you have any questions or would like to schedule a call.',
    calloutTitle: '',
    calloutText: '',
    rows: [],
    showCta: true,
    ctaLabel: '{{cta_label}}',
    ctaUrl: '{{cta_url}}',
    footerNote: 'Sent by {{agency_name}}. Reply directly to this email if you have any questions.',
  };
}

export function buildEmailHtmlFromDesign(design: EmailTemplateDesign): string {
  const accentHex = sanitizeHexColor(design.accentHex, '#2563eb');
  const headerBgHex = sanitizeHexColor(design.headerBgHex, '#0f172a');
  const isLightHeader = headerBgHex.toLowerCase() === '#ffffff';
  const headerTextColor = isLightHeader ? '#0f172a' : '#ffffff';
  const headerBadgeColor = isLightHeader ? '#64748b' : '#94a3b8';
  const headerBorder = isLightHeader ? 'border-bottom:1px solid #e2e8f0;' : '';

  const rowsClean = (design.rows || []).filter((r) => r.label.trim() || r.value.trim()).slice(0, 8);
  const rowsBlock = rowsClean.length
    ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:18px 0;border:1px solid #e2e8f0;border-radius:8px;overflow:hidden;">
${rowsClean
  .map((row, idx) => {
    const bg = idx % 2 === 0 ? 'background:#f8fafc;' : 'background:#ffffff;';
    const border = idx === rowsClean.length - 1 ? '' : 'border-bottom:1px solid #e2e8f0;';
    return `  <tr style="${bg}">
    <td style="padding:11px 16px;font-size:12px;color:#64748b;${border}">${escapeHtml(row.label)}</td>
    <td style="padding:11px 16px;font-size:13px;font-weight:600;color:#0f172a;text-align:right;${border}">${escapeHtml(row.value)}</td>
  </tr>`;
  })
  .join('\n')}
</table>`
    : '';

  const hasCallout = Boolean(design.calloutTitle.trim() || design.calloutText.trim());
  const calloutBlock = hasCallout
    ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:18px 0;background:#f8fafc;border:1px solid #e2e8f0;border-left:3px solid ${accentHex};border-radius:8px;">
  <tr>
    <td style="padding:14px 18px;font-size:13px;line-height:1.65;color:#1e293b;">
      ${design.calloutTitle.trim() ? `<div style="font-size:12px;font-weight:700;color:#0f172a;margin-bottom:4px;">${escapeHtml(design.calloutTitle)}</div>` : ''}
      ${escapeHtml(design.calloutText).replace(/\r\n/g, '\n').replace(/\n/g, '<br/>')}
    </td>
  </tr>
</table>`
    : '';

  const bodyHtml = [formatBodyTextToHtml(design.bodyText), calloutBlock, rowsBlock].filter(Boolean).join('\n');

  const safeHref = escapeHtml(sanitizeHref(design.ctaUrl || '{{cta_url}}'));
  const ctaBlock =
    design.showCta && design.ctaLabel.trim()
      ? `<tr>
            <td style="padding:8px 32px 28px;">
              <a href="${safeHref}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:12px 24px;background:${accentHex};color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;border-radius:8px;">
                ${escapeHtml(design.ctaLabel)}
              </a>
            </td>
          </tr>`
      : '';

  const footerText = design.footerNote.trim()
    ? escapeHtml(design.footerNote)
    : 'Sent by {{agency_name}}. Reply directly to this email if you have any questions.';

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtml(design.heading || 'Email Message')}</title>
</head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f1f5f9;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
          <tr>
            <td style="padding:20px 32px;background:${headerBgHex};${headerBorder}color:${headerTextColor};">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                <tr>
                  <td style="font-size:15px;font-weight:700;letter-spacing:0.01em;color:${headerTextColor};">{{agency_name}}</td>
                  <td align="right" style="font-size:11px;font-weight:600;letter-spacing:0.06em;text-transform:uppercase;color:${headerBadgeColor};">${escapeHtml(design.badge || '')}</td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:32px 32px 12px;">
              <h1 style="margin:0;font-size:22px;line-height:1.3;font-weight:700;color:#0f172a;">${escapeHtml(design.heading)}</h1>
            </td>
          </tr>
          <tr>
            <td style="padding:4px 32px 20px;font-size:14px;line-height:1.65;color:#334155;">
              ${bodyHtml}
            </td>
          </tr>
          ${ctaBlock}
          <tr>
            <td style="padding:18px 32px;background:#f8fafc;border-top:1px solid #e2e8f0;font-size:12px;line-height:1.5;color:#64748b;">
              ${footerText}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export function buildPlainTextFromDesign(design: EmailTemplateDesign): string {
  const parts: string[] = [];
  if (design.heading.trim()) parts.push(design.heading.trim());
  if (design.bodyText.trim()) parts.push(design.bodyText.trim());
  if (design.calloutTitle.trim() || design.calloutText.trim()) {
    parts.push([design.calloutTitle.trim(), design.calloutText.trim()].filter(Boolean).join('\n'));
  }
  const rowsClean = (design.rows || []).filter((r) => r.label.trim() || r.value.trim());
  if (rowsClean.length) {
    parts.push(rowsClean.map((r) => `${r.label}: ${r.value}`).join('\n'));
  }
  if (design.showCta && design.ctaLabel.trim()) {
    parts.push(`${design.ctaLabel.trim()}: ${design.ctaUrl.trim() || '{{cta_url}}'}`);
  }
  if (design.footerNote.trim()) parts.push(design.footerNote.trim());
  return parts.join('\n\n');
}

const WELCOME_DESIGN: EmailTemplateDesign = {
  badge: 'Onboarding',
  accentHex: '#2563eb',
  headerBgHex: '#0f172a',
  heading: 'Welcome aboard, {{recipient_name}}',
  bodyText:
    'We are thrilled to partner with you on {{project_name}}. Your workspace is ready so you can track deliverables, approve tasks, and message our team in real time.\n\nHave questions before our kick-off call? Just reply directly to this email.',
  calloutTitle: 'Quick Onboarding Checklist',
  calloutText:
    '1. Sign in with your verified email address\n2. Upload brand guidelines & key assets\n3. Review your kick-off milestones & timeline',
  rows: [],
  showCta: true,
  ctaLabel: '{{cta_label}}',
  ctaUrl: '{{cta_url}}',
  footerNote: 'Sent by {{agency_name}}. Reply directly to this email if you have any questions.',
};

const INVOICE_DESIGN: EmailTemplateDesign = {
  badge: 'Billing',
  accentHex: '#0f172a',
  headerBgHex: '#0f172a',
  heading: 'Friendly invoice reminder',
  bodyText:
    'Hi {{recipient_name}}, here is a quick summary of your upcoming invoice for {{project_name}}.\n\nIf payment has already been sent, please disregard this reminder or reply with your reference ID.',
  calloutTitle: '',
  calloutText: '',
  rows: [
    { label: 'Project', value: '{{project_name}}' },
    { label: 'Amount Due', value: '{{amount}}' },
    { label: 'Due Date', value: '{{due_date}}' },
  ],
  showCta: true,
  ctaLabel: 'View Invoice',
  ctaUrl: '{{cta_url}}',
  footerNote: 'Sent by {{agency_name}} Billing. Reply directly to this email with any questions.',
};

const PROPOSAL_DESIGN: EmailTemplateDesign = {
  badge: 'Proposal',
  accentHex: '#4f46e5',
  headerBgHex: '#0f172a',
  heading: 'Your proposal is ready',
  bodyText:
    'Hi {{recipient_name}},\n\nWe have prepared a custom scope, delivery timeline, and investment breakdown for {{project_name}}.\n\nOpen the link below to approve, leave feedback, or schedule a quick walkthrough.',
  calloutTitle: 'Estimated Investment',
  calloutText: '{{amount}} — valid through {{due_date}}',
  rows: [],
  showCta: true,
  ctaLabel: 'Review Proposal',
  ctaUrl: '{{cta_url}}',
  footerNote: 'Sent by {{agency_name}}. Reply directly to this email if you have any questions.',
};

const REPORT_DESIGN: EmailTemplateDesign = {
  badge: 'Report',
  accentHex: '#059669',
  headerBgHex: '#0f172a',
  heading: 'Monthly performance snapshot',
  bodyText:
    'Hi {{recipient_name}}, here is the latest progress update for {{project_name}}.\n\nOpen your portal for full task notes, creative assets, and next month priorities.',
  calloutTitle: 'Highlights This Month',
  calloutText: 'Campaign delivery is on schedule and conversion insights are ready to review.',
  rows: [
    { label: 'Organic Traffic', value: '+28%' },
    { label: 'Blended ROAS', value: '4.2x' },
    { label: 'On-Time Delivery', value: '100%' },
  ],
  showCta: true,
  ctaLabel: 'Open Full Report',
  ctaUrl: '{{cta_url}}',
  footerNote: 'Sent by {{agency_name}}. Reply directly to this email if you have any questions.',
};

const APPROVAL_DESIGN: EmailTemplateDesign = {
  badge: 'Approval',
  accentHex: '#0d9488',
  headerBgHex: '#0f172a',
  heading: 'Deliverable ready for your review',
  bodyText:
    'Hi {{recipient_name}},\n\nOur team has completed the next milestone for {{project_name}} and moved it to Client Review.\n\nPlease share your approval or feedback by {{due_date}} so we can keep your launch timeline right on schedule.',
  calloutTitle: '',
  calloutText: '',
  rows: [],
  showCta: true,
  ctaLabel: 'Review & Approve',
  ctaUrl: '{{cta_url}}',
  footerNote: 'Sent by {{agency_name}}. Reply directly to this email if you have any questions.',
};

const ANNOUNCEMENT_DESIGN: EmailTemplateDesign = {
  badge: 'Update',
  accentHex: '#2563eb',
  headerBgHex: '#0f172a',
  heading: 'An update from {{agency_name}}',
  bodyText:
    'Hi {{recipient_name}},\n\nWe are reaching out with a quick update regarding your account and upcoming milestones for {{project_name}}.\n\nClick Edit to customize this message, colors, callout box, or button anytime.',
  calloutTitle: '',
  calloutText: '',
  rows: [],
  showCta: true,
  ctaLabel: '{{cta_label}}',
  ctaUrl: '{{cta_url}}',
  footerNote: 'Sent by {{agency_name}}. Reply directly to this email if you have any questions.',
};

export const STARTER_EMAIL_TEMPLATES: EmailTemplate[] = [
  {
    id: 'tpl_welcome_onboarding',
    name: 'Client Welcome & Onboarding',
    category: 'Onboarding',
    subject: 'Welcome to {{agency_name}} — Let’s launch {{project_name}}',
    plainText: buildPlainTextFromDesign(WELCOME_DESIGN),
    html: buildEmailHtmlFromDesign(WELCOME_DESIGN),
    design: WELCOME_DESIGN,
  },
  {
    id: 'tpl_invoice_reminder',
    name: 'Invoice & Payment Reminder',
    category: 'Billing',
    subject: 'Invoice reminder for {{project_name}} — {{amount}} due {{due_date}}',
    plainText: buildPlainTextFromDesign(INVOICE_DESIGN),
    html: buildEmailHtmlFromDesign(INVOICE_DESIGN),
    design: INVOICE_DESIGN,
  },
  {
    id: 'tpl_proposal_followup',
    name: 'Project Proposal Ready',
    category: 'Sales',
    subject: 'Proposal ready for review: {{project_name}}',
    plainText: buildPlainTextFromDesign(PROPOSAL_DESIGN),
    html: buildEmailHtmlFromDesign(PROPOSAL_DESIGN),
    design: PROPOSAL_DESIGN,
  },
  {
    id: 'tpl_monthly_report',
    name: 'Monthly Growth Report',
    category: 'Reporting',
    subject: 'Monthly Performance Update — {{project_name}}',
    plainText: buildPlainTextFromDesign(REPORT_DESIGN),
    html: buildEmailHtmlFromDesign(REPORT_DESIGN),
    design: REPORT_DESIGN,
  },
  {
    id: 'tpl_task_approval',
    name: 'Deliverable Ready for Approval',
    category: 'Delivery',
    subject: 'Action needed: Review deliverable for {{project_name}}',
    plainText: buildPlainTextFromDesign(APPROVAL_DESIGN),
    html: buildEmailHtmlFromDesign(APPROVAL_DESIGN),
    design: APPROVAL_DESIGN,
  },
  {
    id: 'tpl_announcement',
    name: 'Agency Update / Announcement',
    category: 'General',
    subject: 'Important update from {{agency_name}}',
    plainText: buildPlainTextFromDesign(ANNOUNCEMENT_DESIGN),
    html: buildEmailHtmlFromDesign(ANNOUNCEMENT_DESIGN),
    design: ANNOUNCEMENT_DESIGN,
  },
];
