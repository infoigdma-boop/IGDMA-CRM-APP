import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { doc, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../config/firebase';
import { useAuth } from './AuthContext';
import { clampStr, writeAuditLog } from '../services/firestoreService';
import {
  ACCENT_PRESETS,
  ALL_ROLES,
  DEFAULT_ADMIN_CMS,
  DEFAULT_DASHBOARD_WIDGETS,
  DEFAULT_FEED_GROUPS,
  DEFAULT_LOGO_URL,
  DEFAULT_MENU_ITEMS,
  DEFAULT_PERMISSIONS,
  DEFAULT_ROLE_CAPABILITIES,
  isOwnerOrAdminRole,
  ROLE_CAPABILITY_DEFS,
  type AccentPreset,
  type AdminCmsConfig,
  type AnnouncementTone,
  type AppTab,
  type DashboardWidgetConfig,
  type FeedGroupConfig,
  type MenuItemConfig,
  type QuickLinkConfig,
  type RoleCapabilityKey,
  type UserRole,
} from '../types/crm';

interface SiteConfigContextValue {
  config: AdminCmsConfig;
  loading: boolean;
  isLiveFromCloud: boolean;
  saveConfig: (next: AdminCmsConfig, summary?: string) => Promise<void>;
  resetAppearanceToDefaults: () => Promise<void>;
  getMenuItemsForRole: (role: UserRole) => MenuItemConfig[];
  getMobileTabsForRole: (role: UserRole) => MenuItemConfig[];
  isTabAllowed: (tab: AppTab, role: UserRole) => boolean;
  hasCapability: (capability: RoleCapabilityKey, role: UserRole) => boolean;
}

const VALID_ACCENTS = new Set<AccentPreset>(Object.keys(ACCENT_PRESETS) as AccentPreset[]);
const VALID_TONES = new Set<AnnouncementTone>(['info', 'success', 'warning']);
const KNOWN_TABS = new Set<AppTab>(DEFAULT_MENU_ITEMS.map((m) => m.id));

function sanitizeSafeUrlOrTab(raw: string, fallback = 'dashboard'): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return fallback;
  if (KNOWN_TABS.has(trimmed as AppTab)) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:') return trimmed.slice(0, 300);
  } catch {
    return fallback;
  }
  return fallback;
}

function sanitizeImageUrl(raw: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('/assets/') && !trimmed.includes('..')) {
    return trimmed.slice(0, 500);
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:') return trimmed.slice(0, 500);
  } catch {
    return '';
  }
  return '';
}

function mergeWithDefaults(raw: Partial<AdminCmsConfig> | undefined): AdminCmsConfig {
  if (!raw) return DEFAULT_ADMIN_CMS;

  const accentCandidate = raw.branding?.accentPreset as AccentPreset | undefined;
  const toneCandidate = raw.announcement?.tone as AnnouncementTone | undefined;

  // Merge menu items so newly added tabs are always present in order
  const rawMenus = Array.isArray(raw.menuItems) ? raw.menuItems : [];
  const rawMenuMap = new Map<AppTab, Partial<MenuItemConfig>>();
  for (const item of rawMenus) {
    if (item && KNOWN_TABS.has(item.id)) {
      rawMenuMap.set(item.id, item);
    }
  }
  const mergedMenus: MenuItemConfig[] = DEFAULT_MENU_ITEMS.map((def, idx) => {
    const found = rawMenuMap.get(def.id);
    const isLocked = def.id === 'feed' || def.id === 'dashboard' || def.id === 'admin';
    return {
      id: def.id,
      label: clampStr(found?.label || def.label, 40) || def.label,
      section: clampStr(found?.section || def.section, 32) || def.section,
      order: typeof found?.order === 'number' ? found.order : def.order ?? idx,
      visible: isLocked ? true : typeof found?.visible === 'boolean' ? found.visible : def.visible,
      mobilePinned: typeof found?.mobilePinned === 'boolean' ? found.mobilePinned : def.mobilePinned,
    };
  }).sort((a, b) => a.order - b.order);

  // Merge dashboard widgets
  const rawWidgets = Array.isArray(raw.dashboard?.widgets) ? raw.dashboard.widgets : [];
  const rawWidgetMap = new Map(rawWidgets.map((w) => [w.id, w]));
  const mergedWidgets: DashboardWidgetConfig[] = DEFAULT_DASHBOARD_WIDGETS.map((def, idx) => {
    const found = rawWidgetMap.get(def.id);
    return {
      id: def.id,
      label: def.label,
      visible: typeof found?.visible === 'boolean' ? found.visible : def.visible,
      order: typeof found?.order === 'number' ? found.order : def.order ?? idx,
    };
  }).sort((a, b) => a.order - b.order);

  const rawQuickLinks = Array.isArray(raw.dashboard?.quickLinks)
    ? raw.dashboard.quickLinks
    : DEFAULT_ADMIN_CMS.dashboard.quickLinks;
  const mergedQuickLinks: QuickLinkConfig[] = rawQuickLinks.slice(0, 12).map((q, idx) => ({
    id: clampStr(q?.id || `ql_${idx}`, 60),
    label: clampStr(q?.label || 'Quick Link', 48),
    description: clampStr(q?.description || '', 80),
    target: sanitizeSafeUrlOrTab(q?.target || 'dashboard', 'dashboard'),
  }));

  // Merge page permissions across all roles; Owner permanently keeps full access,
  // and Client keeps core self-service access (services, projects, tasks) so legacy saved docs never lock them out.
  const validRoleSet = new Set<UserRole>(ALL_ROLES);
  const rawPerms = raw.permissions && typeof raw.permissions === 'object' ? raw.permissions : {};
  const mergedPerms: Partial<Record<AppTab, UserRole[]>> = {};
  for (const tab of KNOWN_TABS) {
    const fallbackRoles = DEFAULT_PERMISSIONS[tab] ?? ['Owner', 'Admin'];
    const rawRoles = Array.isArray(rawPerms[tab]) ? rawPerms[tab]! : fallbackRoles;
    const roleSet = new Set<UserRole>(['Owner']);
    if (tab === 'feed' || tab === 'dashboard') {
      // Every role can always return to the Feed and Dashboard home views
      for (const r of ALL_ROLES) roleSet.add(r);
    } else {
      for (const r of rawRoles) {
        if (validRoleSet.has(r)) roleSet.add(r);
      }
      if (tab === 'services') {
        for (const r of ALL_ROLES) roleSet.add(r);
      }
      if (
        tab === 'projects' ||
        tab === 'tasks' ||
        tab === 'reports' ||
        tab === 'proposals' ||
        tab === 'audits'
      ) {
        roleSet.add('Client');
      }
      if (tab === 'approvals' && !Array.isArray(rawPerms[tab])) {
        for (const r of ALL_ROLES) roleSet.add(r);
      }
      if (tab === 'notifications' && !Array.isArray(rawPerms[tab])) {
        for (const r of ALL_ROLES) roleSet.add(r);
      }
    }
    mergedPerms[tab] = Array.from(roleSet);
  }

  // Merge granular action capabilities; Owner permanently retains every capability,
  // and Client always retains manage_projects & create_tasks for their own workspace.
  const rawCaps =
    raw.roleCapabilities && typeof raw.roleCapabilities === 'object' ? raw.roleCapabilities : {};
  const mergedCaps: Partial<Record<RoleCapabilityKey, UserRole[]>> = {};
  for (const def of ROLE_CAPABILITY_DEFS) {
    const fallbackRoles = DEFAULT_ROLE_CAPABILITIES[def.key] ?? ['Owner', 'Admin'];
    const rawRoles = Array.isArray(rawCaps[def.key]) ? rawCaps[def.key]! : fallbackRoles;
    const roleSet = new Set<UserRole>(['Owner']);
    for (const r of rawRoles) {
      if (validRoleSet.has(r)) roleSet.add(r);
    }
    if (def.key === 'manage_projects' || def.key === 'create_tasks') {
      roleSet.add('Client');
    }
    mergedCaps[def.key] = Array.from(roleSet);
  }

  return {
    branding: {
      wordmark: clampStr(raw.branding?.wordmark || DEFAULT_ADMIN_CMS.branding.wordmark, 40),
      agencyName: clampStr(raw.branding?.agencyName || DEFAULT_ADMIN_CMS.branding.agencyName, 140),
      tagline: clampStr(raw.branding?.tagline || DEFAULT_ADMIN_CMS.branding.tagline, 140),
      logoUrl: sanitizeImageUrl(raw.branding?.logoUrl || '') || DEFAULT_LOGO_URL,
      footerNote: clampStr(raw.branding?.footerNote || DEFAULT_ADMIN_CMS.branding.footerNote, 140),
      accentPreset:
        accentCandidate && VALID_ACCENTS.has(accentCandidate)
          ? accentCandidate
          : DEFAULT_ADMIN_CMS.branding.accentPreset,
    },
    announcement: {
      enabled: Boolean(raw.announcement?.enabled),
      tone: toneCandidate && VALID_TONES.has(toneCandidate) ? toneCandidate : 'info',
      message: clampStr(raw.announcement?.message || '', 320),
      ctaLabel: clampStr(raw.announcement?.ctaLabel || '', 40),
      ctaTarget: sanitizeSafeUrlOrTab(raw.announcement?.ctaTarget || 'dashboard', 'dashboard'),
    },
    hero: {
      welcomeHeadline: clampStr(
        raw.hero?.welcomeHeadline || DEFAULT_ADMIN_CMS.hero.welcomeHeadline,
        120,
      ),
      welcomeSubtitle: clampStr(
        raw.hero?.welcomeSubtitle || DEFAULT_ADMIN_CMS.hero.welcomeSubtitle,
        240,
      ),
      clientNotice: clampStr(
        raw.hero?.clientNotice || DEFAULT_ADMIN_CMS.hero.clientNotice,
        320,
      ),
    },
    menuItems: mergedMenus.map((m, i) => ({ ...m, order: i })),
    dashboard: {
      widgets: mergedWidgets.map((w, i) => ({ ...w, order: i })),
      kpiLabels: {
        activeClients: clampStr(
          raw.dashboard?.kpiLabels?.activeClients || DEFAULT_ADMIN_CMS.dashboard.kpiLabels.activeClients,
          48,
        ),
        weightedPipeline: clampStr(
          raw.dashboard?.kpiLabels?.weightedPipeline || DEFAULT_ADMIN_CMS.dashboard.kpiLabels.weightedPipeline,
          48,
        ),
        revenuePaid: clampStr(
          raw.dashboard?.kpiLabels?.revenuePaid || DEFAULT_ADMIN_CMS.dashboard.kpiLabels.revenuePaid,
          48,
        ),
        overdueInvoices: clampStr(
          raw.dashboard?.kpiLabels?.overdueInvoices || DEFAULT_ADMIN_CMS.dashboard.kpiLabels.overdueInvoices,
          48,
        ),
        openTasks: clampStr(
          raw.dashboard?.kpiLabels?.openTasks || DEFAULT_ADMIN_CMS.dashboard.kpiLabels.openTasks,
          48,
        ),
        pendingApprovals: clampStr(
          raw.dashboard?.kpiLabels?.pendingApprovals || DEFAULT_ADMIN_CMS.dashboard.kpiLabels.pendingApprovals,
          48,
        ),
      },
      quickLinks: mergedQuickLinks,
    },
    permissions: mergedPerms,
    roleCapabilities: mergedCaps,
    feedGroups: (() => {
      const rawGroups = Array.isArray(raw.feedGroups) && raw.feedGroups.length > 0
        ? raw.feedGroups
        : DEFAULT_FEED_GROUPS;
      const seen = new Set<string>();
      const cleaned: FeedGroupConfig[] = [];
      for (const g of rawGroups.slice(0, 30)) {
        const cleanId = clampStr(String(g?.id || '').toLowerCase().replace(/[^a-z0-9_-]/g, '_'), 40);
        const cleanLabel = clampStr(String(g?.label || ''), 32);
        if (!cleanId || !cleanLabel || seen.has(cleanId)) continue;
        seen.add(cleanId);
        cleaned.push({
          id: cleanId,
          label: cleanLabel,
          order: typeof g?.order === 'number' ? g.order : cleaned.length,
          visible: cleanId === 'all' ? true : g?.visible !== false,
          isDefault: Boolean(g?.isDefault || DEFAULT_FEED_GROUPS.some((d) => d.id === cleanId)),
        });
      }
      if (!seen.has('all')) {
        cleaned.unshift({ id: 'all', label: 'All', order: -1, visible: true, isDefault: true });
      }
      return cleaned
        .sort((a, b) => (a.id === 'all' ? -1 : b.id === 'all' ? 1 : a.order - b.order))
        .map((g, idx) => ({ ...g, order: idx }));
    })(),
    updatedAt: raw.updatedAt ?? null,
    updatedBy: raw.updatedBy,
  };
}

export function sanitizeAdminCmsForWrite(next: AdminCmsConfig, updatedBy: string): Record<string, unknown> {
  const clean = mergeWithDefaults(next);
  return {
    branding: {
      wordmark: clampStr(clean.branding.wordmark || 'IGDMA', 40),
      agencyName: clampStr(clean.branding.agencyName || 'IGDMA Agency', 140),
      tagline: clampStr(clean.branding.tagline || '', 140),
      logoUrl: sanitizeImageUrl(clean.branding.logoUrl),
      footerNote: clampStr(clean.branding.footerNote || '', 140),
      accentPreset: clean.branding.accentPreset,
    },
    announcement: {
      enabled: clean.announcement.enabled,
      tone: clean.announcement.tone,
      message: clampStr(clean.announcement.message, 320),
      ctaLabel: clampStr(clean.announcement.ctaLabel, 40),
      ctaTarget: sanitizeSafeUrlOrTab(clean.announcement.ctaTarget, 'dashboard'),
    },
    hero: {
      welcomeHeadline: clampStr(clean.hero.welcomeHeadline || 'Welcome back', 120),
      welcomeSubtitle: clampStr(clean.hero.welcomeSubtitle, 240),
      clientNotice: clampStr(clean.hero.clientNotice, 320),
    },
    menuItems: clean.menuItems.map((m, idx) => ({
      id: m.id,
      label: clampStr(m.label, 40),
      section: clampStr(m.section, 32),
      order: idx,
      visible: m.id === 'dashboard' || m.id === 'admin' ? true : Boolean(m.visible),
      mobilePinned: Boolean(m.mobilePinned),
    })),
    dashboard: {
      widgets: clean.dashboard.widgets.map((w, idx) => ({
        id: w.id,
        label: clampStr(w.label, 60),
        visible: Boolean(w.visible),
        order: idx,
      })),
      kpiLabels: {
        activeClients: clampStr(clean.dashboard.kpiLabels.activeClients, 48),
        weightedPipeline: clampStr(clean.dashboard.kpiLabels.weightedPipeline, 48),
        revenuePaid: clampStr(clean.dashboard.kpiLabels.revenuePaid, 48),
        overdueInvoices: clampStr(clean.dashboard.kpiLabels.overdueInvoices, 48),
        openTasks: clampStr(clean.dashboard.kpiLabels.openTasks, 48),
        pendingApprovals: clampStr(clean.dashboard.kpiLabels.pendingApprovals, 48),
      },
      quickLinks: clean.dashboard.quickLinks.slice(0, 12).map((q, idx) => ({
        id: clampStr(q.id || `ql_${idx}`, 60),
        label: clampStr(q.label, 48),
        description: clampStr(q.description, 80),
        target: sanitizeSafeUrlOrTab(q.target, 'dashboard'),
      })),
    },
    permissions: clean.permissions,
    roleCapabilities: clean.roleCapabilities,
    feedGroups: (clean.feedGroups || DEFAULT_FEED_GROUPS).slice(0, 30).map((g, idx) => ({
      id: clampStr(g.id, 40),
      label: clampStr(g.label, 32),
      order: idx,
      visible: g.id === 'all' ? true : Boolean(g.visible),
      isDefault: Boolean(g.isDefault),
    })),
    updatedAt: serverTimestamp(),
    updatedBy: clampStr(updatedBy, 200),
  };
}

const SiteConfigContext = createContext<SiteConfigContextValue | null>(null);

export const SiteConfigProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { authReady, profile, firebaseUser } = useAuth();
  const [config, setConfig] = useState<AdminCmsConfig>(DEFAULT_ADMIN_CMS);
  const [loading, setLoading] = useState<boolean>(true);
  const [isLiveFromCloud, setIsLiveFromCloud] = useState<boolean>(false);

  // Sync accent preset attribute to root HTML element
  useEffect(() => {
    document.documentElement.dataset.accent = config.branding.accentPreset || 'cobalt';
  }, [config.branding.accentPreset]);

  // Single live subscription for crm_settings/admin_cms gated on verified session
  useEffect(() => {
    if (!authReady) return;
    if (!profile || !firebaseUser?.emailVerified) {
      setConfig(DEFAULT_ADMIN_CMS);
      setIsLiveFromCloud(false);
      setLoading(false);
      return;
    }

    setLoading(true);
    const ref = doc(db, 'crm_settings', 'admin_cms');
    const unsub = onSnapshot(
      ref,
      (snap) => {
        if (snap.exists()) {
          setConfig(mergeWithDefaults(snap.data() as Partial<AdminCmsConfig>));
          setIsLiveFromCloud(true);
        } else {
          setConfig(DEFAULT_ADMIN_CMS);
          setIsLiveFromCloud(false);
        }
        setLoading(false);
      },
      (err) => {
        console.warn('SiteConfig listener error:', err);
        setLoading(false);
      },
    );

    return () => unsub();
  }, [authReady, profile, firebaseUser?.emailVerified]);

  const saveConfig = useCallback(
    async (next: AdminCmsConfig, summary = 'Updated Admin Control settings') => {
      if (!firebaseUser || !profile) {
        throw new Error('You must be signed in as Owner or Admin to save changes.');
      }
      if (!isOwnerOrAdminRole(profile.role)) {
        throw new Error('Only Owner and Admin roles can publish site changes.');
      }
      const payload = sanitizeAdminCmsForWrite(next, profile.email || firebaseUser.email || 'admin');
      try {
        await setDoc(doc(db, 'crm_settings', 'admin_cms'), payload);
        await writeAuditLog({
          action: 'ADMIN_CMS_UPDATE',
          entityType: 'admin_cms',
          entityId: 'admin_cms',
          summary,
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, 'crm_settings/admin_cms');
      }
    },
    [profile, firebaseUser],
  );

  const resetAppearanceToDefaults = useCallback(async () => {
    const resetConfig: AdminCmsConfig = {
      ...DEFAULT_ADMIN_CMS,
      permissions: config.permissions,
      roleCapabilities: config.roleCapabilities,
    };
    await saveConfig(resetConfig, 'Reset appearance, menu, and dashboard layout to defaults');
  }, [config.permissions, config.roleCapabilities, saveConfig]);

  const isTabAllowed = useCallback(
    (tab: AppTab, role: UserRole): boolean => {
      if (role === 'Owner' || tab === 'dashboard') return true;
      const allowed = config.permissions[tab] ?? DEFAULT_PERMISSIONS[tab] ?? [];
      return allowed.includes(role);
    },
    [config.permissions],
  );

  const hasCapability = useCallback(
    (capability: RoleCapabilityKey, role: UserRole): boolean => {
      if (role === 'Owner') return true;
      const allowed = config.roleCapabilities?.[capability] ?? DEFAULT_ROLE_CAPABILITIES[capability] ?? [];
      return allowed.includes(role);
    },
    [config.roleCapabilities],
  );

  const getMenuItemsForRole = useCallback(
    (role: UserRole): MenuItemConfig[] => {
      const canSeeHidden = role === 'Owner';
      return [...config.menuItems]
        .sort((a, b) => a.order - b.order)
        .filter((item) => {
          if (!isTabAllowed(item.id, role)) return false;
          if (canSeeHidden) return true;
          return item.visible;
        });
    },
    [config.menuItems, isTabAllowed],
  );

  const getMobileTabsForRole = useCallback(
    (role: UserRole): MenuItemConfig[] => {
      const visible = getMenuItemsForRole(role);
      const pinned = visible.filter((m) => m.mobilePinned).slice(0, 5);
      if (pinned.length >= 2) return pinned;
      return visible.slice(0, 5);
    },
    [getMenuItemsForRole],
  );

  const value = useMemo(
    () => ({
      config,
      loading,
      isLiveFromCloud,
      saveConfig,
      resetAppearanceToDefaults,
      getMenuItemsForRole,
      getMobileTabsForRole,
      isTabAllowed,
      hasCapability,
    }),
    [
      config,
      loading,
      isLiveFromCloud,
      saveConfig,
      resetAppearanceToDefaults,
      getMenuItemsForRole,
      getMobileTabsForRole,
      isTabAllowed,
      hasCapability,
    ],
  );

  return <SiteConfigContext.Provider value={value}>{children}</SiteConfigContext.Provider>;
};

export function useSiteConfig(): SiteConfigContextValue {
  const ctx = useContext(SiteConfigContext);
  if (!ctx) throw new Error('useSiteConfig must be used inside SiteConfigProvider');
  return ctx;
}
