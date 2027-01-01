import { auth } from '../config/firebase';

export type DbProviderMode = 'postgres' | 'mysql' | 'firebase';

export interface MysqlReadinessStatus {
  ok: boolean;
  provider: DbProviderMode;
  engine?: 'postgres' | 'mysql';
  configured: boolean;
  connected: boolean;
  missingEnv: string[];
  hostMasked: string;
  database: string;
  schema?: string;
  serverVersion: string | null;
  presentTables: string[];
  missingTables: string[];
  totalTables: number;
  encryptionKeyPersistent: boolean;
  error?: string;
}

export interface SafeAiKeyInfo {
  configured: boolean;
  hint: string;
  source: 'postgres' | 'mysql' | 'env' | 'none';
}

export interface SafeAiConfigView {
  provider: 'gemini' | 'openrouter' | 'groq' | 'huggingface' | 'github_models';
  modelId: string;
  storage: 'postgres' | 'mysql' | 'env_fallback';
  encryptionKeyPersistent: boolean;
  keys: {
    gemini: SafeAiKeyInfo;
    openrouter: SafeAiKeyInfo;
    groq: SafeAiKeyInfo;
    huggingface: SafeAiKeyInfo;
    github_models: SafeAiKeyInfo;
  };
  updatedBy: string | null;
  updatedAt: string | null;
}

export interface DataStatusResponse {
  ok: boolean;
  activeProvider: DbProviderMode;
  activeEngine?: 'postgres' | 'mysql';
  authProvider: 'firebase';
  allowedTables: string[];
  database?: MysqlReadinessStatus;
  mysql: MysqlReadinessStatus;
  aiConfig: SafeAiConfigView;
  safetyBoundaries: {
    shellAccess: boolean;
    envFileAccess: boolean;
    serverSourceEdits: boolean;
    credentialsExposedToBrowser: boolean;
    parameterizedSqlOnly: boolean;
    uploadsMagicBytesCheck: boolean;
    uploadsMaxBytes: number;
  };
}

export interface AgentPlannedAction {
  id: string;
  operation: 'create' | 'update' | 'delete' | 'upsert_setting' | 'update_media_seo';
  table: string;
  recordId?: string;
  summary: string;
  payload: Record<string, unknown>;
}

export interface AgentPlanResponse {
  ok: boolean;
  provider: DbProviderMode;
  aiProvider: string;
  modelId: string;
  reply: string;
  actions: AgentPlannedAction[];
  requiresApproval: boolean;
  error?: string;
}

export interface AgentRunResultItem {
  actionId: string;
  operation: string;
  table: string;
  recordId: string;
  versionId: string;
  status: 'applied' | 'skipped' | 'error';
  message: string;
}

export interface AgentRunRecord {
  id: string;
  title?: string;
  prompt?: string;
  status?: string;
  actorEmail?: string;
  actionCount?: number;
  appliedCount?: number;
  rolledBack?: boolean;
  rolledBackBy?: string;
  rolledBackAt?: string;
  executedAt?: string;
  created_at?: string;
  results?: AgentRunResultItem[];
}

export interface AgentVersionRecord {
  id: string;
  runId?: string;
  slug?: string;
  title?: string;
  tableName?: string;
  recordId?: string;
  operation?: string;
  beforeSnapshot?: Record<string, unknown> | null;
  afterSnapshot?: Record<string, unknown> | null;
  actorEmail?: string;
  capturedAt?: string;
  created_at?: string;
}

const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');

function apiUrl(path: string): string {
  return `${API_BASE}${path}`;
}

async function getAuthHeaders(extra: Record<string, string> = {}): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) throw new Error('Admin sign-in is required.');
  const token = await user.getIdToken();
  return {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    ...extra,
  };
}

export async function fetchPublicSiteData(): Promise<Record<string, unknown>> {
  const res = await fetch(apiUrl('/api/public/site-data'));
  const json = await res.json();
  if (!res.ok || !json.ok) {
    throw new Error(json.error || 'Could not load public site data.');
  }
  return json;
}

export async function fetchDataStatus(): Promise<DataStatusResponse> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/admin/data/status', { headers });
  const json = await res.json();
  if (!res.ok || !json.ok) {
    throw new Error(json.error || 'Could not check database provider status.');
  }
  return json as DataStatusResponse;
}

export async function testMysqlConnection(
  provider?: 'postgres' | 'mysql',
): Promise<MysqlReadinessStatus> {
  const headers = await getAuthHeaders();
  const qs = provider ? `?provider=${encodeURIComponent(provider)}` : '';
  const res = await fetch(apiUrl(`/api/admin/data/test-connection${qs}`), { method: 'POST', headers });
  const json = await res.json();
  return json as MysqlReadinessStatus;
}

export async function fetchMysqlSchemaSql(provider?: 'postgres' | 'mysql'): Promise<string> {
  const headers = await getAuthHeaders();
  const qs = provider ? `?provider=${encodeURIComponent(provider)}` : '';
  const res = await fetch(apiUrl(`/api/admin/data/schema-sql${qs}`), { headers });
  const json = await res.json();
  if (!res.ok || !json.ok) {
    throw new Error(json.error || 'Could not load schema SQL.');
  }
  return String(json.sql || '');
}

export async function listMysqlTableRecords(
  table: string,
  params?: { limit?: number; status?: string; search?: string },
): Promise<Record<string, unknown>[]> {
  const headers = await getAuthHeaders();
  const qs = new URLSearchParams();
  if (params?.limit) qs.set('limit', String(params.limit));
  if (params?.status) qs.set('status', params.status);
  if (params?.search) qs.set('search', params.search);
  const res = await fetch(`/api/admin/data/${encodeURIComponent(table)}?${qs.toString()}`, { headers });
  const json = await res.json();
  if (!res.ok || !json.ok) {
    throw new Error(json.error || `Failed to load ${table}.`);
  }
  return Array.isArray(json.rows) ? json.rows : [];
}

export async function createMysqlTableRecord(
  table: string,
  payload: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/admin/data/${encodeURIComponent(table)}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const json = await res.json();
  if (!res.ok || !json.ok) throw new Error(json.error || `Failed to create ${table} record.`);
  return json.row;
}

export async function updateMysqlTableRecord(
  table: string,
  id: string,
  patch: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/admin/data/${encodeURIComponent(table)}/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify(patch),
  });
  const json = await res.json();
  if (!res.ok || !json.ok) throw new Error(json.error || `Failed to update ${table} record.`);
  return json.row;
}

export async function deleteMysqlTableRecord(table: string, id: string): Promise<string> {
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/admin/data/${encodeURIComponent(table)}/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers,
  });
  const json = await res.json();
  if (!res.ok || !json.ok) throw new Error(json.error || `Failed to delete ${table} record.`);
  return String(json.deletedId || id);
}

export async function fetchAdminAiConfig(): Promise<SafeAiConfigView> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/admin/settings/ai-config', { headers });
  const json = await res.json();
  if (!res.ok || !json.ok) throw new Error(json.error || 'Could not load AI configuration.');
  return json.config as SafeAiConfigView;
}

export async function saveAdminAiConfig(payload: {
  provider: SafeAiConfigView['provider'];
  modelId: string;
  geminiApiKey?: string;
  openrouterApiKey?: string;
  groqApiKey?: string;
  hfToken?: string;
  githubModelsToken?: string;
  clearKeys?: string[];
}): Promise<SafeAiConfigView> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/admin/settings/ai-config', {
    method: 'PUT',
    headers,
    body: JSON.stringify(payload),
  });
  const json = await res.json();
  if (!res.ok || !json.ok) throw new Error(json.error || 'Could not save AI configuration.');
  return json.config as SafeAiConfigView;
}

export async function uploadMediaWithSeo(payload: {
  base64Data: string;
  originalName: string;
  title: string;
  altText: string;
  caption: string;
}): Promise<{ url: string; filename: string; mime: string; sizeBytes: number; provider: DbProviderMode }> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/admin/media/upload', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const json = await res.json();
  if (!res.ok || !json.ok) throw new Error(json.error || 'Image upload failed.');
  return { ...json.file, provider: json.provider };
}

export async function requestAdminAgentPlan(params: {
  prompt: string;
  provider?: string;
  modelId?: string;
}): Promise<AgentPlanResponse> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/admin-agent/plan', {
    method: 'POST',
    headers,
    body: JSON.stringify(params),
  });
  const json = await res.json();
  if (!res.ok || !json.ok) throw new Error(json.error || 'Could not generate AI action plan.');
  return json as AgentPlanResponse;
}

export async function applyAdminAgentPlan(params: {
  prompt: string;
  summary: string;
  actions: AgentPlannedAction[];
}): Promise<{ ok: boolean; runId: string; results: AgentRunResultItem[] }> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/admin-agent/apply', {
    method: 'POST',
    headers,
    body: JSON.stringify(params),
  });
  const json = await res.json();
  if (!res.ok || !json.ok) throw new Error(json.error || 'Could not apply AI action plan.');
  return json;
}

export async function fetchAdminAgentRuns(): Promise<{
  runs: AgentRunRecord[];
  versions: AgentVersionRecord[];
}> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/admin-agent/runs', { headers });
  const json = await res.json();
  if (!res.ok || !json.ok) throw new Error(json.error || 'Could not load AI run history.');
  return {
    runs: Array.isArray(json.runs) ? json.runs : [],
    versions: Array.isArray(json.versions) ? json.versions : [],
  };
}

export async function rollbackAdminAgentRun(
  runId: string,
): Promise<{ ok: boolean; restoredCount: number }> {
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/admin-agent/rollback/${encodeURIComponent(runId)}`, {
    method: 'POST',
    headers,
  });
  const json = await res.json();
  if (!res.ok || !json.ok) throw new Error(json.error || 'Rollback failed.');
  return json;
}
