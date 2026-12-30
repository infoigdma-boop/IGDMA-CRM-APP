import type { AppTab } from '../types/crm';

export const IS_CLIENT_APK = import.meta.env.VITE_CLIENT_ONLY === 'true';

export const ICLIENT_APP_NAME = 'iClient';

export const CLIENT_APK_ALLOWED_TABS = new Set<AppTab>([
  'feed',
  'dashboard',
  'client_ai',
  'services',
  'audits',
  'proposals',
  'orders',
  'clients',
  'projects',
  'tasks',
  'reports',
  'workdiary',
  'files',
  'finance',
  'approvals',
  'ichat',
  'notifications',
  'settings',
]);

export const ICLIENT_BOTTOM_TAB_IDS: AppTab[] = [
  'feed',
  'projects',
  'workdiary',
  'ichat',
];
