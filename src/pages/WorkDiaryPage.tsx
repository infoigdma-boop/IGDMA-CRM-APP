import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Camera,
  ChevronLeft,
  ChevronRight,
  Clock,
  DollarSign,
  Download,
  ExternalLink,
  Flag,
  KeyRound,
  Monitor,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { IS_CLIENT_APK } from '../config/appMode';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../components/ui/Toast';
import { Modal } from '../components/ui/Modal';
import { StatusBadge } from '../components/ui/StatusBadge';
import {
  deleteDocumentById,
  getDocumentById,
  listCollectionPage,
  updateDocumentFields,
  where,
  writeAuditLog,
} from '../services/firestoreService';
import {
  isOwnerOrAdminRole,
  isStaffRole,
  type AppTab,
  type CrmClient,
  type CrmProject,
  type CrmScreenshot,
  type CrmScreenshotImage,
  type CrmStaffPublic,
  type CrmTimeSession,
} from '../types/crm';

interface WorkDiaryPageProps {
  onNavigate?: (tab: AppTab) => void;
}

function formatDayKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function toJsDate(ts: { toDate?: () => Date } | null | undefined): Date | null {
  if (!ts || typeof ts.toDate !== 'function') return null;
  try {
    return ts.toDate();
  } catch {
    return null;
  }
}

export const WorkDiaryPage: React.FC<WorkDiaryPageProps> = ({ onNavigate }) => {
  const { firebaseUser, profile, setDesktopPassword } = useAuth();
  const { formatMoney } = useTheme();
  const { showToast } = useToast();

  const isStaff = profile ? isStaffRole(profile.role) : false;
  const isAdmin = profile ? isOwnerOrAdminRole(profile.role) : false;
  const canViewAllStaff = Boolean(profile && (isAdmin || profile.role === 'Manager'));

  const [selectedDate, setSelectedDate] = useState<string>(() => formatDayKey(new Date()));
  const [projectFilter, setProjectFilter] = useState<string>('All');
  const [clientFilter, setClientFilter] = useState<string>('All');
  const [memberFilter, setMemberFilter] = useState<string>('All');

  const [projects, setProjects] = useState<CrmProject[]>([]);
  const [clients, setClients] = useState<CrmClient[]>([]);
  const [staff, setStaff] = useState<CrmStaffPublic[]>([]);
  const [sessions, setSessions] = useState<CrmTimeSession[]>([]);
  const [screenshots, setScreenshots] = useState<CrmScreenshot[]>([]);
  const [loading, setLoading] = useState(true);

  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);
  const [fullResImages, setFullResImages] = useState<Record<string, string>>({});
  const [loadingFullResId, setLoadingFullResId] = useState<string | null>(null);
  const [downloadModalOpen, setDownloadModalOpen] = useState(false);
  const [desktopPwd, setDesktopPwd] = useState('');
  const [desktopPwdConfirm, setDesktopPwdConfirm] = useState('');
  const [savingDesktopPwd, setSavingDesktopPwd] = useState(false);
  const [desktopPwdError, setDesktopPwdError] = useState<string | null>(null);
  const [desktopPwdSuccess, setDesktopPwdSuccess] = useState(false);

  const handleSaveDesktopPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setDesktopPwdError(null);
    setDesktopPwdSuccess(false);
    if (desktopPwd.length < 6) {
      setDesktopPwdError('Password must be at least 6 characters.');
      return;
    }
    if (desktopPwd !== desktopPwdConfirm) {
      setDesktopPwdError('Passwords do not match.');
      return;
    }
    setSavingDesktopPwd(true);
    try {
      await setDesktopPassword(desktopPwd);
      setDesktopPwd('');
      setDesktopPwdConfirm('');
      setDesktopPwdSuccess(true);
      showToast('iTracker password saved! You can sign in to the desktop app now.');
    } catch (err) {
      setDesktopPwdError(err instanceof Error ? err.message : 'Unable to save password.');
    } finally {
      setSavingDesktopPwd(false);
    }
  };

  const loadDiary = useCallback(async () => {
    if (!profile) return;
    setLoading(true);
    try {
      if (canViewAllStaff) {
        const [pRes, cRes, stRes, sessRes, shotRes] = await Promise.all([
          listCollectionPage<CrmProject>('crm_projects', [], 100),
          listCollectionPage<CrmClient>('crm_clients', [], 100),
          listCollectionPage<CrmStaffPublic>('crm_staff_public', [], 100),
          listCollectionPage<CrmTimeSession>('crm_time_sessions', [], 150).catch(() => ({
            items: [] as CrmTimeSession[],
          })),
          listCollectionPage<CrmScreenshot>('crm_screenshots', [], 200).catch(() => ({
            items: [] as CrmScreenshot[],
          })),
        ]);
        setProjects(pRes.items);
        setClients(cRes.items);
        setStaff(stRes.items.filter((m) => isStaffRole(m.role)));
        setSessions(sessRes.items);
        setScreenshots(shotRes.items);
      } else if (isStaff) {
        const [pRes, cRes, sessRes, shotRes] = await Promise.all([
          listCollectionPage<CrmProject>('crm_projects', [], 100),
          listCollectionPage<CrmClient>('crm_clients', [], 100),
          listCollectionPage<CrmTimeSession>(
            'crm_time_sessions',
            [where('userUid', '==', profile.uid)],
            100,
          ).catch(() => ({ items: [] as CrmTimeSession[] })),
          listCollectionPage<CrmScreenshot>(
            'crm_screenshots',
            [where('userUid', '==', profile.uid)],
            150,
          ).catch(() => ({ items: [] as CrmScreenshot[] })),
        ]);
        setProjects(pRes.items);
        setClients(cRes.items);
        setStaff([
          { uid: profile.uid, displayName: profile.displayName, role: profile.role },
        ]);
        setSessions(sessRes.items);
        setScreenshots(shotRes.items);
      } else {
        const allowedClientIds = Array.from(
          new Set([...(profile.clientIds || []), `cli_${profile.uid}`]),
        ).slice(0, 10);
        if (allowedClientIds.length === 0) {
          setProjects([]);
          setClients([]);
          setSessions([]);
          setScreenshots([]);
          setLoading(false);
          return;
        }
        const [pRes, sessRes, shotRes] = await Promise.all([
          listCollectionPage<CrmProject>(
            'crm_projects',
            [where('clientId', 'in', allowedClientIds)],
            50,
          ).catch(() => ({ items: [] as CrmProject[] })),
          listCollectionPage<CrmTimeSession>(
            'crm_time_sessions',
            [where('clientId', 'in', allowedClientIds)],
            100,
          ).catch(() => ({ items: [] as CrmTimeSession[] })),
          listCollectionPage<CrmScreenshot>(
            'crm_screenshots',
            [
              where('clientId', 'in', allowedClientIds),
              where('visibleToClient', '==', true),
              where('deleted', '==', false),
            ],
            150,
          ).catch(() => ({ items: [] as CrmScreenshot[] })),
        ]);
        setProjects(pRes.items);
        setClients([]);
        setSessions(sessRes.items);
        setScreenshots(shotRes.items);
      }
    } catch (err) {
      showToast(
        'Could not load Work Diary',
        'error',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setLoading(false);
    }
  }, [profile, canViewAllStaff, isStaff, showToast]);

  useEffect(() => {
    void loadDiary();
  }, [loadDiary]);

  const projectMap = useMemo(
    () => new Map(projects.map((p) => [p.id, p])),
    [projects],
  );
  const clientMap = useMemo(
    () => new Map(clients.map((c) => [c.id, c])),
    [clients],
  );

  const filteredShots = useMemo(() => {
    return screenshots
      .filter((s) => {
        if (!isAdmin && s.deleted) return false;
        if (projectFilter !== 'All' && s.projectId !== projectFilter) return false;
        if (clientFilter !== 'All' && s.clientId !== clientFilter) return false;
        if (memberFilter !== 'All' && s.userUid !== memberFilter) return false;
        if (selectedDate) {
          const dt = toJsDate(s.capturedAt ?? s.createdAt);
          if (dt && formatDayKey(dt) !== selectedDate) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const ta = toJsDate(a.capturedAt ?? a.createdAt)?.getTime() ?? 0;
        const tb = toJsDate(b.capturedAt ?? b.createdAt)?.getTime() ?? 0;
        return ta - tb;
      });
  }, [screenshots, isAdmin, projectFilter, clientFilter, memberFilter, selectedDate]);

  const filteredSessions = useMemo(() => {
    return sessions.filter((sess) => {
      if (projectFilter !== 'All' && sess.projectId !== projectFilter) return false;
      if (clientFilter !== 'All' && sess.clientId !== clientFilter) return false;
      if (memberFilter !== 'All' && sess.userUid !== memberFilter) return false;
      if (selectedDate) {
        const dt = toJsDate(sess.startedAt ?? sess.createdAt);
        if (dt && formatDayKey(dt) !== selectedDate) return false;
      }
      return true;
    });
  }, [sessions, projectFilter, clientFilter, memberFilter, selectedDate]);

  // Keyboard navigation in lightbox
  useEffect(() => {
    if (lightboxIdx === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxIdx(null);
      if (e.key === 'ArrowRight') {
        setLightboxIdx((i) =>
          i === null ? null : (i + 1) % filteredShots.length,
        );
      }
      if (e.key === 'ArrowLeft') {
        setLightboxIdx((i) =>
          i === null ? null : (i - 1 + filteredShots.length) % filteredShots.length,
        );
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightboxIdx, filteredShots.length]);

  const stats = useMemo(() => {
    const activeShots = filteredShots.filter((s) => !s.deleted);
    const totalMinutesFromShots = activeShots.reduce((sum, s) => sum + (s.slotMinutes || 8), 0);
    const totalMinutesFromSessions = filteredSessions.reduce(
      (sum, sess) => sum + (sess.durationMinutes || 0),
      0,
    );
    const totalMinutes = Math.max(totalMinutesFromSessions, totalMinutesFromShots);
    const avgActivity =
      activeShots.length > 0
        ? Math.round(
            activeShots.reduce((sum, s) => sum + (s.activityPercent || 0), 0) /
              activeShots.length,
          )
        : 0;
    const estSpend = filteredSessions.reduce(
      (sum, sess) => sum + ((sess.durationMinutes || 0) / 60) * (sess.hourlyRateSnapshot || 0),
      0,
    );
    const fallbackSpend =
      estSpend > 0
        ? estSpend
        : activeShots.reduce((sum, s) => {
            const rate = projectMap.get(s.projectId)?.hourlyRateUsd || 0;
            return sum + ((s.slotMinutes || 8) / 60) * rate;
          }, 0);
    return {
      hours: totalMinutes / 60,
      avgActivity,
      shotCount: activeShots.length,
      estSpend: fallbackSpend,
    };
  }, [filteredShots, filteredSessions, projectMap]);

  const groupedByHour = useMemo(() => {
    const map = new Map<string, CrmScreenshot[]>();
    for (const s of filteredShots) {
      const dt = toJsDate(s.capturedAt ?? s.createdAt);
      const hourLabel = dt
        ? `${String(dt.getHours()).padStart(2, '0')}:00 – ${String(
            (dt.getHours() + 1) % 24,
          ).padStart(2, '0')}:00`
        : 'Recent Captures';
      const arr = map.get(hourLabel) ?? [];
      arr.push(s);
      map.set(hourLabel, arr);
    }
    return Array.from(map.entries());
  }, [filteredShots]);

  const shiftDate = (days: number) => {
    const base = new Date(`${selectedDate}T12:00:00`);
    base.setDate(base.getDate() + days);
    setSelectedDate(formatDayKey(base));
  };

  const handleToggleFlag = async (shot: CrmScreenshot) => {
    if (!isAdmin) return;
    try {
      await updateDocumentFields('crm_screenshots', shot.id, { flagged: !shot.flagged });
      setScreenshots((prev) =>
        prev.map((item) =>
          item.id === shot.id ? { ...item, flagged: !shot.flagged } : item,
        ),
      );
      showToast(shot.flagged ? 'Screenshot unflagged' : 'Screenshot flagged', 'success');
    } catch (err) {
      showToast('Could not update screenshot', 'error', err instanceof Error ? err.message : undefined);
    }
  };

  const handleDeleteShot = async (shot: CrmScreenshot) => {
    if (!isAdmin || !profile) return;
    try {
      await deleteDocumentById('crm_screenshots', shot.id);
      if (shot.storagePath?.startsWith('firestore:')) {
        await deleteDocumentById('crm_screenshot_images', shot.id).catch(() => {});
      }
      void writeAuditLog({
        action: 'DELETE_SCREENSHOT',
        entityType: 'crm_screenshots',
        entityId: shot.id,
        summary: `Deleted Work Diary screenshot for ${shot.userName} on ${projectMap.get(shot.projectId)?.name || shot.projectId}.`,
      });
      setScreenshots((prev) => prev.filter((item) => item.id !== shot.id));
      setLightboxIdx(null);
      showToast('Screenshot removed', 'success');
    } catch (err) {
      showToast('Could not remove screenshot', 'error', err instanceof Error ? err.message : undefined);
    }
  };

  const activeLightboxShot =
    lightboxIdx !== null && filteredShots[lightboxIdx] ? filteredShots[lightboxIdx] : null;

  useEffect(() => {
    if (!activeLightboxShot) return;
    if (!activeLightboxShot.storagePath?.startsWith('firestore:')) return;
    const shotId = activeLightboxShot.id;
    if (fullResImages[shotId]) return;

    let cancelled = false;
    setLoadingFullResId(shotId);
    getDocumentById<CrmScreenshotImage>('crm_screenshot_images', shotId)
      .then((imgDoc) => {
        if (cancelled || !imgDoc?.imageBase64) return;
        const dataUrl = `data:${imgDoc.mimeType || 'image/jpeg'};base64,${imgDoc.imageBase64}`;
        setFullResImages((prev) => ({ ...prev, [shotId]: dataUrl }));
      })
      .catch(() => {
        // Keep compact thumbnail in place if HD fetch fails
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingFullResId((cur) => (cur === shotId ? null : cur));
        }
      });

    return () => {
      cancelled = true;
    };
  }, [activeLightboxShot, fullResImages]);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-accent-soft text-accent flex items-center justify-center shrink-0">
            <Camera className="w-5 h-5" />
          </div>
          <div>
            <h2 className="font-display text-xl font-bold text-slate-900 dark:text-slate-100">
              Work Diary &amp; Time Tracker
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {isStaff
                ? 'Review randomized screenshots (6–9/hr), keyboard/mouse activity %, active apps, and hourly billing.'
                : 'Transparent proof-of-work screenshots, memos, and hourly progress for your active projects.'}
            </p>
          </div>
        </div>
        {!IS_CLIENT_APK && isStaff && (
          <div className="flex items-center gap-2 shrink-0">
            {isAdmin && onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate('team')}
                className="px-3.5 h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap"
              >
                Role Requests
              </button>
            )}
            <button
              type="button"
              onClick={() => setDownloadModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-4 h-9 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-medium whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              iTracker (.exe)
            </button>
          </div>
        )}
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex items-center justify-between gap-3">
          <div>
            <p className="text-xs text-slate-500 dark:text-slate-400">Tracked Hours</p>
            <p className="font-mono text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
              {loading ? '—' : `${stats.hours.toFixed(1)}h`}
            </p>
          </div>
          <Clock className="w-5 h-5 text-slate-400 shrink-0" />
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex items-center justify-between gap-3">
          <div>
            <p className="text-xs text-slate-500 dark:text-slate-400">Avg Activity</p>
            <p className="font-mono text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
              {loading ? '—' : `${stats.avgActivity}%`}
            </p>
          </div>
          <Activity className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex items-center justify-between gap-3">
          <div>
            <p className="text-xs text-slate-500 dark:text-slate-400">Screenshots</p>
            <p className="font-mono text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
              {loading ? '—' : stats.shotCount}
            </p>
          </div>
          <Camera className="w-5 h-5 text-indigo-600 dark:text-indigo-400 shrink-0" />
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex items-center justify-between gap-3">
          <div>
            <p className="text-xs text-slate-500 dark:text-slate-400">Est. Hourly Total</p>
            <p className="font-mono text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
              {loading ? '—' : formatMoney(stats.estSpend, 'USD')}
            </p>
          </div>
          <DollarSign className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0" />
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => shiftDate(-1)}
            className="w-9 h-9 rounded-lg border border-slate-200 dark:border-slate-700 flex items-center justify-center hover:bg-slate-50 dark:hover:bg-slate-800"
            aria-label="Previous day"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <input
            type="date"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
            className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono text-slate-900 dark:text-slate-100"
          />
          <button
            type="button"
            onClick={() => shiftDate(1)}
            className="w-9 h-9 rounded-lg border border-slate-200 dark:border-slate-700 flex items-center justify-center hover:bg-slate-50 dark:hover:bg-slate-800"
            aria-label="Next day"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setSelectedDate('')}
            className="px-2.5 h-9 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            All Dates
          </button>
        </div>

        <select
          value={projectFilter}
          onChange={(e) => setProjectFilter(e.target.value)}
          className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
        >
          <option value="All">All Projects</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>

        {canViewAllStaff && clients.length > 0 && (
          <select
            value={clientFilter}
            onChange={(e) => setClientFilter(e.target.value)}
            className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
          >
            <option value="All">All Clients</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        )}

        {canViewAllStaff && staff.length > 0 && (
          <select
            value={memberFilter}
            onChange={(e) => setMemberFilter(e.target.value)}
            className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
          >
            <option value="All">All Team Members</option>
            {staff.map((m) => (
              <option key={m.uid} value={m.uid}>
                {m.displayName} ({m.role})
              </option>
            ))}
          </select>
        )}
      </div>

      {/* Screenshot Timeline */}
      {loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((n) => (
            <div
              key={n}
              className="h-56 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 animate-pulse"
            />
          ))}
        </div>
      ) : groupedByHour.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-3">
          <Monitor className="w-9 h-9 text-slate-300 dark:text-slate-600 mx-auto" />
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            No screenshots captured for this view
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto leading-relaxed">
            {isStaff
              ? 'Once a team member starts tracking an hourly project in iTracker, 6–9 randomized screenshots per hour will appear here automatically.'
              : 'When your assigned agency team tracks hours on your project, their verified Work Diary screenshots and activity metrics will appear here.'}
          </p>
          {isStaff && (
            <button
              type="button"
              onClick={() => setDownloadModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-4 h-9 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-medium"
            >
              <Download className="w-3.5 h-3.5" />
              Get iTracker (.exe)
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-6">
          {groupedByHour.map(([hourLabel, shots]) => (
            <section key={hourLabel} className="space-y-3">
              <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-2">
                <h3 className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                  {hourLabel}
                </h3>
                <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {shots.length} capture{shots.length === 1 ? '' : 's'}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                {shots.map((shot) => {
                  const globalIndex = filteredShots.findIndex((s) => s.id === shot.id);
                  const capturedDate = toJsDate(shot.capturedAt ?? shot.createdAt);
                  const timeStr = capturedDate
                    ? capturedDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                    : '--:--';
                  const pct = Math.max(0, Math.min(100, Math.round(shot.activityPercent || 0)));
                  const barTone =
                    pct >= 70 ? 'bg-emerald-500' : pct >= 35 ? 'bg-amber-500' : 'bg-rose-500';
                  return (
                    <div
                      key={shot.id}
                      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col"
                    >
                      <button
                        type="button"
                        onClick={() => setLightboxIdx(globalIndex)}
                        className="relative aspect-video bg-slate-100 dark:bg-slate-950 overflow-hidden group text-left"
                      >
                        {shot.imageUrl ? (
                          <img
                            src={shot.imageUrl}
                            alt={shot.memo || `Screenshot by ${shot.userName}`}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-200"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-slate-400">
                            <Camera className="w-8 h-8" />
                          </div>
                        )}
                        <div className="absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-black/75 to-transparent flex items-end justify-between px-2.5 pb-1.5 text-[11px] text-white font-mono tabular-nums">
                          <span>{timeStr}</span>
                          <span>{pct}% active</span>
                        </div>
                      </button>

                      <div className="p-3 space-y-2 flex-1 flex flex-col justify-between">
                        <div className="space-y-1">
                          <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                            <div
                              className={`h-full rounded-full ${barTone}`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <div className="flex items-center justify-between gap-2 pt-0.5">
                            <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                              {shot.userName}
                            </p>
                            {shot.flagged && <StatusBadge status="Flagged" />}
                          </div>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {projectMap.get(shot.projectId)?.name || 'Project'}
                            {clientMap.get(shot.clientId)
                              ? ` · ${clientMap.get(shot.clientId)?.name}`
                              : ''}
                          </p>
                          <p className="text-xs text-slate-700 dark:text-slate-300 line-clamp-2">
                            {shot.memo || 'Working on project'}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {shot.activeApp}
                            {shot.activeWindowTitle ? ` — ${shot.activeWindowTitle}` : ''}
                          </p>
                        </div>

                        {isAdmin && (
                          <div className="flex items-center justify-end gap-1 pt-1.5 border-t border-slate-100 dark:border-slate-800">
                            <button
                              type="button"
                              onClick={() => void handleToggleFlag(shot)}
                              className={`p-1.5 rounded-md text-xs hover:bg-slate-100 dark:hover:bg-slate-800 ${
                                shot.flagged
                                  ? 'text-amber-600 dark:text-amber-400'
                                  : 'text-slate-400'
                              }`}
                              aria-label={shot.flagged ? 'Unflag screenshot' : 'Flag screenshot'}
                              title={shot.flagged ? 'Unflag screenshot' : 'Flag screenshot'}
                            >
                              <Flag className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteShot(shot)}
                              className="p-1.5 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                              aria-label="Delete screenshot"
                              title="Delete screenshot"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}

      {/* Lightbox Viewer */}
      {activeLightboxShot && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/90 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setLightboxIdx(null)}
        >
          <div
            className="w-full max-w-5xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {activeLightboxShot.userName} ·{' '}
                  {projectMap.get(activeLightboxShot.projectId)?.name || 'Project'}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                  {activeLightboxShot.activeApp}
                  {activeLightboxShot.activeWindowTitle
                    ? ` — ${activeLightboxShot.activeWindowTitle}`
                    : ''}{' '}
                  · {Math.round(activeLightboxShot.activityPercent || 0)}% active
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLightboxIdx(null)}
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Close viewer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="relative bg-black flex items-center justify-center max-h-[70vh]">
              <img
                src={fullResImages[activeLightboxShot.id] || activeLightboxShot.imageUrl}
                alt={activeLightboxShot.memo || 'Screenshot'}
                referrerPolicy="no-referrer"
                className="max-h-[70vh] w-auto object-contain"
              />
              {loadingFullResId === activeLightboxShot.id && (
                <span className="absolute top-3 right-3 px-2.5 py-1 rounded-md bg-black/75 text-white text-[11px] font-mono">
                  Loading HD...
                </span>
              )}
              {filteredShots.length > 1 && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      setLightboxIdx((i) =>
                        i === null ? null : (i - 1 + filteredShots.length) % filteredShots.length,
                      )
                    }
                    className="absolute left-3 w-10 h-10 rounded-full bg-black/60 text-white flex items-center justify-center hover:bg-black/80"
                    aria-label="Previous screenshot"
                  >
                    <ChevronLeft className="w-5 h-5" />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setLightboxIdx((i) =>
                        i === null ? null : (i + 1) % filteredShots.length,
                      )
                    }
                    className="absolute right-3 w-10 h-10 rounded-full bg-black/60 text-white flex items-center justify-center hover:bg-black/80"
                    aria-label="Next screenshot"
                  >
                    <ChevronRight className="w-5 h-5" />
                  </button>
                </>
              )}
            </div>
            <div className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
              <p className="text-slate-700 dark:text-slate-300">
                <strong className="text-slate-900 dark:text-slate-100">Memo:</strong>{' '}
                {activeLightboxShot.memo || 'No memo added'}
              </p>
              <div className="flex items-center gap-2 shrink-0">
                {activeLightboxShot.storagePath?.startsWith('gdrive:') && (
                  <a
                    href={`https://drive.google.com/file/d/${encodeURIComponent(
                      activeLightboxShot.storagePath.replace('gdrive:', ''),
                    )}/view`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 px-3 h-8 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Open in Drive
                  </a>
                )}
                {isAdmin && (
                  <>
                    <button
                      type="button"
                      onClick={() => void handleToggleFlag(activeLightboxShot)}
                      className="px-3 h-8 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      {activeLightboxShot.flagged ? 'Unflag' : 'Flag'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteShot(activeLightboxShot)}
                      className="px-3 h-8 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-medium"
                    >
                      Delete
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Download Windows Desktop Tracker Modal */}
      <Modal
        open={downloadModalOpen}
        onClose={() => setDownloadModalOpen(false)}
        size="lg"
        title="iTracker Windows Desktop App (.exe)"
        description="Install iTracker to capture 6–9 randomized screenshots/hour, activity %, active app titles, and auto-pause after 10 minutes idle."
      >
        <div className="space-y-4 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
          {isStaff && (
            <form
              onSubmit={(e) => void handleSaveDesktopPassword(e)}
              className="rounded-xl border border-blue-200 dark:border-blue-900 bg-blue-50/70 dark:bg-blue-950/30 p-4 space-y-3"
            >
              <div className="flex items-start gap-2.5">
                <KeyRound className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold text-slate-900 dark:text-slate-100">
                    Set Your iTracker Login Password (Instant — No Email Link Needed)
                  </p>
                  <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">
                    If you normally sign in with Google or an email reset link expired, set your password for{' '}
                    <span className="font-mono font-semibold">{firebaseUser?.email || profile?.email}</span> right here and log straight into <strong>iTracker</strong>.
                  </p>
                </div>
              </div>

              {desktopPwdError && (
                <div className="p-2.5 rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 text-[11px]">
                  {desktopPwdError}
                </div>
              )}

              {desktopPwdSuccess && (
                <div className="p-2.5 rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 text-[11px]">
                  Password saved! Open <strong>iTracker</strong> and sign in with{' '}
                  <span className="font-mono font-semibold">{firebaseUser?.email || profile?.email}</span> and your new password.
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  type="password"
                  required
                  minLength={6}
                  value={desktopPwd}
                  onChange={(e) => setDesktopPwd(e.target.value)}
                  placeholder="New password (min 6 chars)"
                  className="h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                />
                <input
                  type="password"
                  required
                  minLength={6}
                  value={desktopPwdConfirm}
                  onChange={(e) => setDesktopPwdConfirm(e.target.value)}
                  placeholder="Confirm password"
                  className="h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                />
              </div>

              <button
                type="submit"
                disabled={savingDesktopPwd}
                className="px-3.5 h-8 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium disabled:opacity-60"
              >
                {savingDesktopPwd ? 'Saving Password...' : 'Save iTracker Password'}
              </button>
            </form>
          )}

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-4 space-y-2">
            <p className="font-semibold text-slate-900 dark:text-slate-100">
              Option 1: Tiny Launcher (.exe ~160 KB) — Auto-Downloads Main App (Recommended)
            </p>
            <p>
              Push changes to GitHub so <strong>Actions → Build iTracker (Windows)</strong> publishes the release. Then download just the tiny{' '}
              <span className="font-mono font-semibold">iTracker-Launcher.exe</span> (~160 KB) from <strong>Releases</strong> (or{' '}
              <strong>Actions → Artifacts → iTracker-Launcher-v&lt;version&gt;</strong>). When you run it, it downloads and launches the main{' '}
              <strong>iTracker</strong> app automatically, asks before installing future updates, and rolls back to your previous working copy if an update crashes.
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-4 space-y-2">
            <p className="font-semibold text-slate-900 dark:text-slate-100">
              Option 2: Build on Your Windows PC
            </p>
            <pre className="p-3 rounded-lg bg-slate-900 text-slate-100 font-mono text-[11px] overflow-x-auto">
{`cd desktop-tracker
npm install
npm run dist:win        # build main app folder + update bundle
npm run release:patch   # bump version & rebuild
npm run release:minor   # minor version & rebuild
npm run release:major   # major version & rebuild`}
            </pre>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              The unpacked app appears in <span className="font-mono">desktop-tracker/release/win-unpacked/</span>.
            </p>
          </div>

          <div className="rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/30 p-4 space-y-1.5 text-emerald-900 dark:text-emerald-200">
            <p className="font-semibold">Zero Google Drive Setup Required (100% Free &amp; Private)</p>
            <p>
              <strong>iTracker</strong> saves compressed Work Diary screenshots automatically to IGDMA&apos;s private Firebase CRM Cloud (free tier, no Google Drive login or OAuth test-user approvals needed).
            </p>
            <p>
              Strict role security ensures each screenshot can only be viewed by <strong>Owner/Admin</strong>, the <strong>assigned Manager</strong>, the uploading <strong>Team Member</strong>, and the linked <strong>Client</strong> (when client visibility is enabled).
            </p>
          </div>
        </div>
      </Modal>
    </div>
  );
};
