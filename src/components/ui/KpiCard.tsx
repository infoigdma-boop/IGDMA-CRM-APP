import React from 'react';

interface KpiCardProps {
  label: string;
  value: string | number;
  helper?: string;
  icon?: React.ReactNode;
}

export const KpiCard: React.FC<KpiCardProps> = ({ label, value, helper, icon }) => {
  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-col justify-between gap-2 min-w-0">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-slate-500 dark:text-slate-400 truncate">
          {label}
        </span>
        {icon && <span className="text-slate-400 dark:text-slate-500 shrink-0">{icon}</span>}
      </div>
      <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 tracking-tight truncate">
        {value}
      </div>
      {helper && (
        <p className="text-xs text-slate-500 dark:text-slate-400 truncate">{helper}</p>
      )}
    </div>
  );
};
