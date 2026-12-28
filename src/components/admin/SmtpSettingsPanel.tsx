import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookmarkPlus,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Code2,
  Columns2,
  Copy,
  Eye,
  Mail,
  Monitor,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Send,
  ShieldCheck,
  Smartphone,
  Trash2,
} from 'lucide-react';
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from '../../config/firebase';
import { useAuth } from '../../context/AuthContext';
import { useSiteConfig } from '../../context/SiteConfigContext';
import { useToast } from '../ui/Toast';
import { Modal } from '../ui/Modal';
import { clampStr, makeId, writeAuditLog } from '../../services/firestoreService';
import {
  getSmtpStatus,
  sendSmtpTestEmail,
  verifySmtpConnection,
  type SmtpStatusResponse,
} from '../../services/smtpService';
import {
  ACCENT_COLOR_PRESETS,
  applyTemplateVars,
  buildEmailHtmlFromDesign,
  buildPlainTextFromDesign,
  createBlankTemplateDesign,
  DEFAULT_TEMPLATE_VARS,
  HEADER_BG_PRESETS,
  STARTER_EMAIL_TEMPLATES,
  type EmailTemplate,
  type EmailTemplateDesign,
  type EmailTemplateVars,
} from '../../config/emailTemplates';

const SECRET_VARS = [
  { key: 'SMTP_HOST', required: true },
  { key: 'SMTP_USER', required: true },
  { key: 'SMTP_PASS', required: true },
  { key: 'SMTP_PORT', required: false },
  { key: 'SMTP_SECURE', required: false },
  { key: 'SMTP_FROM_NAME', required: false },
  { key: 'SMTP_FROM_EMAIL', required: false },
];

const MERGE_FIELDS: { key: keyof EmailTemplateVars; label: string }[] = [
  { key: 'recipient_name', label: 'Recipient Name' },
  { key: 'agency_name', label: 'Agency Name' },
  { key: 'project_name', label: 'Project Name' },
  { key: 'amount', label: 'Amount' },
  { key: 'due_date', label: 'Due Date' },
  { key: 'cta_label', label: 'Button Label' },
  { key: 'cta_url', label: 'Button URL' },
];

type EditorMode = 'edit' | 'view' | 'code' | 'split';

function cloneDesign(design?: EmailTemplateDesign, agencyName?: string): EmailTemplateDesign {
  const base = design || createBlankTemplateDesign(agencyName);
  return {
    ...base,
    rows: (base.rows || []).map((r) => ({ label: r.label, value: r.value })),
  };
}

export const SmtpSettingsPanel: React.FC = () => {
  const { profile } = useAuth();
  const { config } = useSiteConfig();
  const { showToast } = useToast();

  const agencyLabel = config.branding.agencyName || config.branding.wordmark || DEFAULT_TEMPLATE_VARS.agency_name;

  // SMTP server status
  const [status, setStatus] = useState<SmtpStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [showSetup, setShowSetup] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [verifyFeedback, setVerifyFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  // Template library (starter + custom saved in Firestore)
  const [customTemplates, setCustomTemplates] = useState<EmailTemplate[]>([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>(STARTER_EMAIL_TEMPLATES[0].id);
  const [isCreatingNew, setIsCreatingNew] = useState(false);

  // Composer & Template Editor state
  const [templateNameDraft, setTemplateNameDraft] = useState(STARTER_EMAIL_TEMPLATES[0].name);
  const [templateCategoryDraft, setTemplateCategoryDraft] = useState(STARTER_EMAIL_TEMPLATES[0].category);
  const [designDraft, setDesignDraft] = useState<EmailTemplateDesign>(() =>
    cloneDesign(STARTER_EMAIL_TEMPLATES[0].design, agencyLabel),
  );
  const [customCodeDiverged, setCustomCodeDiverged] = useState(false);

  const [recipientEmail, setRecipientEmail] = useState(profile?.email || '');
  const [subjectDraft, setSubjectDraft] = useState(STARTER_EMAIL_TEMPLATES[0].subject);
  const [htmlDraft, setHtmlDraft] = useState(STARTER_EMAIL_TEMPLATES[0].html);
  const [plainDraft, setPlainDraft] = useState(STARTER_EMAIL_TEMPLATES[0].plainText);
  const [showPlainText, setShowPlainText] = useState(false);

  const [vars, setVars] = useState<EmailTemplateVars>({
    ...DEFAULT_TEMPLATE_VARS,
    agency_name: agencyLabel,
  });
  const [showVars, setShowVars] = useState(false);
  const [showExtras, setShowExtras] = useState(false);

  const [editorMode, setEditorMode] = useState<EditorMode>('edit');
  const [previewWidth, setPreviewWidth] = useState<'desktop' | 'mobile'>('desktop');

  // Save/Delete custom template modals
  const [saveModalOpen, setSaveModalOpen] = useState(false);
  const [newTplName, setNewTplName] = useState('');
  const [newTplCategory, setNewTplCategory] = useState('Custom');
  const [savingTpl, setSavingTpl] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<EmailTemplate | null>(null);
  const [deletingTpl, setDeletingTpl] = useState(false);

  // Send state
  const [sending, setSending] = useState(false);
  const [sendFeedback, setSendFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const codeTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const bodyTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (profile?.email && !recipientEmail) setRecipientEmail(profile.email);
  }, [profile?.email, recipientEmail]);

  useEffect(() => {
    setVars((prev) => ({
      ...prev,
      agency_name: config.branding.wordmark || prev.agency_name,
    }));
  }, [config.branding.wordmark]);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    try {
      const res = await getSmtpStatus();
      setStatus(res);
      setShowSetup(!res.configured);
    } catch (err) {
      setStatus(null);
      setShowSetup(true);
      showToast('Could not reach mail service', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  const loadCustomTemplates = useCallback(async () => {
    try {
      const snap = await getDoc(doc(db, 'crm_settings', 'email_templates'));
      if (snap.exists()) {
        const list = snap.data()?.templates;
        if (Array.isArray(list)) {
          setCustomTemplates(
            list
              .filter((t): t is EmailTemplate => Boolean(t && t.id && t.name && t.html))
              .map((t) => ({ ...t, isCustom: true })),
          );
        }
      }
    } catch {
      // Non-blocking if not yet created
    }
  }, []);

  useEffect(() => {
    void loadStatus();
    void loadCustomTemplates();
  }, [loadStatus, loadCustomTemplates]);

  const allTemplates = useMemo(
    () => [...STARTER_EMAIL_TEMPLATES, ...customTemplates],
    [customTemplates],
  );

  const activeTemplate = useMemo(
    () => (isCreatingNew ? null : allTemplates.find((t) => t.id === selectedTemplateId) || STARTER_EMAIL_TEMPLATES[0]),
    [allTemplates, selectedTemplateId, isCreatingNew],
  );

  const isEditingCustom = Boolean(activeTemplate?.isCustom && !isCreatingNew);

  const isDirty = useMemo(() => {
    if (isCreatingNew) return true;
    if (!activeTemplate) return false;
    return (
      subjectDraft !== activeTemplate.subject ||
      htmlDraft !== activeTemplate.html ||
      plainDraft !== (activeTemplate.plainText || '') ||
      (isEditingCustom &&
        (templateNameDraft.trim() !== activeTemplate.name ||
          templateCategoryDraft.trim() !== activeTemplate.category))
    );
  }, [
    isCreatingNew,
    activeTemplate,
    subjectDraft,
    htmlDraft,
    plainDraft,
    isEditingCustom,
    templateNameDraft,
    templateCategoryDraft,
  ]);

  const renderedSubject = useMemo(
    () => applyTemplateVars(subjectDraft, vars, false),
    [subjectDraft, vars],
  );

  const renderedHtml = useMemo(
    () => applyTemplateVars(htmlDraft, vars, true),
    [htmlDraft, vars],
  );

  const renderedPlain = useMemo(
    () => applyTemplateVars(plainDraft, vars, false),
    [plainDraft, vars],
  );

  const applyDesignChange = useCallback(
    (updater: (prev: EmailTemplateDesign) => EmailTemplateDesign) => {
      setDesignDraft((prev) => {
        const next = updater(prev);
        setHtmlDraft(buildEmailHtmlFromDesign(next));
        setPlainDraft(buildPlainTextFromDesign(next));
        setCustomCodeDiverged(false);
        return next;
      });
    },
    [],
  );

  const handleSelectTemplate = (tpl: EmailTemplate, openMode?: EditorMode) => {
    setIsCreatingNew(false);
    setSelectedTemplateId(tpl.id);
    setTemplateNameDraft(tpl.name);
    setTemplateCategoryDraft(tpl.category);
    setSubjectDraft(tpl.subject);
    setHtmlDraft(tpl.html);
    setPlainDraft(tpl.plainText || '');
    const nextDesign = cloneDesign(tpl.design, agencyLabel);
    setDesignDraft(nextDesign);
    setShowExtras(Boolean(nextDesign.calloutTitle || nextDesign.calloutText || nextDesign.rows.length > 0));
    setCustomCodeDiverged(!tpl.design);
    setSendFeedback(null);
    if (openMode) setEditorMode(openMode);
  };

  const handleNewTemplate = () => {
    const fresh = createBlankTemplateDesign(agencyLabel);
    setIsCreatingNew(true);
    setTemplateNameDraft('Untitled Template');
    setTemplateCategoryDraft('Custom');
    setSubjectDraft('Update from {{agency_name}} — {{project_name}}');
    setDesignDraft(fresh);
    setHtmlDraft(buildEmailHtmlFromDesign(fresh));
    setPlainDraft(buildPlainTextFromDesign(fresh));
    setCustomCodeDiverged(false);
    setShowExtras(false);
    setSendFeedback(null);
    setEditorMode('edit');
    showToast('New template draft ready', 'info', 'Customize fields and click Save as Template');
  };

  const handleDuplicateTemplate = () => {
    const baseName = activeTemplate ? `${activeTemplate.name} Copy` : `${templateNameDraft || 'Template'} Copy`;
    setNewTplName(clampStr(baseName, 80));
    setNewTplCategory(clampStr(templateCategoryDraft || 'Custom', 40));
    setSaveModalOpen(true);
  };

  const handleResetTemplate = () => {
    if (isCreatingNew || !activeTemplate) {
      handleSelectTemplate(STARTER_EMAIL_TEMPLATES[0]);
      return;
    }
    handleSelectTemplate(activeTemplate);
    showToast('Template reset to saved version', 'info');
  };

  const handleInsertVariable = (key: keyof EmailTemplateVars, target: 'body' | 'code' = editorMode === 'edit' ? 'body' : 'code') => {
    const token = `{{${key}}}`;
    if (target === 'body' && bodyTextareaRef.current) {
      const el = bodyTextareaRef.current;
      const start = el.selectionStart ?? designDraft.bodyText.length;
      const end = el.selectionEnd ?? designDraft.bodyText.length;
      const nextBody = designDraft.bodyText.slice(0, start) + token + designDraft.bodyText.slice(end);
      applyDesignChange((prev) => ({ ...prev, bodyText: nextBody }));
      requestAnimationFrame(() => {
        el.focus();
        el.setSelectionRange(start + token.length, start + token.length);
      });
      return;
    }
    const el = codeTextareaRef.current;
    if (!el || (editorMode !== 'code' && editorMode !== 'split')) {
      void navigator.clipboard?.writeText(token).catch(() => {});
      showToast(`Copied ${token}`, 'info');
      return;
    }
    const start = el.selectionStart ?? htmlDraft.length;
    const end = el.selectionEnd ?? htmlDraft.length;
    const next = htmlDraft.slice(0, start) + token + htmlDraft.slice(end);
    setHtmlDraft(next);
    setCustomCodeDiverged(true);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + token.length, start + token.length);
    });
  };

  const persistCustomTemplates = async (nextList: EmailTemplate[], summary: string) => {
    if (!profile) return;
    const cleaned = nextList.slice(0, 30).map((t) => {
      const item: Record<string, unknown> = {
        id: clampStr(t.id, 120),
        name: clampStr(t.name, 80),
        category: clampStr(t.category || 'Custom', 40),
        subject: clampStr(t.subject, 160),
        html: t.html.slice(0, 50000),
        plainText: (t.plainText || '').slice(0, 8000),
      };
      if (t.design) {
        item.design = {
          badge: clampStr(t.design.badge, 40),
          accentHex: clampStr(t.design.accentHex, 16),
          headerBgHex: clampStr(t.design.headerBgHex, 16),
          heading: clampStr(t.design.heading, 160),
          bodyText: String(t.design.bodyText || '').slice(0, 6000),
          calloutTitle: clampStr(t.design.calloutTitle, 120),
          calloutText: String(t.design.calloutText || '').slice(0, 1500),
          rows: (t.design.rows || []).slice(0, 8).map((r) => ({
            label: clampStr(r.label, 60),
            value: clampStr(r.value, 120),
          })),
          showCta: Boolean(t.design.showCta),
          ctaLabel: clampStr(t.design.ctaLabel, 60),
          ctaUrl: clampStr(t.design.ctaUrl, 400),
          footerNote: clampStr(t.design.footerNote, 240),
        };
      }
      return item;
    });
    await setDoc(doc(db, 'crm_settings', 'email_templates'), {
      templates: cleaned,
      updatedAt: serverTimestamp(),
      updatedBy: clampStr(profile.email || profile.uid, 200),
    });
    await writeAuditLog({
      action: 'EMAIL_TEMPLATES_UPDATE',
      entityType: 'email_templates',
      entityId: 'email_templates',
      summary,
    });
    setCustomTemplates(cleaned.map((t) => ({ ...(t as unknown as EmailTemplate), isCustom: true })));
  };

  // Overwrite existing custom template in place
  const handleUpdateCurrentTemplate = async () => {
    if (!activeTemplate || !activeTemplate.isCustom) return;
    const cleanName = templateNameDraft.trim() || activeTemplate.name;
    const cleanCat = templateCategoryDraft.trim() || 'Custom';
    setSavingTpl(true);
    try {
      const updated: EmailTemplate = {
        ...activeTemplate,
        name: clampStr(cleanName, 80),
        category: clampStr(cleanCat, 40),
        subject: subjectDraft,
        html: htmlDraft,
        plainText: plainDraft,
        design: customCodeDiverged ? undefined : designDraft,
        isCustom: true,
      };
      const next = customTemplates.map((t) => (t.id === activeTemplate.id ? updated : t));
      await persistCustomTemplates(next, `Updated email template "${updated.name}".`);
      setTemplateNameDraft(updated.name);
      setTemplateCategoryDraft(updated.category);
      showToast('Template changes saved', 'success', updated.name);
    } catch (err) {
      showToast('Could not save changes', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingTpl(false);
    }
  };

  // Open Save as New modal pre-populated with current draft name
  const openSaveAsNewModal = () => {
    const suggested = isCreatingNew
      ? templateNameDraft.trim() || 'Custom Email Template'
      : activeTemplate?.isCustom
        ? `${templateNameDraft.trim() || activeTemplate.name} Copy`
        : `${activeTemplate?.name || 'Custom'} (Edited)`;
    setNewTplName(clampStr(suggested, 80));
    setNewTplCategory(clampStr(templateCategoryDraft || 'Custom', 40));
    setSaveModalOpen(true);
  };

  const handleSaveNewTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTplName.trim()) return;
    setSavingTpl(true);
    try {
      const created: EmailTemplate = {
        id: makeId('etpl'),
        name: clampStr(newTplName.trim(), 80),
        category: clampStr(newTplCategory.trim() || 'Custom', 40),
        subject: subjectDraft,
        html: htmlDraft,
        plainText: plainDraft,
        design: customCodeDiverged ? undefined : designDraft,
        isCustom: true,
      };
      const next = [...customTemplates, created];
      await persistCustomTemplates(next, `Saved new email template "${created.name}".`);
      setIsCreatingNew(false);
      setSelectedTemplateId(created.id);
      setTemplateNameDraft(created.name);
      setTemplateCategoryDraft(created.category);
      setNewTplName('');
      setSaveModalOpen(false);
      showToast('Template saved to cloud', 'success', created.name);
    } catch (err) {
      showToast('Could not save template', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingTpl(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeletingTpl(true);
    try {
      const next = customTemplates.filter((t) => t.id !== deleteTarget.id);
      await persistCustomTemplates(next, `Deleted email template "${deleteTarget.name}".`);
      if (selectedTemplateId === deleteTarget.id) {
        handleSelectTemplate(STARTER_EMAIL_TEMPLATES[0]);
      }
      setDeleteTarget(null);
      showToast('Template deleted', 'success');
    } catch {
      showToast('Could not delete template', 'error');
    } finally {
      setDeletingTpl(false);
    }
  };

  const handleCopy = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showToast(`Copied ${label}`, 'info');
    } catch {
      showToast('Copy not supported in this browser', 'info');
    }
  };

  const handleVerify = async () => {
    setVerifying(true);
    setVerifyFeedback(null);
    try {
      const res = await verifySmtpConnection();
      setVerifyFeedback({ ok: true, text: res.message || 'SMTP connection verified successfully.' });
      showToast('SMTP connected', 'success', res.message);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Verification failed.';
      setVerifyFeedback({ ok: false, text: msg });
      showToast('SMTP check failed', 'error', msg);
    } finally {
      setVerifying(false);
    }
  };

  const handleSendEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    setSendFeedback(null);
    if (!status?.configured) {
      setSendFeedback({
        ok: false,
        text: `SMTP is not connected yet. Add ${status?.missingFields.join(', ') || 'SMTP_HOST, SMTP_USER, SMTP_PASS'} in Settings → Secrets first, then refresh.`,
      });
      return;
    }
    if (!recipientEmail.trim()) {
      setSendFeedback({ ok: false, text: 'Enter a valid recipient email address.' });
      return;
    }
    setSending(true);
    try {
      await sendSmtpTestEmail({
        to: recipientEmail.trim(),
        subject: renderedSubject.trim() || 'Message from IGDMA',
        message: renderedPlain.trim(),
        html: renderedHtml,
      });
      await writeAuditLog({
        action: 'SMTP_TEMPLATE_SEND',
        entityType: 'smtp',
        entityId: isCreatingNew ? 'draft' : selectedTemplateId,
        summary: `Sent "${templateNameDraft || 'Email'}" template to ${recipientEmail.trim()}.`,
      });
      setSendFeedback({
        ok: true,
        text: `Template email "${renderedSubject}" sent to ${recipientEmail.trim()}. Check your inbox (or spam folder).`,
      });
      showToast('Email sent', 'success', `Delivered to ${recipientEmail.trim()}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to send email.';
      setSendFeedback({ ok: false, text: msg });
      showToast('Failed to send email', 'error', msg);
    } finally {
      setSending(false);
    }
  };

  const isMissingRequired = !loading && status && !status.configured;

  const renderPreviewFrame = (heightClass = 'h-[520px]') => (
    <div className="bg-slate-100 dark:bg-slate-950/70 p-4 flex justify-center overflow-x-auto min-h-[420px]">
      <iframe
        title="Live email template preview"
        sandbox=""
        srcDoc={renderedHtml}
        className={`bg-white border border-slate-200 dark:border-slate-800 rounded-lg shadow-xs ${heightClass} transition-all ${
          previewWidth === 'mobile' ? 'w-[375px] max-w-full' : 'w-full max-w-[660px]'
        }`}
      />
    </div>
  );

  return (
    <div className="space-y-5">
      {/* Live SMTP Status Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div
              className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                status?.configured
                  ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400'
                  : 'bg-amber-50 dark:bg-amber-950/50 text-amber-600 dark:text-amber-400'
              }`}
            >
              <Mail className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                SMTP Mail Server
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {loading
                  ? 'Checking server mail configuration...'
                  : status?.configured
                    ? `Connected · ${status.host}:${status.port} · ${status.fromName} <${status.fromEmail}>`
                    : `Not connected — missing: ${status?.missingFields.join(', ') || 'SMTP_HOST, SMTP_USER, SMTP_PASS'}`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap shrink-0">
            <button
              type="button"
              onClick={() => setShowSetup((v) => !v)}
              className="inline-flex items-center gap-1 px-3 min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              Setup
              {showSetup ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
            <button
              type="button"
              onClick={() => void loadStatus()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 min-h-[36px] rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              type="button"
              onClick={() => void handleVerify()}
              disabled={verifying || !status?.configured}
              className="inline-flex items-center gap-1.5 px-3.5 min-h-[36px] rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-medium disabled:opacity-45"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              {verifying ? 'Checking...' : 'Test Connection'}
            </button>
          </div>
        </div>

        {verifyFeedback && (
          <div
            className={`rounded-lg border px-3.5 py-2.5 flex items-start gap-2 text-xs ${
              verifyFeedback.ok
                ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800 text-red-800 dark:text-red-200'
            }`}
          >
            {verifyFeedback.ok ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <p className="leading-relaxed">{verifyFeedback.text}</p>
          </div>
        )}

        {showSetup && (
          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-3">
            {isMissingRequired && (
              <div className="rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200">
                Add these secrets in AI Studio <strong>Settings → Secrets</strong> (for Gmail, use a 16-character App Password with 2-Step Verification turned on).
              </div>
            )}
            <div className="flex items-center justify-between">
              <p className="text-xs font-medium text-slate-600 dark:text-slate-400">
                Server Environment Variables (passwords never stored in browser)
              </p>
              <button
                type="button"
                onClick={() =>
                  void handleCopy(
                    'SMTP_HOST=smtp.gmail.com\nSMTP_PORT=465\nSMTP_SECURE=true\nSMTP_USER=info.igdma@gmail.com\nSMTP_PASS=\nSMTP_FROM_NAME=IGDMA Workspace\nSMTP_FROM_EMAIL=info.igdma@gmail.com',
                    'Gmail template',
                  )
                }
                className="inline-flex items-center gap-1 px-2.5 h-7 rounded-md border border-slate-200 dark:border-slate-700 text-[11px] font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <Copy className="w-3 h-3" />
                Copy Gmail Template
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5">
              {SECRET_VARS.map((item) => {
                const missing = status?.missingFields.includes(item.key);
                return (
                  <div
                    key={item.key}
                    className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-100 dark:border-slate-800 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                          !status ? 'bg-slate-400' : missing ? 'bg-amber-500' : 'bg-emerald-500'
                        }`}
                      />
                      <code className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {item.key}
                      </code>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleCopy(item.key, item.key)}
                      className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 p-1"
                      aria-label={`Copy ${item.key}`}
                    >
                      <Copy className="w-3 h-3" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Email Template Studio (Visual Edit / View / Code / Split) */}
      <form
        onSubmit={(e) => void handleSendEmail(e)}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden"
      >
        {/* Template Library Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 space-y-3">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Email Template Studio
                </h4>
                {isDirty && (
                  <span className="text-[11px] font-medium text-amber-600 dark:text-amber-400">
                    • Unsaved changes
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Pick any template to edit text, colors, and buttons visually — or switch to <strong>Code</strong> for raw HTML.
              </p>
            </div>

            <div className="flex items-center gap-2 flex-wrap shrink-0">
              <button
                type="button"
                onClick={handleNewTemplate}
                className="inline-flex items-center gap-1.5 px-3 h-8 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <Plus className="w-3.5 h-3.5" />
                New Template
              </button>
              <button
                type="button"
                onClick={handleDuplicateTemplate}
                className="inline-flex items-center gap-1.5 px-2.5 h-8 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                title="Save a copy under a new name"
              >
                <Copy className="w-3 h-3" />
                Duplicate
              </button>
              {isDirty && !isCreatingNew && (
                <button
                  type="button"
                  onClick={handleResetTemplate}
                  className="inline-flex items-center gap-1 px-2.5 h-8 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <RotateCcw className="w-3 h-3" />
                  Reset
                </button>
              )}
              {isEditingCustom ? (
                <button
                  type="button"
                  disabled={savingTpl}
                  onClick={() => void handleUpdateCurrentTemplate()}
                  className="inline-flex items-center gap-1.5 px-3.5 h-8 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-medium hover:opacity-90 disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  {savingTpl ? 'Saving...' : 'Save Changes'}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={openSaveAsNewModal}
                  className="inline-flex items-center gap-1.5 px-3.5 h-8 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-medium hover:opacity-90"
                >
                  <BookmarkPlus className="w-3.5 h-3.5" />
                  Save as Template
                </button>
              )}
            </div>
          </div>

          {/* Template Library Cards */}
          <div className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1">
            {isCreatingNew && (
              <div className="shrink-0 px-3.5 py-2 rounded-lg border border-accent bg-accent-soft text-accent min-w-[168px]">
                <span className="text-[10px] font-semibold uppercase tracking-wide opacity-80">
                  New Draft
                </span>
                <p className="text-xs font-semibold truncate mt-0.5">{templateNameDraft || 'Untitled Template'}</p>
              </div>
            )}
            {allTemplates.map((tpl) => {
              const active = !isCreatingNew && tpl.id === selectedTemplateId;
              return (
                <div
                  key={tpl.id}
                  onClick={() => handleSelectTemplate(tpl)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') handleSelectTemplate(tpl);
                  }}
                  className={`shrink-0 group relative px-3.5 py-2 rounded-lg border text-left cursor-pointer transition-colors min-w-[178px] ${
                    active
                      ? 'bg-accent-soft border-accent text-accent'
                      : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-semibold uppercase tracking-wide opacity-75 truncate">
                      {tpl.isCustom ? `Saved · ${tpl.category}` : tpl.category}
                    </span>
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleSelectTemplate(tpl, 'edit');
                        }}
                        className="text-slate-400 hover:text-accent p-0.5 rounded"
                        aria-label={`Edit template ${tpl.name}`}
                        title="Edit template"
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                      {tpl.isCustom && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setDeleteTarget(tpl);
                          }}
                          className="text-slate-400 hover:text-red-600 p-0.5 rounded"
                          aria-label={`Delete template ${tpl.name}`}
                          title="Delete template"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>
                  <p className="text-xs font-semibold truncate mt-0.5">
                    {active && isEditingCustom ? templateNameDraft || tpl.name : tpl.name}
                  </p>
                </div>
              );
            })}
          </div>
        </div>

        {/* Recipient, Subject & Merge Variables */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 space-y-3 bg-slate-50/50 dark:bg-slate-950/30">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Recipient Email
              </label>
              <input
                type="email"
                required
                maxLength={200}
                value={recipientEmail}
                onChange={(e) => setRecipientEmail(e.target.value)}
                placeholder="client@company.com"
                className="w-full h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Subject Line (supports {'{{placeholders}}'})
              </label>
              <input
                type="text"
                required
                maxLength={160}
                value={subjectDraft}
                onChange={(e) => setSubjectDraft(e.target.value)}
                className="w-full h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setShowVars((v) => !v)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-accent hover:underline"
            >
              {showVars ? 'Hide' : 'Edit'} Preview Variables ({MERGE_FIELDS.length})
              {showVars ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
            <p className="text-[11px] text-slate-500 truncate">
              Rendered subject: <span className="font-medium text-slate-700 dark:text-slate-300">{renderedSubject}</span>
            </p>
          </div>

          {showVars && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 pt-2">
              {MERGE_FIELDS.map((field) => (
                <div key={field.key}>
                  <label className="flex items-center justify-between text-[11px] text-slate-500 mb-1">
                    <span>{field.label}</span>
                    <button
                      type="button"
                      onClick={() => handleInsertVariable(field.key)}
                      className="font-mono text-[10px] text-accent hover:underline"
                    >
                      +{`{{${field.key}}}`}
                    </button>
                  </label>
                  <input
                    type="text"
                    value={vars[field.key]}
                    onChange={(e) => setVars((prev) => ({ ...prev, [field.key]: e.target.value }))}
                    className="w-full h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Mode Toolbar: Edit / View / Code / Split + Device Preview Toggle */}
        <div className="px-5 py-2.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-white dark:bg-slate-900">
          <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-50 dark:bg-slate-950">
            <button
              type="button"
              onClick={() => setEditorMode('edit')}
              className={`inline-flex items-center gap-1.5 px-3 h-7 rounded-md text-xs font-medium transition-colors ${
                editorMode === 'edit'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <Pencil className="w-3.5 h-3.5" />
              Edit
            </button>
            <button
              type="button"
              onClick={() => setEditorMode('view')}
              className={`inline-flex items-center gap-1.5 px-3 h-7 rounded-md text-xs font-medium transition-colors ${
                editorMode === 'view'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <Eye className="w-3.5 h-3.5" />
              View
            </button>
            <button
              type="button"
              onClick={() => setEditorMode('code')}
              className={`inline-flex items-center gap-1.5 px-3 h-7 rounded-md text-xs font-medium transition-colors ${
                editorMode === 'code'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <Code2 className="w-3.5 h-3.5" />
              Code
            </button>
            <button
              type="button"
              onClick={() => setEditorMode('split')}
              className={`hidden xl:inline-flex items-center gap-1.5 px-3 h-7 rounded-md text-xs font-medium transition-colors ${
                editorMode === 'split'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <Columns2 className="w-3.5 h-3.5" />
              Split
            </button>
          </div>

          <div className="flex items-center gap-2">
            {editorMode !== 'code' && (
              <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-50 dark:bg-slate-950">
                <button
                  type="button"
                  onClick={() => setPreviewWidth('desktop')}
                  aria-label="Desktop preview"
                  className={`inline-flex items-center gap-1 px-2.5 h-7 rounded-md text-[11px] font-medium ${
                    previewWidth === 'desktop'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                      : 'text-slate-500'
                  }`}
                >
                  <Monitor className="w-3.5 h-3.5" />
                  Desktop
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewWidth('mobile')}
                  aria-label="Mobile preview"
                  className={`inline-flex items-center gap-1 px-2.5 h-7 rounded-md text-[11px] font-medium ${
                    previewWidth === 'mobile'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                      : 'text-slate-500'
                  }`}
                >
                  <Smartphone className="w-3.5 h-3.5" />
                  Mobile
                </button>
              </div>
            )}
            <span className="text-[11px] font-mono tabular-nums text-slate-400">
              {htmlDraft.length.toLocaleString()} chars
            </span>
          </div>
        </div>

        {/* Visual Edit Mode */}
        {editorMode === 'edit' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800">
            <div className="lg:col-span-5 p-4 space-y-4 bg-white dark:bg-slate-900 max-h-[680px] overflow-y-auto">
              {customCodeDiverged && (
                <div className="rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-[11px] text-amber-900 dark:text-amber-200 space-y-1.5">
                  <p>This template has custom raw HTML edits. Editing any visual field below will rebuild the design using these controls.</p>
                  <button
                    type="button"
                    onClick={() => setEditorMode('code')}
                    className="font-semibold underline"
                  >
                    Back to Code mode
                  </button>
                </div>
              )}

              {(isEditingCustom || isCreatingNew) && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pb-3 border-b border-slate-100 dark:border-slate-800">
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Template Name
                    </label>
                    <input
                      type="text"
                      maxLength={80}
                      value={templateNameDraft}
                      onChange={(e) => setTemplateNameDraft(e.target.value)}
                      className="w-full h-8 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Category
                    </label>
                    <input
                      type="text"
                      maxLength={40}
                      value={templateCategoryDraft}
                      onChange={(e) => setTemplateCategoryDraft(e.target.value)}
                      className="w-full h-8 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                    />
                  </div>
                </div>
              )}

              {/* Header Style */}
              <div className="space-y-2.5">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Top Badge Text
                  </label>
                  <input
                    type="text"
                    maxLength={40}
                    value={designDraft.badge}
                    onChange={(e) => applyDesignChange((p) => ({ ...p, badge: e.target.value }))}
                    placeholder="Onboarding, Billing, Proposal..."
                    className="w-full h-8 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <span className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                      Button Accent
                    </span>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {ACCENT_COLOR_PRESETS.map((c) => {
                        const selected = designDraft.accentHex.toLowerCase() === c.hex.toLowerCase();
                        return (
                          <button
                            key={c.hex}
                            type="button"
                            title={c.name}
                            aria-label={`Accent color ${c.name}`}
                            onClick={() => applyDesignChange((p) => ({ ...p, accentHex: c.hex }))}
                            style={{ backgroundColor: c.hex }}
                            className={`w-5 h-5 rounded-full transition-transform ${
                              selected ? 'ring-2 ring-offset-2 ring-slate-900 dark:ring-white scale-110' : 'hover:scale-105'
                            }`}
                          />
                        );
                      })}
                    </div>
                  </div>
                  <div>
                    <span className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                      Header Color
                    </span>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {HEADER_BG_PRESETS.map((c) => {
                        const selected = designDraft.headerBgHex.toLowerCase() === c.hex.toLowerCase();
                        return (
                          <button
                            key={c.hex}
                            type="button"
                            title={c.name}
                            aria-label={`Header background ${c.name}`}
                            onClick={() => applyDesignChange((p) => ({ ...p, headerBgHex: c.hex }))}
                            style={{ backgroundColor: c.hex }}
                            className={`w-5 h-5 rounded-full transition-transform ${
                              c.light ? 'border border-slate-300' : ''
                            } ${selected ? 'ring-2 ring-offset-2 ring-slate-900 dark:ring-white scale-110' : 'hover:scale-105'}`}
                          />
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>

              {/* Heading */}
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Email Heading
                </label>
                <input
                  type="text"
                  maxLength={160}
                  value={designDraft.heading}
                  onChange={(e) => applyDesignChange((p) => ({ ...p, heading: e.target.value }))}
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium"
                />
              </div>

              {/* Body Copy */}
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                    Message Body
                  </label>
                  <span className="text-[10px] text-slate-400">Blank line = new paragraph</span>
                </div>
                <textarea
                  ref={bodyTextareaRef}
                  rows={5}
                  maxLength={6000}
                  value={designDraft.bodyText}
                  onChange={(e) => applyDesignChange((p) => ({ ...p, bodyText: e.target.value }))}
                  className="w-full p-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs leading-relaxed resize-y"
                />
                <div className="flex flex-wrap items-center gap-1 mt-1.5">
                  <span className="text-[10px] text-slate-400 mr-1">Insert:</span>
                  {(['recipient_name', 'project_name', 'amount', 'due_date'] as (keyof EmailTemplateVars)[]).map((k) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => handleInsertVariable(k, 'body')}
                      className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 hover:bg-accent-soft hover:text-accent text-[10px] font-mono text-slate-600 dark:text-slate-300"
                    >
                      {`{{${k}}}`}
                    </button>
                  ))}
                </div>
              </div>

              {/* Callout Box & Summary Rows */}
              <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-3 space-y-2.5 bg-slate-50/50 dark:bg-slate-950/30">
                <button
                  type="button"
                  onClick={() => setShowExtras((v) => !v)}
                  className="w-full flex items-center justify-between text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  <span>Highlight Box & Summary Rows</span>
                  {showExtras ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                </button>
                {showExtras && (
                  <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                    <div className="space-y-2">
                      <input
                        type="text"
                        maxLength={120}
                        placeholder="Highlight box title (optional)"
                        value={designDraft.calloutTitle}
                        onChange={(e) => applyDesignChange((p) => ({ ...p, calloutTitle: e.target.value }))}
                        className="w-full h-8 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                      />
                      <textarea
                        rows={3}
                        maxLength={1500}
                        placeholder="Highlight box text or checklist lines..."
                        value={designDraft.calloutText}
                        onChange={(e) => applyDesignChange((p) => ({ ...p, calloutText: e.target.value }))}
                        className="w-full p-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                          Summary Rows ({designDraft.rows.length}/8)
                        </span>
                        {designDraft.rows.length < 8 && (
                          <button
                            type="button"
                            onClick={() =>
                              applyDesignChange((p) => ({
                                ...p,
                                rows: [...p.rows, { label: 'Item', value: 'Value' }],
                              }))
                            }
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-accent hover:underline"
                          >
                            <Plus className="w-3 h-3" />
                            Add Row
                          </button>
                        )}
                      </div>
                      {designDraft.rows.map((row, idx) => (
                        <div key={idx} className="flex items-center gap-1.5">
                          <input
                            type="text"
                            maxLength={60}
                            value={row.label}
                            placeholder="Label"
                            onChange={(e) =>
                              applyDesignChange((p) => ({
                                ...p,
                                rows: p.rows.map((r, i) => (i === idx ? { ...r, label: e.target.value } : r)),
                              }))
                            }
                            className="w-5/12 h-8 px-2 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                          />
                          <input
                            type="text"
                            maxLength={120}
                            value={row.value}
                            placeholder="Value"
                            onChange={(e) =>
                              applyDesignChange((p) => ({
                                ...p,
                                rows: p.rows.map((r, i) => (i === idx ? { ...r, value: e.target.value } : r)),
                              }))
                            }
                            className="flex-1 h-8 px-2 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              applyDesignChange((p) => ({
                                ...p,
                                rows: p.rows.filter((_, i) => i !== idx),
                              }))
                            }
                            className="p-1.5 text-slate-400 hover:text-red-600"
                            aria-label="Remove row"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Action Button */}
              <div className="space-y-2 pt-1">
                <label className="flex items-center justify-between cursor-pointer">
                  <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                    Action Button
                  </span>
                  <input
                    type="checkbox"
                    checked={designDraft.showCta}
                    onChange={(e) => applyDesignChange((p) => ({ ...p, showCta: e.target.checked }))}
                    className="rounded border-slate-300 accent-accent"
                  />
                </label>
                {designDraft.showCta && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      maxLength={60}
                      placeholder="Button label"
                      value={designDraft.ctaLabel}
                      onChange={(e) => applyDesignChange((p) => ({ ...p, ctaLabel: e.target.value }))}
                      className="h-8 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                    />
                    <input
                      type="text"
                      maxLength={400}
                      placeholder="https://... or {{cta_url}}"
                      value={designDraft.ctaUrl}
                      onChange={(e) => applyDesignChange((p) => ({ ...p, ctaUrl: e.target.value }))}
                      className="h-8 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
                    />
                  </div>
                )}
              </div>

              {/* Footer */}
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Footer Note
                </label>
                <input
                  type="text"
                  maxLength={240}
                  value={designDraft.footerNote}
                  onChange={(e) => applyDesignChange((p) => ({ ...p, footerNote: e.target.value }))}
                  className="w-full h-8 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
              </div>
            </div>

            <div className="lg:col-span-7 flex flex-col">
              {renderPreviewFrame('h-[560px]')}
            </div>
          </div>
        )}

        {/* Code / View / Split Modes */}
        {editorMode !== 'edit' && (
          <div
            className={`grid ${
              editorMode === 'split'
                ? 'xl:grid-cols-2 divide-y xl:divide-y-0 xl:divide-x divide-slate-200 dark:divide-slate-800'
                : 'grid-cols-1'
            }`}
          >
            {(editorMode === 'code' || editorMode === 'split') && (
              <div className="bg-slate-950 text-slate-100 flex flex-col">
                <div className="px-3 py-1.5 border-b border-slate-800 flex items-center justify-between gap-2 overflow-x-auto">
                  <span className="text-[11px] font-mono text-slate-400 shrink-0">HTML Source</span>
                  <div className="flex items-center gap-1">
                    {MERGE_FIELDS.slice(0, 5).map((f) => (
                      <button
                        key={f.key}
                        type="button"
                        onClick={() => handleInsertVariable(f.key, 'code')}
                        className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] font-mono text-slate-200 shrink-0"
                      >
                        {`{{${f.key}}}`}
                      </button>
                    ))}
                  </div>
                </div>
                <textarea
                  ref={codeTextareaRef}
                  value={htmlDraft}
                  onChange={(e) => {
                    setHtmlDraft(e.target.value);
                    setCustomCodeDiverged(true);
                  }}
                  spellCheck={false}
                  rows={18}
                  aria-label="HTML email template source code"
                  className="w-full flex-1 p-4 bg-slate-950 text-slate-100 font-mono text-xs leading-relaxed focus:outline-none resize-y min-h-[380px]"
                />
              </div>
            )}

            {(editorMode === 'view' || editorMode === 'split') && renderPreviewFrame('h-[500px]')}
          </div>
        )}

        {/* Optional Plain-Text Fallback */}
        <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={() => setShowPlainText((v) => !v)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
          >
            Plain-text fallback (optional)
            {showPlainText ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
          {showPlainText && (
            <textarea
              rows={4}
              maxLength={8000}
              value={plainDraft}
              onChange={(e) => setPlainDraft(e.target.value)}
              placeholder="Optional plain-text version for older email clients (auto-generated from HTML if left blank)..."
              className="w-full mt-2 p-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
            />
          )}
        </div>

        {/* Footer Send Controls */}
        <div className="px-5 py-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 space-y-3">
          {sendFeedback && (
            <div
              className={`rounded-lg border px-3.5 py-2.5 flex items-start gap-2 text-xs ${
                sendFeedback.ok
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                  : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800 text-red-800 dark:text-red-200'
              }`}
            >
              {sendFeedback.ok ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <p className="leading-relaxed">{sendFeedback.text}</p>
            </div>
          )}

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-[11px] text-slate-500">
              {status?.configured
                ? `Sending HTML + plain text from ${status.fromName} <${status.fromEmail}>`
                : 'Add SMTP secrets in Settings → Secrets before sending'}
            </p>
            <button
              type="submit"
              disabled={sending}
              className="inline-flex items-center justify-center gap-2 px-5 min-h-[40px] rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-medium disabled:opacity-45 shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
              {sending ? 'Sending...' : 'Send Email Template'}
            </button>
          </div>
        </div>
      </form>

      {/* Save As New Template Modal */}
      <Modal
        open={saveModalOpen}
        onClose={() => setSaveModalOpen(false)}
        size="sm"
        title="Save Email Template"
        description="Save your edited subject, colors, text, and HTML to reuse anytime."
        footer={
          <>
            <button
              type="button"
              onClick={() => setSaveModalOpen(false)}
              className="px-4 h-9 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="save-email-template-form"
              disabled={savingTpl}
              className="px-4 h-9 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-medium disabled:opacity-50"
            >
              {savingTpl ? 'Saving...' : 'Save to Cloud'}
            </button>
          </>
        }
      >
        <form id="save-email-template-form" onSubmit={(e) => void handleSaveNewTemplate(e)} className="space-y-3">
          <div>
            <label className="block text-xs font-medium mb-1">Template Name</label>
            <input
              type="text"
              required
              maxLength={80}
              placeholder="e.g. Q1 Retainer Offer"
              value={newTplName}
              onChange={(e) => setNewTplName(e.target.value)}
              className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Category</label>
            <input
              type="text"
              maxLength={40}
              placeholder="Custom, Sales, Billing..."
              value={newTplCategory}
              onChange={(e) => setNewTplCategory(e.target.value)}
              className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
            />
          </div>
        </form>
      </Modal>

      {/* Delete Confirmation Modal */}
      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        size="sm"
        title="Delete Template"
        description={`Remove "${deleteTarget?.name || ''}" from your saved cloud templates?`}
        footer={
          <>
            <button
              type="button"
              onClick={() => setDeleteTarget(null)}
              className="px-4 h-9 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={deletingTpl}
              onClick={() => void handleConfirmDelete()}
              className="px-4 h-9 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-medium disabled:opacity-50"
            >
              {deletingTpl ? 'Deleting...' : 'Delete'}
            </button>
          </>
        }
      >
        <p className="text-xs text-slate-600 dark:text-slate-400">
          This permanently removes the saved template for your team. Built-in starter templates are never affected.
        </p>
      </Modal>
    </div>
  );
};
