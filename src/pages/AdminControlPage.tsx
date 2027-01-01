import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Bell,
  Bot,
  Briefcase,
  Check,
  CreditCard,
  Database,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Hash,
  Layers,
  LayoutDashboard,
  Lock,
  Mail,
  Megaphone,
  Menu,
  Palette,
  Plus,
  RotateCcw,
  Save,
  Search,
  Shield,
  Smartphone,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useSiteConfig } from '../context/SiteConfigContext';
import { useToast } from '../components/ui/Toast';
import { Modal } from '../components/ui/Modal';
import { SmtpSettingsPanel } from '../components/admin/SmtpSettingsPanel';
import { FeedGroupsPanel } from '../components/admin/FeedGroupsPanel';
import { ClientReleasePanel } from '../components/admin/ClientReleasePanel';
import { PaymentSettingsPanel } from '../components/finance/PaymentSettingsPanel';
import { AdminNotificationComposer } from '../components/notifications/AdminNotificationComposer';
import { AdminAiAssistantPanel } from '../components/admin/AdminAiAssistantPanel';
import { seedMissingStarterData } from '../config/seedData';
import {
  clampStr,
  createDocumentWithId,
  deleteDocumentById,
  getDocumentById,
  listCollectionPage,
  makeId,
  updateDocumentFields,
  writeAuditLog,
} from '../services/firestoreService';
import {
  ACCENT_PRESETS,
  ALL_CURRENCIES,
  DEFAULT_ADMIN_CMS,
  DEFAULT_FEED_GROUPS,
  DEFAULT_MENU_ITEMS,
  DEFAULT_PERMISSIONS,
  DEFAULT_ROLE_CAPABILITIES,
  EDITABLE_ROLES,
  PRIORITIES,
  ROLE_CAPABILITY_DEFS,
  type AccentPreset,
  type AdminCmsConfig,
  type AdminCmsTab,
  type AnnouncementTone,
  type AppTab,
  type BillingCycle,
  type CrmService,
  type CrmServiceTemplate,
  type CrmSettings,
  type Currency,
  type EditableRole,
  type IChatRoom,
  type Priority,
  type QuickLinkConfig,
  type RoleCapabilityKey,
  type ServiceTemplateTask,
  type UserRole,
} from '../types/crm';

interface AdminControlPageProps {
  initialSection?: AdminCmsTab;
  onSectionChange?: (section: AdminCmsTab) => void;
  onNavigate: (tab: AppTab, subPage?: string) => void;
}

const SECTION_NAV: {
  id: AdminCmsTab;
  label: string;
  shortLabel: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: 'ai_assistant', label: 'AI Assistant & Client Access', shortLabel: 'AI & Clients', description: 'Executive Admin AI Assistant & Verified Client AI Access Control', icon: Bot },
  { id: 'branding', label: 'Identity & Branding', shortLabel: 'Branding', description: 'Logo, name, accent & billing defaults', icon: Palette },
  { id: 'announcement', label: 'Announcement & Hero', shortLabel: 'Banner', description: 'Top bar, dashboard headline & notices', icon: Megaphone },
  { id: 'notifications', label: 'Notifications & Roles', shortLabel: 'Alerts', description: 'Send role-targeted updates & broadcast log', icon: Bell },
  { id: 'menus', label: 'Menus & Navigation', shortLabel: 'Menus', description: 'Rename, reorder, hide & pin tabs', icon: Menu },
  { id: 'feed_groups', label: 'Feed Groups', shortLabel: 'Groups', description: 'Add, rename, reorder & hide feed tabs', icon: Layers },
  { id: 'app_updates', label: 'APK Updates', shortLabel: 'APK', description: 'Publish new iClient versions without rate limits', icon: Smartphone },
  { id: 'dashboard', label: 'Dashboard Builder', shortLabel: 'Dashboard', description: 'Widget order, KPI labels & quick links', icon: LayoutDashboard },
  { id: 'services', label: 'Services & Templates', shortLabel: 'Services', description: 'Agency catalog rates & task blueprints', icon: Briefcase },
  { id: 'channels', label: 'iChat Channels', shortLabel: 'Channels', description: 'Create, rename & clean up chat rooms', icon: Hash },
  { id: 'permissions', label: 'Roles & Permissions', shortLabel: 'Roles', description: 'Page visibility matrix per team role', icon: Shield },
  { id: 'payments', label: 'Payments & Rules', shortLabel: 'Payments', description: 'Payoneer, Bank Transfer, Visa Card & billing rules', icon: CreditCard },
  { id: 'smtp', label: 'Email & SMTP', shortLabel: 'SMTP', description: 'Server mail connection & test sender', icon: Mail },
  { id: 'backup', label: 'Backup & Reset', shortLabel: 'Backup', description: 'Export JSON, restore & starter data', icon: Database },
];

const ANNOUNCEMENT_TONE_CLASSES: Record<AnnouncementTone, string> = {
  info: 'bg-blue-50 dark:bg-blue-950/50 border-blue-200 dark:border-blue-800 text-blue-900 dark:text-blue-200',
  success: 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200',
  warning: 'bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200',
};

const BILLING_CYCLES: BillingCycle[] = ['one-time', 'monthly', 'quarterly'];

function cloneConfig(c: AdminCmsConfig): AdminCmsConfig {
  return JSON.parse(JSON.stringify({
    branding: c.branding,
    announcement: c.announcement,
    hero: c.hero,
    menuItems: c.menuItems,
    dashboard: c.dashboard,
    permissions: c.permissions,
    roleCapabilities: c.roleCapabilities ?? DEFAULT_ROLE_CAPABILITIES,
    feedGroups: c.feedGroups ?? DEFAULT_FEED_GROUPS,
  })) as AdminCmsConfig;
}

export const AdminControlPage: React.FC<AdminControlPageProps> = ({
  initialSection = 'branding',
  onSectionChange,
  onNavigate,
}) => {
  const { profile } = useAuth();
  const { config, isLiveFromCloud, saveConfig, resetAppearanceToDefaults } = useSiteConfig();
  const { showToast } = useToast();

  const [section, setSection] = useState<AdminCmsTab>(initialSection);

  const selectSection = (next: AdminCmsTab) => {
    setSection(next);
    onSectionChange?.(next);
  };
  const [draft, setDraft] = useState<AdminCmsConfig>(() => cloneConfig(config));
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [logoBroken, setLogoBroken] = useState(false);

  // Synced workspace billing settings (crm_settings/workspace)
  const [wsSettings, setWsSettings] = useState<CrmSettings>({
    agencyName: config.branding.agencyName,
    defaultCurrency: 'USD',
    defaultTaxRate: 0,
    invoicePrefix: 'IGD',
  });
  const [wsDirty, setWsDirty] = useState(false);

  // Services & Templates state
  const [services, setServices] = useState<CrmService[]>([]);
  const [templates, setTemplates] = useState<CrmServiceTemplate[]>([]);
  const [servicesLoading, setServicesLoading] = useState(false);
  const [serviceSearch, setServiceSearch] = useState('');
  const [editingService, setEditingService] = useState<CrmService | null>(null);
  const [serviceModalOpen, setServiceModalOpen] = useState(false);
  const [deleteServiceTarget, setDeleteServiceTarget] = useState<CrmService | null>(null);

  const [templateModalService, setTemplateModalService] = useState<CrmService | null>(null);
  const [templateTasksDraft, setTemplateTasksDraft] = useState<ServiceTemplateTask[]>([]);
  const [templateSaving, setTemplateSaving] = useState(false);

  // iChat Channels state
  const [channels, setChannels] = useState<IChatRoom[]>([]);
  const [channelsLoading, setChannelsLoading] = useState(false);
  const [newChannelName, setNewChannelName] = useState('');
  const [renameTarget, setRenameTarget] = useState<IChatRoom | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [deleteChannelTarget, setDeleteChannelTarget] = useState<IChatRoom | null>(null);

  // Backup & Reset state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [seedingMissing, setSeedingMissing] = useState(false);

  // Permissions sub-view state
  const [permView, setPermView] = useState<'pages' | 'capabilities'>('pages');

  // Quick link modal/inline editor
  const [newQuickLink, setNewQuickLink] = useState<Omit<QuickLinkConfig, 'id'>>({
    label: '',
    description: '',
    target: 'tasks',
  });

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  // Keep draft aligned when cloud config updates and user has no unsaved local edits
  useEffect(() => {
    if (!dirty) {
      setDraft(cloneConfig(config));
    }
  }, [config, dirty]);

  useEffect(() => {
    setLogoBroken(false);
  }, [draft.branding.logoUrl]);

  // Load workspace settings once
  useEffect(() => {
    let active = true;
    void getDocumentById<CrmSettings>('crm_settings', 'workspace')
      .then((res) => {
        if (active && res) {
          setWsSettings({
            agencyName: res.agencyName || config.branding.agencyName,
            defaultCurrency: res.defaultCurrency || 'USD',
            defaultTaxRate: Number(res.defaultTaxRate) || 0,
            invoicePrefix: res.invoicePrefix || 'IGD',
            sheetsWebhookUrl: res.sheetsWebhookUrl || '',
            sheetsSecretToken: res.sheetsSecretToken || '',
          });
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [config.branding.agencyName]);

  const loadServicesData = useCallback(async () => {
    setServicesLoading(true);
    try {
      const [svcRes, tplRes] = await Promise.all([
        listCollectionPage<CrmService>('crm_services', [], 50),
        listCollectionPage<CrmServiceTemplate>('crm_service_templates', [], 50),
      ]);
      setServices(svcRes.items.sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name)));
      setTemplates(tplRes.items);
    } catch {
      showToast('Could not load services catalog', 'error');
    } finally {
      setServicesLoading(false);
    }
  }, [showToast]);

  const loadChannelsData = useCallback(async () => {
    setChannelsLoading(true);
    try {
      const res = await listCollectionPage<IChatRoom>('ichat_rooms', [], 50);
      setChannels(res.items.sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name)));
    } catch {
      showToast('Could not load iChat channels', 'error');
    } finally {
      setChannelsLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    if (section === 'services') void loadServicesData();
    if (section === 'channels') void loadChannelsData();
  }, [section, loadServicesData, loadChannelsData]);

  const updateDraft = (updater: (prev: AdminCmsConfig) => AdminCmsConfig) => {
    setDraft((prev) => updater(prev));
    setDirty(true);
  };

  const handleSaveCms = async () => {
    setSaving(true);
    try {
      const tasks: Promise<unknown>[] = [];
      if (dirty) {
        tasks.push(saveConfig(draft, `Published Admin Control changes (${section})`));
      }
      if (wsDirty) {
        const cleanWs: Record<string, unknown> = {
          agencyName: clampStr(draft.branding.agencyName || wsSettings.agencyName, 140),
          defaultCurrency: wsSettings.defaultCurrency,
          defaultTaxRate: Math.max(0, Math.min(100, Number(wsSettings.defaultTaxRate) || 0)),
          invoicePrefix: clampStr(wsSettings.invoicePrefix || 'IGD', 20).toUpperCase(),
          sheetsWebhookUrl: clampStr(wsSettings.sheetsWebhookUrl || '', 500),
          sheetsSecretToken: clampStr(wsSettings.sheetsSecretToken || '', 200),
          updatedAt: new Date(),
        };
        tasks.push(
          updateDocumentFields('crm_settings', 'workspace', cleanWs).catch(() =>
            createDocumentWithId('crm_settings', 'workspace', cleanWs),
          ),
        );
        tasks.push(
          writeAuditLog({
            action: 'UPDATE_WORKSPACE_BILLING',
            entityType: 'crm_settings',
            entityId: 'workspace',
            summary: `Updated currency (${wsSettings.defaultCurrency}), tax (${wsSettings.defaultTaxRate}%), invoice prefix (${wsSettings.invoicePrefix}).`,
          }),
        );
      }
      await Promise.all(tasks);
      setDirty(false);
      setWsDirty(false);
      showToast('Changes published live', 'success', 'All users will see your updates immediately.');
    } catch (err) {
      showToast('Failed to save changes', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleDiscard = () => {
    setDraft(cloneConfig(config));
    setDirty(false);
    setWsDirty(false);
    showToast('Unsaved changes discarded', 'info');
  };

  // Menu reorder helper
  const moveMenuItem = (index: number, dir: -1 | 1) => {
    updateDraft((prev) => {
      const next = [...prev.menuItems].sort((a, b) => a.order - b.order);
      const target = index + dir;
      if (target < 0 || target >= next.length) return prev;
      [next[index], next[target]] = [next[target], next[index]];
      return {
        ...prev,
        menuItems: next.map((item, i) => ({ ...item, order: i })),
      };
    });
  };

  const toggleMobilePin = (id: AppTab) => {
    const pinnedCount = draft.menuItems.filter((m) => m.mobilePinned).length;
    const targetItem = draft.menuItems.find((m) => m.id === id);
    if (!targetItem) return;
    if (!targetItem.mobilePinned && pinnedCount >= 5) {
      showToast('Mobile bar supports up to 5 tabs', 'info', 'Unpin one tab first to pin another.');
      return;
    }
    updateDraft((prev) => ({
      ...prev,
      menuItems: prev.menuItems.map((m) =>
        m.id === id ? { ...m, mobilePinned: !m.mobilePinned } : m,
      ),
    }));
  };

  // Widget reorder helper
  const moveWidget = (index: number, dir: -1 | 1) => {
    updateDraft((prev) => {
      const next = [...prev.dashboard.widgets].sort((a, b) => a.order - b.order);
      const target = index + dir;
      if (target < 0 || target >= next.length) return prev;
      [next[index], next[target]] = [next[target], next[index]];
      return {
        ...prev,
        dashboard: {
          ...prev.dashboard,
          widgets: next.map((w, i) => ({ ...w, order: i })),
        },
      };
    });
  };

  const addQuickLink = () => {
    if (!newQuickLink.label.trim()) {
      showToast('Enter a quick link label', 'error');
      return;
    }
    if (draft.dashboard.quickLinks.length >= 12) {
      showToast('Maximum 12 quick links allowed', 'info');
      return;
    }
    const created: QuickLinkConfig = {
      id: makeId('ql'),
      label: clampStr(newQuickLink.label, 48),
      description: clampStr(newQuickLink.description, 80),
      target: newQuickLink.target.trim() || 'dashboard',
    };
    updateDraft((prev) => ({
      ...prev,
      dashboard: {
        ...prev.dashboard,
        quickLinks: [...prev.dashboard.quickLinks, created],
      },
    }));
    setNewQuickLink({ label: '', description: '', target: 'tasks' });
  };

  // Services CRUD
  const openNewService = () => {
    setEditingService({
      id: makeId('svc'),
      name: '',
      category: 'SEO',
      defaultRateUsd: 1500,
      billingCycle: 'monthly',
      description: '',
      active: true,
    });
    setServiceModalOpen(true);
  };

  const handleSaveService = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingService || !editingService.name.trim()) {
      showToast('Service name is required', 'error');
      return;
    }
    const clean: CrmService = {
      id: editingService.id || makeId('svc'),
      name: clampStr(editingService.name, 140),
      category: clampStr(editingService.category || 'General', 80),
      defaultRateUsd: Math.max(0, Number(editingService.defaultRateUsd) || 0),
      billingCycle: editingService.billingCycle,
      description: clampStr(editingService.description, 600),
      active: Boolean(editingService.active),
    };
    try {
      await createDocumentWithId('crm_services', clean.id, clean as unknown as Record<string, unknown>);
      await writeAuditLog({
        action: 'UPSERT_SERVICE',
        entityType: 'crm_services',
        entityId: clean.id,
        summary: `Saved service "${clean.name}" ($${clean.defaultRateUsd} ${clean.billingCycle}).`,
      });
      setServiceModalOpen(false);
      setEditingService(null);
      showToast('Service saved', 'success');
      await loadServicesData();
    } catch (err) {
      showToast('Failed to save service', 'error', err instanceof Error ? err.message : undefined);
    }
  };

  const handleToggleServiceActive = async (svc: CrmService) => {
    try {
      await updateDocumentFields('crm_services', svc.id, { active: !svc.active });
      await loadServicesData();
      showToast(`${svc.name} ${!svc.active ? 'enabled' : 'hidden'}`, 'success');
    } catch {
      showToast('Could not update service', 'error');
    }
  };

  const handleDeleteService = async () => {
    if (!deleteServiceTarget) return;
    try {
      await deleteDocumentById('crm_services', deleteServiceTarget.id);
      await writeAuditLog({
        action: 'DELETE_SERVICE',
        entityType: 'crm_services',
        entityId: deleteServiceTarget.id,
        summary: `Deleted service "${deleteServiceTarget.name}".`,
      });
      setDeleteServiceTarget(null);
      await loadServicesData();
      showToast('Service deleted', 'success');
    } catch {
      showToast('Failed to delete service', 'error');
    }
  };

  const openTemplateEditor = (svc: CrmService) => {
    const existing = templates.find((t) => t.serviceId === svc.id);
    setTemplateModalService(svc);
    setTemplateTasksDraft(existing ? [...existing.tasks] : []);
  };

  const handleSaveTemplate = async () => {
    if (!templateModalService) return;
    setTemplateSaving(true);
    try {
      const existing = templates.find((t) => t.serviceId === templateModalService.id);
      const id = existing ? existing.id : `tpl_${templateModalService.id}`.slice(0, 120);
      const cleanedTasks = templateTasksDraft
        .filter((t) => t.title.trim())
        .slice(0, 30)
        .map((t) => ({
          title: clampStr(t.title, 160),
          estimatedHours: Math.max(0.5, Number(t.estimatedHours) || 1),
          priority: t.priority,
          dayOffset: Math.max(1, Number(t.dayOffset) || 1),
        }));
      await createDocumentWithId('crm_service_templates', id, {
        id,
        serviceId: templateModalService.id,
        tasks: cleanedTasks,
      });
      await writeAuditLog({
        action: 'UPDATE_SERVICE_TEMPLATE',
        entityType: 'crm_service_templates',
        entityId: id,
        summary: `Updated ${cleanedTasks.length} template tasks for "${templateModalService.name}".`,
      });
      setTemplateModalService(null);
      await loadServicesData();
      showToast('Task template saved', 'success');
    } catch {
      showToast('Failed to save template', 'error');
    } finally {
      setTemplateSaving(false);
    }
  };

  // Channels CRUD
  const handleCreateChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !newChannelName.trim()) return;
    const raw = newChannelName.trim().replace(/^#+/, '').toLowerCase().replace(/\s+/g, '-');
    const cleanName = `#${clampStr(raw, 40)}`;
    const id = makeId('channel');
    try {
      await createDocumentWithId('ichat_rooms', id, {
        id,
        name: cleanName,
        type: 'channel',
        memberUids: [profile.uid],
        lastMessageText: `Channel ${cleanName} created`,
        lastMessageAt: new Date(),
        createdBy: profile.uid,
      });
      await writeAuditLog({
        action: 'CREATE_CHANNEL',
        entityType: 'ichat_rooms',
        entityId: id,
        summary: `Created iChat channel ${cleanName}.`,
      });
      setNewChannelName('');
      await loadChannelsData();
      showToast(`Channel ${cleanName} created`, 'success');
    } catch {
      showToast('Could not create channel', 'error');
    }
  };

  const handleRenameChannel = async () => {
    if (!renameTarget || !renameValue.trim()) return;
    const cleanName =
      renameTarget.type === 'channel'
        ? `#${clampStr(renameValue.trim().replace(/^#+/, ''), 60)}`
        : clampStr(renameValue.trim(), 120);
    try {
      await updateDocumentFields('ichat_rooms', renameTarget.id, { name: cleanName });
      await writeAuditLog({
        action: 'RENAME_CHANNEL',
        entityType: 'ichat_rooms',
        entityId: renameTarget.id,
        summary: `Renamed iChat room from "${renameTarget.name}" to "${cleanName}".`,
      });
      setRenameTarget(null);
      setRenameValue('');
      await loadChannelsData();
      showToast('Room renamed', 'success');
    } catch {
      showToast('Failed to rename room', 'error');
    }
  };

  const handleDeleteChannel = async () => {
    if (!deleteChannelTarget) return;
    try {
      await deleteDocumentById('ichat_rooms', deleteChannelTarget.id);
      await writeAuditLog({
        action: 'DELETE_CHANNEL',
        entityType: 'ichat_rooms',
        entityId: deleteChannelTarget.id,
        summary: `Deleted iChat room "${deleteChannelTarget.name}".`,
      });
      setDeleteChannelTarget(null);
      await loadChannelsData();
      showToast('Room removed', 'success');
    } catch {
      showToast('Failed to remove room', 'error');
    }
  };

  const isOwner = profile?.role === 'Owner';

  // Page access toggle for every non-Owner role (prevents non-Owner Admins from locking themselves out of Admin Control)
  const togglePermission = (tab: AppTab, role: EditableRole) => {
    if (tab === 'dashboard') return;
    if (tab === 'admin' && role === 'Admin' && !isOwner) {
      showToast('Only the Owner can change Admin access to Admin Control', 'info');
      return;
    }
    updateDraft((prev) => {
      const current = new Set<UserRole>(prev.permissions[tab] ?? DEFAULT_PERMISSIONS[tab] ?? ['Owner', 'Admin']);
      if (current.has(role)) {
        current.delete(role);
      } else {
        current.add(role);
      }
      current.add('Owner');
      return {
        ...prev,
        permissions: {
          ...prev.permissions,
          [tab]: Array.from(current),
        },
      };
    });
  };

  // Action capability toggle for every non-Owner role
  const toggleCapability = (cap: RoleCapabilityKey, role: EditableRole) => {
    if (cap === 'edit_cms' && role === 'Admin' && !isOwner) {
      showToast('Only the Owner can change Admin CMS access', 'info');
      return;
    }
    updateDraft((prev) => {
      const caps = prev.roleCapabilities ?? DEFAULT_ROLE_CAPABILITIES;
      const current = new Set<UserRole>(caps[cap] ?? DEFAULT_ROLE_CAPABILITIES[cap] ?? ['Owner', 'Admin']);
      if (current.has(role)) {
        current.delete(role);
      } else {
        current.add(role);
      }
      current.add('Owner');
      return {
        ...prev,
        roleCapabilities: {
          ...caps,
          [cap]: Array.from(current),
        },
      };
    });
  };

  const setAllForRole = (role: EditableRole, enable: boolean) => {
    if (permView === 'pages') {
      updateDraft((prev) => {
        const nextPerms: Partial<Record<AppTab, UserRole[]>> = { ...prev.permissions };
        for (const item of DEFAULT_MENU_ITEMS) {
          if (item.id === 'dashboard') {
            nextPerms[item.id] = Array.from(new Set<UserRole>([...(nextPerms[item.id] ?? []), 'Owner', role]));
            continue;
          }
          if (item.id === 'admin' && role === 'Admin' && !isOwner) continue;
          const set = new Set<UserRole>(nextPerms[item.id] ?? DEFAULT_PERMISSIONS[item.id] ?? ['Owner']);
          if (enable) set.add(role);
          else set.delete(role);
          set.add('Owner');
          nextPerms[item.id] = Array.from(set);
        }
        return { ...prev, permissions: nextPerms };
      });
    } else {
      updateDraft((prev) => {
        const nextCaps: Partial<Record<RoleCapabilityKey, UserRole[]>> = {
          ...(prev.roleCapabilities ?? DEFAULT_ROLE_CAPABILITIES),
        };
        for (const def of ROLE_CAPABILITY_DEFS) {
          if (def.key === 'edit_cms' && role === 'Admin' && !isOwner) continue;
          const set = new Set<UserRole>(nextCaps[def.key] ?? DEFAULT_ROLE_CAPABILITIES[def.key] ?? ['Owner']);
          if (enable) set.add(role);
          else set.delete(role);
          set.add('Owner');
          nextCaps[def.key] = Array.from(set);
        }
        return { ...prev, roleCapabilities: nextCaps };
      });
    }
  };

  const handleResetRoleMatrix = () => {
    updateDraft((prev) => ({
      ...prev,
      permissions: JSON.parse(JSON.stringify(DEFAULT_PERMISSIONS)) as Partial<Record<AppTab, UserRole[]>>,
      roleCapabilities: JSON.parse(JSON.stringify(DEFAULT_ROLE_CAPABILITIES)) as Partial<Record<RoleCapabilityKey, UserRole[]>>,
    }));
    showToast('Role matrix reset in editor', 'info', 'Click "Publish Live" to save.');
  };

  // Backup Export / Import / Reset / Seed
  const handleExportJson = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      schema: 'igdma_admin_cms_v1',
      config: draft,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `igdma-admin-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Backup downloaded', 'success');
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const candidate = parsed?.config ?? parsed;
      if (!candidate || typeof candidate !== 'object' || !candidate.branding || !candidate.dashboard) {
        throw new Error('This JSON file is not a valid Admin Control backup.');
      }
      setDraft(cloneConfig(candidate as AdminCmsConfig));
      setDirty(true);
      showToast('Backup loaded into editor', 'info', 'Click "Save & Publish" to apply it for everyone.');
    } catch (err) {
      showToast('Import failed', 'error', err instanceof Error ? err.message : 'Invalid JSON file');
    } finally {
      e.target.value = '';
    }
  };

  const handleConfirmReset = async () => {
    try {
      await resetAppearanceToDefaults();
      setDraft(cloneConfig(DEFAULT_ADMIN_CMS));
      setDirty(false);
      setResetModalOpen(false);
      showToast('Appearance reset to defaults', 'success');
    } catch {
      showToast('Reset failed', 'error');
    }
  };

  const handleSeedMissing = async () => {
    if (!profile) return;
    setSeedingMissing(true);
    try {
      const res = await seedMissingStarterData(profile.uid);
      await writeAuditLog({
        action: 'SEED_MISSING_STARTER',
        entityType: 'crm_services',
        entityId: 'starter_sync',
        summary: `Added ${res.added} missing default services, templates, or channels.`,
      });
      if (res.added === 0) {
        showToast('Everything is already up to date', 'info', 'No missing starter records found.');
      } else {
        showToast(`Added ${res.added} missing records`, 'success');
      }
    } catch {
      showToast('Failed to restore missing starter data', 'error');
    } finally {
      setSeedingMissing(false);
    }
  };

  const filteredServices = useMemo(() => {
    const q = serviceSearch.trim().toLowerCase();
    if (!q) return services;
    return services.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.category.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q),
    );
  }, [services, serviceSearch]);

  const sortedMenuItems = useMemo(
    () => [...draft.menuItems].sort((a, b) => a.order - b.order),
    [draft.menuItems],
  );

  const sortedWidgets = useMemo(
    () => [...draft.dashboard.widgets].sort((a, b) => a.order - b.order),
    [draft.dashboard.widgets],
  );

  const pinnedMobileCount = draft.menuItems.filter((m) => m.mobilePinned).length;
  const activeAccent = ACCENT_PRESETS[draft.branding.accentPreset] ?? ACCENT_PRESETS.cobalt;
  const hasUnsaved = dirty || wsDirty;
  const isConfigTab = section === 'branding' || section === 'announcement' || section === 'menus' || section === 'feed_groups' || section === 'dashboard' || section === 'permissions';

  const activeMeta = SECTION_NAV.find((item) => item.id === section) ?? SECTION_NAV[0];

  return (
    <div className="space-y-5">
      {/* Dedicated Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-accent">
            Admin Control
          </p>
          <h2 className="font-display text-xl font-bold text-slate-900 dark:text-slate-100 mt-0.5">
            {activeMeta.label}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {activeMeta.description} · {isLiveFromCloud ? 'Synced to cloud' : 'Default layout'}
          </p>
        </div>

        <div className="flex items-center gap-2">
          {hasUnsaved && (
            <button
              type="button"
              onClick={handleDiscard}
              className="px-4 py-2 min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              Discard
            </button>
          )}
          <button
            type="button"
            disabled={!hasUnsaved || saving}
            onClick={() => void handleSaveCms()}
            className="inline-flex items-center gap-2 px-4 py-2 min-h-[40px] rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-medium transition-colors disabled:opacity-45 whitespace-nowrap"
          >
            <Save className="w-3.5 h-3.5" />
            {saving ? 'Publishing...' : 'Save & Publish'}
          </button>
        </div>
      </div>

      {/* Mobile Section Strip */}
      <div className="lg:hidden flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar">
        {SECTION_NAV.map((item) => {
          const Icon = item.icon;
          const active = section === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => selectSection(item.id)}
              className={`shrink-0 whitespace-nowrap inline-flex items-center gap-1.5 px-4 py-2 min-h-[38px] rounded-full text-xs font-semibold border transition-colors ${
                active
                  ? 'bg-slate-900 dark:bg-accent border-slate-900 dark:border-accent text-white shadow-2xs'
                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {item.shortLabel}
            </button>
          );
        })}
      </div>

      {/* WordPress-Style Split Studio */}
      <div className="grid grid-cols-1 lg:grid-cols-[248px_minmax(0,1fr)] gap-5 items-start">
        {/* Internal Admin Sub-Navigation */}
        <aside className="hidden lg:block bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-2 sticky top-20">
          <div className="space-y-0.5">
            {SECTION_NAV.map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => selectSection(item.id)}
                  className={`w-full text-left flex items-start gap-2.5 px-3 py-2.5 rounded-lg transition-colors ${
                    active
                      ? 'bg-accent-soft text-accent'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70'
                  }`}
                >
                  <Icon className="w-4 h-4 mt-0.5 shrink-0" />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold leading-tight">{item.label}</p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                      {item.description}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </aside>

        {/* Active Editor Surface */}
        <div className="space-y-5 min-w-0">
          {section === 'ai_assistant' && <AdminAiAssistantPanel />}

          {/* SECTION 1: Identity & Branding */}
          {section === 'branding' && (
            <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_320px] gap-5 items-start">
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-5">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Site Identity &amp; Branding
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Controls your agency wordmark, logo, footer text, and primary color theme across the app.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      Sidebar Wordmark
                    </label>
                    <input
                      type="text"
                      maxLength={40}
                      value={draft.branding.wordmark}
                      onChange={(e) =>
                        updateDraft((p) => ({
                          ...p,
                          branding: { ...p.branding, wordmark: e.target.value },
                        }))
                      }
                      className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-accent"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      Footer Note
                    </label>
                    <input
                      type="text"
                      maxLength={140}
                      value={draft.branding.footerNote}
                      onChange={(e) =>
                        updateDraft((p) => ({
                          ...p,
                          branding: { ...p.branding, footerNote: e.target.value },
                        }))
                      }
                      className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-accent"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Full Agency Name
                  </label>
                  <input
                    type="text"
                    maxLength={140}
                    value={draft.branding.agencyName}
                    onChange={(e) => {
                      const val = e.target.value;
                      updateDraft((p) => ({
                        ...p,
                        branding: { ...p.branding, agencyName: val },
                      }));
                      setWsSettings((s) => ({ ...s, agencyName: val }));
                      setWsDirty(true);
                    }}
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-accent"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      Workspace Tagline
                    </label>
                    <input
                      type="text"
                      maxLength={140}
                      value={draft.branding.tagline}
                      onChange={(e) =>
                        updateDraft((p) => ({
                          ...p,
                          branding: { ...p.branding, tagline: e.target.value },
                        }))
                      }
                      className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-accent"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      Logo Image URL (HTTPS)
                    </label>
                    <input
                      type="url"
                      maxLength={500}
                      placeholder="https://example.com/logo.png"
                      value={draft.branding.logoUrl}
                      onChange={(e) =>
                        updateDraft((p) => ({
                          ...p,
                          branding: { ...p.branding, logoUrl: e.target.value },
                        }))
                      }
                      className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-accent"
                    />
                  </div>
                </div>

                {/* Accent Palette Swatches */}
                <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-2.5">
                    Primary Accent Theme
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    {(Object.keys(ACCENT_PRESETS) as AccentPreset[]).map((key) => {
                      const preset = ACCENT_PRESETS[key];
                      const selected = draft.branding.accentPreset === key;
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() =>
                            updateDraft((p) => ({
                              ...p,
                              branding: { ...p.branding, accentPreset: key },
                            }))
                          }
                          className={`flex items-center gap-2.5 p-2.5 rounded-lg border text-left transition-colors ${
                            selected
                              ? 'border-slate-900 dark:border-slate-100 bg-slate-50 dark:bg-slate-800'
                              : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                          }`}
                        >
                          <span
                            className="w-6 h-6 rounded-full shrink-0 flex items-center justify-center text-white"
                            style={{ backgroundColor: preset.swatch }}
                          >
                            {selected && <Check className="w-3.5 h-3.5" />}
                          </span>
                          <span className="min-w-0">
                            <span className="block text-xs font-semibold text-slate-900 dark:text-slate-100">
                              {preset.name}
                            </span>
                            <span className="block text-[11px] text-slate-500 truncate">
                              {preset.description}
                            </span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Billing Defaults synced to crm_settings/workspace */}
                <div className="pt-4 border-t border-slate-200 dark:border-slate-800">
                  <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100 mb-3">
                    Billing &amp; Invoice Defaults
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                        Default Currency
                      </label>
                      <select
                        value={wsSettings.defaultCurrency}
                        onChange={(e) => {
                          setWsSettings((s) => ({ ...s, defaultCurrency: e.target.value as Currency }));
                          setWsDirty(true);
                        }}
                        className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                      >
                        {ALL_CURRENCIES.map((cur) => (
                          <option key={cur} value={cur}>{cur}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                        Default Tax Rate (%)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        step={0.5}
                        value={wsSettings.defaultTaxRate}
                        onChange={(e) => {
                          setWsSettings((s) => ({ ...s, defaultTaxRate: Number(e.target.value) || 0 }));
                          setWsDirty(true);
                        }}
                        className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                        Invoice Prefix
                      </label>
                      <input
                        type="text"
                        maxLength={20}
                        value={wsSettings.invoicePrefix}
                        onChange={(e) => {
                          setWsSettings((s) => ({ ...s, invoicePrefix: e.target.value.toUpperCase() }));
                          setWsDirty(true);
                        }}
                        className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono text-slate-900 dark:text-slate-100"
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Live Brand Preview */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
                <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Live Preview
                </p>
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-4 bg-slate-50 dark:bg-slate-950 space-y-3">
                  <div className="flex items-center gap-2.5">
                    {draft.branding.logoUrl && !logoBroken ? (
                      <img
                        src={draft.branding.logoUrl}
                        alt="Logo preview"
                        onError={() => setLogoBroken(true)}
                        className="h-9 w-auto max-w-[54px] object-contain shrink-0"
                      />
                    ) : (
                      <div
                        className="w-8 h-8 rounded-lg text-white font-display font-bold text-xs flex items-center justify-center shrink-0"
                        style={{ backgroundColor: activeAccent.swatch }}
                      >
                        {(draft.branding.wordmark || 'IG').slice(0, 2).toUpperCase()}
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="font-display font-bold text-sm text-slate-900 dark:text-slate-100 truncate">
                        {draft.branding.wordmark || 'IGDMA'}
                      </p>
                      <p className="text-[11px] text-slate-500 truncate">
                        {draft.branding.tagline || 'Agency CRM'}
                      </p>
                    </div>
                  </div>
                  <div
                    className="h-8 rounded-md px-3 flex items-center text-xs font-medium text-white"
                    style={{ backgroundColor: activeAccent.swatch }}
                  >
                    Primary Button ({activeAccent.name})
                  </div>
                  <p className="text-[11px] text-slate-500 pt-2 border-t border-slate-200 dark:border-slate-800">
                    {draft.branding.footerNote || '© IGDMA Workspace'}
                  </p>
                </div>
                {draft.branding.logoUrl && logoBroken && (
                  <p className="text-xs text-amber-600 dark:text-amber-400">
                    Logo URL could not load. Use a direct public HTTPS image link.
                  </p>
                )}
              </div>
            </div>
          )}

          {/* SECTION 2: Announcement & Hero */}
          {section === 'announcement' && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-5">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Global Announcement &amp; Dashboard Hero
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Show a workspace-wide notice bar and customize the welcome text on the main dashboard.
                </p>
              </div>

              <div className="flex items-center justify-between p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <div>
                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Enable global announcement banner
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Appears neatly at the top of every page for all signed-in users.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    updateDraft((p) => ({
                      ...p,
                      announcement: { ...p.announcement, enabled: !p.announcement.enabled },
                    }))
                  }
                  className={`px-3.5 py-1.5 min-h-[36px] rounded-lg text-xs font-medium transition-colors ${
                    draft.announcement.enabled
                      ? 'bg-accent text-white'
                      : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  {draft.announcement.enabled ? 'Active' : 'Off'}
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Banner Tone
                  </label>
                  <select
                    value={draft.announcement.tone}
                    onChange={(e) =>
                      updateDraft((p) => ({
                        ...p,
                        announcement: { ...p.announcement, tone: e.target.value as AnnouncementTone },
                      }))
                    }
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                  >
                    <option value="info">Info (Blue)</option>
                    <option value="success">Success (Green)</option>
                    <option value="warning">Warning (Amber)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Button Label (Optional)
                  </label>
                  <input
                    type="text"
                    maxLength={40}
                    placeholder="e.g. Open Tasks"
                    value={draft.announcement.ctaLabel}
                    onChange={(e) =>
                      updateDraft((p) => ({
                        ...p,
                        announcement: { ...p.announcement, ctaLabel: e.target.value },
                      }))
                    }
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Announcement Message
                </label>
                <textarea
                  rows={2}
                  maxLength={320}
                  placeholder="Share an important agency update, holiday schedule, or Q4 deadline..."
                  value={draft.announcement.message}
                  onChange={(e) =>
                    updateDraft((p) => ({
                      ...p,
                      announcement: { ...p.announcement, message: e.target.value },
                    }))
                  }
                  className="w-full p-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Button Target (Tab ID or HTTPS URL)
                </label>
                <input
                  type="text"
                  maxLength={300}
                  placeholder="tasks or https://..."
                  value={draft.announcement.ctaTarget}
                  onChange={(e) =>
                    updateDraft((p) => ({
                      ...p,
                      announcement: { ...p.announcement, ctaTarget: e.target.value },
                    }))
                  }
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono text-slate-900 dark:text-slate-100"
                />
              </div>

              {/* Live Banner Preview */}
              {draft.announcement.message.trim() && (
                <div>
                  <p className="text-[11px] font-medium text-slate-500 mb-1.5">Banner Preview</p>
                  <div
                    className={`rounded-lg border px-4 py-2.5 flex items-center justify-between gap-3 text-xs ${ANNOUNCEMENT_TONE_CLASSES[draft.announcement.tone]}`}
                  >
                    <span>{draft.announcement.message}</span>
                    {draft.announcement.ctaLabel && (
                      <span className="font-semibold underline underline-offset-2 shrink-0">
                        {draft.announcement.ctaLabel}
                      </span>
                    )}
                  </div>
                </div>
              )}

              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-4">
                <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Dashboard Welcome &amp; Client Notice
                </h4>
                <div>
                  <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                    Welcome Headline
                  </label>
                  <input
                    type="text"
                    maxLength={120}
                    value={draft.hero.welcomeHeadline}
                    onChange={(e) =>
                      updateDraft((p) => ({
                        ...p,
                        hero: { ...p.hero, welcomeHeadline: e.target.value },
                      }))
                    }
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                    Welcome Subtitle
                  </label>
                  <input
                    type="text"
                    maxLength={240}
                    value={draft.hero.welcomeSubtitle}
                    onChange={(e) =>
                      updateDraft((p) => ({
                        ...p,
                        hero: { ...p.hero, welcomeSubtitle: e.target.value },
                      }))
                    }
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                    Client Portal Notice
                  </label>
                  <textarea
                    rows={2}
                    maxLength={320}
                    value={draft.hero.clientNotice}
                    onChange={(e) =>
                      updateDraft((p) => ({
                        ...p,
                        hero: { ...p.hero, clientNotice: e.target.value },
                      }))
                    }
                    className="w-full p-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>
            </div>
          )}

          {/* SECTION 3: Menus & Navigation */}
          {section === 'menus' && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Menus &amp; Navigation Manager
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Rename sidebar labels, group sections, reorder items, hide pages, or pin up to 5 mobile bottom-bar tabs.
                  </p>
                </div>
                <span className="text-xs font-medium text-slate-600 dark:text-slate-300 tabular-nums shrink-0">
                  Mobile bar: {pinnedMobileCount}/5 pinned
                </span>
              </div>

              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {sortedMenuItems.map((item, idx) => {
                  const isLocked = item.id === 'dashboard' || item.id === 'admin';
                  return (
                    <div
                      key={item.id}
                      className="px-4 py-3 flex flex-col sm:flex-row sm:items-center gap-3"
                    >
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => moveMenuItem(idx, -1)}
                          className="w-8 h-8 rounded-lg border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-30"
                          aria-label={`Move ${item.label} up`}
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === sortedMenuItems.length - 1}
                          onClick={() => moveMenuItem(idx, 1)}
                          className="w-8 h-8 rounded-lg border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-30"
                          aria-label={`Move ${item.label} down`}
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className="flex-1 grid grid-cols-1 sm:grid-cols-2 gap-2 min-w-0">
                        <input
                          type="text"
                          maxLength={40}
                          value={item.label}
                          onChange={(e) =>
                            updateDraft((p) => ({
                              ...p,
                              menuItems: p.menuItems.map((m) =>
                                m.id === item.id ? { ...m, label: e.target.value } : m,
                              ),
                            }))
                          }
                          aria-label={`Label for ${item.id}`}
                          className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium text-slate-900 dark:text-slate-100"
                        />
                        <input
                          type="text"
                          maxLength={32}
                          value={item.section}
                          onChange={(e) =>
                            updateDraft((p) => ({
                              ...p,
                              menuItems: p.menuItems.map((m) =>
                                m.id === item.id ? { ...m, section: e.target.value } : m,
                              ),
                            }))
                          }
                          aria-label={`Section for ${item.id}`}
                          className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-600 dark:text-slate-300"
                        />
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => toggleMobilePin(item.id)}
                          title="Pin to mobile bottom bar"
                          className={`inline-flex items-center gap-1 px-2.5 h-8 rounded-lg text-[11px] font-medium border transition-colors ${
                            item.mobilePinned
                              ? 'bg-accent-soft border-accent text-accent'
                              : 'border-slate-200 dark:border-slate-700 text-slate-500 hover:bg-slate-50 dark:hover:bg-slate-800'
                          }`}
                        >
                          <Smartphone className="w-3.5 h-3.5" />
                          {item.mobilePinned ? 'Pinned' : 'Pin'}
                        </button>

                        <button
                          type="button"
                          disabled={isLocked}
                          onClick={() =>
                            updateDraft((p) => ({
                              ...p,
                              menuItems: p.menuItems.map((m) =>
                                m.id === item.id ? { ...m, visible: !m.visible } : m,
                              ),
                            }))
                          }
                          title={isLocked ? 'Required page cannot be hidden' : 'Toggle visibility'}
                          className={`inline-flex items-center gap-1 px-2.5 h-8 rounded-lg text-[11px] font-medium border transition-colors disabled:opacity-50 ${
                            item.visible
                              ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                              : 'border-slate-200 dark:border-slate-700 text-slate-500 bg-slate-50 dark:bg-slate-800'
                          }`}
                        >
                          {isLocked ? (
                            <Lock className="w-3 h-3" />
                          ) : item.visible ? (
                            <Eye className="w-3.5 h-3.5" />
                          ) : (
                            <EyeOff className="w-3.5 h-3.5" />
                          )}
                          {isLocked ? 'Locked' : item.visible ? 'Shown' : 'Hidden'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* SECTION 4: Dashboard Builder */}
          {section === 'dashboard' && (
            <div className="space-y-5">
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Dashboard Widgets Order &amp; Visibility
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Control which blocks appear on the main dashboard and in what order.
                  </p>
                </div>
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {sortedWidgets.map((w, idx) => (
                    <div key={w.id} className="px-5 py-3 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2 min-w-0">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => moveWidget(idx, -1)}
                          className="w-8 h-8 rounded-lg border border-slate-200 dark:border-slate-700 flex items-center justify-center disabled:opacity-30"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === sortedWidgets.length - 1}
                          onClick={() => moveWidget(idx, 1)}
                          className="w-8 h-8 rounded-lg border border-slate-200 dark:border-slate-700 flex items-center justify-center disabled:opacity-30"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <span className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                          {w.label}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          updateDraft((p) => ({
                            ...p,
                            dashboard: {
                              ...p.dashboard,
                              widgets: p.dashboard.widgets.map((it) =>
                                it.id === w.id ? { ...it, visible: !it.visible } : it,
                              ),
                            },
                          }))
                        }
                        className={`inline-flex items-center gap-1.5 px-3 h-8 rounded-lg text-xs font-medium border ${
                          w.visible
                            ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                            : 'border-slate-200 dark:border-slate-700 text-slate-500'
                        }`}
                      >
                        {w.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                        {w.visible ? 'Visible' : 'Hidden'}
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* KPI Labels */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Custom KPI Card Labels
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Tailor metric titles to match your agency terminology.
                  </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {(Object.keys(draft.dashboard.kpiLabels) as (keyof typeof draft.dashboard.kpiLabels)[]).map(
                    (key) => (
                      <div key={key}>
                        <label className="block text-[11px] font-medium text-slate-500 mb-1 capitalize">
                          {key.replace(/([A-Z])/g, ' $1')}
                        </label>
                        <input
                          type="text"
                          maxLength={48}
                          value={draft.dashboard.kpiLabels[key]}
                          onChange={(e) =>
                            updateDraft((p) => ({
                              ...p,
                              dashboard: {
                                ...p.dashboard,
                                kpiLabels: { ...p.dashboard.kpiLabels, [key]: e.target.value },
                              },
                            }))
                          }
                          className="w-full h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
                        />
                      </div>
                    ),
                  )}
                </div>
              </div>

              {/* Quick Links CRUD */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Dashboard Quick-Link Tiles
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Add shortcuts to internal pages (e.g. <span className="font-mono">tasks</span>) or external HTTPS links.
                  </p>
                </div>

                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {draft.dashboard.quickLinks.map((ql) => (
                    <div key={ql.id} className="py-2.5 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                          {ql.label}
                        </p>
                        <p className="text-xs text-slate-500 truncate">
                          {ql.description || 'Shortcut'} · {ql.target}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          updateDraft((p) => ({
                            ...p,
                            dashboard: {
                              ...p.dashboard,
                              quickLinks: p.dashboard.quickLinks.filter((x) => x.id !== ql.id),
                            },
                          }))
                        }
                        className="w-9 h-9 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 flex items-center justify-center"
                        aria-label={`Remove ${ql.label}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                  {draft.dashboard.quickLinks.length === 0 && (
                    <p className="py-4 text-xs text-slate-500">No quick links added yet.</p>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-3 border-t border-slate-200 dark:border-slate-800">
                  <input
                    type="text"
                    placeholder="Tile label"
                    maxLength={48}
                    value={newQuickLink.label}
                    onChange={(e) => setNewQuickLink((s) => ({ ...s, label: e.target.value }))}
                    className="h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                  <input
                    type="text"
                    placeholder="Short helper text"
                    maxLength={80}
                    value={newQuickLink.description}
                    onChange={(e) => setNewQuickLink((s) => ({ ...s, description: e.target.value }))}
                    className="h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                  <div className="flex gap-2">
                    <input
                      type="text"
                      placeholder="tasks or https://..."
                      maxLength={300}
                      value={newQuickLink.target}
                      onChange={(e) => setNewQuickLink((s) => ({ ...s, target: e.target.value }))}
                      className="flex-1 min-w-0 h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
                    />
                    <button
                      type="button"
                      onClick={addQuickLink}
                      className="px-3 h-9 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-medium inline-flex items-center gap-1 shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* SECTION 5: Services & Templates */}
          {section === 'services' && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Agency Services &amp; Task Templates
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Changes save directly to your cloud catalog and update proposals &amp; projects immediately.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={openNewService}
                  className="inline-flex items-center gap-1.5 px-3.5 min-h-[38px] rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-medium shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  New Service
                </button>
              </div>

              <div className="px-5 py-3 border-b border-slate-100 dark:border-slate-800">
                <div className="relative max-w-sm">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={serviceSearch}
                    onChange={(e) => setServiceSearch(e.target.value)}
                    placeholder="Filter services by name or category..."
                    className="w-full h-9 pl-9 pr-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                  />
                </div>
              </div>

              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {servicesLoading && (
                  <p className="px-5 py-8 text-center text-xs text-slate-500">Loading services...</p>
                )}
                {!servicesLoading &&
                  filteredServices.map((svc) => {
                    const tpl = templates.find((t) => t.serviceId === svc.id);
                    return (
                      <div
                        key={svc.id}
                        className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                            {svc.name}
                          </p>
                          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                            {svc.category} · ${svc.defaultRateUsd.toLocaleString()} {svc.billingCycle} ·{' '}
                            {tpl ? `${tpl.tasks.length} template tasks` : 'No template'} ·{' '}
                            <span className={svc.active ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'}>
                              {svc.active ? 'Active' : 'Hidden'}
                            </span>
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 flex-wrap shrink-0">
                          <button
                            type="button"
                            onClick={() => openTemplateEditor(svc)}
                            className="px-2.5 h-8 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                          >
                            Template
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingService(svc);
                              setServiceModalOpen(true);
                            }}
                            className="px-2.5 h-8 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleToggleServiceActive(svc)}
                            className="px-2.5 h-8 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                          >
                            {svc.active ? 'Hide' : 'Show'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteServiceTarget(svc)}
                            className="w-8 h-8 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 flex items-center justify-center"
                            aria-label={`Delete ${svc.name}`}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                {!servicesLoading && filteredServices.length === 0 && (
                  <p className="px-5 py-8 text-center text-xs text-slate-500">
                    No matching services found. Add one or restore defaults in Backup &amp; Reset.
                  </p>
                )}
              </div>
            </div>
          )}

          {/* SECTION 6: iChat Channels */}
          {section === 'channels' && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  iChat Channels &amp; Rooms Manager
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Create team channels, rename existing rooms, or remove obsolete spaces.
                </p>
              </div>

              <form
                onSubmit={(e) => void handleCreateChannel(e)}
                className="px-5 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center gap-2"
              >
                <input
                  type="text"
                  maxLength={40}
                  value={newChannelName}
                  onChange={(e) => setNewChannelName(e.target.value)}
                  placeholder="New channel name (e.g. seo-team)"
                  className="flex-1 max-w-sm h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
                <button
                  type="submit"
                  className="px-3.5 h-9 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-medium inline-flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Create Channel
                </button>
              </form>

              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {channelsLoading && (
                  <p className="px-5 py-8 text-center text-xs text-slate-500">Loading rooms...</p>
                )}
                {!channelsLoading &&
                  channels.map((room) => (
                    <div key={room.id} className="px-5 py-3 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                          {room.name}
                        </p>
                        <p className="text-xs text-slate-500 capitalize">
                          {room.type} · {room.memberUids?.length || 0} members
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setRenameTarget(room);
                            setRenameValue(room.name);
                          }}
                          className="px-3 h-8 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          Rename
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteChannelTarget(room)}
                          className="w-8 h-8 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 flex items-center justify-center"
                          aria-label={`Delete ${room.name}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                {!channelsLoading && channels.length === 0 && (
                  <p className="px-5 py-8 text-center text-xs text-slate-500">No rooms created yet.</p>
                )}
              </div>
            </div>
          )}

          {/* SECTION 7: Roles & Permissions Matrix */}
          {section === 'permissions' && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Role Access &amp; Capabilities
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Edit page access and actions for every role. Owner stays locked with full control so you can never lock yourself out.
                  </p>
                </div>
                <div className="flex items-center gap-2 flex-wrap shrink-0">
                  <button
                    type="button"
                    onClick={handleResetRoleMatrix}
                    className="inline-flex items-center gap-1.5 px-3 h-8 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Reset Defaults
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('team', 'roles')}
                    className="inline-flex items-center gap-1.5 px-3 h-8 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    Assign User Roles
                    <ExternalLink className="w-3 h-3" />
                  </button>
                </div>
              </div>

              {/* Sub-view Switcher */}
              <div className="px-5 py-3 border-b border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-slate-50/60 dark:bg-slate-950/40">
                <div className="inline-flex p-1 rounded-full bg-slate-200/70 dark:bg-slate-800 self-start">
                  <button
                    type="button"
                    onClick={() => setPermView('pages')}
                    className={`px-4 py-1.5 rounded-full text-xs font-semibold transition-colors ${
                      permView === 'pages'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    Pages &amp; Modules ({DEFAULT_MENU_ITEMS.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setPermView('capabilities')}
                    className={`px-4 py-1.5 rounded-full text-xs font-semibold transition-colors ${
                      permView === 'capabilities'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    Actions &amp; Features ({ROLE_CAPABILITY_DEFS.length})
                  </button>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {isOwner
                    ? 'Signed in as Owner — you can customize every role including Admin.'
                    : 'Signed in as Admin — Admin Control lock is managed by the Owner.'}
                </p>
              </div>

              {permView === 'pages' ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse min-w-[760px]">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                        <th className="px-4 py-2.5 text-xs font-semibold text-slate-600 dark:text-slate-300 w-52">
                          Module
                        </th>
                        <th className="px-2.5 py-2.5 text-center text-xs font-semibold text-slate-600 dark:text-slate-300">
                          Owner
                        </th>
                        {EDITABLE_ROLES.map((r) => (
                          <th key={r} className="px-2.5 py-2.5 text-center text-xs font-semibold text-slate-600 dark:text-slate-300">
                            <div>{r}</div>
                            <div className="mt-1 flex items-center justify-center gap-1.5 text-[10px] font-normal text-slate-400">
                              <button
                                type="button"
                                onClick={() => setAllForRole(r, true)}
                                className="hover:text-accent underline-offset-2 hover:underline"
                              >
                                All
                              </button>
                              <span>·</span>
                              <button
                                type="button"
                                onClick={() => setAllForRole(r, false)}
                                className="hover:text-rose-600 underline-offset-2 hover:underline"
                              >
                                Min
                              </button>
                            </div>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {DEFAULT_MENU_ITEMS.map((item) => {
                        const allowed = draft.permissions[item.id] ?? DEFAULT_PERMISSIONS[item.id] ?? ['Owner', 'Admin'];
                        const isDashboard = item.id === 'dashboard';
                        const isSensitiveRoute = item.id === 'admin' || item.id === 'team' || item.id === 'sheets';
                        return (
                          <tr key={item.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                            <td className="px-4 py-2.5">
                              <p className="text-xs font-medium text-slate-900 dark:text-slate-100">
                                {draft.menuItems.find((m) => m.id === item.id)?.label || item.label}
                              </p>
                              <p className="text-[10px] text-slate-400">
                                {item.section}
                                {isDashboard ? ' · Always visible' : ''}
                                {isSensitiveRoute ? ' · Admin-protected data' : ''}
                              </p>
                            </td>
                            <td className="px-2.5 py-2.5 text-center">
                              <span
                                title="Owner always retains full access"
                                className="inline-flex items-center justify-center w-5 h-5 rounded bg-accent-soft text-accent"
                              >
                                <Lock className="w-3 h-3" />
                              </span>
                            </td>
                            {EDITABLE_ROLES.map((role) => {
                              const locked = isDashboard || (item.id === 'admin' && role === 'Admin' && !isOwner);
                              const checked = isDashboard || allowed.includes(role);
                              return (
                                <td key={role} className="px-2.5 py-2.5 text-center">
                                  {locked ? (
                                    <span
                                      title={isDashboard ? 'Dashboard is always accessible' : 'Only Owner can edit Admin access to Admin Control'}
                                      className="inline-flex items-center justify-center w-5 h-5 rounded bg-slate-100 dark:bg-slate-800 text-slate-400"
                                    >
                                      <Lock className="w-3 h-3" />
                                    </span>
                                  ) : (
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      onChange={() => togglePermission(item.id, role)}
                                      aria-label={`${role} access to ${item.label}`}
                                      className="w-4 h-4 rounded border-slate-300 dark:border-slate-600 accent-blue-600 cursor-pointer"
                                    />
                                  )}
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse min-w-[760px]">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                        <th className="px-4 py-2.5 text-xs font-semibold text-slate-600 dark:text-slate-300 w-64">
                          Action / Feature
                        </th>
                        <th className="px-2.5 py-2.5 text-center text-xs font-semibold text-slate-600 dark:text-slate-300">
                          Owner
                        </th>
                        {EDITABLE_ROLES.map((r) => (
                          <th key={r} className="px-2.5 py-2.5 text-center text-xs font-semibold text-slate-600 dark:text-slate-300">
                            <div>{r}</div>
                            <div className="mt-1 flex items-center justify-center gap-1.5 text-[10px] font-normal text-slate-400">
                              <button
                                type="button"
                                onClick={() => setAllForRole(r, true)}
                                className="hover:text-accent underline-offset-2 hover:underline"
                              >
                                All
                              </button>
                              <span>·</span>
                              <button
                                type="button"
                                onClick={() => setAllForRole(r, false)}
                                className="hover:text-rose-600 underline-offset-2 hover:underline"
                              >
                                Off
                              </button>
                            </div>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {ROLE_CAPABILITY_DEFS.map((cap) => {
                        const allowed =
                          draft.roleCapabilities?.[cap.key] ?? DEFAULT_ROLE_CAPABILITIES[cap.key] ?? ['Owner', 'Admin'];
                        return (
                          <tr key={cap.key} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                            <td className="px-4 py-2.5">
                              <p className="text-xs font-medium text-slate-900 dark:text-slate-100">
                                {cap.label}
                              </p>
                              <p className="text-[10px] text-slate-500 dark:text-slate-400 leading-snug mt-0.5">
                                {cap.description}
                              </p>
                            </td>
                            <td className="px-2.5 py-2.5 text-center">
                              <span
                                title="Owner always retains every capability"
                                className="inline-flex items-center justify-center w-5 h-5 rounded bg-accent-soft text-accent"
                              >
                                <Lock className="w-3 h-3" />
                              </span>
                            </td>
                            {EDITABLE_ROLES.map((role) => {
                              const locked = cap.key === 'edit_cms' && role === 'Admin' && !isOwner;
                              const checked = allowed.includes(role);
                              return (
                                <td key={role} className="px-2.5 py-2.5 text-center">
                                  {locked ? (
                                    <span
                                      title="Only Owner can change Admin CMS publishing access"
                                      className="inline-flex items-center justify-center w-5 h-5 rounded bg-slate-100 dark:bg-slate-800 text-slate-400"
                                    >
                                      <Lock className="w-3 h-3" />
                                    </span>
                                  ) : (
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      onChange={() => toggleCapability(cap.key, role)}
                                      aria-label={`${role} capability ${cap.label}`}
                                      className="w-4 h-4 rounded border-slate-300 dark:border-slate-600 accent-blue-600 cursor-pointer"
                                    />
                                  )}
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="px-5 py-3 border-t border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/30">
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Changes apply immediately across navigation and action buttons when you click <strong className="text-slate-700 dark:text-slate-200">Publish Live</strong>. Server-side database security rules continue protecting sensitive records (expenses, user roles, and audit logs).
                </p>
              </div>
            </div>
          )}

          {/* SECTION: Community Feed Groups */}
          {section === 'feed_groups' && (
            <FeedGroupsPanel
              groups={draft.feedGroups ?? DEFAULT_FEED_GROUPS}
              onChange={(nextGroups) =>
                updateDraft((p) => ({
                  ...p,
                  feedGroups: nextGroups,
                }))
              }
            />
          )}

          {/* SECTION: APK Updates */}
          {section === 'app_updates' && <ClientReleasePanel />}

          {/* SECTION: Notifications & Role Broadcasts */}
          {section === 'notifications' && (
            <AdminNotificationComposer onNavigate={onNavigate} />
          )}

          {/* SECTION: Payments & Rules */}
          {section === 'payments' && <PaymentSettingsPanel />}

          {/* SECTION 8: Email & SMTP */}
          {section === 'smtp' && <SmtpSettingsPanel />}

          {/* SECTION 9: Backup & Reset */}
          {section === 'backup' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Export Configuration Backup
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Download your branding, banners, menu layout, dashboard widgets, and role matrix as a JSON file.
                </p>
                <button
                  type="button"
                  onClick={handleExportJson}
                  className="inline-flex items-center gap-2 px-4 min-h-[40px] rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-medium"
                >
                  <Download className="w-4 h-4" />
                  Download JSON Backup
                </button>
              </div>

              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Restore from Backup
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Upload a previously exported JSON file to load it into the editor before publishing.
                </p>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/json"
                  onChange={(e) => void handleImportFile(e)}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-2 px-4 min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <Upload className="w-4 h-4" />
                  Upload JSON File
                </button>
              </div>

              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Restore Missing Starter Data
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Safely adds any missing default services, task templates, or iChat channels without overwriting your custom edits.
                </p>
                <button
                  type="button"
                  disabled={seedingMissing}
                  onClick={() => void handleSeedMissing()}
                  className="inline-flex items-center gap-2 px-4 min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                >
                  <Database className="w-4 h-4" />
                  {seedingMissing ? 'Checking...' : 'Check & Restore Missing Items'}
                </button>
              </div>

              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Reset &amp; Audit Trail
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Reset appearance, menu names, and dashboard order back to factory defaults (your role matrix and CRM data stay safe).
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setResetModalOpen(true)}
                    className="inline-flex items-center gap-2 px-3.5 min-h-[40px] rounded-lg border border-red-300 dark:border-red-800 text-xs font-medium text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/30"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Reset Appearance
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('team', 'audit')}
                    className="inline-flex items-center gap-2 px-3.5 min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    View Audit Log
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Sticky Unsaved Changes Bar */}
          {hasUnsaved && isConfigTab && (
            <div className="sticky bottom-20 md:bottom-4 z-30 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 rounded-xl px-4 py-3 shadow-lg flex items-center justify-between gap-3">
              <p className="text-xs font-medium">
                You have unsaved edits ready to publish to your cloud database.
              </p>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleDiscard}
                  className="px-3 h-8 rounded-lg text-xs font-medium text-slate-300 dark:text-slate-600 hover:text-white dark:hover:text-slate-900"
                >
                  Discard
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSaveCms()}
                  className="px-3.5 h-8 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-medium"
                >
                  {saving ? 'Publishing...' : 'Publish Live'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Service Edit Modal */}
      <Modal
        open={serviceModalOpen}
        onClose={() => setServiceModalOpen(false)}
        title={editingService?.name ? 'Edit Service' : 'New Agency Service'}
        footer={
          <>
            <button
              type="button"
              onClick={() => setServiceModalOpen(false)}
              className="px-4 h-9 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="admin-service-form"
              className="px-4 h-9 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-medium"
            >
              Save Service
            </button>
          </>
        }
      >
        {editingService && (
          <form id="admin-service-form" onSubmit={(e) => void handleSaveService(e)} className="space-y-4">
            <div>
              <label className="block text-xs font-medium mb-1">Service Name</label>
              <input
                required
                type="text"
                maxLength={140}
                value={editingService.name}
                onChange={(e) => setEditingService({ ...editingService, name: e.target.value })}
                className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium mb-1">Category</label>
                <input
                  required
                  type="text"
                  maxLength={80}
                  value={editingService.category}
                  onChange={(e) => setEditingService({ ...editingService, category: e.target.value })}
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Rate (USD)</label>
                <input
                  type="number"
                  min={0}
                  value={editingService.defaultRateUsd}
                  onChange={(e) => setEditingService({ ...editingService, defaultRateUsd: Number(e.target.value) || 0 })}
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Billing Cycle</label>
                <select
                  value={editingService.billingCycle}
                  onChange={(e) => setEditingService({ ...editingService, billingCycle: e.target.value as BillingCycle })}
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                >
                  {BILLING_CYCLES.map((b) => (
                    <option key={b} value={b}>{b}</option>
                  ))}
                </select>
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Description</label>
              <textarea
                rows={3}
                maxLength={600}
                value={editingService.description}
                onChange={(e) => setEditingService({ ...editingService, description: e.target.value })}
                className="w-full p-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>
            <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer">
              <input
                type="checkbox"
                checked={editingService.active}
                onChange={(e) => setEditingService({ ...editingService, active: e.target.checked })}
                className="w-4 h-4 rounded"
              />
              Visible in active service catalog
            </label>
          </form>
        )}
      </Modal>

      {/* Template Tasks Editor Modal */}
      <Modal
        open={Boolean(templateModalService)}
        onClose={() => setTemplateModalService(null)}
        size="lg"
        title={templateModalService ? `Task Template: ${templateModalService.name}` : 'Task Template'}
        description="Define reusable tasks added when launching projects for this service."
        footer={
          <>
            <button
              type="button"
              onClick={() => setTemplateModalService(null)}
              className="px-4 h-9 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={templateSaving}
              onClick={() => void handleSaveTemplate()}
              className="px-4 h-9 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-medium disabled:opacity-50"
            >
              {templateSaving ? 'Saving...' : 'Save Template'}
            </button>
          </>
        }
      >
        <div className="space-y-3">
          {templateTasksDraft.map((t, i) => (
            <div key={i} className="grid grid-cols-1 sm:grid-cols-[1fr_76px_112px_76px_36px] gap-2 items-center">
              <input
                type="text"
                placeholder="Task title"
                value={t.title}
                onChange={(e) =>
                  setTemplateTasksDraft((prev) =>
                    prev.map((row, idx) => (idx === i ? { ...row, title: e.target.value } : row)),
                  )
                }
                className="h-9 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              />
              <input
                type="number"
                min={0.5}
                step={0.5}
                title="Estimated hours"
                value={t.estimatedHours}
                onChange={(e) =>
                  setTemplateTasksDraft((prev) =>
                    prev.map((row, idx) => (idx === i ? { ...row, estimatedHours: Number(e.target.value) || 1 } : row)),
                  )
                }
                className="h-9 px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono tabular-nums"
              />
              <select
                value={t.priority}
                onChange={(e) =>
                  setTemplateTasksDraft((prev) =>
                    prev.map((row, idx) => (idx === i ? { ...row, priority: e.target.value as Priority } : row)),
                  )
                }
                className="h-9 px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              >
                {PRIORITIES.map((p) => (
                  <option key={p} value={p}>{p}</option>
                ))}
              </select>
              <input
                type="number"
                min={1}
                title="Day offset"
                value={t.dayOffset}
                onChange={(e) =>
                  setTemplateTasksDraft((prev) =>
                    prev.map((row, idx) => (idx === i ? { ...row, dayOffset: Number(e.target.value) || 1 } : row)),
                  )
                }
                className="h-9 px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono tabular-nums"
              />
              <button
                type="button"
                onClick={() => setTemplateTasksDraft((prev) => prev.filter((_, idx) => idx !== i))}
                className="w-9 h-9 rounded-lg text-slate-400 hover:text-red-600 flex items-center justify-center"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          ))}
          <button
            type="button"
            onClick={() =>
              setTemplateTasksDraft((prev) => [
                ...prev,
                { title: '', estimatedHours: 2, priority: 'Medium', dayOffset: 3 },
              ])
            }
            className="inline-flex items-center gap-1.5 px-3 h-9 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Task Row
          </button>
        </div>
      </Modal>

      {/* Delete Service Confirm Modal */}
      <Modal
        open={Boolean(deleteServiceTarget)}
        onClose={() => setDeleteServiceTarget(null)}
        size="sm"
        title="Delete Service"
        footer={
          <>
            <button type="button" onClick={() => setDeleteServiceTarget(null)} className="px-4 h-9 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium">Cancel</button>
            <button type="button" onClick={() => void handleDeleteService()} className="px-4 h-9 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-medium">Delete</button>
          </>
        }
      >
        <p className="text-sm text-slate-600 dark:text-slate-300">
          Remove <strong>{deleteServiceTarget?.name}</strong> from your agency catalog? Existing projects linked to it will remain intact.
        </p>
      </Modal>

      {/* Rename Channel Modal */}
      <Modal
        open={Boolean(renameTarget)}
        onClose={() => setRenameTarget(null)}
        size="sm"
        title="Rename iChat Room"
        footer={
          <>
            <button type="button" onClick={() => setRenameTarget(null)} className="px-4 h-9 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium">Cancel</button>
            <button type="button" onClick={() => void handleRenameChannel()} className="px-4 h-9 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-medium">Save Name</button>
          </>
        }
      >
        <input
          type="text"
          maxLength={120}
          value={renameValue}
          onChange={(e) => setRenameValue(e.target.value)}
          className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
        />
      </Modal>

      {/* Delete Channel Modal */}
      <Modal
        open={Boolean(deleteChannelTarget)}
        onClose={() => setDeleteChannelTarget(null)}
        size="sm"
        title="Remove iChat Room"
        footer={
          <>
            <button type="button" onClick={() => setDeleteChannelTarget(null)} className="px-4 h-9 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium">Cancel</button>
            <button type="button" onClick={() => void handleDeleteChannel()} className="px-4 h-9 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-medium">Remove</button>
          </>
        }
      >
        <p className="text-sm text-slate-600 dark:text-slate-300">
          Remove <strong>{deleteChannelTarget?.name}</strong> from the workspace chat list?
        </p>
      </Modal>

      {/* Reset Appearance Confirm Modal */}
      <Modal
        open={resetModalOpen}
        onClose={() => setResetModalOpen(false)}
        size="sm"
        title="Reset Appearance to Defaults"
        footer={
          <>
            <button type="button" onClick={() => setResetModalOpen(false)} className="px-4 h-9 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium">Cancel</button>
            <button type="button" onClick={() => void handleConfirmReset()} className="px-4 h-9 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-medium">Reset Now</button>
          </>
        }
      >
        <p className="text-sm text-slate-600 dark:text-slate-300">
          This resets branding, banner text, menu names, and dashboard widgets back to defaults for everyone. Your CRM records and role permissions stay untouched.
        </p>
      </Modal>
    </div>
  );
};
