import React, { useEffect, useState } from 'react';
import { FileBarChart2, Send, X } from 'lucide-react';
import {
  clampStr,
  createDocumentWithId,
  makeId,
  serverTimestamp,
  updateDocumentFields,
  writeAuditLog,
} from '../../services/firestoreService';
import { notifyActivity } from '../../services/notificationService';
import { useToast } from '../ui/Toast';
import { getEffectiveClientIds } from '../../utils/clientScope';
import {
  WORK_REPORT_STATUSES,
  WORK_REPORT_TYPES,
  type CrmClient,
  type CrmProject,
  type CrmUser,
  type CrmWorkReport,
  type WorkReportStatus,
  type WorkReportType,
} from '../../types/crm';

interface RequestReportModalProps {
  open: boolean;
  onClose: () => void;
  profile: CrmUser;
  projects: CrmProject[];
  clients: CrmClient[];
  onCreated: () => Promise<void>;
}

export const RequestReportModal: React.FC<RequestReportModalProps> = ({
  open,
  onClose,
  profile,
  projects,
  clients,
  onCreated,
}) => {
  const { showToast } = useToast();
  const [reportType, setReportType] = useState<WorkReportType>('Project Status');
  const [projectId, setProjectId] = useState<string>('');
  const [periodLabel, setPeriodLabel] = useState('');
  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setReportType('Project Status');
    setProjectId(projects[0]?.id || '');
    setPeriodLabel('');
    setTitle('');
    setNotes('');
  }, [open, projects]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const selectedProj = projects.find((p) => p.id === projectId);
    const emailLower = (profile.email || '').trim().toLowerCase();
    if (!emailLower) {
      showToast('Account email missing', 'error');
      return;
    }
    const finalTitle =
      clampStr(title, 160) ||
      clampStr(
        selectedProj ? `${reportType}: ${selectedProj.name}` : `${reportType} Request`,
        160,
      );
    const matchedClient =
      clients.find((c) => c.id === selectedProj?.clientId) || clients[0];

    setSubmitting(true);
    try {
      const id = makeId('rpt');
      await createDocumentWithId('crm_work_reports', id, {
        id,
        title: finalTitle,
        reportType,
        periodLabel: clampStr(periodLabel, 80) || undefined,
        projectId: selectedProj?.id || undefined,
        projectName: selectedProj ? clampStr(selectedProj.name, 160) : undefined,
        clientId: matchedClient?.id || getEffectiveClientIds(profile)[0] || undefined,
        clientName: matchedClient
          ? clampStr(matchedClient.name, 140)
          : clampStr(profile.companyName || profile.displayName, 140),
        clientEmail: emailLower,
        clientEmailLower: emailLower,
        requestNotes: clampStr(notes, 1500) || undefined,
        status: 'Requested',
        requestedByUid: profile.uid,
        requestedByName: clampStr(profile.displayName || emailLower, 120),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      void writeAuditLog({
        action: 'WORK_REPORT_REQUESTED',
        entityType: 'crm_work_reports',
        entityId: id,
        summary: `Client requested "${finalTitle}" (${reportType}).`,
      });

      void notifyActivity({
        eventType: 'task_created',
        category: 'project',
        priority: 'important',
        title: `Report Request: ${finalTitle}`,
        body: `${profile.displayName} (${emailLower}) requested a ${reportType}${
          selectedProj ? ` for ${selectedProj.name}` : ''
        }.${notes.trim() ? ` Notes: ${notes.trim().slice(0, 180)}` : ''}`,
        linkTab: 'reports',
        actorUid: profile.uid,
        actorName: profile.displayName,
        notifyAgencyLeadership: true,
        projectName: selectedProj?.name || finalTitle,
      });

      showToast(
        'Report request sent',
        'success',
        'Our team has been notified and will publish your report directly here.',
      );
      await onCreated();
      onClose();
    } catch (err) {
      showToast(
        'Could not submit report request',
        'error',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400 flex items-center justify-center">
              <FileBarChart2 className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Request Work Report
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Ask your agency team for a status update, KPI summary, or deliverable report
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Report Type
              </label>
              <select
                value={reportType}
                onChange={(e) => setReportType(e.target.value as WorkReportType)}
                className="w-full h-10 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
              >
                {WORK_REPORT_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Time Period (optional)
              </label>
              <input
                type="text"
                value={periodLabel}
                onChange={(e) => setPeriodLabel(e.target.value)}
                maxLength={80}
                placeholder="e.g. Week 4, Q1 2026"
                className="w-full h-10 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
              />
            </div>
          </div>

          {projects.length > 0 && (
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Project (optional)
              </label>
              <select
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
                className="w-full h-10 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
              >
                <option value="">All active projects</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.status})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Report Title (optional)
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={160}
              placeholder="e.g. Monthly SEO & Traffic Progress Update"
              className="w-full h-10 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              What would you like included?
            </label>
            <textarea
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              maxLength={1500}
              placeholder="Mention specific metrics, completed tasks, campaign results, or questions..."
              className="w-full p-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/30 resize-none"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="px-4 h-9 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-1.5 px-4 h-9 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium disabled:opacity-60"
            >
              <Send className="w-3.5 h-3.5" />
              {submitting ? 'Submitting...' : 'Submit Request'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

interface PublishReportModalProps {
  open: boolean;
  onClose: () => void;
  profile: CrmUser;
  clients: CrmClient[];
  projects: CrmProject[];
  editingReport: CrmWorkReport | null;
  onSaved: () => Promise<void>;
}

export const PublishReportModal: React.FC<PublishReportModalProps> = ({
  open,
  onClose,
  profile,
  clients,
  projects,
  editingReport,
  onSaved,
}) => {
  const { showToast } = useToast();
  const [title, setTitle] = useState('');
  const [reportType, setReportType] = useState<WorkReportType>('Weekly Work Report');
  const [status, setStatus] = useState<WorkReportStatus>('Ready');
  const [clientId, setClientId] = useState('');
  const [clientEmail, setClientEmail] = useState('');
  const [clientName, setClientName] = useState('');
  const [projectId, setProjectId] = useState('');
  const [periodLabel, setPeriodLabel] = useState('');
  const [summary, setSummary] = useState('');
  const [highlights, setHighlights] = useState('');
  const [reportUrl, setReportUrl] = useState('');
  const [notifyClient, setNotifyClient] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (editingReport) {
      setTitle(editingReport.title || '');
      setReportType(editingReport.reportType || 'Project Status');
      setStatus(
        editingReport.status === 'Requested' ? 'Ready' : editingReport.status || 'Ready',
      );
      setClientId(editingReport.clientId || '');
      setClientEmail(editingReport.clientEmail || '');
      setClientName(editingReport.clientName || '');
      setProjectId(editingReport.projectId || '');
      setPeriodLabel(editingReport.periodLabel || '');
      setSummary(editingReport.summary || '');
      setHighlights(editingReport.highlights || '');
      setReportUrl(editingReport.reportUrl || '');
      setNotifyClient(true);
    } else {
      const firstClient = clients[0];
      setTitle('');
      setReportType('Weekly Work Report');
      setStatus('Ready');
      setClientId(firstClient?.id || '');
      setClientEmail(firstClient?.primaryEmail || '');
      setClientName(firstClient?.name || '');
      setProjectId('');
      setPeriodLabel('');
      setSummary('');
      setHighlights('');
      setReportUrl('');
      setNotifyClient(true);
    }
  }, [open, editingReport, clients]);

  if (!open) return null;

  const handleClientPick = (nextId: string) => {
    setClientId(nextId);
    const found = clients.find((c) => c.id === nextId);
    if (found) {
      setClientEmail(found.primaryEmail);
      setClientName(found.name);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = clientEmail.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      showToast('Enter a valid client email', 'error');
      return;
    }
    const cleanTitle = clampStr(title, 160);
    if (cleanTitle.length < 2) {
      showToast('Report title is required', 'error');
      return;
    }
    const cleanUrl = reportUrl.trim();
    if (cleanUrl && !/^https?:\/\//i.test(cleanUrl)) {
      showToast('Report URL must start with https:// or http://', 'error');
      return;
    }

    const matchedProject = projects.find((p) => p.id === projectId);
    const isDeliveredNow = status === 'Ready' || status === 'Delivered';

    setSubmitting(true);
    try {
      if (editingReport) {
        const updatePayload: Record<string, unknown> = {
          title: cleanTitle,
          reportType,
          periodLabel: clampStr(periodLabel, 80) || undefined,
          projectId: matchedProject?.id || editingReport.projectId || undefined,
          projectName: matchedProject
            ? clampStr(matchedProject.name, 160)
            : editingReport.projectName || undefined,
          clientId: clientId || editingReport.clientId || undefined,
          clientName: clampStr(clientName || editingReport.clientName || '', 140) || undefined,
          clientEmail: cleanEmail,
          clientEmailLower: cleanEmail,
          summary: clampStr(summary, 3000) || undefined,
          highlights: clampStr(highlights, 3000) || undefined,
          reportUrl: cleanUrl ? clampStr(cleanUrl, 1000) : undefined,
          status,
          preparedByUid: profile.uid,
          preparedByName: clampStr(profile.displayName || profile.email, 120),
          updatedAt: serverTimestamp(),
        };
        if (isDeliveredNow) {
          updatePayload.deliveredAt = serverTimestamp();
        }
        await updateDocumentFields('crm_work_reports', editingReport.id, updatePayload);
        void writeAuditLog({
          action: 'WORK_REPORT_UPDATED',
          entityType: 'crm_work_reports',
          entityId: editingReport.id,
          summary: `Updated work report "${cleanTitle}" → ${status}.`,
        });
      } else {
        const id = makeId('rpt');
        const payload: Record<string, unknown> = {
          id,
          title: cleanTitle,
          reportType,
          periodLabel: clampStr(periodLabel, 80) || undefined,
          projectId: matchedProject?.id || undefined,
          projectName: matchedProject ? clampStr(matchedProject.name, 160) : undefined,
          clientId: clientId || undefined,
          clientName: clampStr(clientName, 140) || undefined,
          clientEmail: cleanEmail,
          clientEmailLower: cleanEmail,
          summary: clampStr(summary, 3000) || undefined,
          highlights: clampStr(highlights, 3000) || undefined,
          reportUrl: cleanUrl ? clampStr(cleanUrl, 1000) : undefined,
          status,
          requestedByUid: profile.uid,
          requestedByName: clampStr(profile.displayName || profile.email, 120),
          preparedByUid: profile.uid,
          preparedByName: clampStr(profile.displayName || profile.email, 120),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (isDeliveredNow) {
          payload.deliveredAt = serverTimestamp();
        }
        await createDocumentWithId('crm_work_reports', id, payload);
        void writeAuditLog({
          action: 'WORK_REPORT_CREATED',
          entityType: 'crm_work_reports',
          entityId: id,
          summary: `Published work report "${cleanTitle}" for ${cleanEmail} (${status}).`,
        });
      }

      if (notifyClient && isDeliveredNow) {
        void notifyActivity({
          eventType: 'file_shared',
          category: 'project',
          priority: 'important',
          title: `Work Report Ready: ${cleanTitle}`,
          body: `${profile.displayName} published your ${reportType} (${status}).${
            summary.trim() ? ` Summary: ${summary.trim().slice(0, 200)}` : ''
          }`,
          linkTab: 'reports',
          actorUid: profile.uid,
          actorName: profile.displayName,
          clientName: clientName || cleanEmail,
          projectName: matchedProject?.name || cleanTitle,
          recipientEmails: [cleanEmail],
          notifyAgencyLeadership: false,
        });
      }

      showToast(
        editingReport ? 'Work report updated' : 'Work report published',
        'success',
        notifyClient && isDeliveredNow
          ? `Client (${cleanEmail}) has been notified.`
          : undefined,
      );
      await onSaved();
      onClose();
    } catch (err) {
      showToast(
        'Could not save work report',
        'error',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl max-h-[90vh] overflow-y-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 bg-white dark:bg-slate-900 px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              {editingReport ? 'Update / Fulfill Work Report' : 'Publish Client Work Report'}
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Share progress summaries, KPI highlights, and external report links directly to the client dashboard
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="p-5 space-y-4">
          {editingReport?.requestNotes && (
            <div className="rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/30 p-3 text-xs text-amber-900 dark:text-amber-200">
              <p className="font-semibold text-[11px] uppercase tracking-wider mb-1">
                Client Request Notes
              </p>
              <p className="leading-relaxed">{editingReport.requestNotes}</p>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Title
              </label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={160}
                placeholder="Weekly SEO & Ads Status Report"
                className="w-full h-10 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Status
              </label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as WorkReportStatus)}
                className="w-full h-10 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              >
                {WORK_REPORT_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Report Type
              </label>
              <select
                value={reportType}
                onChange={(e) => setReportType(e.target.value as WorkReportType)}
                className="w-full h-10 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              >
                {WORK_REPORT_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Period Label
              </label>
              <input
                type="text"
                value={periodLabel}
                onChange={(e) => setPeriodLabel(e.target.value)}
                maxLength={80}
                placeholder="e.g. Dec 2026 / Week 4"
                className="w-full h-10 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Project (optional)
              </label>
              <select
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
                className="w-full h-10 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              >
                <option value="">None / General</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            {clients.length > 0 && (
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Client Account
                </label>
                <select
                  value={clientId}
                  onChange={(e) => handleClientPick(e.target.value)}
                  className="w-full h-10 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                >
                  <option value="">Select client...</option>
                  {clients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.primaryEmail ? `${c.name} (${c.primaryEmail})` : c.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Client Email
              </label>
              <input
                type="email"
                required
                value={clientEmail}
                onChange={(e) => setClientEmail(e.target.value)}
                maxLength={200}
                placeholder="client@company.com"
                className="w-full h-10 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Executive Summary
            </label>
            <textarea
              rows={3}
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              maxLength={3000}
              placeholder="Key work completed, current progress, and next steps..."
              className="w-full p-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 resize-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Metrics &amp; Highlights (optional)
            </label>
            <textarea
              rows={2}
              value={highlights}
              onChange={(e) => setHighlights(e.target.value)}
              maxLength={3000}
              placeholder="e.g. Organic clicks +24%, 6 backlinks live, 12 tasks completed..."
              className="w-full p-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 resize-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              External Report Link (optional — Looker Studio, Google Drive, PDF URL)
            </label>
            <input
              type="url"
              value={reportUrl}
              onChange={(e) => setReportUrl(e.target.value)}
              maxLength={1000}
              placeholder="https://..."
              className="w-full h-10 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>

          <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={notifyClient}
              onChange={(e) => setNotifyClient(e.target.checked)}
              className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
            />
            Notify client by email when status is Ready or Delivered
          </label>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="px-4 h-9 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 h-9 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium disabled:opacity-60"
            >
              {submitting
                ? 'Saving...'
                : editingReport
                ? 'Save Report Update'
                : 'Publish Report'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
