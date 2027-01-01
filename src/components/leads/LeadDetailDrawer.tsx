import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRightCircle,
  ArrowUpRight,
  Building2,
  Calendar,
  CheckCircle2,
  ExternalLink,
  Flame,
  Globe,
  Mail,
  MapPin,
  Pencil,
  Phone,
  ShieldCheck,
  Snowflake,
  Sparkles,
  Tag,
  Trash2,
  TrendingUp,
  User,
  UserCheck,
  X,
} from 'lucide-react';
import { useTheme } from '../../context/ThemeContext';
import { openSafeExternalUrl } from '../../utils/androidBridge';
import { StatusBadge } from '../ui/StatusBadge';
import { buildInitialChannels } from '../crm/ContactChannelEditor';
import {
  computeLeadScore,
  LEAD_AUTHORITIES,
  LEAD_SERVICE_INTERESTS,
  LEAD_STATUSES,
  LEAD_TIMELINES,
  type CrmLead,
  type LeadAuthority,
  type LeadServiceInterest,
  type LeadStatus,
  type LeadTimeline,
} from '../../types/crm';

interface LeadDetailDrawerProps {
  lead: CrmLead | null;
  canWrite: boolean;
  onClose: () => void;
  onEditFull: (lead: CrmLead) => void;
  onQuickSave: (leadId: string, patch: Record<string, unknown>) => Promise<void>;
  onConvertToDeal: (lead: CrmLead) => Promise<void>;
  onConvertToClient?: (lead: CrmLead) => Promise<void>;
  onOpenPersonProfile?: (contactId: string) => void;
  onOpenCompanyProfile?: (companyId: string) => void;
  onOpenClientProfile?: (clientId: string) => void;
  onDelete: (lead: CrmLead) => Promise<void>;
}

function normalizeUrl(raw?: string): string | null {
  const clean = (raw || '').trim();
  if (!clean) return null;
  if (/^https?:\/\//i.test(clean)) return clean;
  return `https://${clean}`;
}

export const LeadDetailDrawer: React.FC<LeadDetailDrawerProps> = ({
  lead,
  canWrite,
  onClose,
  onEditFull,
  onQuickSave,
  onConvertToDeal,
  onConvertToClient,
  onOpenPersonProfile,
  onOpenCompanyProfile,
  onOpenClientProfile,
  onDelete,
}) => {
  const { formatMoney, formatDate } = useTheme();

  const [status, setStatus] = useState<LeadStatus>('New');
  const [budgetConfirmed, setBudgetConfirmed] = useState(false);
  const [authorityLevel, setAuthorityLevel] = useState<LeadAuthority | ''>('');
  const [serviceInterest, setServiceInterest] = useState<LeadServiceInterest | ''>('');
  const [timelineUrgency, setTimelineUrgency] = useState<LeadTimeline | ''>('');
  const [painPoints, setPainPoints] = useState('');
  const [followUpDate, setFollowUpDate] = useState('');
  const [disqualifiedReason, setDisqualifiedReason] = useState('');
  const [notes, setNotes] = useState('');
  const [scoreOverride, setScoreOverride] = useState(false);
  const [manualScore, setManualScore] = useState('50');
  const [saving, setSaving] = useState(false);
  const [convertingDeal, setConvertingDeal] = useState(false);
  const [convertingClient, setConvertingClient] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!lead) return;
    setStatus(lead.status);
    setBudgetConfirmed(Boolean(lead.budgetConfirmed));
    setAuthorityLevel(lead.authorityLevel || '');
    setServiceInterest(lead.serviceInterest || '');
    setTimelineUrgency(lead.timelineUrgency || '');
    setPainPoints(lead.painPoints || '');
    setFollowUpDate(lead.followUpDate || '');
    setDisqualifiedReason(lead.disqualifiedReason || '');
    setNotes(lead.notes || '');
    setScoreOverride(Boolean(lead.scoreOverride));
    const computed = computeLeadScore(lead);
    setManualScore(String(lead.leadScore ?? computed.score));
    setConfirmDelete(false);
  }, [lead]);

  const liveBreakdown = useMemo(() => {
    if (!lead) return null;
    return computeLeadScore({
      ...lead,
      status,
      budgetConfirmed,
      authorityLevel: authorityLevel || undefined,
      serviceInterest: serviceInterest || undefined,
      timelineUrgency: timelineUrgency || undefined,
      painPoints,
      scoreOverride,
      leadScore: scoreOverride ? Math.max(0, Math.min(100, Number(manualScore) || 0)) : undefined,
    });
  }, [
    lead,
    status,
    budgetConfirmed,
    authorityLevel,
    serviceInterest,
    timelineUrgency,
    painPoints,
    scoreOverride,
    manualScore,
  ]);

  if (!lead || !liveBreakdown) return null;

  const websiteHref = normalizeUrl(lead.websiteUrl);
  const emailChannels = buildInitialChannels(lead.emails, lead.email, 'Work').filter((e) => e.value);
  const phoneChannels = buildInitialChannels(lead.phones, lead.phone, 'Mobile').filter((p) => p.value);
  const inferredType = lead.leadType || (lead.companyName?.trim() ? 'business' : 'person');

  const tierIcon =
    liveBreakdown.tier === 'Hot' ? (
      <Flame className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" />
    ) : liveBreakdown.tier === 'Warm' ? (
      <TrendingUp className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
    ) : (
      <Snowflake className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
    );

  const tierTextTone =
    liveBreakdown.tier === 'Hot'
      ? 'text-rose-700 dark:text-rose-400'
      : liveBreakdown.tier === 'Warm'
        ? 'text-amber-700 dark:text-amber-400'
        : 'text-slate-600 dark:text-slate-400';

  const setRelativeFollowUp = (daysAhead: number) => {
    const dt = new Date(Date.now() + daysAhead * 86400000);
    setFollowUpDate(dt.toISOString().slice(0, 10));
  };

  const handleSaveQualification = async () => {
    if (!canWrite) return;
    setSaving(true);
    try {
      await onQuickSave(lead.id, {
        status,
        budgetConfirmed,
        authorityLevel: authorityLevel || undefined,
        serviceInterest: serviceInterest || undefined,
        timelineUrgency: timelineUrgency || undefined,
        painPoints: painPoints.trim() ? painPoints.trim().slice(0, 1200) : '',
        followUpDate: followUpDate.trim() ? followUpDate.trim().slice(0, 32) : '',
        disqualifiedReason:
          status === 'Disqualified' && disqualifiedReason.trim()
            ? disqualifiedReason.trim().slice(0, 240)
            : '',
        notes: notes.trim() ? notes.trim().slice(0, 2000) : '',
        scoreOverride,
        leadScore: liveBreakdown.score,
      });
    } finally {
      setSaving(false);
    }
  };

  const handleConvertDeal = async () => {
    if (!canWrite) return;
    setConvertingDeal(true);
    try {
      await onConvertToDeal(lead);
    } finally {
      setConvertingDeal(false);
    }
  };

  const handleConvertClient = async () => {
    if (!canWrite || !onConvertToClient) return;
    setConvertingClient(true);
    try {
      await onConvertToClient(lead);
    } finally {
      setConvertingClient(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Lead profile for ${lead.name}`}
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/50 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside className="w-full max-w-xl h-full bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 dark:text-blue-400">
                {inferredType === 'business' ? (
                  <>
                    <Building2 className="w-3 h-3" />
                    Business Lead
                  </>
                ) : (
                  <>
                    <User className="w-3 h-3" />
                    Person Lead
                  </>
                )}
              </span>
              <span className="text-slate-300 dark:text-slate-700">·</span>
              <StatusBadge status={status} />
            </div>
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100 truncate">
              {lead.name}
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-300 truncate">
              {lead.jobTitle ? `${lead.jobTitle}` : ''}
              {lead.jobTitle && lead.companyName ? ' · ' : ''}
              {lead.companyName && (
                <span className="font-semibold text-slate-800 dark:text-slate-100">{lead.companyName}</span>
              )}
              {lead.industry ? ` · ${lead.industry}` : ''}
              {lead.companySize ? ` · ${lead.companySize} staff` : ''}
            </p>
            {(lead.city || lead.country || websiteHref) && (
              <div className="flex items-center gap-3 flex-wrap pt-0.5 text-xs text-slate-500 dark:text-slate-400">
                {(lead.city || lead.country) && (
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5 shrink-0" />
                    {[lead.city, lead.country].filter(Boolean).join(', ')}
                  </span>
                )}
                {websiteHref && (
                  <button
                    type="button"
                    onClick={() => openSafeExternalUrl(websiteHref)}
                    className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    <Globe className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate max-w-[180px]">
                      {lead.websiteUrl?.replace(/^https?:\/\//i, '')}
                    </span>
                    <ExternalLink className="w-3 h-3 shrink-0" />
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {canWrite && (
              <button
                type="button"
                onClick={() => onEditFull(lead)}
                title="Edit full lead fields"
                className="min-w-[38px] min-h-[38px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
              >
                <Pencil className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Edit</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close lead drawer"
              className="min-w-[38px] min-h-[38px] rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {/* Linked Profiles Strip */}
          {(lead.contactId || lead.companyId || lead.convertedClientId) && (
            <section className="flex flex-wrap items-center gap-2">
              {lead.contactId && onOpenPersonProfile && (
                <button
                  type="button"
                  onClick={() => onOpenPersonProfile(lead.contactId!)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-blue-400"
                >
                  <User className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  <span>Person Profile</span>
                  <ArrowUpRight className="w-3 h-3 text-slate-400" />
                </button>
              )}
              {lead.companyId && onOpenCompanyProfile && (
                <button
                  type="button"
                  onClick={() => onOpenCompanyProfile(lead.companyId!)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-blue-400"
                >
                  <Building2 className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                  <span>Company Profile</span>
                  <ArrowUpRight className="w-3 h-3 text-slate-400" />
                </button>
              )}
              {lead.convertedClientId && onOpenClientProfile && (
                <button
                  type="button"
                  onClick={() => onOpenClientProfile(lead.convertedClientId!)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-xs font-semibold text-emerald-700 dark:text-emerald-300"
                >
                  <UserCheck className="w-3.5 h-3.5" />
                  <span>Open Client Profile</span>
                  <ArrowUpRight className="w-3 h-3" />
                </button>
              )}
            </section>
          )}

          {/* Multi-Channel Emails & Mobiles */}
          <section className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-2">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                <Mail className="w-3.5 h-3.5" />
                Emails ({emailChannels.length})
              </p>
              <div className="space-y-1.5">
                {emailChannels.map((em, i) => (
                  <div key={`em-${i}`} className="flex items-center justify-between gap-2 text-xs">
                    <span className="text-slate-400 shrink-0">{em.label}</span>
                    <a
                      href={`mailto:${em.value}`}
                      className="text-blue-600 dark:text-blue-400 hover:underline truncate"
                    >
                      {em.value}
                    </a>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-2">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                <Phone className="w-3.5 h-3.5" />
                Mobiles ({phoneChannels.length})
              </p>
              {phoneChannels.length === 0 ? (
                <p className="text-xs text-slate-400">No phone numbers added.</p>
              ) : (
                <div className="space-y-1.5">
                  {phoneChannels.map((ph, i) => (
                    <div key={`ph-${i}`} className="flex items-center justify-between gap-2 text-xs">
                      <span className="text-slate-400 shrink-0">{ph.label}</span>
                      <a
                        href={`tel:${ph.value}`}
                        className="font-mono text-slate-800 dark:text-slate-200 hover:underline truncate"
                      >
                        {ph.value}
                      </a>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          {/* Use Case & Tags */}
          {(lead.useCase || (lead.tags && lead.tags.length > 0)) && (
            <section className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-2 text-xs">
              {lead.useCase && (
                <div>
                  <span className="text-[11px] text-slate-400">Primary Use Case: </span>
                  <span className="font-medium text-slate-800 dark:text-slate-200">{lead.useCase}</span>
                </div>
              )}
              {lead.tags && lead.tags.length > 0 && (
                <div className="flex items-center gap-1.5 flex-wrap">
                  <Tag className="w-3.5 h-3.5 text-slate-400" />
                  {lead.tags.map((t) => (
                    <span
                      key={t}
                      className="px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-[11px] text-slate-600 dark:text-slate-300"
                    >
                      {t}
                    </span>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* Score & Readiness Breakdown */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-4 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Marketer Fit Score
                </p>
                <div className="flex items-baseline gap-2.5 mt-1">
                  <span className="font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
                    {liveBreakdown.score}
                    <span className="text-xs font-normal text-slate-400">/100</span>
                  </span>
                  <span className={`inline-flex items-center gap-1 text-xs font-semibold ${tierTextTone}`}>
                    {tierIcon}
                    {liveBreakdown.tier} Lead
                  </span>
                  <span className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                    · BANT {liveBreakdown.bantCount}/4
                  </span>
                </div>
              </div>

              {canWrite && (
                <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={scoreOverride}
                    onChange={(e) => setScoreOverride(e.target.checked)}
                    className="rounded border-slate-300 dark:border-slate-700"
                  />
                  <span>Override</span>
                </label>
              )}
            </div>

            {scoreOverride && canWrite && (
              <div className="flex items-center gap-3 pt-1">
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={manualScore}
                  onChange={(e) => setManualScore(e.target.value)}
                  className="flex-1"
                />
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={manualScore}
                  onChange={(e) => setManualScore(e.target.value)}
                  className="w-16 h-8 px-2 text-xs font-mono tabular-nums rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-center"
                />
              </div>
            )}

            <div className="grid grid-cols-5 gap-2 pt-1 text-[11px]">
              {(
                [
                  { label: 'Budget', val: liveBreakdown.breakdown.budget, max: 30 },
                  { label: 'Authority', val: liveBreakdown.breakdown.authority, max: 20 },
                  { label: 'Timeline', val: liveBreakdown.breakdown.timeline, max: 20 },
                  { label: 'Need', val: liveBreakdown.breakdown.need, max: 15 },
                  { label: 'Intent', val: liveBreakdown.breakdown.intent, max: 15 },
                ] as const
              ).map((item) => (
                <div key={item.label} className="space-y-1">
                  <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
                    <span className="truncate">{item.label}</span>
                    <span className="font-mono tabular-nums text-slate-700 dark:text-slate-200">
                      {item.val}
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-blue-600 dark:bg-blue-400 transition-all"
                      style={{ width: `${Math.round((item.val / item.max) * 100)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Interactive BANT Qualification */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                BANT Qualification
              </h3>
              <span className="font-mono tabular-nums text-xs font-semibold text-slate-800 dark:text-slate-100">
                {formatMoney(lead.estMonthlyBudgetUsd, 'USD')}/mo
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Pipeline Stage
                </label>
                <select
                  disabled={!canWrite}
                  value={status}
                  onChange={(e) => setStatus(e.target.value as LeadStatus)}
                  className="w-full h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 disabled:opacity-60"
                >
                  {LEAD_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-end">
                <label className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 flex items-center justify-between gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
                  <span>Budget Confirmed</span>
                  <input
                    type="checkbox"
                    disabled={!canWrite}
                    checked={budgetConfirmed}
                    onChange={(e) => setBudgetConfirmed(e.target.checked)}
                    className="rounded border-slate-300 dark:border-slate-600"
                  />
                </label>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Authority Role
                </label>
                <select
                  disabled={!canWrite}
                  value={authorityLevel}
                  onChange={(e) => setAuthorityLevel(e.target.value as LeadAuthority | '')}
                  className="w-full h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 disabled:opacity-60"
                >
                  <option value="">Not specified</option>
                  {LEAD_AUTHORITIES.map((a) => (
                    <option key={a} value={a}>
                      {a}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Timeline Urgency
                </label>
                <select
                  disabled={!canWrite}
                  value={timelineUrgency}
                  onChange={(e) => setTimelineUrgency(e.target.value as LeadTimeline | '')}
                  className="w-full h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 disabled:opacity-60"
                >
                  <option value="">Not specified</option>
                  {LEAD_TIMELINES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Primary Service Interest
                </label>
                <select
                  disabled={!canWrite}
                  value={serviceInterest}
                  onChange={(e) => setServiceInterest(e.target.value as LeadServiceInterest | '')}
                  className="w-full h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 disabled:opacity-60"
                >
                  <option value="">Select service interest</option>
                  {LEAD_SERVICE_INTERESTS.map((svc) => (
                    <option key={svc} value={svc}>
                      {svc}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </section>

          {/* Pain Points */}
          <section className="space-y-1.5">
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Marketing Pain Points &amp; Bottlenecks
            </label>
            <textarea
              rows={3}
              disabled={!canWrite}
              value={painPoints}
              onChange={(e) => setPainPoints(e.target.value)}
              placeholder="e.g. High CAC on Meta Ads, low checkout conversion rate, stagnant organic search..."
              className="w-full p-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 disabled:opacity-60 leading-relaxed"
            />
          </section>

          {/* UTM Attribution & Traffic Snapshot */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2.5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
              Attribution &amp; Traffic Footprint
            </h3>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
              <div>
                <dt className="text-[11px] text-slate-400">Channel Source</dt>
                <dd className="font-medium text-slate-800 dark:text-slate-200">{lead.source}</dd>
              </div>
              <div>
                <dt className="text-[11px] text-slate-400">Est. Monthly Traffic</dt>
                <dd className="font-mono tabular-nums font-medium text-slate-800 dark:text-slate-200">
                  {typeof lead.estTraffic === 'number' ? lead.estTraffic.toLocaleString() : '—'}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] text-slate-400">UTM Source / Medium</dt>
                <dd className="font-mono text-[11px] text-slate-700 dark:text-slate-300 truncate">
                  {lead.utmSource || '—'} / {lead.utmMedium || '—'}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] text-slate-400">UTM Campaign</dt>
                <dd className="font-mono text-[11px] text-slate-700 dark:text-slate-300 truncate">
                  {lead.utmCampaign || '—'}
                </dd>
              </div>
              <div className="col-span-2">
                <dt className="text-[11px] text-slate-400">Landing Page / Funnel Entry</dt>
                <dd className="font-mono text-[11px] text-slate-700 dark:text-slate-300 truncate">
                  {lead.landingPage || '—'}
                </dd>
              </div>
            </dl>
          </section>

          {/* Follow-Up & Notes */}
          <section className="space-y-3">
            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label className="text-xs font-medium text-slate-600 dark:text-slate-300 inline-flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-slate-400" />
                  Next Follow-Up Date
                </label>
                {canWrite && (
                  <div className="flex items-center gap-1.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setRelativeFollowUp(1)}
                      className="px-2.5 py-0.5 rounded-full border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      Tomorrow
                    </button>
                    <button
                      type="button"
                      onClick={() => setRelativeFollowUp(3)}
                      className="px-2.5 py-0.5 rounded-full border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      +3d
                    </button>
                    <button
                      type="button"
                      onClick={() => setRelativeFollowUp(7)}
                      className="px-2.5 py-0.5 rounded-full border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      +7d
                    </button>
                  </div>
                )}
              </div>
              <input
                type="date"
                disabled={!canWrite}
                value={followUpDate}
                onChange={(e) => setFollowUpDate(e.target.value)}
                className="w-full h-9 px-3 text-xs font-mono tabular-nums rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 disabled:opacity-60"
              />
            </div>

            {status === 'Disqualified' && (
              <div>
                <label className="block text-xs font-medium text-rose-700 dark:text-rose-400 mb-1">
                  Disqualification Reason
                </label>
                <input
                  disabled={!canWrite}
                  value={disqualifiedReason}
                  onChange={(e) => setDisqualifiedReason(e.target.value)}
                  placeholder="e.g. Budget below minimum retainer, out of scope, unresponsive..."
                  className="w-full h-9 px-3 text-xs rounded-lg border border-rose-300 dark:border-rose-800 bg-white dark:bg-slate-800 disabled:opacity-60"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Call &amp; Discovery Notes
              </label>
              <textarea
                rows={3}
                disabled={!canWrite}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Key discovery insights, objections, competitor mentions..."
                className="w-full p-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 disabled:opacity-60 leading-relaxed"
              />
            </div>

            <p className="text-[11px] text-slate-400 font-mono tabular-nums">
              Captured {formatDate(lead.createdAt)}
            </p>
          </section>
        </div>

        {/* Sticky Footer */}
        {canWrite && (
          <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/90 flex items-center justify-between gap-2 flex-wrap shrink-0">
            <div className="flex items-center gap-2">
              {confirmDelete ? (
                <>
                  <button
                    type="button"
                    onClick={() => void onDelete(lead)}
                    className="min-h-[38px] px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold"
                  >
                    Confirm Delete
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className="min-h-[38px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300"
                  >
                    Cancel
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="min-h-[38px] px-2.5 rounded-lg text-xs font-medium text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 inline-flex items-center gap-1"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete
                </button>
              )}
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {lead.status !== 'Converted' && (
                <button
                  type="button"
                  disabled={convertingDeal}
                  onClick={() => void handleConvertDeal()}
                  className="min-h-[38px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-60"
                >
                  <ArrowRightCircle className="w-3.5 h-3.5" />
                  {convertingDeal ? 'Creating...' : 'To Deal'}
                </button>
              )}

              {lead.convertedClientId && onOpenClientProfile ? (
                <button
                  type="button"
                  onClick={() => onOpenClientProfile(lead.convertedClientId!)}
                  className="min-h-[38px] px-3.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <UserCheck className="w-3.5 h-3.5" />
                  Open Client Profile
                </button>
              ) : (
                onConvertToClient && (
                  <button
                    type="button"
                    disabled={convertingClient}
                    onClick={() => void handleConvertClient()}
                    className="min-h-[38px] px-3.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-60"
                  >
                    <UserCheck className="w-3.5 h-3.5" />
                    {convertingClient ? 'Converting...' : 'Convert to Client'}
                  </button>
                )
              )}

              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveQualification()}
                className="min-h-[38px] px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-60"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {saving ? 'Saving...' : 'Save'}
              </button>
            </div>
          </div>
        )}
      </aside>
    </div>
  );
};
