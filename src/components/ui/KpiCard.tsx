import React from 'react';

interface KpiCardProps {
  label: string;
  value: string | number;
  helper?: string;
  icon?: React.ReactNode;
  badge?: string;
  tone?: 'default' | 'danger';
}

export const KpiCard: React.FC<KpiCardProps> = ({
  label,
  value,
  helper,
  icon,
  badge,
  tone = 'default',
}) => {
  const isDanger = tone === 'danger';

  return (
    <div
      className={`rounded-xl p-4 flex flex-col justify-between gap-2.5 min-w-0 transition-colors ${
        isDanger
          ? 'bg-rose-50/60 dark:bg-rose-950/25 border-2 border-rose-500 dark:border-rose-600'
          : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span
          className={`text-[11px] font-semibold uppercase tracking-wider truncate ${
            isDanger ? 'text-rose-700 dark:text-rose-300' : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          {label}
        </span>
        {badge ? (
          <span
            className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide shrink-0 ${
              isDanger
                ? 'bg-rose-600 text-white'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            {badge}
          </span>
        ) : (
          icon && (
            <span
              className={`shrink-0 ${
                isDanger ? 'text-rose-600 dark:text-rose-400' : 'text-slate-400 dark:text-slate-500'
              }`}
            >
              {icon}
            </span>
          )
        )}
      </div>
      <div
        className={`text-[26px] leading-none font-bold font-mono tabular-nums tracking-tight truncate ${
          isDanger ? 'text-rose-900 dark:text-rose-100' : 'text-slate-900 dark:text-slate-100'
        }`}
      >
        {value}
      </div>
      {helper && (
        <p
          className={`text-xs font-medium truncate ${
            isDanger ? 'text-rose-700 dark:text-rose-300' : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          {helper}
        </p>
      )}
    </div>
  );
};
