import React, { useCallback, useEffect, useState } from 'react';
import { ExternalLink, FileText, Globe, Plus } from 'lucide-react';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from '../config/firebase';
import { WebsiteAuditsPanel } from '../components/admin/WebsiteAuditsPanel';
import { Modal } from '../components/ui/Modal';
import { StatusBadge } from '../components/ui/StatusBadge';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../components/ui/Toast';
import { clampStr, listCollectionPage, makeId, where } from '../services/firestoreService';
import { openSafeExternalUrl } from '../utils/androidBridge';
import { getEffectiveClientIds } from '../utils/clientScope';
import { isStaffRole, type AppTab, type CrmWebsiteAudit } from '../types/crm';

interface AuditsPageProps {
  onNavigate: (tab: AppTab) => void;
}

function normalizeUrlInput(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withProto);
    if ((parsed.protocol !== 'https:' && parsed.protocol !== 'http:') || !parsed.hostname.includes('.')) {
      return null;
    }
    return parsed.toString().slice(0, 300);
  } catch {
    return null;
  }
}

const ClientAuditsView: React.FC<{ onNavigate: (tab: AppTab) => void }> = ({ onNavigate }) => {
  const { profile } = useAuth();
  const { formatDate } = useTheme();
  const { showToast } = useToast();

  const [audits, setAudits] = useState<CrmWebsiteAudit[]>([]);
  const [loading, setLoading] = useState(true);
  const [requestOpen, setRequestOpen] = useState(false);
  const [websiteUrl, setWebsiteUrl] = useState(profile?.websiteUrl || '');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadClientAudits = useCallback(async () => {
    if (!profile) return;
    setLoading(true);
    try {
      const emailLower = (profile.email || '').trim().toLowerCase();
      const clientIds = getEffectiveClientIds(profile);
      const jobs: Promise<{ items: CrmWebsiteAudit[] }>[] = [];
      if (emailLower) {
        jobs.push(
          listCollectionPage<CrmWebsiteAudit>(
            'crm_website_audits',
            [where('emailLower', '==', emailLower)],
            30,
          ),
        );
      }
      if (clientIds.length > 0) {
        jobs.push(
          listCollectionPage<CrmWebsiteAudit>(
            'crm_website_audits',
            [where('clientId', 'in', clientIds)],
            30,
          ),
        );
      }
      const results = await Promise.all(jobs);
      const map = new Map<string, CrmWebsiteAudit>();
      for (const res of results) {
        for (const a of res.items) map.set(a.id, a);
      }
      const sorted = Array.from(map.values()).sort(
        (a, b) =>
          (b.updatedAt?.toMillis?.() ?? b.createdAt?.toMillis?.() ?? 0) -
          (a.updatedAt?.toMillis?.() ?? a.createdAt?.toMillis?.() ?? 0),
      );
      setAudits(sorted);
    } catch (err) {
      showToast(
        'Could not load website audits',
        'error',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setLoading(false);
    }
  }, [profile, showToast]);

  useEffect(() => {
    void loadClientAudits();
  }, [loadClientAudits]);

  const handleRequestAudit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile?.email) return;
    const normalized = normalizeUrlInput(websiteUrl);
    if (!normalized) {
      showToast('Enter a valid website domain (e.g. yourcompany.com)', 'error');
      return;
    }
    const cleanEmail = profile.email.trim();
    const emailLower = cleanEmail.toLowerCase();
    const auditId = makeId('aud');
    setSubmitting(true);
    try {
      const payload: Record<string, unknown> = {
        id: auditId,
        websiteUrl: normalized,
        email: cleanEmail,
        emailLower,
        status: 'Pending Review',
        source: 'iclient_portal',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (profile.displayName) {
        payload.contactName = clampStr(profile.displayName, 120);
      }
      const cleanNotes = clampStr(notes.trim(), 1000);
      if (cleanNotes) {
        payload.clientNotes = cleanNotes;
      }

      await setDoc(doc(db, 'crm_website_audits', auditId), payload);
      showToast('Website audit requested', 'success');
      setRequestOpen(false);
      setNotes('');
      await loadClientAudits();
    } catch (err) {
      showToast(
        'Could not submit audit request',
        'error',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
            <Globe className="w-5 h-5" />
          </div>
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
              Website Audits
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Inspect SEO, speed, and conversion findings prepared for your properties or request a fresh review.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('proposals')}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap"
          >
            <FileText className="w-3.5 h-3.5" />
            Proposals
          </button>
          <button
            type="button"
            onClick={() => setRequestOpen(true)}
            className="inline-flex items-center justify-center gap-1.5 px-4 min-h-[44px] rounded-xl bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 text-white text-xs font-semibold whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Request Audit
          </button>
        </div>
      </div>

      {loading ? (
        <div className="space-y-3">
          {[1, 2].map((idx) => (
            <div
              key={idx}
              className="h-32 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 animate-pulse"
            />
          ))}
        </div>
      ) : audits.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center space-y-3">
          <Globe className="w-8 h-8 text-slate-400 mx-auto" />
          <div>
            <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              No website audits yet
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-sm mx-auto">
              Submit a website URL and our growth specialists will score technical SEO, speed, and conversion readiness.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setRequestOpen(true)}
            className="inline-flex items-center justify-center gap-1.5 px-4 min-h-[44px] rounded-xl bg-slate-900 text-white text-xs font-semibold"
          >
            <Plus className="w-4 h-4" />
            Request Website Audit
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {audits.map((a) => (
            <article
              key={a.id}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-3"
            >
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => openSafeExternalUrl(a.websiteUrl)}
                      className="font-display text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 hover:text-blue-600 inline-flex items-center gap-1.5 text-left break-all"
                    >
                      <span>{a.websiteUrl}</span>
                      <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                    </button>
                    <StatusBadge status={a.status} />
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    Requested {formatDate(a.createdAt)}
                    {a.reviewedByName ? ` · Reviewed by ${a.reviewedByName}` : ''}
                  </p>
                </div>
                {typeof a.auditScore === 'number' && (
                  <div className="px-3.5 py-2 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-center shrink-0">
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">Audit Score</p>
                    <p className="font-display text-lg font-bold text-slate-900 dark:text-slate-100 font-mono tabular-nums">
                      {a.auditScore}/100
                    </p>
                  </div>
                )}
              </div>

              {a.findingsSummary && (
                <div className="space-y-1 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Key Findings
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
                    {a.findingsSummary}
                  </p>
                </div>
              )}

              {a.recommendations && (
                <div className="space-y-1">
                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Recommendations
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
                    {a.recommendations}
                  </p>
                </div>
              )}

              {a.proposalId && (
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => onNavigate('proposals')}
                    className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 rounded-xl bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 text-xs font-semibold"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    View Linked Proposal
                  </button>
                </div>
              )}
            </article>
          ))}
        </div>
      )}

      <Modal
        open={requestOpen}
        onClose={() => setRequestOpen(false)}
        title="Request Website Audit"
        size="sm"
        footer={
          <>
            <button
              type="button"
              onClick={() => setRequestOpen(false)}
              className="min-h-[44px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="client-audit-request-form"
              disabled={submitting}
              className="min-h-[44px] px-4 rounded-xl bg-slate-900 dark:bg-blue-600 text-white text-xs font-semibold disabled:opacity-60"
            >
              {submitting ? 'Submitting...' : 'Submit Audit Request'}
            </button>
          </>
        }
      >
        <form id="client-audit-request-form" onSubmit={(e) => void handleRequestAudit(e)} className="space-y-3.5">
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Website URL
            </label>
            <input
              type="text"
              required
              value={websiteUrl}
              onChange={(e) => setWebsiteUrl(e.target.value)}
              placeholder="https://yourcompany.com"
              className="w-full h-11 px-3.5 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Focus Areas or Goals (Optional)
            </label>
            <textarea
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="SEO rankings, landing page conversion rate, Core Web Vitals..."
              className="w-full p-3 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
            />
          </div>
        </form>
      </Modal>
    </div>
  );
};

export const AuditsPage: React.FC<AuditsPageProps> = ({ onNavigate }) => {
  const { profile } = useAuth();
  const isStaff = profile ? isStaffRole(profile.role) : false;

  if (!isStaff) {
    return <ClientAuditsView onNavigate={onNavigate} />;
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
            <Globe className="w-5 h-5" />
          </div>
          <div>
            <h2 className="font-display text-xl font-bold text-slate-900 dark:text-slate-100">
              Website Audits
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Review incoming website audit requests, score sites, and convert qualified leads into custom proposals.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('proposals')}
          className="inline-flex items-center justify-center gap-1.5 px-3.5 h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors shrink-0 whitespace-nowrap"
        >
          <FileText className="w-3.5 h-3.5" />
          View Proposals
        </button>
      </div>

      <WebsiteAuditsPanel onProposalCreated={() => onNavigate('proposals')} />
    </div>
  );
};
