export interface SheetsSyncResult {
  ok: boolean;
  message: string;
  syncedAt: string;
  tabs?: string[];
  rowCount?: number;
}

export const SHEETS_MASTER_TABS = [
  'crm_meta',
  'crm_users',
  'crm_services',
  'crm_companies',
  'crm_contacts',
  'crm_leads',
  'crm_deals',
  'crm_proposals',
  'crm_clients',
  'crm_onboarding',
  'crm_projects',
  'crm_tasks',
  'crm_time_logs',
  'crm_invoices',
  'crm_payments',
  'crm_expenses',
  'crm_files',
  'crm_notifications',
  'crm_audit_log',
  'ichat_rooms',
  'kpi_summary',
];

function assertSafeWebhookUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl.trim());
  if (parsed.protocol !== 'https:') {
    throw new Error('Webhook URL must use HTTPS.');
  }
  return parsed;
}

export async function testSheetsConnection(webhookUrl: string, secretToken?: string): Promise<SheetsSyncResult> {
  const url = assertSafeWebhookUrl(webhookUrl);
  if (secretToken) url.searchParams.set('token', secretToken);
  url.searchParams.set('action', 'ping');

  const res = await fetch(url.toString(), { method: 'GET' });
  if (!res.ok) {
    throw new Error(`Endpoint returned HTTP ${res.status}`);
  }
  const text = await res.text();
  return {
    ok: true,
    message: text.slice(0, 140) || 'Connection verified',
    syncedAt: new Date().toISOString(),
    tabs: SHEETS_MASTER_TABS,
  };
}

export async function pushCollectionToSheets(params: {
  webhookUrl: string;
  secretToken?: string;
  tabName: string;
  rows: Record<string, unknown>[];
}): Promise<SheetsSyncResult> {
  const url = assertSafeWebhookUrl(params.webhookUrl);
  const res = await fetch(url.toString(), {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({
      action: 'sync_tab',
      token: params.secretToken || '',
      tabName: params.tabName,
      rows: params.rows,
      syncedAt: new Date().toISOString(),
    }),
  });
  if (!res.ok) {
    throw new Error(`Sync failed with HTTP ${res.status}`);
  }
  return {
    ok: true,
    message: `Mirrored ${params.rows.length} rows to "${params.tabName}".`,
    syncedAt: new Date().toISOString(),
    rowCount: params.rows.length,
  };
}
