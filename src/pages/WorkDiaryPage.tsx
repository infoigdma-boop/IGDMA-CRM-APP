import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Briefcase,
  Calendar,
  Camera,
  Check,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Clock,
  DollarSign,
  Download,
  Edit3,
  ExternalLink,
  Flag,
  KeyRound,
  Layers,
  Monitor,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useIsClientApk } from '../config/appMode';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../components/ui/Toast';
import { Modal } from '../components/ui/Modal';
import { StatusBadge } from '../components/ui/StatusBadge';
import { APP_REFRESH_EVENT } from '../components/ui/PullToRefresh';
import { useUrlQueryState } from '../utils/urlQuery';
import {
  deleteDocumentById,
  documentId,
  getDocumentById,
  listCollectionPage,
  orderBy,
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
  type CrmTask,
  type CrmTimeSession,
  type CrmUser,
} from '../types/crm';

interface WorkDiaryPageProps {
  onNavigate?: (tab: AppTab, subPage?: string) => void;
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

function formatExactTime(date: Date | null): string {
  if (!date) return '--:--:--';
  return date.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function formatShortDate(date: Date | null): string {
  if (!date) return '—';
  return date.toLocaleDateString([], {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function formatDurationHuman(totalMinutes: number): string {
  const safeMin = Math.max(0, totalMinutes || 0);
  const totalSec = Math.round(safeMin * 60);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
  if (m > 0) return `${m}m ${String(s).padStart(2, '0')}s`;
  return `${s}s`;
}

function formatProjectBilling(project: CrmProject | undefined): string {
  if (!project) return 'Project details unavailable';
  if (project.billingType === 'hourly') {
    const cap = project.weeklyHourLimit ? ` · Cap ${project.weeklyHourLimit}h/wk` : '';
    return `Hourly $${Number(project.hourlyRateUsd || 0).toFixed(0)}/hr${cap}`;
  }
  if (project.billingType === 'monthly') {
    return `Monthly Retainer · $${Number(project.budgetUsd || 0).toLocaleString()}`;
  }
  return `Fixed Budget · $${Number(project.budgetUsd || 0).toLocaleString()}`;
}

function dedupeById<T extends { id: string }>(items: T[]): T[] {
  const map = new Map<string, T>();
  for (const item of items) {
    if (item && item.id) map.set(item.id, item);
  }
  return Array.from(map.values());
}

export const WorkDiaryPage: React.FC<WorkDiaryPageProps> = ({ onNavigate }) => {
  const { firebaseUser, profile, setDesktopPassword } = useAuth();
  const { isClientApk } = useIsClientApk();
  const { formatMoney } = useTheme();
  const { showToast } = useToast();

  const isStaff = profile ? isStaffRole(profile.role) : false;
  const isAdmin = profile ? isOwnerOrAdminRole(profile.role) : false;
  const canViewAllStaff = Boolean(profile && (isAdmin || profile.role === 'Manager'));

  const [selectedDate, setSelectedDate] = useState<string>(() => formatDayKey(new Date()));
  const [projectFilter, setProjectFilter] = useUrlQueryState<string>('project', 'All');
  const [clientFilter, setClientFilter] = useState<string>('All');
  const [memberFilter, setMemberFilter] = useState<string>('All');
  const [sessionFilter, setSessionFilter] = useState<string>('All');

  const [projects, setProjects] = useState<CrmProject[]>([]);
  const [clients, setClients] = useState<CrmClient[]>([]);
  const [staff, setStaff] = useState<CrmStaffPublic[]>([]);
  const [userEmailMap, setUserEmailMap] = useState<Map<string, string>>(new Map());
  const [tasks, setTasks] = useState<CrmTask[]>([]);
  const [sessions, setSessions] = useState<CrmTimeSession[]>([]);
  const [screenshots, setScreenshots] = useState<CrmScreenshot[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [diaryError, setDiaryError] = useState<string | null>(null);

  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);
  const [fullResImages, setFullResImages] = useState<Record<string, string>>({});
  const [loadingFullResId, setLoadingFullResId] = useState<string | null>(null);
  const [brokenImgIds, setBrokenImgIds] = useState<Record<string, boolean>>({});

  // Inline memo editing state (for Admin or uploading Staff)
  const [editingShotId, setEditingShotId] = useState<string | null>(null);
  const [editingShotMemo, setEditingShotMemo] = useState('');
  const [savingShotMemo, setSavingShotMemo] = useState(false);

  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const [editingSessionMemo, setEditingSessionMemo] = useState('');
  const [savingSessionMemo, setSavingSessionMemo] = useState(false);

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

  const loadDiary = useCallback(
    async (isManualRefresh = false) => {
      if (!profile) return;
      if (isManualRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setDiaryError(null);

      const queryErrors: string[] = [];
      const recordQueryErr = (label: string, err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err || 'Unknown error');
        console.warn(`[WorkDiary] ${label} query failed:`, err);
        queryErrors.push(`${label}: ${msg}`);
      };

      const fetchSessionsSafe = async (baseConstraints: ReturnType<typeof where>[], maxLimit: number) => {
        try {
          const res = await listCollectionPage<CrmTimeSession>(
            'crm_time_sessions',
            [...baseConstraints, orderBy('startedAt', 'desc'), orderBy(documentId(), 'desc')],
            maxLimit,
          );
          return res.items;
        } catch {
          try {
            const fallback = await listCollectionPage<CrmTimeSession>(
              'crm_time_sessions',
              baseConstraints,
              maxLimit,
            );
            return fallback.items;
          } catch (err) {
            recordQueryErr('Sessions', err);
            return [] as CrmTimeSession[];
          }
        }
      };

      const fetchScreenshotsSafe = async (baseConstraints: ReturnType<typeof where>[], maxLimit: number) => {
        try {
          const res = await listCollectionPage<CrmScreenshot>(
            'crm_screenshots',
            [...baseConstraints, orderBy('capturedAt', 'desc'), orderBy(documentId(), 'desc')],
            maxLimit,
          );
          return res.items;
        } catch {
          try {
            const fallback = await listCollectionPage<CrmScreenshot>(
              'crm_screenshots',
              baseConstraints,
              maxLimit,
            );
            return fallback.items;
          } catch (err) {
            recordQueryErr('Screenshots', err);
            return [] as CrmScreenshot[];
          }
        }
      };

      try {
        if (canViewAllStaff) {
          const [pRes, cRes, stRes, uRes, tRes, sessItems, shotItems] = await Promise.all([
            listCollectionPage<CrmProject>('crm_projects', [], 150).catch((err) => {
              recordQueryErr('Projects', err);
              return { items: [] as CrmProject[] };
            }),
            listCollectionPage<CrmClient>('crm_clients', [], 150).catch((err) => {
              recordQueryErr('Clients', err);
              return { items: [] as CrmClient[] };
            }),
            listCollectionPage<CrmStaffPublic>('crm_staff_public', [], 100).catch(() => ({
              items: [] as CrmStaffPublic[],
            })),
            listCollectionPage<CrmUser>('crm_users', [], 150).catch(() => ({
              items: [] as CrmUser[],
            })),
            listCollectionPage<CrmTask>('crm_tasks', [], 250).catch(() => ({
              items: [] as CrmTask[],
            })),
            fetchSessionsSafe([], 250),
            fetchScreenshotsSafe([], 300),
          ]);
          setProjects(pRes.items);
          setClients(cRes.items);
          setStaff(stRes.items.filter((m) => isStaffRole(m.role)));
          const emailMap = new Map<string, string>();
          for (const u of uRes.items) {
            if (u.uid && u.email) emailMap.set(u.uid, u.email);
          }
          setUserEmailMap(emailMap);
          setTasks(tRes.items);
          setSessions(sessItems);
          setScreenshots(shotItems);
        } else if (isStaff) {
          const [pRes, cRes, tRes, sessItems, shotItems] = await Promise.all([
            listCollectionPage<CrmProject>('crm_projects', [], 150).catch((err) => {
              recordQueryErr('Projects', err);
              return { items: [] as CrmProject[] };
            }),
            listCollectionPage<CrmClient>('crm_clients', [], 150).catch(() => ({
              items: [] as CrmClient[],
            })),
            listCollectionPage<CrmTask>('crm_tasks', [], 250).catch(() => ({
              items: [] as CrmTask[],
            })),
            fetchSessionsSafe([where('userUid', '==', profile.uid)], 200),
            fetchScreenshotsSafe([where('userUid', '==', profile.uid)], 250),
          ]);
          setProjects(pRes.items);
          setClients(cRes.items);
          setStaff([{ uid: profile.uid, displayName: profile.displayName, role: profile.role }]);
          const selfEmailMap = new Map<string, string>();
          if (profile.uid && profile.email) selfEmailMap.set(profile.uid, profile.email);
          setUserEmailMap(selfEmailMap);
          setTasks(tRes.items);
          setSessions(sessItems);
          setScreenshots(shotItems);
        } else {
          const allowedClientIds = Array.from(
            new Set([...(profile.clientIds || []), `cli_${profile.uid}`].filter(Boolean)),
          ).slice(0, 10);

          if (allowedClientIds.length === 0) {
            setProjects([]);
            setClients([]);
            setTasks([]);
            setSessions([]);
            setScreenshots([]);
            setDiaryError('Your client account is not yet linked to a client workspace.');
            return;
          }

          // Query each linked clientId individually so security rules evaluate cleanly without multi-IN composite limits
          const [clientDocs, projectPages, taskPages, sessionBatches, shotBatches] =
            await Promise.all([
              Promise.all(
                allowedClientIds.map((cid) =>
                  getDocumentById<CrmClient>('crm_clients', cid).catch(() => null),
                ),
              ),
              Promise.all(
                allowedClientIds.map((cid) =>
                  listCollectionPage<CrmProject>('crm_projects', [where('clientId', '==', cid)], 50)
                    .then((r) => r.items)
                    .catch((err) => {
                      recordQueryErr('Client Projects', err);
                      return [] as CrmProject[];
                    }),
                ),
              ),
              Promise.all(
                allowedClientIds.map((cid) =>
                  listCollectionPage<CrmTask>('crm_tasks', [where('clientId', '==', cid)], 150)
                    .then((r) => r.items)
                    .catch(() => [] as CrmTask[]),
                ),
              ),
              Promise.all(
                allowedClientIds.map((cid) =>
                  fetchSessionsSafe([where('clientId', '==', cid)], 150),
                ),
              ),
              Promise.all(
                allowedClientIds.map((cid) =>
                  fetchScreenshotsSafe(
                    [
                      where('clientId', '==', cid),
                      where('visibleToClient', '==', true),
                      where('deleted', '==', false),
                    ],
                    200,
                  ),
                ),
              ),
            ]);

          const resolvedClients = clientDocs.filter((c): c is CrmClient => Boolean(c));
          setClients(resolvedClients);
          setProjects(dedupeById(projectPages.flat()));
          setTasks(dedupeById(taskPages.flat()));
          setSessions(dedupeById(sessionBatches.flat()));
          setScreenshots(dedupeById(shotBatches.flat()));
        }

        if (queryErrors.length > 0) {
          setDiaryError(queryErrors[0]);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to load Work Diary.';
        setDiaryError(msg);
        showToast('Could not load Work Diary', 'error', msg);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [profile, canViewAllStaff, isStaff, showToast],
  );

  useEffect(() => {
    void loadDiary(false);
  }, [loadDiary]);

  useEffect(() => {
    const onRefresh = () => void loadDiary(true);
    window.addEventListener(APP_REFRESH_EVENT, onRefresh);
    return () => window.removeEventListener(APP_REFRESH_EVENT, onRefresh);
  }, [loadDiary]);

  const projectMap = useMemo(
    () => new Map(projects.map((p) => [p.id, p])),
    [projects],
  );
  const clientMap = useMemo(
    () => new Map(clients.map((c) => [c.id, c])),
    [clients],
  );
  const taskMap = useMemo(
    () => new Map(tasks.map((t) => [t.id, t])),
    [tasks],
  );
  const sessionMap = useMemo(
    () => new Map(sessions.map((s) => [s.id, s])),
    [sessions],
  );

  const resolveClientName = useCallback(
    (clientId: string, projectId?: string): string => {
      const direct = clientMap.get(clientId)?.name;
      if (direct) return direct;
      if (projectId) {
        const proj = projectMap.get(projectId);
        if (proj?.clientId && clientMap.get(proj.clientId)?.name) {
          return clientMap.get(proj.clientId)!.name;
        }
      }
      if (!isStaff && profile?.companyName) return profile.companyName;
      if (!isStaff && profile?.displayName) return profile.displayName;
      return clientId.startsWith('cli_') ? 'Client Workspace' : clientId || 'Client';
    },
    [clientMap, projectMap, isStaff, profile],
  );

  const resolveClientLabel = useCallback(
    (clientId: string, projectId?: string): string => {
      let clientObj = clientMap.get(clientId);
      if (!clientObj && projectId) {
        const proj = projectMap.get(projectId);
        if (proj?.clientId) clientObj = clientMap.get(proj.clientId);
      }
      const name = resolveClientName(clientId, projectId);
      if (clientObj?.primaryEmail) return `${name} (${clientObj.primaryEmail})`;
      if (!isStaff && profile?.email) return `${name} (${profile.email})`;
      return name;
    },
    [clientMap, projectMap, resolveClientName, isStaff, profile],
  );

  const resolveWorkerEmail = useCallback(
    (uid: string, fallbackEmail?: string): string => fallbackEmail || userEmailMap.get(uid) || '',
    [userEmailMap],
  );

  // Shots matching Project/Client/Member/Session filters across ALL dates (helps explain empty "Today" views)
  const shotsMatchingNonDateFilters = useMemo(() => {
    return screenshots.filter((s) => {
      if (!isAdmin && s.deleted) return false;
      if (projectFilter !== 'All' && s.projectId !== projectFilter) return false;
      if (clientFilter !== 'All' && s.clientId !== clientFilter) return false;
      if (memberFilter !== 'All' && s.userUid !== memberFilter) return false;
      if (sessionFilter !== 'All' && s.sessionId !== sessionFilter) return false;
      return true;
    });
  }, [screenshots, isAdmin, projectFilter, clientFilter, memberFilter, sessionFilter]);

  const filteredShots = useMemo(() => {
    return shotsMatchingNonDateFilters
      .filter((s) => {
        if (selectedDate) {
          const dt = toJsDate(s.capturedAt ?? s.createdAt);
          if (dt && formatDayKey(dt) !== selectedDate) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const ta = toJsDate(a.capturedAt ?? a.createdAt)?.getTime() ?? 0;
        const tb = toJsDate(b.capturedAt ?? b.createdAt)?.getTime() ?? 0;
        return tb - ta; // Newest first
      });
  }, [shotsMatchingNonDateFilters, selectedDate]);

  const filteredSessions = useMemo(() => {
    return sessions
      .filter((sess) => {
        if (projectFilter !== 'All' && sess.projectId !== projectFilter) return false;
        if (clientFilter !== 'All' && sess.clientId !== clientFilter) return false;
        if (memberFilter !== 'All' && sess.userUid !== memberFilter) return false;
        if (selectedDate) {
          const dt = toJsDate(sess.startedAt ?? sess.createdAt);
          if (dt && formatDayKey(dt) !== selectedDate) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const ta = toJsDate(a.startedAt ?? a.createdAt)?.getTime() ?? 0;
        const tb = toJsDate(b.startedAt ?? b.createdAt)?.getTime() ?? 0;
        return tb - ta; // Newest session first
      });
  }, [sessions, projectFilter, clientFilter, memberFilter, selectedDate]);

  // Pre-compute screenshot counts per session so session breakdown cards stay accurate
  const sessionShotStats = useMemo(() => {
    const map = new Map<string, { count: number; avgActivity: number; sum: number }>();
    for (const s of screenshots) {
      if (!isAdmin && s.deleted) continue;
      const cur = map.get(s.sessionId) ?? { count: 0, avgActivity: 0, sum: 0 };
      cur.count += 1;
      cur.sum += s.activityPercent || 0;
      cur.avgActivity = Math.round(cur.sum / cur.count);
      map.set(s.sessionId, cur);
    }
    return map;
  }, [screenshots, isAdmin]);

  // Auto-hydrate missing or broken Private CRM Cloud card thumbnails on demand
  useEffect(() => {
    const missingIds = filteredShots
      .filter(
        (s) =>
          s.storagePath?.startsWith('firestore:') &&
          !fullResImages[s.id] &&
          (!s.imageUrl || brokenImgIds[s.id]),
      )
      .slice(0, 12)
      .map((s) => s.id);

    if (missingIds.length === 0) return;

    let cancelled = false;
    void Promise.all(
      missingIds.map(async (shotId) => {
        try {
          const imgDoc = await getDocumentById<CrmScreenshotImage>('crm_screenshot_images', shotId);
          if (cancelled || !imgDoc?.imageBase64) return;
          const dataUrl = `data:${imgDoc.mimeType || 'image/jpeg'};base64,${imgDoc.imageBase64}`;
          setFullResImages((prev) => (prev[shotId] ? prev : { ...prev, [shotId]: dataUrl }));
        } catch {
          // Ignore individual hydration failures
        }
      }),
    );

    return () => {
      cancelled = true;
    };
  }, [filteredShots, fullResImages, brokenImgIds]);

  // Keyboard navigation in lightbox
  useEffect(() => {
    if (lightboxIdx === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxIdx(null);
      if (e.key === 'ArrowRight') {
        setLightboxIdx((i) => (i === null ? null : (i + 1) % filteredShots.length));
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
    const totalMinutes =
      totalMinutesFromSessions > 0 ? totalMinutesFromSessions : totalMinutesFromShots;
    const avgActivity =
      activeShots.length > 0
        ? Math.round(
            activeShots.reduce((sum, s) => sum + (s.activityPercent || 0), 0) /
              activeShots.length,
          )
        : filteredSessions.length > 0
          ? Math.round(
              filteredSessions.reduce((sum, s) => sum + (s.avgActivityPercent || 0), 0) /
                filteredSessions.length,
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
      totalMinutes,
      hours: totalMinutes / 60,
      sessionCount: filteredSessions.length,
      avgActivity,
      shotCount: activeShots.length,
      estSpend: fallbackSpend,
    };
  }, [filteredShots, filteredSessions, projectMap]);

  const groupedByHour = useMemo(() => {
    const map = new Map<string, CrmScreenshot[]>();
    for (const s of filteredShots) {
      const dt = toJsDate(s.capturedAt ?? s.createdAt);
      const dayTag = selectedDate ? '' : dt ? `${formatShortDate(dt)} · ` : '';
      const hourLabel = dt
        ? `${dayTag}${String(dt.getHours()).padStart(2, '0')}:00 – ${String(
            (dt.getHours() + 1) % 24,
          ).padStart(2, '0')}:00`
        : 'Recent Captures';
      const arr = map.get(hourLabel) ?? [];
      arr.push(s);
      map.set(hourLabel, arr);
    }
    return Array.from(map.entries());
  }, [filteredShots, selectedDate]);

  const shiftDate = (days: number) => {
    const baseDateStr = selectedDate || formatDayKey(new Date());
    const base = new Date(`${baseDateStr}T12:00:00`);
    base.setDate(base.getDate() + days);
    setSelectedDate(formatDayKey(base));
  };

  const handleToggleFlag = async (shot: CrmScreenshot) => {
    if (!isAdmin) return;
    try {
      await updateDocumentFields('crm_screenshots', shot.id, { flagged: !shot.flagged });
      setScreenshots((prev) =>
        prev.map((item) => (item.id === shot.id ? { ...item, flagged: !shot.flagged } : item)),
      );
      showToast(shot.flagged ? 'Screenshot unflagged' : 'Screenshot flagged', 'success');
    } catch (err) {
      showToast(
        'Could not update screenshot',
        'error',
        err instanceof Error ? err.message : undefined,
      );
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
      showToast(
        'Could not remove screenshot',
        'error',
        err instanceof Error ? err.message : undefined,
      );
    }
  };

  const canEditShotMemo = (shot: CrmScreenshot): boolean =>
    Boolean(profile && (isAdmin || (isStaff && shot.userUid === profile.uid)));

  const canEditSessionMemo = (sess: CrmTimeSession): boolean =>
    Boolean(profile && (isAdmin || (isStaff && sess.userUid === profile.uid)));

  const handleSaveShotMemo = async (shot: CrmScreenshot) => {
    if (!canEditShotMemo(shot)) return;
    setSavingShotMemo(true);
    const trimmed = editingShotMemo.trim().slice(0, 500);
    try {
      await updateDocumentFields('crm_screenshots', shot.id, { memo: trimmed });
      setScreenshots((prev) =>
        prev.map((item) => (item.id === shot.id ? { ...item, memo: trimmed } : item)),
      );
      setEditingShotId(null);
      showToast('Screenshot memo updated', 'success');
    } catch (err) {
      showToast(
        'Could not update screenshot memo',
        'error',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setSavingShotMemo(false);
    }
  };

  const handleSaveSessionMemo = async (sess: CrmTimeSession) => {
    if (!canEditSessionMemo(sess)) return;
    setSavingSessionMemo(true);
    const trimmed = editingSessionMemo.trim().slice(0, 500);
    try {
      await updateDocumentFields('crm_time_sessions', sess.id, { memo: trimmed });
      setSessions((prev) =>
        prev.map((item) => (item.id === sess.id ? { ...item, memo: trimmed } : item)),
      );
      setEditingSessionId(null);
      showToast('Session memo updated', 'success');
    } catch (err) {
      showToast(
        'Could not update session memo',
        'error',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setSavingSessionMemo(false);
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
      {/* Simplified Executive Header */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-2xl bg-accent-soft text-accent flex items-center justify-center shrink-0">
            <Camera className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100 truncate">
              Work Diary
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
              {isStaff
                ? 'Full activity, work sessions, and verified proof of work.'
                : 'Daily work activity, hours logged, and verified progress snapshots.'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadDiary(true)}
            disabled={refreshing}
            className="inline-flex items-center justify-center gap-1.5 w-9 sm:w-auto sm:px-3.5 h-9 rounded-full border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap disabled:opacity-60"
            aria-label="Refresh Work Diary"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Refresh</span>
          </button>
          {!isClientApk && isStaff && isAdmin && onNavigate && (
            <button
              type="button"
              onClick={() => onNavigate('team', 'requests')}
              className="hidden sm:inline-flex items-center px-3.5 h-9 rounded-full border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap"
            >
              Role Requests
            </button>
          )}
          {!isClientApk && isStaff && (
            <button
              type="button"
              onClick={() => setDownloadModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-4 h-9 rounded-full bg-accent hover:bg-accent-hover text-white text-xs font-semibold whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">iTracker (.exe)</span>
            </button>
          )}
        </div>
      </div>

      {/* Diagnostic Warning if any Firestore query was rejected */}
      {diaryError && (
        <div className="rounded-2xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-4 py-3 flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-200">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
          <div className="flex-1 min-w-0">
            <p className="font-semibold">Some Work Diary records could not be loaded</p>
            <p className="mt-0.5 text-[11px] opacity-90 break-words">{diaryError}</p>
          </div>
          <button
            type="button"
            onClick={() => void loadDiary(true)}
            className="px-3 h-7 rounded-full bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-semibold shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* Clean KPI Summary Strip (4 cards for Clients, 5 for Staff) */}
      <div className={`grid grid-cols-2 ${isStaff ? 'sm:grid-cols-3 lg:grid-cols-5' : 'sm:grid-cols-4'} gap-2.5 sm:gap-3`}>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5 sm:p-4 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Time Logged</p>
            <p className="font-mono text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5 truncate">
              {loading ? '—' : formatDurationHuman(stats.totalMinutes)}
            </p>
          </div>
          <div className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 flex items-center justify-center shrink-0">
            <Clock className="w-4 h-4" />
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5 sm:p-4 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Sessions</p>
            <p className="font-mono text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
              {loading ? '—' : stats.sessionCount}
            </p>
          </div>
          <div className="w-9 h-9 rounded-xl bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
            <Layers className="w-4 h-4" />
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5 sm:p-4 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Avg Activity</p>
            <p className="font-mono text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
              {loading ? '—' : `${stats.avgActivity}%`}
            </p>
          </div>
          <div className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
            <Activity className="w-4 h-4" />
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5 sm:p-4 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Snapshots</p>
            <p className="font-mono text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
              {loading ? '—' : stats.shotCount}
            </p>
          </div>
          <div className="w-9 h-9 rounded-xl bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
            <Camera className="w-4 h-4" />
          </div>
        </div>
        {isStaff && (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5 sm:p-4 flex items-center justify-between gap-2 col-span-2 sm:col-span-1">
            <div className="min-w-0">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Est. Hourly</p>
              <p className="font-mono text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5 truncate">
                {loading ? '—' : formatMoney(stats.estSpend, 'USD')}
              </p>
            </div>
            <div className="w-9 h-9 rounded-xl bg-amber-50 dark:bg-amber-950/50 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
              <DollarSign className="w-4 h-4" />
            </div>
          </div>
        )}
      </div>

      {/* Streamlined Date & Filter Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3 flex flex-col lg:flex-row lg:flex-wrap lg:items-center gap-2.5 overflow-hidden">
        <div className="flex items-center gap-1.5 min-w-0 w-full lg:w-auto overflow-x-auto no-scrollbar pb-0.5 lg:pb-0">
          <button
            type="button"
            onClick={() => shiftDate(-1)}
            className="w-9 h-9 rounded-full border border-slate-200 dark:border-slate-700 flex items-center justify-center hover:bg-slate-50 dark:hover:bg-slate-800 shrink-0"
            aria-label="Previous day"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <input
            type="date"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
            className="h-9 px-3 rounded-full border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono text-slate-900 dark:text-slate-100 min-w-0 flex-1 sm:flex-none"
          />
          <button
            type="button"
            onClick={() => shiftDate(1)}
            className="w-9 h-9 rounded-full border border-slate-200 dark:border-slate-700 flex items-center justify-center hover:bg-slate-50 dark:hover:bg-slate-800 shrink-0"
            aria-label="Next day"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setSelectedDate(formatDayKey(new Date()))}
            className={`px-3.5 h-9 rounded-full text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 ${
              selectedDate === formatDayKey(new Date())
                ? 'border-accent bg-accent text-white'
                : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            Today
          </button>
          <button
            type="button"
            onClick={() => setSelectedDate('')}
            className={`px-3.5 h-9 rounded-full text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 ${
              selectedDate === ''
                ? 'border-accent bg-accent text-white'
                : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            All ({screenshots.length})
          </button>
        </div>

        <div className="grid grid-cols-1 sm:flex sm:flex-wrap sm:items-center gap-2 w-full lg:w-auto lg:ml-auto min-w-0">
          <select
            aria-label="Filter by project"
            value={projectFilter}
            onChange={(e) => {
              setProjectFilter(e.target.value);
              setSessionFilter('All');
            }}
            className="h-9 px-3.5 rounded-full border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-medium text-slate-900 dark:text-slate-100 w-full sm:w-auto min-w-0 max-w-full sm:max-w-[220px] truncate"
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
              aria-label="Filter by client"
              value={clientFilter}
              onChange={(e) => {
                setClientFilter(e.target.value);
                setSessionFilter('All');
              }}
              className="h-9 px-3.5 rounded-full border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-medium text-slate-900 dark:text-slate-100 w-full sm:w-auto min-w-0 max-w-full sm:max-w-[220px] truncate"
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
              aria-label="Filter by team member"
              value={memberFilter}
              onChange={(e) => {
                setMemberFilter(e.target.value);
                setSessionFilter('All');
              }}
              className="h-9 px-3.5 rounded-full border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-medium text-slate-900 dark:text-slate-100 w-full sm:w-auto min-w-0 max-w-full sm:max-w-[230px] truncate"
            >
              <option value="All">All Team Members</option>
              {staff.map((m) => (
                <option key={m.uid} value={m.uid}>
                  {m.displayName} ({m.role})
                </option>
              ))}
            </select>
          )}

          {sessionFilter !== 'All' && (
            <button
              type="button"
              onClick={() => setSessionFilter('All')}
              className="inline-flex items-center justify-center gap-1 px-3 h-9 rounded-full border border-blue-300 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 text-xs font-semibold text-blue-700 dark:text-blue-300 w-full sm:w-auto"
            >
              Clear Session
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Work Sessions Breakdown Section */}
      {!loading && filteredSessions.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Work Sessions Breakdown
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {filteredSessions.length} recorded work session{filteredSessions.length === 1 ? '' : 's'} · exact start/end clock times, client, project billing, and tasks
              </p>
            </div>
          </div>

          <div className="space-y-2.5">
            {filteredSessions.map((sess) => {
              const proj = projectMap.get(sess.projectId);
              const clientName = resolveClientLabel(sess.clientId, sess.projectId);
              const workerEmail = resolveWorkerEmail(sess.userUid, sess.userEmail);
              const linkedTask = sess.taskId ? taskMap.get(sess.taskId) : undefined;
              const startDt = toJsDate(sess.startedAt ?? sess.createdAt);
              const endDt =
                toJsDate(sess.endedAt) ??
                (startDt && sess.durationMinutes > 0
                  ? new Date(startDt.getTime() + sess.durationMinutes * 60000)
                  : toJsDate(sess.updatedAt));
              const shotAgg = sessionShotStats.get(sess.id);
              const liveShotCount = shotAgg ? shotAgg.count : sess.screenshotCount || 0;
              const liveAvgAct = shotAgg ? shotAgg.avgActivity : sess.avgActivityPercent || 0;
              const isSelectedSession = sessionFilter === sess.id;
              const canEdit = canEditSessionMemo(sess);

              return (
                <div
                  key={sess.id}
                  className={`bg-white dark:bg-slate-900 border rounded-xl p-4 transition-colors ${
                    isSelectedSession
                      ? 'border-accent ring-1 ring-accent/30'
                      : 'border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    {/* Left: Worker, Client, Project Details & Task */}
                    <div className="space-y-1.5 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 break-words max-w-full">
                          {sess.userName}
                          {workerEmail ? (
                            <span className="text-xs font-normal text-slate-500 dark:text-slate-400 break-all">
                              {' '}({workerEmail})
                            </span>
                          ) : null}
                        </span>
                        <StatusBadge status={sess.status} />
                        <span className="text-xs text-slate-500 dark:text-slate-400 inline-flex items-center gap-1">
                          <Briefcase className="w-3.5 h-3.5 text-slate-400" />
                          <strong className="font-medium text-slate-700 dark:text-slate-200">
                            {clientName}
                          </strong>
                        </span>
                        <span className="text-xs text-slate-400">·</span>
                        <span className="text-xs font-medium text-slate-800 dark:text-slate-200">
                          {proj?.name || 'Project'}
                        </span>
                        {proj && (
                          <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                            ({proj.status} · {formatProjectBilling(proj)})
                          </span>
                        )}
                      </div>

                      {linkedTask && (
                        <div className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
                          <CheckSquare className="w-3.5 h-3.5 text-accent shrink-0" />
                          <span className="truncate">
                            Task: <strong className="font-medium">{linkedTask.title}</strong> ({linkedTask.status})
                          </span>
                        </div>
                      )}

                      {editingSessionId === sess.id ? (
                        <div className="flex flex-wrap items-center gap-2 pt-1 max-w-xl">
                          <input
                            type="text"
                            maxLength={500}
                            value={editingSessionMemo}
                            onChange={(e) => setEditingSessionMemo(e.target.value)}
                            placeholder="Describe what was worked on..."
                            className="flex-1 min-w-[160px] h-8 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
                          />
                          <button
                            type="button"
                            disabled={savingSessionMemo}
                            onClick={() => void handleSaveSessionMemo(sess)}
                            className="px-2.5 h-8 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-medium disabled:opacity-60"
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingSessionId(null)}
                            className="px-2 h-8 rounded-lg border border-slate-300 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                          <span className="truncate">
                            Memo: {sess.memo || 'No session memo recorded'}
                          </span>
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingSessionId(sess.id);
                                setEditingSessionMemo(sess.memo || '');
                              }}
                              className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                              title="Edit session memo"
                            >
                              <Edit3 className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Right: Exact Times, Duration & Screenshot Filter */}
                    <div className="flex flex-wrap sm:flex-nowrap items-center gap-4 lg:gap-5 pt-2 lg:pt-0 border-t lg:border-t-0 border-slate-100 dark:border-slate-800 shrink-0">
                      <div className="text-left lg:text-right">
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {formatShortDate(startDt)}
                        </p>
                        <p className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                          {formatExactTime(startDt)} → {sess.status === 'Active' ? 'Now' : formatExactTime(endDt)}
                        </p>
                      </div>

                      <div className="text-left lg:text-right">
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">Duration</p>
                        <p className="font-mono text-xs font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                          {formatDurationHuman(sess.durationMinutes)}
                        </p>
                      </div>

                      <div className="text-left lg:text-right">
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">Activity</p>
                        <p className="font-mono text-xs font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">
                          {liveAvgAct}%
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() =>
                          setSessionFilter(isSelectedSession ? 'All' : sess.id)
                        }
                        className={`px-3.5 h-8 rounded-full text-xs font-semibold whitespace-nowrap border transition-colors font-mono tabular-nums ${
                          isSelectedSession
                            ? 'bg-accent text-white border-accent'
                            : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        {isSelectedSession
                          ? 'Showing Captures'
                          : `${liveShotCount} Shot${liveShotCount === 1 ? '' : 's'}`}
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Helpful banner when selected date has 0 captures while captures exist on other dates */}
      {!loading &&
        selectedDate !== '' &&
        filteredShots.length === 0 &&
        shotsMatchingNonDateFilters.length > 0 && (
          <div className="rounded-xl border border-blue-200 dark:border-blue-900 bg-blue-50/70 dark:bg-blue-950/30 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <Calendar className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
              <div className="text-xs">
                <p className="font-semibold text-slate-900 dark:text-slate-100">
                  No screenshots found for {selectedDate}
                </p>
                <p className="text-slate-600 dark:text-slate-300 mt-0.5">
                  There are{' '}
                  <strong className="font-mono">{shotsMatchingNonDateFilters.length}</strong>{' '}
                  verified screenshot{shotsMatchingNonDateFilters.length === 1 ? '' : 's'} saved on
                  other dates.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSelectedDate('')}
              className="px-3.5 h-8 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium shrink-0"
            >
              Show All Dates ({shotsMatchingNonDateFilters.length})
            </button>
          </div>
        )}

      {/* Screenshot Timeline */}
      {loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((n) => (
            <div
              key={n}
              className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden"
            >
              <div className="aspect-video fb-shimmer" />
              <div className="p-3 space-y-2">
                <div className="h-1.5 w-full rounded-full fb-shimmer" />
                <div className="h-3.5 w-2/3 rounded fb-shimmer" />
                <div className="h-3 w-1/2 rounded fb-shimmer" />
              </div>
            </div>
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
              ? 'Once a team member starts tracking in iTracker (v1.0.6+), the first screenshot captures automatically within 30–60 seconds and uploads to Private CRM Cloud.'
              : 'When your assigned agency team tracks hours on a client-visible project, their verified screenshots, exact capture times, and memos will appear here.'}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            {selectedDate !== '' && (
              <button
                type="button"
                onClick={() => setSelectedDate('')}
                className="px-3.5 h-9 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Check All Dates
              </button>
            )}
            {isStaff && !isClientApk && (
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
        </div>
      ) : (
        <div className="space-y-6">
          {groupedByHour.map(([hourLabel, shots]) => (
            <section key={hourLabel} className="space-y-3">
              <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-2">
                <h3 className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                  {hourLabel}
                </h3>
                <span className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                  {shots.length} capture{shots.length === 1 ? '' : 's'}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                {shots.map((shot) => {
                  const globalIndex = filteredShots.findIndex((s) => s.id === shot.id);
                  const capturedDate = toJsDate(shot.capturedAt ?? shot.createdAt);
                  const exactTimeStr = formatExactTime(capturedDate);
                  const datePrefix = selectedDate === '' ? `${formatShortDate(capturedDate)} · ` : '';
                  const pct = Math.max(0, Math.min(100, Math.round(shot.activityPercent || 0)));
                  const barTone =
                    pct >= 70 ? 'bg-emerald-500' : pct >= 35 ? 'bg-amber-500' : 'bg-rose-500';
                  const proj = projectMap.get(shot.projectId);
                  const clientName = resolveClientLabel(shot.clientId, shot.projectId);
                  const sess = sessionMap.get(shot.sessionId);
                  const workerEmail = resolveWorkerEmail(shot.userUid, sess?.userEmail);
                  const linkedTask = sess?.taskId ? taskMap.get(sess.taskId) : undefined;
                  const resolvedImgSrc = fullResImages[shot.id] || shot.imageUrl;
                  const isImgBroken = Boolean(brokenImgIds[shot.id]) && !fullResImages[shot.id];
                  const editableMemo = canEditShotMemo(shot);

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
                        {resolvedImgSrc && !isImgBroken ? (
                          <img
                            src={resolvedImgSrc}
                            alt={shot.memo || `Screenshot by ${shot.userName}`}
                            referrerPolicy="no-referrer"
                            onError={() =>
                              setBrokenImgIds((prev) => ({ ...prev, [shot.id]: true }))
                            }
                            className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-200"
                          />
                        ) : (
                          <div className="w-full h-full flex flex-col items-center justify-center gap-1.5 px-3 text-center text-slate-400">
                            <Camera className="w-7 h-7" />
                            <span className="text-[10px] leading-tight">
                              {shot.storagePath?.startsWith('gdrive:')
                                ? 'Legacy Drive link — click to inspect'
                                : 'Loading private preview...'}
                            </span>
                          </div>
                        )}
                        <div className="absolute inset-x-0 bottom-0 h-11 bg-gradient-to-t from-black/80 to-transparent flex items-end justify-between px-2.5 pb-1.5 text-[11px] text-white font-mono tabular-nums">
                          <span className="truncate">
                            {datePrefix}
                            {exactTimeStr}
                          </span>
                          <span className="shrink-0 ml-2">{pct}% active</span>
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
                              {workerEmail ? (
                                <span className="text-[11px] font-normal text-slate-500 dark:text-slate-400">
                                  {' '}({workerEmail})
                                </span>
                              ) : null}
                            </p>
                            {shot.flagged && <StatusBadge status="Flagged" />}
                          </div>
                          <p className="text-[11px] font-medium text-slate-700 dark:text-slate-300 truncate">
                            {clientName} · {proj?.name || 'Project'}
                          </p>
                          {proj && (
                            <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate tabular-nums">
                              {formatProjectBilling(proj)} · {proj.status}
                            </p>
                          )}
                          {linkedTask && (
                            <p className="text-[11px] text-accent truncate">
                              Task: {linkedTask.title}
                            </p>
                          )}

                          {editingShotId === shot.id ? (
                            <div className="flex items-center gap-1 pt-1">
                              <input
                                type="text"
                                maxLength={500}
                                value={editingShotMemo}
                                onChange={(e) => setEditingShotMemo(e.target.value)}
                                className="flex-1 h-7 px-2 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-[11px] text-slate-900 dark:text-slate-100"
                              />
                              <button
                                type="button"
                                disabled={savingShotMemo}
                                onClick={() => void handleSaveShotMemo(shot)}
                                className="w-7 h-7 rounded bg-accent text-white flex items-center justify-center shrink-0"
                                title="Save memo"
                              >
                                <Check className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingShotId(null)}
                                className="w-7 h-7 rounded border border-slate-300 dark:border-slate-700 text-slate-500 flex items-center justify-center shrink-0"
                                title="Cancel"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <div className="flex items-start justify-between gap-1.5">
                              <p className="text-xs text-slate-700 dark:text-slate-300 line-clamp-2">
                                {shot.memo || 'Working on project'}
                              </p>
                              {editableMemo && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingShotId(shot.id);
                                    setEditingShotMemo(shot.memo || '');
                                  }}
                                  className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 shrink-0"
                                  title="Edit screenshot memo"
                                >
                                  <Edit3 className="w-3 h-3" />
                                </button>
                              )}
                            </div>
                          )}

                          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {shot.activeApp}
                            {shot.activeWindowTitle ? ` — ${shot.activeWindowTitle}` : ''}
                          </p>
                        </div>

                        {isAdmin && (
                          <div className="flex items-center justify-between pt-1.5 border-t border-slate-100 dark:border-slate-800">
                            <span className="text-[10px] font-mono text-slate-400 tabular-nums">
                              {shot.slotMinutes || 8}m slot
                            </span>
                            <div className="flex items-center gap-1">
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
      {activeLightboxShot && (() => {
        const shotDate = toJsDate(activeLightboxShot.capturedAt ?? activeLightboxShot.createdAt);
        const proj = projectMap.get(activeLightboxShot.projectId);
        const clientName = resolveClientLabel(
          activeLightboxShot.clientId,
          activeLightboxShot.projectId,
        );
        const sess = sessionMap.get(activeLightboxShot.sessionId);
        const workerEmail = resolveWorkerEmail(activeLightboxShot.userUid, sess?.userEmail);
        const linkedTask = sess?.taskId ? taskMap.get(sess.taskId) : undefined;
        const lightboxSrc = fullResImages[activeLightboxShot.id] || activeLightboxShot.imageUrl;

        return (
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
                    {activeLightboxShot.userName}
                    {workerEmail ? ` (${workerEmail})` : ''} · {clientName} · {proj?.name || 'Project'}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums truncate">
                    {formatShortDate(shotDate)} at {formatExactTime(shotDate)} ·{' '}
                    {Math.round(activeLightboxShot.activityPercent || 0)}% active ·{' '}
                    {activeLightboxShot.activeApp}
                    {activeLightboxShot.activeWindowTitle
                      ? ` — ${activeLightboxShot.activeWindowTitle}`
                      : ''}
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
              <div className="relative bg-black flex items-center justify-center max-h-[68vh] min-h-[260px]">
                {lightboxSrc ? (
                  <img
                    src={lightboxSrc}
                    alt={activeLightboxShot.memo || 'Screenshot'}
                    referrerPolicy="no-referrer"
                    className="max-h-[68vh] w-auto object-contain"
                  />
                ) : (
                  <div className="text-center text-slate-400 p-8 text-xs">
                    Preview unavailable in browser.
                  </div>
                )}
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
                          i === null
                            ? null
                            : (i - 1 + filteredShots.length) % filteredShots.length,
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
                <div className="space-y-0.5 min-w-0">
                  <p className="text-slate-700 dark:text-slate-300">
                    <strong className="text-slate-900 dark:text-slate-100">Memo:</strong>{' '}
                    {activeLightboxShot.memo || 'No memo added'}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                    {proj ? `${formatProjectBilling(proj)} · ` : ''}
                    {sess
                      ? `Session ${formatExactTime(toJsDate(sess.startedAt))} (${formatDurationHuman(sess.durationMinutes)})`
                      : ''}
                    {linkedTask ? ` · Task: ${linkedTask.title}` : ''}
                  </p>
                </div>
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
        );
      })()}

      {/* Download Windows Desktop Tracker Modal */}
      <Modal
        open={downloadModalOpen}
        onClose={() => setDownloadModalOpen(false)}
        size="lg"
        title="iTracker Windows Desktop App (.exe)"
        description="Install iTracker v1.0.6 to capture the first screenshot within 30–60s, add & edit tasks, edit memos inline, and track hourly/project time."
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
                    <span className="font-mono font-semibold">
                      {firebaseUser?.email || profile?.email}
                    </span>{' '}
                    right here and log straight into <strong>iTracker</strong>.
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
                  <span className="font-mono font-semibold">
                    {firebaseUser?.email || profile?.email}
                  </span>{' '}
                  and your new password.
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
              <strong>iTracker</strong> captures your first frame within 30–60 seconds and saves Work Diary screenshots directly to IGDMA&apos;s private Firebase CRM Cloud (free tier, no Google Drive setup needed).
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
