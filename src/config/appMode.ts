export const IS_CLIENT_APK = import.meta.env.VITE_CLIENT_ONLY === 'true';

export const CLIENT_APK_ALLOWED_TABS = new Set([
  'dashboard',
  'services',
  'audits',
  'proposals',
  'orders',
  'projects',
  'tasks',
  'workdiary',
  'files',
  'finance',
  'approvals',
  'ichat',
  'notifications',
  'settings',
]);
