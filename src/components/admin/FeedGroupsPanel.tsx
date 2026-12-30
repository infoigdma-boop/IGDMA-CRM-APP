import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Eye,
  EyeOff,
  Lock,
  Plus,
  Trash2,
} from 'lucide-react';
import { DEFAULT_FEED_GROUPS, type FeedGroupConfig } from '../../types/crm';

interface FeedGroupsPanelProps {
  groups: FeedGroupConfig[];
  onChange: (nextGroups: FeedGroupConfig[]) => void;
}

function slugifyGroupId(label: string): string {
  const base = label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  return base || `group_${Date.now().toString(36).slice(-4)}`;
}

export const FeedGroupsPanel: React.FC<FeedGroupsPanelProps> = ({ groups, onChange }) => {
  const [newLabel, setNewLabel] = useState('');
  const [error, setError] = useState('');

  const ordered = useMemo(() => {
    const list = Array.isArray(groups) && groups.length > 0 ? groups : DEFAULT_FEED_GROUPS;
    return [...list].sort((a, b) => {
      if (a.id === 'all') return -1;
      if (b.id === 'all') return 1;
      return (a.order ?? 0) - (b.order ?? 0);
    });
  }, [groups]);

  const reindex = (list: FeedGroupConfig[]): FeedGroupConfig[] =>
    list.map((g, idx) => ({
      ...g,
      order: idx,
      visible: g.id === 'all' ? true : g.visible,
    }));

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const label = newLabel.trim().slice(0, 32);
    if (!label) {
      setError('Enter a group name first.');
      return;
    }
    if (ordered.length >= 25) {
      setError('Maximum 25 feed groups allowed.');
      return;
    }
    const baseId = slugifyGroupId(label);
    let candidateId = baseId;
    let suffix = 2;
    while (ordered.some((g) => g.id === candidateId)) {
      candidateId = `${baseId}_${suffix}`.slice(0, 36);
      suffix += 1;
    }
    const next = reindex([
      ...ordered,
      {
        id: candidateId,
        label,
        order: ordered.length,
        visible: true,
        isDefault: false,
      },
    ]);
    onChange(next);
    setNewLabel('');
    setError('');
  };

  const handleRename = (id: string, label: string) => {
    onChange(ordered.map((g) => (g.id === id ? { ...g, label: label.slice(0, 32) } : g)));
  };

  const handleToggleVisible = (id: string) => {
    if (id === 'all') return;
    onChange(ordered.map((g) => (g.id === id ? { ...g, visible: !g.visible } : g)));
  };

  const handleMove = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (index <= 0 || target <= 0 || target >= ordered.length) return;
    const copy = [...ordered];
    const [item] = copy.splice(index, 1);
    copy.splice(target, 0, item);
    onChange(reindex(copy));
  };

  const handleDelete = (id: string) => {
    if (id === 'all') return;
    onChange(reindex(ordered.filter((g) => g.id !== id)));
  };

  const handleResetDefaults = () => {
    onChange(DEFAULT_FEED_GROUPS.map((g, idx) => ({ ...g, order: idx })));
    setError('');
  };

  return (
    <div className="space-y-4">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Community Feed Group Tabs
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Customize the horizontal scrolling groups shown at the top of the Web App &amp; iClient APK Feed.
            </p>
          </div>
          <button
            type="button"
            onClick={handleResetDefaults}
            className="self-start sm:self-auto px-3 min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
          >
            Reset Defaults
          </button>
        </div>

        <form
          onSubmit={handleAdd}
          className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40"
        >
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={newLabel}
              onChange={(e) => {
                setNewLabel(e.target.value);
                if (error) setError('');
              }}
              maxLength={32}
              placeholder="New group name (e.g. Branding, Email Marketing, Launches)"
              className="flex-1 min-w-0 h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-accent"
            />
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1.5 px-4 h-10 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-semibold transition-colors shrink-0"
            >
              <Plus className="w-4 h-4" />
              Add Group
            </button>
          </div>
          {error && <p className="mt-1.5 text-xs text-rose-600 dark:text-rose-400">{error}</p>}
        </form>

        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {ordered.map((group, idx) => {
            const isAll = group.id === 'all';
            return (
              <div
                key={group.id}
                className="px-5 py-3 flex flex-col sm:flex-row sm:items-center gap-3"
              >
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={isAll || idx <= 1}
                    onClick={() => handleMove(idx, -1)}
                    aria-label={`Move ${group.label} left`}
                    className="w-8 h-8 rounded-lg border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-30"
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={isAll || idx >= ordered.length - 1}
                    onClick={() => handleMove(idx, 1)}
                    aria-label={`Move ${group.label} right`}
                    className="w-8 h-8 rounded-lg border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-30"
                  >
                    <ArrowDown className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="flex-1 min-w-0 flex items-center gap-2">
                  <input
                    type="text"
                    value={group.label}
                    maxLength={32}
                    onChange={(e) => handleRename(group.id, e.target.value)}
                    aria-label={`Rename ${group.label}`}
                    className="w-full max-w-[240px] h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-medium text-slate-900 dark:text-slate-100 focus:outline-none focus:border-accent"
                  />
                  <span className="hidden md:inline text-xs font-mono text-slate-400 truncate">
                    {group.id}
                  </span>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {isAll ? (
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400 px-2">
                      <Lock className="w-3.5 h-3.5" />
                      Pinned First
                    </span>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => handleToggleVisible(group.id)}
                        className={`inline-flex items-center gap-1.5 px-3 h-8 rounded-lg text-xs font-medium border transition-colors ${
                          group.visible
                            ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                            : 'border-slate-200 dark:border-slate-700 text-slate-500 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        {group.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                        {group.visible ? 'Visible' : 'Hidden'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(group.id)}
                        aria-label={`Delete ${group.label}`}
                        className="w-8 h-8 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 flex items-center justify-center transition-colors"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <div className="px-5 py-3 border-t border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/30">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Click <strong className="text-slate-700 dark:text-slate-200">Publish Live</strong> above to push group tab changes instantly to all Web and iClient APK users.
          </p>
        </div>
      </div>
    </div>
  );
};
