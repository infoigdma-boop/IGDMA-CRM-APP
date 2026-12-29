import React from 'react';

const TONE_MAP: Record<string, string> = {
  // Positive / Complete
  Active: 'text-emerald-700 dark:text-emerald-400',
  Won: 'text-emerald-700 dark:text-emerald-400',
  Paid: 'text-emerald-700 dark:text-emerald-400',
  Done: 'text-emerald-700 dark:text-emerald-400',
  Completed: 'text-emerald-700 dark:text-emerald-400',
  Approved: 'text-emerald-700 dark:text-emerald-400',
  Verified: 'text-emerald-700 dark:text-emerald-400',
  Accepted: 'text-emerald-700 dark:text-emerald-400',
  Converted: 'text-emerald-700 dark:text-emerald-400',
  Qualified: 'text-blue-700 dark:text-blue-400',
  // In progress / Active
  'In Progress': 'text-blue-700 dark:text-blue-400',
  Onboarding: 'text-blue-700 dark:text-blue-400',
  Contacted: 'text-blue-700 dark:text-blue-400',
  Meeting: 'text-blue-700 dark:text-blue-400',
  Proposal: 'text-indigo-700 dark:text-indigo-400',
  Negotiation: 'text-indigo-700 dark:text-indigo-400',
  Sent: 'text-blue-700 dark:text-blue-400',
  Delivered: 'text-indigo-700 dark:text-indigo-400',
  // Attention / Review
  Review: 'text-amber-700 dark:text-amber-400',
  'Client Review': 'text-amber-700 dark:text-amber-400',
  'Changes Requested': 'text-amber-700 dark:text-amber-400',
  'Revision Requested': 'text-amber-700 dark:text-amber-400',
  Pending: 'text-amber-700 dark:text-amber-400',
  'Pending Approval': 'text-amber-700 dark:text-amber-400',
  'Pending Review': 'text-amber-700 dark:text-amber-400',
  'In Review': 'text-blue-700 dark:text-blue-400',
  'Audit Ready': 'text-emerald-700 dark:text-emerald-400',
  'Proposal Sent': 'text-indigo-700 dark:text-indigo-400',
  Requested: 'text-amber-700 dark:text-amber-400',
  Ready: 'text-emerald-700 dark:text-emerald-400',
  Archived: 'text-slate-500 dark:text-slate-400',
  'Pending Verification': 'text-amber-700 dark:text-amber-400',
  Medium: 'text-amber-700 dark:text-amber-400',
  High: 'text-orange-700 dark:text-orange-400',
  'On Hold': 'text-amber-700 dark:text-amber-400',
  Paused: 'text-amber-700 dark:text-amber-400',
  // Critical / Negative
  Urgent: 'text-rose-700 dark:text-rose-400',
  Overdue: 'text-rose-700 dark:text-rose-400',
  Lost: 'text-rose-700 dark:text-rose-400',
  Declined: 'text-rose-700 dark:text-rose-400',
  Rejected: 'text-rose-700 dark:text-rose-400',
  Disqualified: 'text-rose-700 dark:text-rose-400',
  Churned: 'text-rose-700 dark:text-rose-400',
  Cancelled: 'text-slate-500 dark:text-slate-400',
  Flagged: 'text-amber-700 dark:text-amber-400',
  Deleted: 'text-rose-700 dark:text-rose-400',
  Hourly: 'text-indigo-700 dark:text-indigo-400',
  // Neutral
  New: 'text-slate-700 dark:text-slate-300',
  Draft: 'text-slate-600 dark:text-slate-400',
  Planning: 'text-slate-600 dark:text-slate-400',
  'To Do': 'text-slate-700 dark:text-slate-300',
  Low: 'text-slate-600 dark:text-slate-400',
};

interface StatusBadgeProps {
  status: string;
  className?: string;
}

export const StatusBadge: React.FC<StatusBadgeProps> = ({ status, className = '' }) => {
  const tone = TONE_MAP[status] || 'text-slate-700 dark:text-slate-300';
  return (
    <span className={`text-xs font-medium whitespace-nowrap ${tone} ${className}`}>
      {status}
    </span>
  );
};
