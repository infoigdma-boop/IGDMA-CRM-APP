import React from 'react';
import { Mail, Phone, Plus, Star, Trash2 } from 'lucide-react';
import { clampStr } from '../../services/firestoreService';
import type { ContactChannelEntry } from '../../types/crm';

export const EMAIL_LABELS = ['Work', 'Personal', 'Billing', 'Support', 'Other'] as const;
export const PHONE_LABELS = ['Mobile', 'WhatsApp', 'Work', 'Direct', 'Other'] as const;

export function buildInitialChannels(
  existing: ContactChannelEntry[] | undefined,
  primaryFallback: string | undefined,
  defaultLabel: string,
): ContactChannelEntry[] {
  const cleaned = (existing || [])
    .filter((item) => item && typeof item.value === 'string' && item.value.trim())
    .slice(0, 10)
    .map((item, idx) => ({
      label: item.label?.trim() || defaultLabel,
      value: item.value.trim(),
      primary: Boolean(item.primary ?? idx === 0),
    }));

  if (cleaned.length > 0) {
    if (!cleaned.some((c) => c.primary)) {
      cleaned[0].primary = true;
    }
    return cleaned;
  }

  const fallback = (primaryFallback || '').trim();
  return [{ label: defaultLabel, value: fallback, primary: true }];
}

export function sanitizeChannelEntries(
  rows: ContactChannelEntry[],
  defaultLabel: string,
): ContactChannelEntry[] {
  const nonEmpty = rows
    .map((r) => ({
      label: clampStr((r.label || defaultLabel).trim() || defaultLabel, 40),
      value: clampStr((r.value || '').trim(), 200),
      primary: Boolean(r.primary),
    }))
    .filter((r) => r.value.length > 0)
    .slice(0, 10);

  if (nonEmpty.length === 0) return [];
  if (!nonEmpty.some((r) => r.primary)) {
    nonEmpty[0].primary = true;
  } else {
    let seenPrimary = false;
    nonEmpty.forEach((r) => {
      if (r.primary && !seenPrimary) {
        seenPrimary = true;
      } else {
        r.primary = false;
      }
    });
  }
  return nonEmpty;
}

export function getPrimaryChannelValue(
  rows: ContactChannelEntry[] | undefined,
  fallback = '',
): string {
  const clean = (rows || []).filter((r) => r.value?.trim());
  if (clean.length === 0) return fallback.trim();
  const primary = clean.find((r) => r.primary) || clean[0];
  return primary.value.trim();
}

interface ContactChannelEditorProps {
  kind: 'email' | 'phone';
  title: string;
  entries: ContactChannelEntry[];
  onChange: (next: ContactChannelEntry[]) => void;
  requiredFirst?: boolean;
  maxItems?: number;
}

export const ContactChannelEditor: React.FC<ContactChannelEditorProps> = ({
  kind,
  title,
  entries,
  onChange,
  requiredFirst = false,
  maxItems = 8,
}) => {
  const labels = kind === 'email' ? EMAIL_LABELS : PHONE_LABELS;
  const defaultLabel = labels[0];
  const Icon = kind === 'email' ? Mail : Phone;

  const handleAdd = () => {
    if (entries.length >= maxItems) return;
    const nextLabel = labels[Math.min(entries.length, labels.length - 1)] || defaultLabel;
    onChange([
      ...entries,
      {
        label: nextLabel,
        value: '',
        primary: entries.length === 0,
      },
    ]);
  };

  const handleRemove = (index: number) => {
    if (requiredFirst && entries.length <= 1) return;
    const next = entries.filter((_, i) => i !== index);
    if (next.length > 0 && !next.some((r) => r.primary)) {
      next[0] = { ...next[0], primary: true };
    }
    onChange(next.length > 0 ? next : [{ label: defaultLabel, value: '', primary: true }]);
  };

  const handleUpdate = (index: number, patch: Partial<ContactChannelEntry>) => {
    const next = entries.map((row, idx) => {
      if (patch.primary) {
        return idx === index ? { ...row, ...patch, primary: true } : { ...row, primary: false };
      }
      return idx === index ? { ...row, ...patch } : row;
    });
    onChange(next);
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <label className="text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
          <Icon className="w-3.5 h-3.5 text-slate-400" />
          <span>{title}</span>
          <span className="text-[11px] font-normal text-slate-400">
            ({entries.filter((e) => e.value.trim()).length})
          </span>
        </label>
        {entries.length < maxItems && (
          <button
            type="button"
            onClick={handleAdd}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-[11px] font-semibold text-blue-600 dark:text-blue-400 transition-colors"
          >
            <Plus className="w-3 h-3" />
            <span>{kind === 'phone' ? 'Add Mobile' : 'Add Email'}</span>
          </button>
        )}
      </div>

      <div className="space-y-2">
        {entries.map((entry, idx) => (
          <div key={idx} className="flex items-center gap-1.5">
            <select
              aria-label={`${title} label ${idx + 1}`}
              value={entry.label}
              onChange={(e) => handleUpdate(idx, { label: e.target.value })}
              className="h-9 px-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 shrink-0 w-[96px]"
            >
              {labels.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </select>

            <input
              type={kind === 'email' ? 'email' : 'tel'}
              required={requiredFirst && idx === 0}
              value={entry.value}
              onChange={(e) => handleUpdate(idx, { value: e.target.value })}
              placeholder={
                kind === 'email'
                  ? idx === 0
                    ? 'primary@company.com'
                    : 'secondary@domain.com'
                  : idx === 0
                    ? '+1 555 014 8800'
                    : '+880 17XX XXX XXX'
              }
              className="flex-1 min-w-0 h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-600"
            />

            <button
              type="button"
              title={entry.primary ? 'Primary contact' : 'Set as primary'}
              onClick={() => handleUpdate(idx, { primary: true })}
              className={`h-9 w-8 rounded-lg border flex items-center justify-center shrink-0 transition-colors ${
                entry.primary
                  ? 'border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-400 hover:text-amber-500'
              }`}
            >
              <Star className={`w-3.5 h-3.5 ${entry.primary ? 'fill-current' : ''}`} />
            </button>

            {(!requiredFirst || entries.length > 1) && (
              <button
                type="button"
                aria-label={`Remove ${kind} ${idx + 1}`}
                onClick={() => handleRemove(idx)}
                className="h-9 w-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-400 hover:text-rose-600 hover:border-rose-300 dark:hover:border-rose-800 flex items-center justify-center shrink-0 transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
};
