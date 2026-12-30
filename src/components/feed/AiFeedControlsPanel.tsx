import React, { useEffect, useState } from 'react';
import {
  Bot,
  AlertCircle,
  CheckCircle2,
  Clock,
  ExternalLink,
  Minus,
  Plus,
  RefreshCw,
  Save,
  Send,
  Sparkles,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import { useToast } from '../ui/Toast';
import {
  deleteFeedPost,
  listAgencyStaffProfiles,
  runAiFeedResearchNow,
  sanitizeCitationUrl,
  saveAiFeedConfig,
  subscribeAiFeedConfig,
  subscribeAiRunLogs,
  updateFeedPostStatus,
} from '../../services/feedService';
import {
  DEFAULT_AI_FEED_CONFIG,
  type AiContentMixType,
  type AiFeedConfig,
  type AiFeedFrequency,
  type AiFeedPostMode,
  type AiRunLog,
  type CrmStaffPublic,
  type CrmUser,
  type FeedPost,
} from '../../types/crm';

interface AiFeedControlsPanelProps {
  profile: CrmUser;
  draftPosts: FeedPost[];
  onOpenChat?: () => void;
}

function formatLogTime(ts: AiRunLog['runAt'] | AiFeedConfig['lastRunAt']): string {
  const ms = ts?.toMillis?.();
  if (!ms) return 'Never';
  return new Date(ms).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const AiFeedControlsPanel: React.FC<AiFeedControlsPanelProps> = ({
  profile,
  draftPosts,
  onOpenChat,
}) => {
  const { showToast } = useToast();

  const [config, setConfig] = useState<AiFeedConfig>({
    ...DEFAULT_AI_FEED_CONFIG,
    mainProfileUid: profile.uid,
    mainProfileName: profile.displayName || profile.email.split('@')[0] || 'IGDMA',
    mainProfilePhotoUrl: profile.photoURL,
    updatedAt: null,
  });
  const [staffProfiles, setStaffProfiles] = useState<CrmStaffPublic[]>([]);
  const [logs, setLogs] = useState<AiRunLog[]>([]);
  const [loadingConfig, setLoadingConfig] = useState(true);
  const [saving, setSaving] = useState(false);
  const [runningNow, setRunningNow] = useState(false);
  const [runContentType, setRunContentType] = useState<AiContentMixType | 'auto'>('auto');
  const [industryInput, setIndustryInput] = useState('');
  const [domainInput, setDomainInput] = useState('');
  const [busyPostId, setBusyPostId] = useState<string | null>(null);

  useEffect(() => {
    void listAgencyStaffProfiles().then((list) => setStaffProfiles(list));

    const unsubCfg = subscribeAiFeedConfig(
      (next) => {
        setConfig({
          ...next,
          dailyPostCount: Math.max(1, Math.min(20, Math.round(Number(next.dailyPostCount) || 1))),
          postAsMainProfile: next.postAsMainProfile !== false,
          mainProfileUid: next.mainProfileUid || profile.uid,
          mainProfileName:
            next.mainProfileName || profile.displayName || profile.email.split('@')[0] || 'IGDMA',
          mainProfilePhotoUrl: next.mainProfilePhotoUrl || profile.photoURL,
        });
        setLoadingConfig(false);
      },
      () => {
        setLoadingConfig(false);
      },
    );
    const unsubLogs = subscribeAiRunLogs(
      (list) => setLogs(list),
      () => {},
      15,
    );
    return () => {
      unsubCfg();
      unsubLogs();
    };
  }, [profile.uid, profile.displayName, profile.email, profile.photoURL]);

  const updateMix = (field: 'trends' | 'businessTips' | 'tactical', rawVal: number) => {
    const clamped = Math.max(0, Math.min(100, Math.round(rawVal) || 0));
    setConfig((prev) => {
      const m = { ...prev.contentMix };
      if (field === 'trends') {
        const remaining = 100 - clamped;
        const curOthers = m.businessTips + m.tactical;
        m.trends = clamped;
        if (curOthers === 0) {
          m.businessTips = Math.floor(remaining / 2);
          m.tactical = remaining - m.businessTips;
        } else {
          m.businessTips = Math.round((m.businessTips / curOthers) * remaining);
          m.tactical = Math.max(0, remaining - m.businessTips);
        }
      } else if (field === 'businessTips') {
        const remaining = 100 - clamped;
        const curOthers = m.trends + m.tactical;
        m.businessTips = clamped;
        if (curOthers === 0) {
          m.trends = Math.floor(remaining / 2);
          m.tactical = remaining - m.trends;
        } else {
          m.trends = Math.round((m.trends / curOthers) * remaining);
          m.tactical = Math.max(0, remaining - m.trends);
        }
      } else {
        const remaining = 100 - clamped;
        const curOthers = m.trends + m.businessTips;
        m.tactical = clamped;
        if (curOthers === 0) {
          m.trends = Math.floor(remaining / 2);
          m.businessTips = remaining - m.trends;
        } else {
          m.trends = Math.round((m.trends / curOthers) * remaining);
          m.businessTips = Math.max(0, remaining - m.trends);
        }
      }
      return { ...prev, contentMix: m };
    });
  };

  const handleAddIndustry = () => {
    const clean = industryInput.trim();
    if (!clean) return;
    if (config.focusIndustries.includes(clean)) {
      setIndustryInput('');
      return;
    }
    setConfig((prev) => ({
      ...prev,
      focusIndustries: [...prev.focusIndustries, clean].slice(0, 20),
    }));
    setIndustryInput('');
  };

  const handleAddDomain = () => {
    const clean = domainInput
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/^www\./, '')
      .split('/')[0];
    if (!clean) return;
    if (config.excludedDomains.includes(clean)) {
      setDomainInput('');
      return;
    }
    setConfig((prev) => ({
      ...prev,
      excludedDomains: [...prev.excludedDomains, clean].slice(0, 50),
    }));
    setDomainInput('');
  };

  const handleSelectMainProfile = (uid: string) => {
    const match = staffProfiles.find((s) => s.uid === uid);
    if (match) {
      setConfig((prev) => ({
        ...prev,
        mainProfileUid: match.uid,
        mainProfileName: match.displayName,
        mainProfilePhotoUrl: match.avatarUrl,
      }));
    } else if (uid === profile.uid) {
      setConfig((prev) => ({
        ...prev,
        mainProfileUid: profile.uid,
        mainProfileName: profile.displayName || profile.email.split('@')[0] || 'IGDMA',
        mainProfilePhotoUrl: profile.photoURL,
      }));
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      await saveAiFeedConfig(
        {
          enabled: config.enabled,
          postMode: config.postMode,
          frequency: config.frequency,
          dailyPostCount: Math.max(1, Math.min(20, Math.round(Number(config.dailyPostCount) || 1))),
          postAsMainProfile: config.postAsMainProfile !== false,
          mainProfileUid: config.mainProfileUid || profile.uid,
          mainProfileName:
            config.mainProfileName || profile.displayName || profile.email.split('@')[0] || 'IGDMA',
          mainProfilePhotoUrl: config.mainProfilePhotoUrl || profile.photoURL,
          lastRunDate: config.lastRunDate,
          postsCreatedToday: config.postsCreatedToday,
          contentMix: config.contentMix,
          focusIndustries: config.focusIndustries,
          excludedDomains: config.excludedDomains,
          lastRunAt: config.lastRunAt ?? null,
        },
        profile.email,
      );
      showToast('AI Feed automation settings saved.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not save settings.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleRunNow = async () => {
    if (runningNow) return;
    setRunningNow(true);
    try {
      const result = await runAiFeedResearchNow({
        profile,
        config,
        contentType: runContentType === 'auto' ? undefined : runContentType,
      });
      if (result.status === 'Published') {
        showToast(
          `Published "${result.title}". Notified ${result.inAppCount} app/web & ${result.emailCount} email recipients.`,
          'success',
        );
      } else {
        showToast(
          `AI briefing created as Draft: "${result.title}"`,
          'success',
        );
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'AI research run failed.', 'error');
    } finally {
      setRunningNow(false);
    }
  };

  const handleApproveDraft = async (post: FeedPost) => {
    setBusyPostId(post.id);
    try {
      const notifyStats = await updateFeedPostStatus(post.id, 'Published', profile);
      showToast(
        `Draft published! Sent ${notifyStats.inAppCount} app/web & ${notifyStats.emailCount} email alerts.`,
        'success',
      );
    } catch {
      showToast('Could not publish draft.', 'error');
    } finally {
      setBusyPostId(null);
    }
  };

  const handleDeleteDraft = async (post: FeedPost) => {
    setBusyPostId(post.id);
    try {
      await deleteFeedPost(post.id);
      showToast('Draft removed.', 'success');
    } catch {
      showToast('Could not delete draft.', 'error');
    } finally {
      setBusyPostId(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Header + Quick Research Trigger */}
      <div className="bg-white dark:bg-slate-900 border-b md:border border-slate-200 dark:border-slate-800 md:rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-accent" />
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                AI Marketing Feed & Auto-Research
              </h2>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Runs daily via GitHub Actions cron (03:00 UTC) with live Google Search grounding and
              source citations.
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {onOpenChat && (
              <button
                type="button"
                onClick={onOpenChat}
                className="min-h-[44px] px-3.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <Bot className="w-4 h-4 text-accent" />
                <span>AI Post Chat</span>
              </button>
            )}
            <select
              value={runContentType}
              onChange={(e) => setRunContentType(e.target.value as AiContentMixType | 'auto')}
              aria-label="Choose research type"
              className="min-h-[44px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-200"
            >
              <option value="auto">Auto Mix Type</option>
              <option value="Trend">Trend Briefing</option>
              <option value="Business Tip">Business Tip</option>
              <option value="Tactical">Tactical Playbook</option>
            </select>
            <button
              type="button"
              onClick={() => void handleRunNow()}
              disabled={runningNow}
              className="min-h-[44px] px-4 rounded-lg bg-slate-900 dark:bg-sky-600 hover:bg-slate-800 dark:hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap"
            >
              <RefreshCw className={`w-4 h-4 ${runningNow ? 'animate-spin' : ''}`} />
              <span>{runningNow ? 'Researching...' : 'Run AI Research Now'}</span>
            </button>
          </div>
        </div>

        {/* Settings Form */}
        {loadingConfig ? (
          <div className="py-8 text-center text-xs text-slate-500">Loading AI configuration...</div>
        ) : (
          <form onSubmit={handleSave} className="space-y-5 pt-2 border-t border-slate-100 dark:border-slate-800">
            {/* Auto-Posting Master Toggle */}
            <div className="flex items-center justify-between gap-4 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800">
              <div>
                <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Scheduled Auto-Posting
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  When ON, the automated worker publishes or drafts new researched posts on schedule.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={config.enabled}
                onClick={() => setConfig((prev) => ({ ...prev, enabled: !prev.enabled }))}
                className={`min-h-[44px] min-w-[78px] px-3 rounded-lg text-xs font-bold tracking-wide transition-colors ${
                  config.enabled
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                }`}
              >
                {config.enabled ? 'ON' : 'OFF'}
              </button>
            </div>

            {/* Post Mode, Frequency & Custom Daily Post Count */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                  Post Mode
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      { id: 'auto_publish', label: 'Auto Publish' },
                      { id: 'draft_review', label: 'Draft Review' },
                    ] as { id: AiFeedPostMode; label: string }[]
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setConfig((prev) => ({ ...prev, postMode: opt.id }))}
                      className={`min-h-[44px] px-2.5 rounded-lg border text-xs font-semibold transition-colors ${
                        config.postMode === opt.id
                          ? 'border-accent bg-accent-soft text-accent'
                          : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label
                  htmlFor="ai-frequency-select"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5"
                >
                  Schedule Cadence
                </label>
                <select
                  id="ai-frequency-select"
                  value={config.frequency}
                  onChange={(e) =>
                    setConfig((prev) => ({
                      ...prev,
                      frequency: e.target.value as AiFeedFrequency,
                    }))
                  }
                  className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium text-slate-900 dark:text-slate-100"
                >
                  <option value="daily">Daily Schedule</option>
                  <option value="twice_daily">Twice Daily Schedule</option>
                  <option value="weekly">Weekly Schedule</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="ai-daily-post-count"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5"
                >
                  Daily Posts Count (Custom)
                </label>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    aria-label="Decrease daily posts"
                    onClick={() =>
                      setConfig((prev) => ({
                        ...prev,
                        dailyPostCount: Math.max(1, (Number(prev.dailyPostCount) || 1) - 1),
                      }))
                    }
                    className="min-w-[44px] min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>
                  <input
                    id="ai-daily-post-count"
                    type="number"
                    min={1}
                    max={20}
                    value={config.dailyPostCount}
                    onChange={(e) => {
                      const raw = Number(e.target.value);
                      setConfig((prev) => ({
                        ...prev,
                        dailyPostCount: Number.isFinite(raw)
                          ? Math.max(1, Math.min(20, Math.round(raw)))
                          : 1,
                      }));
                    }}
                    className="w-full min-w-[60px] min-h-[44px] px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-center text-sm font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums"
                  />
                  <button
                    type="button"
                    aria-label="Increase daily posts"
                    onClick={() =>
                      setConfig((prev) => ({
                        ...prev,
                        dailyPostCount: Math.min(20, (Number(prev.dailyPostCount) || 1) + 1),
                      }))
                    }
                    className="min-w-[44px] min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>

            {/* Post with Main Profile */}
            <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 inline-flex items-center gap-1.5">
                    <UserCheck className="w-4 h-4 text-accent shrink-0" />
                    <span>Publish AI Posts with Main Profile</span>
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    Attributes AI-researched and scheduled posts to your Main Profile name & photo (keeping a subtle AI Researched badge).
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={config.postAsMainProfile !== false}
                  onClick={() =>
                    setConfig((prev) => ({
                      ...prev,
                      postAsMainProfile: prev.postAsMainProfile === false,
                    }))
                  }
                  className={`min-h-[44px] min-w-[74px] px-3 rounded-lg text-xs font-bold transition-colors shrink-0 ${
                    config.postAsMainProfile !== false
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  {config.postAsMainProfile !== false ? 'ON' : 'OFF'}
                </button>
              </div>

              {config.postAsMainProfile !== false && (
                <div className="flex flex-col sm:flex-row sm:items-center gap-3 pt-1 border-t border-slate-100 dark:border-slate-800">
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    {config.mainProfilePhotoUrl ? (
                      <img
                        src={config.mainProfilePhotoUrl}
                        alt={config.mainProfileName || 'Main Profile'}
                        referrerPolicy="no-referrer"
                        className="w-9 h-9 rounded-full object-cover shrink-0 bg-slate-200 dark:bg-slate-800"
                      />
                    ) : (
                      <div className="w-9 h-9 rounded-full bg-slate-900 text-white flex items-center justify-center text-xs font-bold shrink-0">
                        {(config.mainProfileName || 'IG').slice(0, 2).toUpperCase()}
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {config.mainProfileName || profile.displayName || profile.email}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Active Main Profile on automated & AI posts
                      </p>
                    </div>
                  </div>
                  {staffProfiles.length > 0 && (
                    <select
                      aria-label="Select Main Profile"
                      value={config.mainProfileUid || profile.uid}
                      onChange={(e) => handleSelectMainProfile(e.target.value)}
                      className="min-h-[44px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium text-slate-900 dark:text-slate-100"
                    >
                      {!staffProfiles.some((s) => s.uid === profile.uid) && (
                        <option value={profile.uid}>
                          {profile.displayName || profile.email} ({profile.role})
                        </option>
                      )}
                      {staffProfiles.map((s) => (
                        <option key={s.uid} value={s.uid}>
                          {s.displayName} ({s.role})
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              )}
            </div>

            {/* Content Mix */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Content Mix (Totals 100%)
                </p>
                <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                  Last Run: {formatLogTime(config.lastRunAt)}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {[
                  { key: 'trends' as const, label: 'Trends %', val: config.contentMix.trends },
                  {
                    key: 'businessTips' as const,
                    label: 'Business Tips %',
                    val: config.contentMix.businessTips,
                  },
                  { key: 'tactical' as const, label: 'Tactical %', val: config.contentMix.tactical },
                ].map((item) => (
                  <div
                    key={item.key}
                    className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 space-y-2"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-700 dark:text-slate-200">
                        {item.label}
                      </span>
                      <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                        {item.val}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={5}
                      value={item.val}
                      onChange={(e) => updateMix(item.key, Number(e.target.value))}
                      className="w-full accent-blue-600 cursor-pointer"
                    />
                  </div>
                ))}
              </div>
            </div>

            {/* Focus Industries & Excluded Domains */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Focus Industries
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={industryInput}
                    onChange={(e) => setIndustryInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddIndustry();
                      }
                    }}
                    placeholder="e.g. Healthcare, Fintech"
                    className="flex-1 min-w-0 min-h-[44px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={handleAddIndustry}
                    className="min-h-[44px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {config.focusIndustries.map((ind) => (
                    <span
                      key={ind}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-slate-100 dark:bg-slate-800 text-xs text-slate-700 dark:text-slate-200"
                    >
                      {ind}
                      <button
                        type="button"
                        onClick={() =>
                          setConfig((prev) => ({
                            ...prev,
                            focusIndustries: prev.focusIndustries.filter((x) => x !== ind),
                          }))
                        }
                        aria-label={`Remove ${ind}`}
                        className="text-slate-400 hover:text-rose-600 p-0.5"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Excluded Citation Domains
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={domainInput}
                    onChange={(e) => setDomainInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddDomain();
                      }
                    }}
                    placeholder="e.g. pinterest.com, reddit.com"
                    className="flex-1 min-w-0 min-h-[44px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={handleAddDomain}
                    className="min-h-[44px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Exclude
                  </button>
                </div>
                {config.excludedDomains.length === 0 ? (
                  <p className="text-[11px] text-slate-400">No excluded domains configured.</p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {config.excludedDomains.map((dom) => (
                      <span
                        key={dom}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-rose-50 dark:bg-rose-950/40 text-xs font-mono text-rose-700 dark:text-rose-300"
                      >
                        {dom}
                        <button
                          type="button"
                          onClick={() =>
                            setConfig((prev) => ({
                              ...prev,
                              excludedDomains: prev.excludedDomains.filter((x) => x !== dom),
                            }))
                          }
                          aria-label={`Remove ${dom}`}
                          className="text-rose-400 hover:text-rose-700 p-0.5"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="submit"
                disabled={saving}
                className="min-h-[44px] px-5 rounded-lg bg-accent hover:bg-accent-hover disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-2 transition-colors"
              >
                <Save className="w-4 h-4" />
                <span>{saving ? 'Saving...' : 'Save AI Settings'}</span>
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Pending Draft Review Queue */}
      <div className="bg-white dark:bg-slate-900 border-b md:border border-slate-200 dark:border-slate-800 md:rounded-xl p-4 sm:p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Draft Review Queue ({draftPosts.length})
          </h3>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Visible only to staff until published
          </span>
        </div>

        {draftPosts.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400 py-3">
            No pending AI or staff drafts right now.
          </p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {draftPosts.map((draft) => (
              <div key={draft.id} className="py-3.5 first:pt-1 last:pb-1 space-y-2">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap text-[11px]">
                      <span className="px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-200 font-semibold">
                        Draft
                      </span>
                      {draft.category && (
                        <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-medium">
                          {draft.category}
                        </span>
                      )}
                      {draft.isAiGenerated && (
                        <span className="text-accent font-medium inline-flex items-center gap-1">
                          <Sparkles className="w-3 h-3" />
                          AI Researched
                        </span>
                      )}
                    </div>
                    <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {draft.title || draft.body.slice(0, 80)}
                    </h4>
                    {draft.summary && (
                      <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                        {draft.summary}
                      </p>
                    )}
                    {draft.actionableTakeaway && (
                      <p className="text-xs text-slate-700 dark:text-slate-200 bg-amber-50/70 dark:bg-amber-950/25 border border-amber-200/70 dark:border-amber-800/50 rounded-lg px-3 py-2">
                        <strong className="font-semibold">Takeaway:</strong>{' '}
                        {draft.actionableTakeaway}
                      </p>
                    )}
                    {draft.sources && draft.sources.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {draft.sources.map((src, i) => {
                          const safeUrl = sanitizeCitationUrl(src.url);
                          if (!safeUrl) return null;
                          return (
                            <a
                              key={`${src.url}_${i}`}
                              href={safeUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-[11px] text-accent hover:underline"
                            >
                              <ExternalLink className="w-3 h-3" />
                              <span className="truncate max-w-[200px]">{src.title}</span>
                            </a>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    disabled={busyPostId === draft.id}
                    onClick={() => void handleApproveDraft(draft)}
                    className="min-h-[44px] px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>Approve & Publish</span>
                  </button>
                  <button
                    type="button"
                    disabled={busyPostId === draft.id}
                    onClick={() => void handleDeleteDraft(draft)}
                    className="min-h-[44px] px-3.5 rounded-lg border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Recent Execution Logs */}
      <div className="bg-white dark:bg-slate-900 border-b md:border border-slate-200 dark:border-slate-800 md:rounded-xl p-4 sm:p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Recent AI Execution Logs
          </h3>
          <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            Latest {logs.length} runs
          </span>
        </div>

        {logs.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400 py-3">
            No automated or manual runs logged yet.
          </p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {logs.map((log) => (
              <div key={log.id} className="py-2.5 flex items-start justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  {log.status === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  ) : log.status === 'skipped' ? (
                    <Clock className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                  ) : (
                    <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-slate-900 dark:text-slate-100 break-words">
                      {log.message}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                      {formatLogTime(log.runAt)}
                      {log.trigger ? ` · ${log.trigger}` : ''}
                      {log.contentType ? ` · ${log.contentType}` : ''}
                      {log.category ? ` · ${log.category}` : ''}
                      {typeof log.durationMs === 'number'
                        ? ` · ${(log.durationMs / 1000).toFixed(1)}s`
                        : ''}
                    </p>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
