import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import mysql from 'mysql2/promise';
import type { Pool, RowDataPacket } from 'mysql2/promise';
import { Pool as PostgresPool } from 'pg';

export type DbProviderMode = 'mysql' | 'postgres' | 'firebase';

export const CANONICAL_TABLES = [
  'posts',
  'services',
  'case_studies',
  'pages',
  'popups',
  'leads',
  'subscribers',
  'media',
  'settings',
  'seo_config',
  'integrations',
  'page_control',
  'redirects',
  'link_rules',
  'not_found_logs',
  'analytics_events',
  'activity_logs',
  'admins',
  'ai_agent_runs',
  'ai_versions',
] as const;

export type CanonicalTableName = (typeof CANONICAL_TABLES)[number];

const TABLE_ALIASES: Record<string, CanonicalTableName> = {
  '404_logs': 'not_found_logs',
};

export const PUBLIC_READ_TABLES: ReadonlySet<CanonicalTableName> = new Set([
  'posts',
  'services',
  'case_studies',
  'pages',
  'popups',
  'media',
  'settings',
  'seo_config',
  'page_control',
  'redirects',
  'link_rules',
]);

export const SECRET_SETTING_KEY_PATTERN =
  /(api[_-]?key|secret|token|password|credential|private[_-]?key|smtp[_-]?pass)/i;

const SECRET_DATA_FIELDS = new Set([
  'apiKey',
  'api_key',
  'secret',
  'secretKey',
  'secret_key',
  'password',
  'pass',
  'token',
  'accessToken',
  'access_token',
  'privateKey',
  'private_key',
  'webhookSecret',
  'geminiApiKey',
  'openrouterApiKey',
  'groqApiKey',
  'hfToken',
  'githubModelsToken',
]);

const MAX_UPLOAD_BYTES = 8 * 1024 * 1024; // 8 MB strict limit

export function getDbProvider(): DbProviderMode {
  const raw = (process.env.DB_PROVIDER || 'firebase').trim().toLowerCase();
  return raw === 'mysql' || raw === 'postgres' ? raw : 'firebase';
}

export function resolveAllowedTable(raw: string): CanonicalTableName | null {
  const key = String(raw || '').trim().toLowerCase();
  if (TABLE_ALIASES[key]) return TABLE_ALIASES[key];
  if ((CANONICAL_TABLES as readonly string[]).includes(key)) {
    return key as CanonicalTableName;
  }
  return null;
}

export interface MysqlConfig {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
  ssl: boolean;
  connectionLimit: number;
  configured: boolean;
  missingFields: string[];
}

export interface PostgresConfig {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
  ssl: boolean;
  connectionLimit: number;
  configured: boolean;
  missingFields: string[];
}

export function readPostgresConfig(): PostgresConfig {
  const host = (process.env.POSTGRES_HOST || '').trim();
  const portRaw = Number(process.env.POSTGRES_PORT || 5432);
  const port = Number.isFinite(portRaw) && portRaw >= 1 && portRaw <= 65535 ? portRaw : 5432;
  const user = (process.env.POSTGRES_USER || '').trim();
  const password = process.env.POSTGRES_PASSWORD || '';
  const database = (process.env.POSTGRES_DATABASE || '').trim();
  const sslRaw = (process.env.POSTGRES_SSL || '').trim().toLowerCase();
  const ssl = sslRaw === 'true' || sslRaw === '1';
  const limitRaw = Number(process.env.POSTGRES_CONNECTION_LIMIT || 5);
  const connectionLimit =
    Number.isFinite(limitRaw) && limitRaw >= 1 && limitRaw <= 25 ? Math.round(limitRaw) : 5;

  const missingFields: string[] = [];
  if (!host) missingFields.push('POSTGRES_HOST');
  if (!user) missingFields.push('POSTGRES_USER');
  if (!password) missingFields.push('POSTGRES_PASSWORD');
  if (!database) missingFields.push('POSTGRES_DATABASE');

  return {
    host,
    port,
    user,
    password,
    database,
    ssl,
    connectionLimit,
    configured: missingFields.length === 0,
    missingFields,
  };
}

export function readMysqlConfig(): MysqlConfig {
  const host = (process.env.MYSQL_HOST || '').trim();
  const portRaw = Number(process.env.MYSQL_PORT || 3306);
  const port = Number.isFinite(portRaw) && portRaw >= 1 && portRaw <= 65535 ? portRaw : 3306;
  const user = (process.env.MYSQL_USER || '').trim();
  const password = process.env.MYSQL_PASSWORD || '';
  const database = (process.env.MYSQL_DATABASE || '').trim();
  const sslRaw = (process.env.MYSQL_SSL || '').trim().toLowerCase();
  const ssl = sslRaw === 'true' || sslRaw === '1';
  const limitRaw = Number(process.env.MYSQL_CONNECTION_LIMIT || 5);
  const connectionLimit =
    Number.isFinite(limitRaw) && limitRaw >= 1 && limitRaw <= 25 ? Math.round(limitRaw) : 5;

  const missingFields: string[] = [];
  if (!host) missingFields.push('MYSQL_HOST');
  if (!user) missingFields.push('MYSQL_USER');
  if (!password) missingFields.push('MYSQL_PASSWORD');
  if (!database) missingFields.push('MYSQL_DATABASE');

  return {
    host,
    port,
    user,
    password,
    database,
    ssl,
    connectionLimit,
    configured: missingFields.length === 0,
    missingFields,
  };
}

let cachedPool: Pool | null = null;
let cachedPoolFingerprint = '';
let cachedPostgresPool: PostgresPool | null = null;
let cachedPostgresPoolFingerprint = '';

export function isDatabaseConfigured(): boolean {
  if (getDbProvider() === 'postgres') return readPostgresConfig().configured;
  return getDbProvider() === 'mysql' && readMysqlConfig().configured;
}

export function getMysqlPool(): Pool {
  const cfg = readMysqlConfig();
  if (!cfg.configured) {
    throw new Error(
      `MySQL is not fully configured. Missing server env vars: ${cfg.missingFields.join(', ')}.`,
    );
  }
  const fp = `${cfg.host}:${cfg.port}/${cfg.database}:${cfg.user}:${cfg.ssl ? 'ssl' : 'plain'}`;
  if (cachedPool && cachedPoolFingerprint === fp) {
    return cachedPool;
  }
  if (cachedPool) {
    void cachedPool.end().catch(() => {});
  }
  cachedPool = mysql.createPool({
    host: cfg.host,
    port: cfg.port,
    user: cfg.user,
    password: cfg.password,
    database: cfg.database,
    waitForConnections: true,
    connectionLimit: cfg.connectionLimit,
    queueLimit: 20,
    connectTimeout: 8000,
    ssl: cfg.ssl ? { rejectUnauthorized: true } : undefined,
    charset: 'utf8mb4',
    dateStrings: true,
  });
  cachedPoolFingerprint = fp;
  return cachedPool;
}

export function getPostgresPool(): PostgresPool {
  const cfg = readPostgresConfig();
  if (!cfg.configured) {
    throw new Error(
      `PostgreSQL is not fully configured. Missing server env vars: ${cfg.missingFields.join(', ')}.`,
    );
  }
  const fingerprint = crypto
    .createHash('sha256')
    .update([cfg.host, cfg.port, cfg.database, cfg.user, cfg.password, cfg.ssl].join(':'))
    .digest('hex');
  if (cachedPostgresPool && cachedPostgresPoolFingerprint === fingerprint) {
    return cachedPostgresPool;
  }
  if (cachedPostgresPool) {
    void cachedPostgresPool.end().catch(() => {});
  }
  cachedPostgresPool = new PostgresPool({
    host: cfg.host,
    port: cfg.port,
    user: cfg.user,
    password: cfg.password,
    database: cfg.database,
    ssl: cfg.ssl ? { rejectUnauthorized: true } : undefined,
    max: cfg.connectionLimit,
    connectionTimeoutMillis: 8000,
    idleTimeoutMillis: 30000,
  });
  cachedPostgresPoolFingerprint = fingerprint;
  return cachedPostgresPool;
}

async function queryRows(
  mysqlSql: string,
  postgresSql: string,
  params: (string | number | null)[] = [],
): Promise<Record<string, unknown>[]> {
  if (getDbProvider() === 'postgres') {
    let placeholder = 0;
    const sql = postgresSql.replace(/\?/g, () => `$${++placeholder}`);
    const result = await getPostgresPool().query(sql, params);
    return result.rows as Record<string, unknown>[];
  }
  if (getDbProvider() === 'mysql') {
    const [rows] = await getMysqlPool().query<RowDataPacket[]>(mysqlSql, params);
    return rows as Record<string, unknown>[];
  }
  throw new Error('A SQL database provider must be selected for this operation.');
}

async function executeQuery(mysqlSql: string, postgresSql: string, params: unknown[] = []): Promise<void> {
  if (getDbProvider() === 'postgres') {
    let placeholder = 0;
    const sql = postgresSql.replace(/\?/g, () => `$${++placeholder}`);
    await getPostgresPool().query(sql, params);
    return;
  }
  if (getDbProvider() === 'mysql') {
    await getMysqlPool().query(mysqlSql, params);
    return;
  }
  throw new Error('A SQL database provider must be selected for this operation.');
}

function quoteTable(table: CanonicalTableName): string {
  return getDbProvider() === 'postgres' ? `"${table}"` : `\`${table}\``;
}

// --- Encryption for API keys stored in MySQL settings table ---
let ephemeralFallbackKey: Buffer | null = null;

function getEncryptionKey(): Buffer {
  const raw = (process.env.SETTINGS_ENCRYPTION_KEY || '').trim();
  if (raw) {
    return crypto.createHash('sha256').update(raw).digest();
  }
  if (!ephemeralFallbackKey) {
    ephemeralFallbackKey = crypto.randomBytes(32);
  }
  return ephemeralFallbackKey;
}

export function isEncryptionKeyPersistent(): boolean {
  return Boolean((process.env.SETTINGS_ENCRYPTION_KEY || '').trim());
}

export function encryptSecret(plaintext: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptSecret(stored: string): string {
  if (!stored) return '';
  if (!stored.startsWith('enc:v1:')) return stored;
  const parts = stored.split(':');
  if (parts.length !== 5) return '';
  try {
    const iv = Buffer.from(parts[2], 'hex');
    const tag = Buffer.from(parts[3], 'hex');
    const data = Buffer.from(parts[4], 'hex');
    const decipher = crypto.createDecipheriv('aes-256-gcm', getEncryptionKey(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

export function maskSecret(value: string): { configured: boolean; hint: string } {
  const clean = (value || '').trim();
  if (!clean) return { configured: false, hint: '' };
  const suffix = clean.length >= 4 ? clean.slice(-4) : '••••';
  return { configured: true, hint: `••••${suffix}` };
}

export function sanitizeRowForClient<T extends Record<string, unknown>>(
  table: CanonicalTableName,
  row: T,
): T {
  const clone: Record<string, unknown> = { ...row };
  if (table === 'settings') {
    const keyName = String(clone.settingKey ?? clone.id ?? '');
    if (clone.isSecret || SECRET_SETTING_KEY_PATTERN.test(keyName)) {
      const rawVal = typeof clone.value === 'string' ? clone.value : '';
      clone.value = '';
      clone.configured = Boolean(rawVal);
      clone.maskedHint = rawVal.startsWith('enc:v1:') ? '••••encrypted' : maskSecret(rawVal).hint;
    }
  }
  if (clone.data && typeof clone.data === 'object' && !Array.isArray(clone.data)) {
    const cleanData: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(clone.data as Record<string, unknown>)) {
      if (SECRET_DATA_FIELDS.has(k) || SECRET_SETTING_KEY_PATTERN.test(k)) {
        cleanData[k] = v ? '••••' : '';
      } else {
        cleanData[k] = v;
      }
    }
    clone.data = cleanData;
  }
  return clone as T;
}

export function sanitizeId(raw: unknown): string {
  const clean = String(raw ?? '')
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .slice(0, 120);
  return clean || `rec_${crypto.randomBytes(8).toString('hex')}`;
}

export function makeRecordId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
}

function parseJsonColumn(raw: unknown): Record<string, unknown> {
  if (!raw) return {};
  if (typeof raw === 'object' && !Array.isArray(raw)) return raw as Record<string, unknown>;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : { value: parsed };
    } catch {
      return {};
    }
  }
  return {};
}

function normalizeDbRow(row: Record<string, unknown>): Record<string, unknown> {
  const data = parseJsonColumn(row.data);
  return {
    ...data,
    id: String(row.id ?? data.id ?? ''),
    slug: row.slug ?? data.slug ?? null,
    title: row.title ?? data.title ?? null,
    status: row.status ?? data.status ?? null,
    created_at: row.created_at ?? null,
    updated_at: row.updated_at ?? null,
    data,
  };
}

function extractIndexedMeta(input: Record<string, unknown>): {
  slug: string | null;
  title: string | null;
  status: string | null;
} {
  const slugRaw = input.slug ?? input.sourcePath ?? input.source_path ?? input.path ?? null;
  const titleRaw = input.title ?? input.name ?? input.label ?? input.email ?? input.settingKey ?? null;
  const statusRaw = input.status ?? (input.active === false ? 'inactive' : input.active === true ? 'active' : null);

  return {
    slug: slugRaw ? String(slugRaw).trim().slice(0, 190) : null,
    title: titleRaw ? String(titleRaw).trim().slice(0, 250) : null,
    status: statusRaw ? String(statusRaw).trim().slice(0, 40) : null,
  };
}

export interface MysqlReadinessResult {
  ok: boolean;
  provider: DbProviderMode;
  configured: boolean;
  connected: boolean;
  missingEnv: string[];
  hostMasked: string;
  database: string;
  serverVersion: string | null;
  presentTables: string[];
  missingTables: string[];
  totalTables: number;
  encryptionKeyPersistent: boolean;
  error?: string;
}

export async function checkMysqlReadiness(): Promise<MysqlReadinessResult> {
  const provider = getDbProvider();
  const cfg = provider === 'postgres' ? readPostgresConfig() : readMysqlConfig();
  const hostMasked = cfg.host
    ? cfg.host.length > 6
      ? `${cfg.host.slice(0, 3)}•••${cfg.host.slice(-4)}`
      : 'configured'
    : '';

  if (!cfg.configured) {
    return {
      ok: false,
      provider,
      configured: false,
      connected: false,
      missingEnv: cfg.missingFields,
      hostMasked,
      database: cfg.database,
      serverVersion: null,
      presentTables: [],
      missingTables: [...CANONICAL_TABLES],
      totalTables: CANONICAL_TABLES.length,
      encryptionKeyPersistent: isEncryptionKeyPersistent(),
      error: `Missing environment variables: ${cfg.missingFields.join(', ')}`,
    };
  }

  try {
    const verRows = await queryRows('SELECT VERSION() AS version', 'SELECT version() AS version');
    const serverVersion = String(verRows[0]?.version ?? 'unknown');
    const tableRows =
      provider === 'postgres'
        ? await queryRows(
            '',
            "SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema() AND table_type = 'BASE TABLE'",
          )
        : await queryRows('SHOW TABLES', '');
    const existingSet = new Set<string>(
      tableRows.map((r) => String(r.table_name ?? Object.values(r)[0] ?? '').toLowerCase()),
    );

    const presentTables = CANONICAL_TABLES.filter((t) => existingSet.has(t));
    const missingTables = CANONICAL_TABLES.filter((t) => !existingSet.has(t));

    return {
      ok: missingTables.length === 0,
      provider,
      configured: true,
      connected: true,
      missingEnv: [],
      hostMasked,
      database: cfg.database,
      serverVersion,
      presentTables: [...presentTables],
      missingTables: [...missingTables],
      totalTables: CANONICAL_TABLES.length,
      encryptionKeyPersistent: isEncryptionKeyPersistent(),
      error:
        missingTables.length > 0
          ? `Connected, but ${missingTables.length} table(s) are missing. Import the PostgreSQL or MySQL schema for the selected provider.`
          : undefined,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message.slice(0, 240) : 'Connection failed.';
    return {
      ok: false,
      provider,
      configured: true,
      connected: false,
      missingEnv: [],
      hostMasked,
      database: cfg.database,
      serverVersion: null,
      presentTables: [],
      missingTables: [...CANONICAL_TABLES],
      totalTables: CANONICAL_TABLES.length,
      encryptionKeyPersistent: isEncryptionKeyPersistent(),
      error: msg,
    };
  }
}

export interface ListRowsOptions {
  limit?: number;
  offset?: number;
  status?: string;
  search?: string;
  orderBy?: 'updated_at' | 'created_at' | 'title' | 'id';
  orderDir?: 'ASC' | 'DESC';
}

export async function listMysqlRows(
  table: CanonicalTableName,
  opts: ListRowsOptions = {},
): Promise<Record<string, unknown>[]> {
  const limit = Math.max(1, Math.min(200, Math.round(Number(opts.limit) || 50)));
  const offset = Math.max(0, Math.round(Number(opts.offset) || 0));

  const allowedOrder: Record<string, string> = {
    updated_at: 'updated_at',
    created_at: 'created_at',
    title: 'title',
    id: 'id',
  };
  const orderCol = allowedOrder[opts.orderBy || 'updated_at'] || 'updated_at';
  const orderDir = opts.orderDir === 'ASC' ? 'ASC' : 'DESC';

  const whereParts: string[] = [];
  const params: (string | number)[] = [];
  const quotedTable = quoteTable(table);
  const quoteColumn = (name: string) => (getDbProvider() === 'postgres' ? `"${name}"` : `\`${name}\``);

  if (opts.status && opts.status.trim()) {
    whereParts.push(`${quoteColumn('status')} = ?`);
    params.push(opts.status.trim().slice(0, 40));
  }
  if (opts.search && opts.search.trim()) {
    const q = `%${opts.search.trim().slice(0, 100)}%`;
    whereParts.push(
      `(${quoteColumn('title')} LIKE ? OR ${quoteColumn('slug')} LIKE ? OR ${quoteColumn('id')} LIKE ?)`,
    );
    params.push(q, q, q);
  }

  const whereSql = whereParts.length > 0 ? `WHERE ${whereParts.join(' AND ')}` : '';
  const sql = `SELECT * FROM ${quotedTable} ${whereSql} ORDER BY ${quoteColumn(orderCol)} ${orderDir} LIMIT ? OFFSET ?`;
  params.push(limit, offset);

  const rows = await queryRows(sql, sql, params);
  return rows.map((r) => normalizeDbRow(r as Record<string, unknown>));
}

export async function getMysqlRowById(
  table: CanonicalTableName,
  id: string,
): Promise<Record<string, unknown> | null> {
  const cleanId = sanitizeId(id);
  const rows = await queryRows(
    `SELECT * FROM ${quoteTable(table)} WHERE \`id\` = ? LIMIT 1`,
    `SELECT * FROM ${quoteTable(table)} WHERE "id" = ? LIMIT 1`,
    [cleanId],
  );
  if (!rows.length) return null;
  return normalizeDbRow(rows[0] as Record<string, unknown>);
}

export async function countMysqlRows(table: CanonicalTableName): Promise<number> {
  const rows = await queryRows(
    `SELECT COUNT(*) AS cnt FROM ${quoteTable(table)}`,
    `SELECT COUNT(*) AS cnt FROM ${quoteTable(table)}`,
  );
  return Number(rows[0]?.cnt ?? 0);
}

export async function createMysqlRow(
  table: CanonicalTableName,
  payload: Record<string, unknown>,
  explicitId?: string,
): Promise<Record<string, unknown>> {
  const id = explicitId ? sanitizeId(explicitId) : payload.id ? sanitizeId(payload.id) : makeRecordId(table.slice(0, 4));
  const cleanPayload: Record<string, unknown> = { ...payload, id };
  const meta = extractIndexedMeta(cleanPayload);
  const jsonStr = JSON.stringify(cleanPayload);

  await executeQuery(
    `INSERT INTO ${quoteTable(table)} (\`id\`, \`slug\`, \`title\`, \`status\`, \`data\`, \`created_at\`, \`updated_at\`)
     VALUES (?, ?, ?, ?, CAST(? AS JSON), NOW(), NOW())`,
    `INSERT INTO ${quoteTable(table)} ("id", "slug", "title", "status", "data", "created_at", "updated_at")
     VALUES (?, ?, ?, ?, ?::jsonb, NOW(), NOW())`,
    [id, meta.slug, meta.title, meta.status, jsonStr],
  );

  return (await getMysqlRowById(table, id)) || { ...cleanPayload, id };
}

export async function upsertMysqlRow(
  table: CanonicalTableName,
  id: string,
  payload: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const cleanId = sanitizeId(id);
  const cleanPayload: Record<string, unknown> = { ...payload, id: cleanId };
  const meta = extractIndexedMeta(cleanPayload);
  const jsonStr = JSON.stringify(cleanPayload);

  await executeQuery(
    `INSERT INTO ${quoteTable(table)} (\`id\`, \`slug\`, \`title\`, \`status\`, \`data\`, \`created_at\`, \`updated_at\`)
     VALUES (?, ?, ?, ?, CAST(? AS JSON), NOW(), NOW())
     ON DUPLICATE KEY UPDATE
       \`slug\` = VALUES(\`slug\`),
       \`title\` = VALUES(\`title\`),
       \`status\` = VALUES(\`status\`),
       \`data\` = VALUES(\`data\`),
       \`updated_at\` = NOW()`,
    `INSERT INTO ${quoteTable(table)} ("id", "slug", "title", "status", "data", "created_at", "updated_at")
     VALUES (?, ?, ?, ?, ?::jsonb, NOW(), NOW())
     ON CONFLICT ("id") DO UPDATE SET
       "slug" = EXCLUDED."slug",
       "title" = EXCLUDED."title",
       "status" = EXCLUDED."status",
       "data" = EXCLUDED."data",
       "updated_at" = NOW()`,
    [cleanId, meta.slug, meta.title, meta.status, jsonStr],
  );

  return (await getMysqlRowById(table, cleanId)) || cleanPayload;
}

export async function updateMysqlRow(
  table: CanonicalTableName,
  id: string,
  patch: Record<string, unknown>,
): Promise<{ before: Record<string, unknown>; after: Record<string, unknown> } | null> {
  const before = await getMysqlRowById(table, id);
  if (!before) return null;

  const existingData = parseJsonColumn(before.data);
  const mergedData: Record<string, unknown> = {
    ...existingData,
    ...patch,
    id: before.id,
  };
  const meta = extractIndexedMeta(mergedData);
  await executeQuery(
    `UPDATE ${quoteTable(table)}
       SET \`slug\` = ?, \`title\` = ?, \`status\` = ?, \`data\` = CAST(? AS JSON), \`updated_at\` = NOW()
     WHERE \`id\` = ?`,
    `UPDATE ${quoteTable(table)}
       SET "slug" = ?, "title" = ?, "status" = ?, "data" = ?::jsonb, "updated_at" = NOW()
     WHERE "id" = ?`,
    [meta.slug, meta.title, meta.status, JSON.stringify(mergedData), before.id],
  );

  const after = (await getMysqlRowById(table, String(before.id))) || mergedData;
  return { before, after };
}

export async function deleteMysqlRow(
  table: CanonicalTableName,
  id: string,
): Promise<Record<string, unknown> | null> {
  const before = await getMysqlRowById(table, id);
  if (!before) return null;
  await executeQuery(
    `DELETE FROM ${quoteTable(table)} WHERE \`id\` = ?`,
    `DELETE FROM ${quoteTable(table)} WHERE "id" = ?`,
    [before.id],
  );
  return before;
}

export async function logMysqlActivity(entry: {
  actorUid: string;
  actorEmail: string;
  action: string;
  tableName: string;
  recordId?: string;
  summary: string;
  source?: 'admin_dashboard' | 'admin_ai_agent' | 'system';
}): Promise<void> {
  if (getDbProvider() === 'firebase') return;
  try {
    await createMysqlRow('activity_logs', {
      actorUid: entry.actorUid,
      actorEmail: entry.actorEmail,
      action: entry.action.slice(0, 60),
      tableName: entry.tableName.slice(0, 60),
      recordId: entry.recordId ? String(entry.recordId).slice(0, 120) : null,
      title: entry.summary.slice(0, 240),
      summary: entry.summary.slice(0, 1000),
      source: entry.source || 'admin_dashboard',
      status: 'logged',
      loggedAt: new Date().toISOString(),
    });
  } catch {
    // Non-blocking audit log guard
  }
}

// --- AI Agent Config Stored Inside the Active SQL `settings` Table ---
export interface StoredAiConfig {
  provider: 'gemini' | 'openrouter' | 'groq' | 'huggingface' | 'github_models';
  modelId: string;
  geminiApiKey?: string;
  openrouterApiKey?: string;
  groqApiKey?: string;
  hfToken?: string;
  githubModelsToken?: string;
  updatedBy?: string;
  updatedAt?: string;
}

export interface SafeAiConfigView {
  provider: StoredAiConfig['provider'];
  modelId: string;
  storage: 'database' | 'env_fallback';
  encryptionKeyPersistent: boolean;
  keys: {
    gemini: { configured: boolean; hint: string; source: 'database' | 'env' | 'none' };
    openrouter: { configured: boolean; hint: string; source: 'database' | 'env' | 'none' };
    groq: { configured: boolean; hint: string; source: 'database' | 'env' | 'none' };
    huggingface: { configured: boolean; hint: string; source: 'database' | 'env' | 'none' };
    github_models: { configured: boolean; hint: string; source: 'database' | 'env' | 'none' };
  };
  updatedBy: string | null;
  updatedAt: string | null;
}

const AI_CONFIG_SETTING_ID = 'ai_agent_config';

export async function readResolvedAiConfig(): Promise<{
  config: StoredAiConfig;
  safeView: SafeAiConfigView;
}> {
  let stored: Record<string, unknown> = {};
  const isSqlDatabase = getDbProvider() !== 'firebase' && isDatabaseConfigured();
  if (isSqlDatabase) {
    try {
      const row = await getMysqlRowById('settings', AI_CONFIG_SETTING_ID);
      if (row) stored = parseJsonColumn(row.data);
    } catch {
      // Fallback to env vars gracefully
    }
  }

  const pickKey = (
    storedField: string,
    envName: string,
  ): { value: string; source: 'database' | 'env' | 'none' } => {
    const enc = typeof stored[storedField] === 'string' ? (stored[storedField] as string) : '';
    const dec = enc ? decryptSecret(enc) : '';
    if (dec) return { value: dec, source: 'database' };
    const envVal = (process.env[envName] || '').trim();
    if (envVal && envVal !== 'MY_GEMINI_API_KEY') return { value: envVal, source: 'env' };
    return { value: '', source: 'none' };
  };

  const gemini = pickKey('geminiApiKeyEnc', 'GEMINI_API_KEY');
  const openrouter = pickKey('openrouterApiKeyEnc', 'OPENROUTER_API_KEY');
  const groq = pickKey('groqApiKeyEnc', 'GROQ_API_KEY');
  const hf = pickKey('hfTokenEnc', 'HF_TOKEN');
  const gh = pickKey('githubModelsTokenEnc', 'GITHUB_MODELS_TOKEN');

  const validProviders = new Set<StoredAiConfig['provider']>([
    'gemini',
    'openrouter',
    'groq',
    'huggingface',
    'github_models',
  ]);
  const providerRaw = String(stored.provider || 'gemini') as StoredAiConfig['provider'];
  const provider = validProviders.has(providerRaw) ? providerRaw : 'gemini';
  const modelId =
    typeof stored.modelId === 'string' && stored.modelId.trim()
      ? stored.modelId.trim().slice(0, 120)
      : provider === 'gemini'
        ? 'gemini-4-hydrogen'
        : provider === 'groq'
          ? 'llama-3.3-70b-versatile'
          : provider === 'github_models'
            ? 'gpt-4o-mini'
            : 'meta-llama/llama-3.3-70b-instruct:free';

  return {
    config: {
      provider,
      modelId,
      geminiApiKey: gemini.value,
      openrouterApiKey: openrouter.value,
      groqApiKey: groq.value,
      hfToken: hf.value,
      githubModelsToken: gh.value,
      updatedBy: typeof stored.updatedBy === 'string' ? stored.updatedBy : undefined,
      updatedAt: typeof stored.updatedAt === 'string' ? stored.updatedAt : undefined,
    },
    safeView: {
      provider,
      modelId,
      storage: isSqlDatabase ? 'database' : 'env_fallback',
      encryptionKeyPersistent: isEncryptionKeyPersistent(),
      keys: {
        gemini: { ...maskSecret(gemini.value), source: gemini.source },
        openrouter: { ...maskSecret(openrouter.value), source: openrouter.source },
        groq: { ...maskSecret(groq.value), source: groq.source },
        huggingface: { ...maskSecret(hf.value), source: hf.source },
        github_models: { ...maskSecret(gh.value), source: gh.source },
      },
      updatedBy: typeof stored.updatedBy === 'string' ? stored.updatedBy : null,
      updatedAt: typeof stored.updatedAt === 'string' ? stored.updatedAt : null,
    },
  };
}

export async function saveAiConfigToMysql(
  input: {
    provider?: string;
    modelId?: string;
    geminiApiKey?: string;
    openrouterApiKey?: string;
    groqApiKey?: string;
    hfToken?: string;
    githubModelsToken?: string;
    clearKeys?: string[];
  },
  actorEmail: string,
): Promise<SafeAiConfigView> {
  const existingRow = await getMysqlRowById('settings', AI_CONFIG_SETTING_ID);
  const existing = existingRow ? parseJsonColumn(existingRow.data) : {};

  const validProviders = new Set(['gemini', 'openrouter', 'groq', 'huggingface', 'github_models']);
  const nextProvider =
    input.provider && validProviders.has(input.provider)
      ? input.provider
      : String(existing.provider || 'gemini');
  const nextModelId =
    typeof input.modelId === 'string' && input.modelId.trim()
      ? input.modelId.trim().slice(0, 120)
      : String(existing.modelId || 'gemini-4-hydrogen');

  const clearSet = new Set(Array.isArray(input.clearKeys) ? input.clearKeys : []);
  const nextRecord: Record<string, unknown> = {
    ...existing,
    settingKey: AI_CONFIG_SETTING_ID,
    title: 'Admin AI Agent Configuration',
    status: 'active',
    isSecret: true,
    provider: nextProvider,
    modelId: nextModelId,
    updatedBy: actorEmail,
    updatedAt: new Date().toISOString(),
  };

  const applySecret = (inputVal: string | undefined, encField: string, clearName: string) => {
    if (clearSet.has(clearName)) {
      delete nextRecord[encField];
    } else if (typeof inputVal === 'string' && inputVal.trim().length >= 8) {
      nextRecord[encField] = encryptSecret(inputVal.trim().slice(0, 500));
    }
  };

  applySecret(input.geminiApiKey, 'geminiApiKeyEnc', 'gemini');
  applySecret(input.openrouterApiKey, 'openrouterApiKeyEnc', 'openrouter');
  applySecret(input.groqApiKey, 'groqApiKeyEnc', 'groq');
  applySecret(input.hfToken, 'hfTokenEnc', 'huggingface');
  applySecret(input.githubModelsToken, 'githubModelsTokenEnc', 'github_models');

  await upsertMysqlRow('settings', AI_CONFIG_SETTING_ID, nextRecord);
  const { safeView } = await readResolvedAiConfig();
  return safeView;
}

// --- Public Site Data Loader (non-sensitive only) ---
export async function getPublicSiteDataFromMysql(): Promise<Record<string, unknown>> {
  const fetchSafe = async (table: CanonicalTableName, statusFilter?: string, limit = 50) => {
    try {
      const rows = await listMysqlRows(table, {
        status: statusFilter,
        limit,
        orderBy: 'updated_at',
        orderDir: 'DESC',
      });
      return rows.map((r) => sanitizeRowForClient(table, r));
    } catch {
      return [];
    }
  };

  const [posts, services, caseStudies, pages, popups, media, seoConfig, pageControl, redirects, linkRules, rawSettings] =
    await Promise.all([
      fetchSafe('posts', 'published', 60),
      fetchSafe('services', 'active', 60),
      fetchSafe('case_studies', 'published', 40),
      fetchSafe('pages', 'published', 40),
      fetchSafe('popups', 'active', 15),
      fetchSafe('media', undefined, 80),
      fetchSafe('seo_config', undefined, 20),
      fetchSafe('page_control', undefined, 40),
      fetchSafe('redirects', 'active', 100),
      fetchSafe('link_rules', 'active', 50),
      fetchSafe('settings', undefined, 50),
    ]);

  // Never expose secret settings publicly
  const publicSettings = rawSettings.filter((s) => {
    const key = String(s.settingKey ?? s.id ?? '');
    return !s.isSecret && !SECRET_SETTING_KEY_PATTERN.test(key);
  });

  return {
    provider: getDbProvider(),
    posts,
    services,
    case_studies: caseStudies,
    pages,
    popups,
    media,
    seo_config: seoConfig,
    page_control: pageControl,
    redirects,
    link_rules: linkRules,
    settings: publicSettings,
  };
}

// --- Safe Uploads Directory & Image Magic Bytes Validation ---
export function getUploadsDir(): string {
  const custom = (process.env.UPLOADS_DIR || '').trim();
  const base = custom ? path.resolve(custom) : path.resolve(process.cwd(), 'uploads');
  if (!fs.existsSync(base)) {
    fs.mkdirSync(base, { recursive: true });
  }
  return base;
}

export function detectImageMagicType(buf: Buffer): { ext: string; mime: string } | null {
  if (buf.length < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { ext: 'png', mime: 'image/png' };
  }
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: 'jpg', mime: 'image/jpeg' };
  }
  // GIF: GIF87a / GIF89a
  const gifSig = buf.subarray(0, 6).toString('ascii');
  if (gifSig === 'GIF87a' || gifSig === 'GIF89a') {
    return { ext: 'gif', mime: 'image/gif' };
  }
  // WebP: RIFF....WEBP
  const riff = buf.subarray(0, 4).toString('ascii');
  const webp = buf.subarray(8, 12).toString('ascii');
  if (riff === 'RIFF' && webp === 'WEBP') {
    return { ext: 'webp', mime: 'image/webp' };
  }
  return null;
}

export function saveValidatedImageUpload(params: {
  base64Data: string;
  originalName?: string;
}): { filename: string; url: string; mime: string; sizeBytes: number } {
  const cleanB64 = params.base64Data.replace(/^data:[^;]+;base64,/i, '').trim();
  if (!cleanB64) {
    throw new Error('Empty image payload.');
  }
  const buf = Buffer.from(cleanB64, 'base64');
  if (buf.length === 0) {
    throw new Error('Decoded image is empty.');
  }
  if (buf.length > MAX_UPLOAD_BYTES) {
    throw new Error('Image exceeds the 8 MB upload limit.');
  }
  const detected = detectImageMagicType(buf);
  if (!detected) {
    throw new Error('Only valid PNG, JPEG, GIF, or WebP images are accepted.');
  }

  const uploadsDir = getUploadsDir();
  const baseSlug = String(params.originalName || 'media')
    .replace(/\.[^.]+$/, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36) || 'media';
  const filename = `${baseSlug}-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}.${detected.ext}`;
  const resolved = path.resolve(uploadsDir, filename);
  if (!resolved.startsWith(uploadsDir + path.sep)) {
    throw new Error('Invalid upload target path.');
  }

  fs.writeFileSync(resolved, buf);
  return {
    filename,
    url: `/uploads/${filename}`,
    mime: detected.mime,
    sizeBytes: buf.length,
  };
}

export function resolveSafeUploadFile(rawFilename: string): string | null {
  const cleanName = path.basename(String(rawFilename || ''));
  if (!cleanName || !/^[a-zA-Z0-9._-]+$/.test(cleanName)) return null;
  if (!/\.(png|jpg|jpeg|gif|webp)$/i.test(cleanName)) return null;
  const uploadsDir = getUploadsDir();
  const resolved = path.resolve(uploadsDir, cleanName);
  if (!resolved.startsWith(uploadsDir + path.sep)) return null;
  if (!fs.existsSync(resolved)) return null;
  return resolved;
}

// --- Live Compact Context Snapshot for Admin AI Agent (zero secrets!) ---
export async function buildMysqlAgentContext(): Promise<{
  tableCounts: Record<string, number>;
  recentSamples: Record<string, Array<{ id: string; title: unknown; status: unknown; slug: unknown }>>;
}> {
  const tableCounts: Record<string, number> = {};
  const recentSamples: Record<
    string,
    Array<{ id: string; title: unknown; status: unknown; slug: unknown }>
  > = {};

  await Promise.all(
    CANONICAL_TABLES.map(async (t) => {
      try {
        tableCounts[t] = await countMysqlRows(t);
        if (t !== 'ai_versions' && t !== 'analytics_events') {
          const rows = await listMysqlRows(t, { limit: 6 });
          recentSamples[t] = rows.map((r) => ({
            id: String(r.id),
            title: sanitizeRowForClient(t, r).title ?? null,
            status: r.status ?? null,
            slug: r.slug ?? null,
          }));
        }
      } catch {
        tableCounts[t] = -1;
      }
    }),
  );

  return { tableCounts, recentSamples };
}
