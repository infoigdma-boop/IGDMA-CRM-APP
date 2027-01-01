import type { AppTab, UserRole } from '../types/crm';
import { isOwnerOrAdminRole, isSalesOrManagerRole, isStaffRole } from '../types/crm';

export interface SubPageConfig {
  id: string;
  label: string;
  shortLabel?: string;
  description?: string;
  access?: 'all' | 'staff' | 'admin' | 'sales';
}

export const TAB_SUB_PAGES: Partial<Record<AppTab, SubPageConfig[]>> = {
  feed: [
    { id: 'all', label: 'All Feed', description: 'All published agency updates & community briefings' },
    { id: 'drafts', label: 'Drafts', description: 'Review & publish queued posts', access: 'admin' },
    { id: 'ai_chat', label: 'AI Post Chat', description: 'Draft briefings interactively with AI', access: 'staff' },
    { id: 'ai_controls', label: 'AI Controls', description: 'Automation schedule & research settings', access: 'admin' },
  ],
  leads: [
    { id: 'all', label: 'All Leads', description: 'Searchable lead qualification table & intake workflow' },
    { id: 'pipeline', label: 'Lead Pipeline', description: 'Stage progression board with instant client conversion' },
    { id: 'people', label: 'Person Profiles', description: 'Individual prospect & decision-maker contact directory' },
    { id: 'companies', label: 'Company Profiles', description: 'Organization records, websites & linked stakeholders' },
  ],
  deals: [
    { id: 'deals', label: 'Deals Pipeline', description: 'Visual deal stages & revenue forecasting' },
    { id: 'proposals', label: 'Proposals', description: 'Client-ready quotes & scope sign-offs' },
  ],
  services: [
    { id: 'marketplace', label: 'Marketplace Catalog', description: 'Explore & order packaged agency services' },
    { id: 'manage', label: 'Manage Catalog', description: 'Edit pricing tiers, scope & active listings', access: 'admin' },
    { id: 'inspiration', label: 'Service Templates', description: 'Install starter service packs & task blueprints', access: 'admin' },
  ],
  clients: [
    { id: 'all', label: 'Client Directory', description: 'Active client accounts, onboarding & executive profiles' },
    { id: 'people', label: 'Person Profiles', description: 'Client stakeholders & multi-channel contacts' },
    { id: 'companies', label: 'Company Profiles', description: 'Client organizations & linked business profiles' },
  ],
  finance: [
    { id: 'invoices', label: 'Invoices', description: 'Client billing, line items & printable PDFs' },
    { id: 'payments', label: 'Payments & Verification', description: 'Recorded transactions & submitted payment proofs' },
    { id: 'methods', label: 'Payment Methods & Rules', description: 'Transfer accounts, billing cadence & deposit policy' },
    { id: 'expenses', label: 'Expenses', description: 'Operating vendor costs & ledger tracking', access: 'staff' },
  ],
  team: [
    { id: 'roles', label: 'All Users & Roles', description: 'Manage user accounts, role assignments & client links', access: 'admin' },
    { id: 'requests', label: 'Role Requests', description: 'Approve or decline workspace access requests', access: 'admin' },
    { id: 'directory', label: 'Staff Directory', description: 'Agency team members & departments' },
    { id: 'audit', label: 'Audit Log', description: 'Workspace security & activity trail', access: 'admin' },
  ],
  notifications: [
    { id: 'inbox', label: 'Activity Inbox', description: 'Workspace updates, approvals & alert stream' },
    { id: 'broadcast', label: 'Broadcast & Roles', description: 'Send role-targeted announcements', access: 'admin' },
    { id: 'rules', label: 'Alert Rules & Preferences', description: 'Personal alerts & email event triggers' },
  ],
  admin: [
    { id: 'ai_assistant', label: 'AI Assistant & Client Access', shortLabel: 'AI & Clients', description: 'Executive Admin AI Assistant & verified Client AI access control', access: 'admin' },
    { id: 'branding', label: 'Identity & Branding', shortLabel: 'Branding', description: 'Wordmark, logo, color theme & billing defaults', access: 'admin' },
    { id: 'announcement', label: 'Announcement & Hero', shortLabel: 'Banner & Hero', description: 'Top workspace banner, welcome headline & client notices', access: 'admin' },
    { id: 'notifications', label: 'Notifications & Roles', shortLabel: 'Role Alerts', description: 'Send role-targeted updates & view broadcast history', access: 'admin' },
    { id: 'menus', label: 'Menus & Navigation', shortLabel: 'Menus', description: 'Rename, reorder, hide & pin navigation items', access: 'admin' },
    { id: 'feed_groups', label: 'Feed Groups', shortLabel: 'Feed Groups', description: 'Create, rename, reorder & hide Feed topic groups', access: 'admin' },
    { id: 'app_updates', label: 'APK Updates', shortLabel: 'APK Updates', description: 'Publish new iClient Android APK releases & notes', access: 'admin' },
    { id: 'dashboard', label: 'Dashboard Builder', shortLabel: 'Dashboard', description: 'Widget layout order, KPI labels & quick links', access: 'admin' },
    { id: 'services', label: 'Services & Templates', shortLabel: 'Catalog', description: 'Manage agency service rates & default task blueprints', access: 'admin' },
    { id: 'channels', label: 'iChat Channels', shortLabel: 'Channels', description: 'Create, rename & clean up iChat rooms', access: 'admin' },
    { id: 'permissions', label: 'Roles & Permissions', shortLabel: 'Permissions', description: 'Page visibility & action capability matrix by role', access: 'admin' },
    { id: 'payments', label: 'Payments & Rules', shortLabel: 'Payments', description: 'Payoneer, Bank Transfer, Visa Card & billing rules', access: 'admin' },
    { id: 'smtp', label: 'Email & SMTP', shortLabel: 'Email & SMTP', description: 'Mail server connection, test sender & templates', access: 'admin' },
    { id: 'backup', label: 'Backup & Reset', shortLabel: 'Backup & Reset', description: 'Export JSON backup, restore config & starter data', access: 'admin' },
  ],
  settings: [
    { id: 'profile', label: 'My Profile', description: 'Personal contact details, avatar & preferences' },
    { id: 'notifications', label: 'Notification Preferences', description: 'Browser alerts, chime & email notification toggles' },
    { id: 'workspace', label: 'Workspace Settings', description: 'Agency currency, invoice prefix & system defaults' },
    { id: 'connections', label: 'Connections', description: 'Live cPanel MySQL vs Firebase provider status & readiness check', access: 'admin' },
  ],
};

export function isSubPageVisibleForRole(sub: SubPageConfig, role: UserRole): boolean {
  switch (sub.access) {
    case 'admin':
      return isOwnerOrAdminRole(role);
    case 'staff':
      return isStaffRole(role);
    case 'sales':
      return isSalesOrManagerRole(role);
    default:
      return true;
  }
}

export function getSubPagesForTab(tab: AppTab, role?: UserRole): SubPageConfig[] {
  const list = TAB_SUB_PAGES[tab] ?? [];
  if (!role) return list;
  return list.filter((item) => isSubPageVisibleForRole(item, role));
}

export function getSubPageMeta(tab: AppTab, subId?: string): SubPageConfig | undefined {
  if (!subId) return undefined;
  const list = TAB_SUB_PAGES[tab];
  return list?.find((item) => item.id === subId);
}

export function buildHashUrl(
  tab: AppTab,
  subPage?: string,
  queryParams?: Record<string, string | null | undefined>,
): string {
  const cleanSub = (subPage || '').trim().toLowerCase();
  const isFile = typeof window !== 'undefined' && window.location.protocol === 'file:';
  const prefix = isFile ? '#/' : '/';
  const basePath =
    cleanSub && getSubPageMeta(tab, cleanSub)
      ? `${prefix}${tab}/${cleanSub}`
      : `${prefix}${tab}`;
  if (!queryParams) return basePath;
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(queryParams)) {
    if (v !== undefined && v !== null && String(v).trim() !== '') {
      search.set(k, String(v).trim());
    }
  }
  const qs = search.toString();
  return qs ? `${basePath}?${qs}` : basePath;
}

export const buildRouteUrl = buildHashUrl;
