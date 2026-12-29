import React from 'react';
import { Globe, FileText } from 'lucide-react';
import { WebsiteAuditsPanel } from '../components/admin/WebsiteAuditsPanel';
import type { AppTab } from '../types/crm';

interface AuditsPageProps {
  onNavigate: (tab: AppTab) => void;
}

export const AuditsPage: React.FC<AuditsPageProps> = ({ onNavigate }) => {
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
