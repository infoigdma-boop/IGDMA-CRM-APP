import React from 'react';
import { FileText, Globe } from 'lucide-react';
import { AdminProposalsPanel } from '../components/admin/AdminProposalsPanel';
import type { AppTab } from '../types/crm';

interface ProposalsPageProps {
  onNavigate: (tab: AppTab) => void;
}

export const ProposalsPage: React.FC<ProposalsPageProps> = ({ onNavigate }) => {
  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
            <FileText className="w-5 h-5" />
          </div>
          <div>
            <h2 className="font-display text-xl font-bold text-slate-900 dark:text-slate-100">
              Proposals
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Create, version, send, and track client proposals with automatic email and bell notifications.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('audits')}
          className="inline-flex items-center justify-center gap-1.5 px-3.5 h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors shrink-0 whitespace-nowrap"
        >
          <Globe className="w-3.5 h-3.5" />
          Website Audits
        </button>
      </div>

      <AdminProposalsPanel />
    </div>
  );
};
