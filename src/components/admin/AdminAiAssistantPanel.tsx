import React, { useEffect, useState } from 'react';
import {
  Bot,
  Check,
  CheckCircle2,
  Database,
  Flame,
  History,
  ImagePlus,
  KeyRound,
  Lock,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  UserCheck,
  UserX,
  XCircle,
} from 'lucide-react';
import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { db } from '../../config/firebase';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../ui/Toast';
import { setClientAiAssistantAccess } from '../../services/aiAssistantService';
import {
  applyAdminAgentPlan,
  fetchAdminAgentRuns,
  fetchAdminAiConfig,
  fetchDataStatus,
  requestAdminAgentPlan,
  rollbackAdminAgentRun,
  saveAdminAiConfig,
  testMysqlConnection,
  uploadMediaWithSeo,
  type AgentPlannedAction,
  type AgentRunRecord,
  type AgentVersionRecord,
  type DataStatusResponse,
  type SafeAiConfigView,
} from '../../services/dataProviderService';
import type { CrmUser } from '../../types/crm';

type AgentTab = 'plan' | 'runs' | 'config' | 'media';

const PROVIDER_MODELS: Record<SafeAiConfigView['provider'], { label: string; models: string[] }> = {
  gemini: {
    label: 'Google Gemini',
    models: ['gemini-4-hydrogen', 'gemini-helium', 'gemini-3.5-flash-lite'],
  },
  openrouter: {
    label: 'OpenRouter (:free)',
    models: [
      'meta-llama/llama-3.3-70b-instruct:free',
      'qwen/qwen-2.5-72b-instruct:free',
      'mistralai/mistral-small-3.1-24b-instruct:free',
      'openrouter/free',
    ],
  },
  groq: {
    label: 'Groq Free Tier',
    models: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'],
  },
  huggingface: {
    label: 'Hugging Face Router',
    models: ['meta-llama/Llama-3.3-70B-Instruct', 'Qwen/Qwen2.5-72B-Instruct'],
  },
  github_models: {
    label: 'GitHub Models',
    models: ['gpt-4o-mini'],
  },
};

export const AdminAiAssistantPanel: React.FC = () => {
  const { profile } = useAuth();
  const { showToast } = useToast();

  const [tab, setTab] = useState<AgentTab>('plan');
  const [dataStatus, setDataStatus] = useState<DataStatusResponse | null>(null);
  const [checkingMysql, setCheckingMysql] = useState(false);

  // Plan & Approval state
  const [prompt, setPrompt] = useState('');
  const [planning, setPlanning] = useState(false);
  const [applying, setApplying] = useState(false);
  const [lastReply, setLastReply] = useState(
    'Describe any CMS/CRM update (posts, services, case studies, pages, popups, redirects, SEO, media alt text, or settings). I will generate a safe preview plan for your explicit approval before modifying your cPanel database.',
  );
  const [lastPrompt, setLastPrompt] = useState('');
  const [plannedActions, setPlannedActions] = useState<AgentPlannedAction[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // Runs & Rollback state
  const [runs, setRuns] = useState<AgentRunRecord[]>([]);
  const [versions, setVersions] = useState<AgentVersionRecord[]>([]);
  const [loadingRuns, setLoadingRuns] = useState(false);
  const [rollingBackId, setRollingBackId] = useState<string | null>(null);
  const [expandedRunId, setExpandedRunId] = useState<string | null>(null);

  // AI Config & Encrypted Keys state (write-only key inputs; never shows plaintext back)
  const [aiConfig, setAiConfig] = useState<SafeAiConfigView | null>(null);
  const [cfgProvider, setCfgProvider] = useState<SafeAiConfigView['provider']>('gemini');
  const [cfgModel, setCfgModel] = useState('gemini-4-hydrogen');
  const [keyInputs, setKeyInputs] = useState({
    geminiApiKey: '',
    openrouterApiKey: '',
    groqApiKey: '',
    hfToken: '',
    githubModelsToken: '',
  });
  const [savingCfg, setSavingCfg] = useState(false);

  // Media Upload state
  const [mediaFile, setMediaFile] = useState<File | null>(null);
  const [mediaTitle, setMediaTitle] = useState('');
  const [mediaAlt, setMediaAlt] = useState('');
  const [mediaCaption, setMediaCaption] = useState('');
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [lastUploadedUrl, setLastUploadedUrl] = useState<string | null>(null);

  // Client AI Access Management state
  const [clients, setClients] = useState<CrmUser[]>([]);
  const [clientSearch, setClientSearch] = useState('');
  const [loadingClients, setLoadingClients] = useState(true);

  const loadInitialStatus = async () => {
    try {
      const [status, cfg] = await Promise.all([fetchDataStatus(), fetchAdminAiConfig()]);
      setDataStatus(status);
      setAiConfig(cfg);
      setCfgProvider(cfg.provider);
      setCfgModel(cfg.modelId);
    } catch {
      // Non-blocking on initial mount
    }
  };

  const loadRuns = async () => {
    setLoadingRuns(true);
    try {
      const res = await fetchAdminAgentRuns();
      setRuns(res.runs);
      setVersions(res.versions);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not load AI run history.', 'error');
    } finally {
      setLoadingRuns(false);
    }
  };

  const loadClientsList = async () => {
    setLoadingClients(true);
    try {
      const snap = await getDocs(query(collection(db, 'crm_users'), where('role', '==', 'Client'), limit(100)));
      setClients(snap.docs.map((d) => d.data() as CrmUser));
    } catch {
      showToast('Could not load client directory.', 'error');
    } finally {
      setLoadingClients(false);
    }
  };

  useEffect(() => {
    void loadInitialStatus();
    void loadClientsList();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (tab === 'runs' && (dataStatus?.activeProvider === 'postgres' || dataStatus?.activeProvider === 'mysql')) {
      void loadRuns();
    }
  }, [tab, dataStatus?.activeProvider]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleQuickMysqlCheck = async () => {
    setCheckingMysql(true);
    try {
      const sqlStatus = await testMysqlConnection();
      setDataStatus((prev) => (prev ? { ...prev, mysql: sqlStatus } : prev));
      const label = sqlStatus.engine === 'mysql' ? 'MySQL' : 'PostgreSQL';
      if (sqlStatus.ok) {
        showToast(`${label} ready (${sqlStatus.presentTables.length}/${sqlStatus.totalTables} tables)`, 'success');
      } else {
        showToast(`${label} readiness check`, sqlStatus.connected ? 'info' : 'error', sqlStatus.error);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Readiness check failed.', 'error');
    } finally {
      setCheckingMysql(false);
    }
  };

  const handleGeneratePlan = async (customPrompt?: string) => {
    const text = (customPrompt || prompt).trim();
    if (!text || planning) return;
    setPlanning(true);
    try {
      const res = await requestAdminAgentPlan({
        prompt: text,
        provider: cfgProvider,
        modelId: cfgModel,
      });
      setLastPrompt(text);
      setLastReply(res.reply);
      setPlannedActions(res.actions);
      setSelectedIds(new Set(res.actions.map((a) => a.id)));
      if (!customPrompt) setPrompt('');
      showToast(
        res.actions.length > 0
          ? `Prepared ${res.actions.length} action(s) for review & approval.`
          : 'Response ready (no database changes proposed).',
        'success',
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not generate AI plan.', 'error');
    } finally {
      setPlanning(false);
    }
  };

  const toggleActionSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleApplyApproved = async () => {
    const approved = plannedActions.filter((a) => selectedIds.has(a.id));
    if (approved.length === 0) {
      showToast('Select at least one action to apply.', 'info');
      return;
    }
    setApplying(true);
    try {
      const res = await applyAdminAgentPlan({
        prompt: lastPrompt,
        summary: lastReply.slice(0, 180),
        actions: approved,
      });
      const okCount = res.results.filter((r) => r.status === 'applied').length;
      showToast(`Applied ${okCount}/${approved.length} change(s). Snapshot saved for rollback.`, 'success');
      setPlannedActions([]);
      setSelectedIds(new Set());
      setTab('runs');
      void loadRuns();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not apply changes.', 'error');
    } finally {
      setApplying(false);
    }
  };

  const handleRollback = async (runId: string) => {
    setRollingBackId(runId);
    try {
      const res = await rollbackAdminAgentRun(runId);
      showToast(`Rolled back ${res.restoredCount} record(s) from snapshots.`, 'success');
      void loadRuns();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Rollback failed.', 'error');
    } finally {
      setRollingBackId(null);
    }
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingCfg(true);
    try {
      const saved = await saveAdminAiConfig({
        provider: cfgProvider,
        modelId: cfgModel,
        ...(keyInputs.geminiApiKey.trim() ? { geminiApiKey: keyInputs.geminiApiKey.trim() } : {}),
        ...(keyInputs.openrouterApiKey.trim() ? { openrouterApiKey: keyInputs.openrouterApiKey.trim() } : {}),
        ...(keyInputs.groqApiKey.trim() ? { groqApiKey: keyInputs.groqApiKey.trim() } : {}),
        ...(keyInputs.hfToken.trim() ? { hfToken: keyInputs.hfToken.trim() } : {}),
        ...(keyInputs.githubModelsToken.trim() ? { githubModelsToken: keyInputs.githubModelsToken.trim() } : {}),
      });
      setAiConfig(saved);
      setKeyInputs({
        geminiApiKey: '',
        openrouterApiKey: '',
        groqApiKey: '',
        hfToken: '',
        githubModelsToken: '',
      });
      showToast(`AI config & encrypted keys saved to cPanel ${dbLabel}.`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not save AI config.', 'error');
    } finally {
      setSavingCfg(false);
    }
  };

  const handleClearKey = async (keyName: string) => {
    setSavingCfg(true);
    try {
      const saved = await saveAdminAiConfig({
        provider: cfgProvider,
        modelId: cfgModel,
        clearKeys: [keyName],
      });
      setAiConfig(saved);
      showToast(`Cleared stored ${keyName} key from ${dbLabel}.`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not clear key.', 'error');
    } finally {
      setSavingCfg(false);
    }
  };

  const handleUploadMedia = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mediaFile) {
      showToast('Select an image file first.', 'info');
      return;
    }
    if (mediaFile.size > 8 * 1024 * 1024) {
      showToast('File exceeds the 8 MB limit.', 'error');
      return;
    }
    setUploadingMedia(true);
    try {
      const base64Data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Could not read file.'));
        reader.readAsDataURL(mediaFile);
      });
      const res = await uploadMediaWithSeo({
        base64Data,
        originalName: mediaFile.name,
        title: mediaTitle || mediaFile.name,
        altText: mediaAlt,
        caption: mediaCaption,
      });
      setLastUploadedUrl(res.url);
      setMediaFile(null);
      setMediaTitle('');
      setMediaAlt('');
      setMediaCaption('');
      showToast(`Image uploaded & verified (${Math.round(res.sizeBytes / 1024)} KB).`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Upload failed.', 'error');
    } finally {
      setUploadingMedia(false);
    }
  };

  const activeProvider = dataStatus?.activeProvider || 'firebase';
  const isSqlActive = activeProvider === 'postgres' || activeProvider === 'mysql';
  const dbLabel =
    activeProvider === 'postgres'
      ? 'PostgreSQL'
      : activeProvider === 'mysql'
        ? 'MySQL'
        : dataStatus?.mysql.engine === 'mysql'
          ? 'MySQL'
          : 'PostgreSQL';
  const filteredClients = clients.filter(
    (c) =>
      c.displayName.toLowerCase().includes(clientSearch.toLowerCase()) ||
      c.email.toLowerCase().includes(clientSearch.toLowerCase()),
  );

  return (
    <div className="space-y-6">
      {/* Header with live DB_PROVIDER Indicator & One-Click Readiness Check */}
      <div className="bg-slate-900 dark:bg-slate-950 text-white p-5 sm:p-6 rounded-2xl shadow-xl flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 mb-1.5">
            <span className="p-2 bg-blue-600/30 text-blue-400 rounded-xl shrink-0">
              <Bot className="w-5 h-5" />
            </span>
            <h2 className="text-lg sm:text-xl font-bold tracking-tight">Admin AI Agent</h2>
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                isSqlActive
                  ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                  : 'bg-amber-500/20 text-amber-200 border-amber-500/40'
              }`}
            >
              {isSqlActive ? <Database className="w-3 h-3" /> : <Flame className="w-3 h-3" />}
              {activeProvider === 'postgres'
                ? 'Live cPanel PostgreSQL'
                : activeProvider === 'mysql'
                  ? 'Live cPanel MySQL'
                  : 'Firebase Fallback'}
            </span>
            {dataStatus?.mysql.connected ? (
              <span className="inline-flex items-center gap-1 text-[11px] text-emerald-300">
                <CheckCircle2 className="w-3.5 h-3.5" />
                {dataStatus.mysql.presentTables.length}/{dataStatus.mysql.totalTables} tables
              </span>
            ) : isSqlActive ? (
              <span className="inline-flex items-center gap-1 text-[11px] text-rose-300">
                <XCircle className="w-3.5 h-3.5" /> {dbLabel} unreachable
              </span>
            ) : null}
          </div>
          <p className="text-slate-400 text-xs sm:text-sm max-w-2xl">
            Safe preview-and-approve AI control across all 20 CMS/CRM tables with snapshots, activity logs, and 1-click rollback. No shell, .env, or credential access.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void handleQuickMysqlCheck()}
          disabled={checkingMysql}
          className="inline-flex items-center justify-center gap-1.5 px-4 h-9 rounded-full bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-semibold text-white whitespace-nowrap shrink-0 disabled:opacity-60"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${checkingMysql ? 'animate-spin' : ''}`} />
          {checkingMysql ? 'Checking...' : `Check ${dbLabel}`}
        </button>
      </div>

      {/* Sub-Tabs */}
      <div className="flex flex-wrap gap-1.5 p-1 rounded-full bg-slate-200/70 dark:bg-slate-800/80 w-fit max-w-full overflow-x-auto">
        {(
          [
            { id: 'plan', label: 'AI Agent & Plan', icon: Sparkles },
            { id: 'runs', label: 'Runs & Rollback', icon: History },
            { id: 'config', label: 'AI Config & Keys', icon: KeyRound },
            { id: 'media', label: 'Media & SEO Upload', icon: ImagePlus },
          ] as const
        ).map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`inline-flex items-center gap-1.5 px-4 py-2 min-h-[36px] rounded-full text-xs font-semibold whitespace-nowrap transition-colors ${
                active
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-2xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: Plan -> Preview -> Explicit Approval -> Apply */}
      {tab === 'plan' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
          <div className="rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 p-4 text-xs sm:text-sm text-slate-800 dark:text-slate-200 whitespace-pre-wrap leading-relaxed">
            {lastReply}
          </div>

          <div className="flex flex-wrap gap-2 text-xs">
            {[
              'Draft a published SEO blog post about AI search trends',
              'Add a 301 redirect from /old-services to /services',
              'Create a case study draft highlighting +180% organic growth',
            ].map((sample) => (
              <button
                key={sample}
                type="button"
                onClick={() => void handleGeneratePlan(sample)}
                disabled={planning}
                className="px-3 py-1.5 rounded-full border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-medium"
              >
                {sample}
              </button>
            ))}
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5">
            <input
              type="text"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void handleGeneratePlan()}
              placeholder="Ask AI Agent to draft, update, redirect, or audit tables..."
              className="flex-1 min-w-0 h-11 px-4 rounded-full border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-accent"
            />
            <button
              type="button"
              onClick={() => void handleGeneratePlan()}
              disabled={planning || !prompt.trim()}
              className="inline-flex items-center justify-center gap-2 px-5 h-11 rounded-full bg-accent hover:bg-accent-hover disabled:opacity-50 text-white text-xs font-semibold shrink-0"
            >
              <Send className="w-4 h-4" />
              {planning ? 'Planning...' : 'Preview Plan'}
            </button>
          </div>

          {plannedActions.length > 0 && (
            <div className="border-t border-slate-200 dark:border-slate-800 pt-4 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-600" />
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    Review Proposed Changes ({selectedIds.size}/{plannedActions.length} selected)
                  </h3>
                </div>
                <button
                  type="button"
                  disabled={applying || !isSqlActive || selectedIds.size === 0}
                  onClick={() => void handleApplyApproved()}
                  className="inline-flex items-center justify-center gap-1.5 px-5 h-9 rounded-full bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold"
                >
                  <Check className="w-3.5 h-3.5" />
                  {applying ? 'Applying...' : isSqlActive ? `Approve & Apply to ${dbLabel}` : 'Enable SQL DB to Apply'}
                </button>
              </div>

              <div className="space-y-2.5">
                {plannedActions.map((act) => {
                  const checked = selectedIds.has(act.id);
                  return (
                    <div
                      key={act.id}
                      className={`rounded-xl border p-3.5 text-xs space-y-2 ${
                        checked
                          ? 'border-accent bg-accent-soft/30 dark:bg-blue-950/20'
                          : 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 opacity-75'
                      }`}
                    >
                      <label className="flex items-start gap-2.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleActionSelect(act.id)}
                          className="mt-0.5 accent-accent w-4 h-4 shrink-0"
                        />
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="px-2 py-0.5 rounded-full bg-slate-900 dark:bg-slate-800 text-white font-mono text-[10px] uppercase">
                              {act.operation}
                            </span>
                            <span className="font-mono font-semibold text-accent">{act.table}</span>
                            {act.recordId && (
                              <span className="font-mono text-slate-500 truncate">#{act.recordId}</span>
                            )}
                          </div>
                          <p className="font-medium text-slate-900 dark:text-slate-100">{act.summary}</p>
                        </div>
                      </label>
                      <pre className="text-[11px] font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-2.5 overflow-x-auto max-h-40">
                        {JSON.stringify(act.payload, null, 2)}
                      </pre>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: Runs & 1-Click Rollback */}
      {tab === 'runs' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                AI Agent Runs &amp; Snapshot Rollback
              </h3>
              <p className="text-xs text-slate-500">
                Every approved run writes before/after snapshots to <code className="font-mono">ai_versions</code> in {dbLabel}.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadRuns()}
              disabled={loadingRuns || !isSqlActive}
              className="inline-flex items-center gap-1.5 px-3.5 h-8 rounded-full border border-slate-300 dark:border-slate-700 text-xs font-semibold disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingRuns ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>

          {!isSqlActive ? (
            <p className="py-8 text-center text-xs text-slate-500">
              Set <code className="font-mono">DB_PROVIDER=postgres</code> (or <code className="font-mono">mysql</code>) to view AI runs and 1-click rollbacks.
            </p>
          ) : loadingRuns ? (
            <p className="py-8 text-center text-xs text-slate-500">Loading run history...</p>
          ) : runs.length === 0 ? (
            <p className="py-8 text-center text-xs text-slate-500">No AI agent runs recorded yet.</p>
          ) : (
            <div className="space-y-3">
              {runs.map((run) => {
                const runVersions = versions.filter((v) => String(v.runId || v.slug) === run.id);
                const expanded = expandedRunId === run.id;
                return (
                  <div
                    key={run.id}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2.5 text-xs"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {run.title || run.id}
                        </p>
                        <p className="text-[11px] font-mono text-slate-500 mt-0.5">
                          {run.id} · {run.appliedCount ?? 0} applied · {run.actorEmail}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => setExpandedRunId(expanded ? null : run.id)}
                          className="px-3 h-8 rounded-full border border-slate-300 dark:border-slate-700 text-xs font-medium"
                        >
                          {expanded ? 'Hide Snapshots' : `Snapshots (${runVersions.length})`}
                        </button>
                        {run.rolledBack ? (
                          <span className="px-3 py-1 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 font-semibold">
                            Rolled Back
                          </span>
                        ) : (
                          <button
                            type="button"
                            disabled={rollingBackId === run.id}
                            onClick={() => void handleRollback(run.id)}
                            className="inline-flex items-center gap-1 px-3.5 h-8 rounded-full bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold disabled:opacity-60"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            {rollingBackId === run.id ? 'Restoring...' : '1-Click Rollback'}
                          </button>
                        )}
                      </div>
                    </div>

                    {expanded && runVersions.length > 0 && (
                      <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                        {runVersions.map((v) => (
                          <div key={v.id} className="rounded-lg bg-slate-50 dark:bg-slate-950/60 p-2.5 space-y-1">
                            <p className="font-mono font-semibold text-slate-700 dark:text-slate-300">
                              {v.operation?.toUpperCase()} {v.tableName}/{v.recordId}
                            </p>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              <pre className="text-[10px] font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded p-2 overflow-x-auto max-h-28">
                                Before: {JSON.stringify(v.beforeSnapshot ?? null, null, 2)}
                              </pre>
                              <pre className="text-[10px] font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded p-2 overflow-x-auto max-h-28">
                                After: {JSON.stringify(v.afterSnapshot ?? null, null, 2)}
                              </pre>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: AI Config & Encrypted API Keys (saved to MySQL settings table) */}
      {tab === 'config' && (
        <form
          onSubmit={(e) => void handleSaveConfig(e)}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Admin AI Provider &amp; Encrypted Keys
              </h3>
              <p className="text-xs text-slate-500">
                Stored encrypted in cPanel {dbLabel} <code className="font-mono">settings</code> table when <code className="font-mono">DB_PROVIDER=postgres</code> or <code className="font-mono">mysql</code>. Keys are write-only and never returned to the browser.
              </p>
            </div>
            <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
              Storage:{' '}
              {aiConfig?.storage === 'postgres'
                ? 'PostgreSQL settings'
                : aiConfig?.storage === 'mysql'
                  ? 'MySQL settings'
                  : 'Server env fallback'}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Active AI Provider
              </label>
              <select
                value={cfgProvider}
                onChange={(e) => {
                  const next = e.target.value as SafeAiConfigView['provider'];
                  setCfgProvider(next);
                  setCfgModel(PROVIDER_MODELS[next].models[0]);
                }}
                className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              >
                {Object.entries(PROVIDER_MODELS).map(([id, meta]) => (
                  <option key={id} value={id}>
                    {meta.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Model ID
              </label>
              <input
                type="text"
                value={cfgModel}
                onChange={(e) => setCfgModel(e.target.value)}
                list="ai-model-options"
                className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono"
              />
              <datalist id="ai-model-options">
                {PROVIDER_MODELS[cfgProvider].models.map((m) => (
                  <option key={m} value={m} />
                ))}
              </datalist>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-2">
            {(
              [
                { field: 'geminiApiKey', keyName: 'gemini', label: 'Gemini API Key' },
                { field: 'openrouterApiKey', keyName: 'openrouter', label: 'OpenRouter API Key' },
                { field: 'groqApiKey', keyName: 'groq', label: 'Groq API Key' },
                { field: 'hfToken', keyName: 'huggingface', label: 'Hugging Face Token' },
                { field: 'githubModelsToken', keyName: 'github_models', label: 'GitHub Models Token' },
              ] as const
            ).map((item) => {
              const info = aiConfig?.keys[item.keyName];
              return (
                <div key={item.field} className="space-y-1">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <label className="font-medium text-slate-700 dark:text-slate-300">{item.label}</label>
                    {info?.configured ? (
                      <span className="inline-flex items-center gap-1.5 text-[11px] text-emerald-600 dark:text-emerald-400 font-mono">
                        {info.hint} ({info.source})
                        {(info.source === 'postgres' || info.source === 'mysql') && isSqlActive && (
                          <button
                            type="button"
                            onClick={() => void handleClearKey(item.keyName)}
                            className="text-rose-500 hover:underline font-sans"
                          >
                            Clear
                          </button>
                        )}
                      </span>
                    ) : (
                      <span className="text-[11px] text-slate-400">Not set</span>
                    )}
                  </div>
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={keyInputs[item.field]}
                    onChange={(e) => setKeyInputs((prev) => ({ ...prev, [item.field]: e.target.value }))}
                    placeholder={info?.configured ? 'Enter new key to replace...' : 'Paste API key (write-only)...'}
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
                  />
                </div>
              );
            })}
          </div>

          <div className="flex justify-end pt-2">
            <button
              type="submit"
              disabled={savingCfg || !isSqlActive}
              className="px-5 h-10 rounded-full bg-accent hover:bg-accent-hover disabled:opacity-50 text-white text-xs font-semibold"
            >
              {savingCfg ? 'Saving...' : isSqlActive ? `Save Config to ${dbLabel}` : 'Enable SQL DB to Save'}
            </button>
          </div>
        </form>
      )}

      {/* TAB 4: Media Upload & SEO Metadata */}
      {tab === 'media' && (
        <form
          onSubmit={(e) => void handleUploadMedia(e)}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4"
        >
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Safe /uploads/ Image Upload &amp; SEO Metadata
            </h3>
            <p className="text-xs text-slate-500">
              Validates image magic bytes (PNG, JPEG, GIF, WebP), enforces an 8 MB cap, blocks path traversal, and indexes metadata in the <code className="font-mono">media</code> table.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="sm:col-span-2">
              <input
                type="file"
                accept="image/png,image/jpeg,image/gif,image/webp"
                onChange={(e) => setMediaFile(e.target.files?.[0] || null)}
                className="block w-full text-xs text-slate-600 dark:text-slate-300 file:mr-3 file:py-2 file:px-4 file:rounded-full file:border-0 file:text-xs file:font-semibold file:bg-accent-soft file:text-accent hover:file:opacity-90"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Title</label>
              <input
                type="text"
                value={mediaTitle}
                onChange={(e) => setMediaTitle(e.target.value)}
                placeholder="Case study hero banner"
                className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">SEO Alt Text</label>
              <input
                type="text"
                value={mediaAlt}
                onChange={(e) => setMediaAlt(e.target.value)}
                placeholder="Descriptive alt text for search & accessibility"
                className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Caption</label>
              <input
                type="text"
                value={mediaCaption}
                onChange={(e) => setMediaCaption(e.target.value)}
                placeholder="Optional caption"
                className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            {lastUploadedUrl ? (
              <span className="text-xs font-mono text-emerald-600 dark:text-emerald-400 truncate">
                Uploaded: {lastUploadedUrl}
              </span>
            ) : (
              <span />
            )}
            <button
              type="submit"
              disabled={uploadingMedia || !mediaFile}
              className="px-5 h-10 rounded-full bg-accent hover:bg-accent-hover disabled:opacity-50 text-white text-xs font-semibold"
            >
              {uploadingMedia ? 'Uploading...' : 'Verify & Upload Image'}
            </button>
          </div>
        </form>
      )}

      {/* Verified Client AI Access Management Table (Preserved) */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div>
            <h3 className="font-bold text-slate-900 dark:text-white text-base flex items-center gap-2">
              <UserCheck className="w-5 h-5 text-emerald-600 dark:text-emerald-400" /> Verified Client AI Access Manager
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Grant or revoke unlimited free AI Assistant access for verified client accounts.
            </p>
          </div>
          <div className="w-full sm:w-72 relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
            <input
              type="text"
              value={clientSearch}
              onChange={(e) => setClientSearch(e.target.value)}
              placeholder="Search clients..."
              className="w-full bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-full pl-9 pr-4 py-2 text-xs text-slate-900 dark:text-white outline-none focus:border-blue-500"
            />
          </div>
        </div>

        {loadingClients ? (
          <div className="py-10 text-center text-slate-400 text-sm">Loading client accounts...</div>
        ) : filteredClients.length === 0 ? (
          <div className="py-10 text-center text-slate-400 text-sm">No client accounts found.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="p-3 font-semibold">Client / Company</th>
                  <th className="p-3 font-semibold">Email &amp; Status</th>
                  <th className="p-3 font-semibold">Client AI Assistant</th>
                  <th className="p-3 font-semibold text-right">Quick Grant / Revoke</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredClients.map((client) => {
                  const isEnabled = Boolean(client.aiAssistantEnabled);
                  return (
                    <tr key={client.uid} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30 transition-colors">
                      <td className="p-3 font-medium text-slate-900 dark:text-white">
                        {client.displayName}
                        {client.companyName && (
                          <div className="text-[11px] text-slate-400 font-normal">{client.companyName}</div>
                        )}
                      </td>
                      <td className="p-3 text-slate-600 dark:text-slate-300">
                        <div>{client.email}</div>
                        <div className="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">
                          Verified Active
                        </div>
                      </td>
                      <td className="p-3">
                        {isEnabled ? (
                          <span className="px-2.5 py-1 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 font-semibold rounded-full border border-emerald-200 dark:border-emerald-800 text-[11px] inline-flex items-center gap-1">
                            <Sparkles className="w-3 h-3" /> Unlocked
                          </span>
                        ) : (
                          <span className="px-2.5 py-1 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 font-medium rounded-full text-[11px] inline-flex items-center gap-1">
                            <Lock className="w-3 h-3" /> Locked
                          </span>
                        )}
                      </td>
                      <td className="p-3 text-right">
                        <button
                          type="button"
                          onClick={async () => {
                            if (!profile) return;
                            try {
                              await setClientAiAssistantAccess(client.uid, !isEnabled, profile);
                              await loadClientsList();
                              showToast(
                                `AI Assistant access ${!isEnabled ? 'unlocked' : 'revoked'} for ${client.displayName}.`,
                                'success',
                              );
                            } catch (err) {
                              showToast(err instanceof Error ? err.message : 'Failed to update access.', 'error');
                            }
                          }}
                          className={`px-3.5 py-1.5 rounded-full font-semibold text-xs transition-colors shadow-sm inline-flex items-center gap-1.5 ${
                            isEnabled
                              ? 'bg-rose-50 hover:bg-rose-100 text-rose-700 dark:bg-rose-950/50 dark:hover:bg-rose-900/50 dark:text-rose-300 border border-rose-200 dark:border-rose-800'
                              : 'bg-blue-600 hover:bg-blue-700 text-white'
                          }`}
                        >
                          {isEnabled ? <UserX className="w-3.5 h-3.5" /> : <UserCheck className="w-3.5 h-3.5" />}
                          {isEnabled ? 'Revoke Access' : 'Grant AI Access'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
