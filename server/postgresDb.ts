import pg from 'pg';
import type { Pool, PoolConfig } from 'pg';

const { Pool: PgPool } = pg;

export interface PostgresConfig {
  connectionString: string;
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
  schema: string;
  ssl: boolean;
  sslRejectUnauthorized: boolean;
  connectionLimit: number;
  configured: boolean;
  missingFields: string[];
  source: 'database_url' | 'pg_vars' | 'missing';
}

export interface PgListRowsOptions {
  limit?: number;
  offset?: number;
  status?: string;
  search?: string;
  orderBy?: 'updated_at' | 'created_at' | 'title' | 'id';
  orderDir?: 'ASC' | 'DESC';
}

export interface PgReadinessResult {
  ok: boolean;
  provider: 'postgres' | 'mysql' | 'firebase';
  engine: 'postgres';
  configured: boolean;
  connected: boolean;
  missingEnv: string[];
  hostMasked: string;
  database: string;
  schema: string;
  serverVersion: string | null;
  presentTables: string[];
  missingTables: string[];
  totalTables: number;
  encryptionKeyPersistent: boolean;
  error?: string;
}

const SAFE_SCHEMA_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_]{0,62}$/;

function sanitizeSchemaName(raw: string | undefined): string {
  const clean = (raw || 'public').trim();
  return SAFE_SCHEMA_PATTERN.test(clean) ? clean : 'public';
}

function parseBoolEnv(raw: string | undefined, fallback: boolean): boolean {
  const val = (raw || '').trim().toLowerCase();
  if (!val) return fallback;
  if (val === 'true' || val === '1' || val === 'yes' || val === 'require') return true;
  if (val === 'false' || val === '0' || val === 'no' || val === 'disable') return false;
  return fallback;
}

export function readPostgresConfig(): PostgresConfig {
  const connectionString = (process.env.DATABASE_URL || '').trim();
  const schema = sanitizeSchemaName(process.env.PG_SCHEMA);
  const ssl = parseBoolEnv(process.env.PG_SSL, false);
  const sslRejectUnauthorized = parseBoolEnv(process.env.PG_SSL_REJECT_UNAUTHORIZED, true);
  const limitRaw = Number(process.env.PG_CONNECTION_LIMIT || 5);
  const connectionLimit =
    Number.isFinite(limitRaw) && limitRaw >= 1 && limitRaw <= 25 ? Math.round(limitRaw) : 5;

  // Individual PG_* env vars (standard for cPanel PostgreSQL®)
  const host = (process.env.PG_HOST || '').trim();
  const portRaw = Number(process.env.PG_PORT || 5432);
  const port = Number.isFinite(portRaw) && portRaw >= 1 && portRaw <= 65535 ? Math.round(portRaw) : 5432;
  const user = (process.env.PG_USER || '').trim();
  const password = process.env.PG_PASSWORD || '';
  const database = (process.env.PG_DATABASE || '').trim();

  if (connectionString && /^postgres(ql)?:\/\//i.test(connectionString)) {
    let parsedHost = '';
    let parsedPort = 5432;
    let parsedDb = '';
    let parsedUser = '';
    let urlHasSsl = ssl;
    try {
      const u = new URL(connectionString);
      parsedHost = u.hostname || '';
      parsedPort = Number(u.port) || 5432;
      parsedDb = decodeURIComponent(u.pathname.replace(/^\/+/, ''));
      parsedUser = decodeURIComponent(u.username || '');
      const sslMode = (u.searchParams.get('sslmode') || '').toLowerCase();
      if (sslMode === 'require' || sslMode === 'verify-ca' || sslMode === 'verify-full') {
        urlHasSsl = true;
      } else if (sslMode === 'disable') {
        urlHasSsl = false;
      }
    } catch {
      return {
        connectionString: '',
        host: '',
        port: 5432,
        user: '',
        password: '',
        database: '',
        schema,
        ssl,
        sslRejectUnauthorized,
        connectionLimit,
        configured: false,
        missingFields: ['DATABASE_URL (invalid format)'],
        source: 'missing',
      };
    }

    const missingFields: string[] = [];
    if (!parsedHost) missingFields.push('DATABASE_URL host');
    if (!parsedDb) missingFields.push('DATABASE_URL database');
    if (!parsedUser) missingFields.push('DATABASE_URL user');

    return {
      connectionString,
      host: parsedHost,
      port: parsedPort,
      user: parsedUser,
      password: '',
      database: parsedDb,
      schema,
      ssl: urlHasSsl,
      sslRejectUnauthorized,
      connectionLimit,
      configured: missingFields.length === 0,
      missingFields,
      source: 'database_url',
    };
  }

  const missingFields: string[] = [];
  if (!host) missingFields.push('PG_HOST');
  if (!user) missingFields.push('PG_USER');
  if (!password) missingFields.push('PG_PASSWORD');
  if (!database) missingFields.push('PG_DATABASE');

  return {
    connectionString: '',
    host,
    port,
    user,
    password,
    database,
    schema,
    ssl,
    sslRejectUnauthorized,
    connectionLimit,
    configured: missingFields.length === 0,
    missingFields,
    source: missingFields.length === 0 ? 'pg_vars' : 'missing',
  };
}

let cachedPgPool: Pool | null = null;
let cachedPgFingerprint = '';

function buildPoolConfig(cfg: PostgresConfig): PoolConfig {
  const sslConfig = cfg.ssl
    ? { rejectUnauthorized: cfg.sslRejectUnauthorized }
    : false;

  if (cfg.source === 'database_url' && cfg.connectionString) {
    return {
      connectionString: cfg.connectionString,
      max: cfg.connectionLimit,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 8_000,
      ssl: sslConfig,
    };
  }

  return {
    host: cfg.host,
    port: cfg.port,
    user: cfg.user,
    password: cfg.password,
    database: cfg.database,
    max: cfg.connectionLimit,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 8_000,
    ssl: sslConfig,
  };
}

export function getPostgresPool(): Pool {
  const cfg = readPostgresConfig();
  if (!cfg.configured) {
    throw new Error(
      `PostgreSQL is not fully configured. Missing server env vars: ${cfg.missingFields.join(', ')}.`,
    );
  }
  const fp = `${cfg.source}:${cfg.host}:${cfg.port}/${cfg.database}:${cfg.schema}:${cfg.user}:${cfg.ssl ? 'ssl' : 'plain'}:${cfg.sslRejectUnauthorized ? 'strict' : 'noverify'}`;
  if (cachedPgPool && cachedPgFingerprint === fp) {
    return cachedPgPool;
  }
  if (cachedPgPool) {
    void cachedPgPool.end().catch(() => {});
  }
  cachedPgPool = new PgPool(buildPoolConfig(cfg));
  cachedPgFingerprint = fp;
  return cachedPgPool;
}

export async function closePostgresPool(): Promise<void> {
  if (cachedPgPool) {
    const p = cachedPgPool;
    cachedPgPool = null;
    cachedPgFingerprint = '';
    await p.end().catch(() => {});
  }
}

export function quotePgIdent(ident: string): string {
  // Double-quote after strict alphanumeric/underscore check only
  if (!/^[a-zA-Z_][a-zA-Z0-9_]{0,62}$/.test(ident)) {
    throw new Error(`Invalid PostgreSQL identifier: ${ident}`);
  }
  return `"${ident}"`;
}

function tableRef(table: string, schema?: string): string {
  const s = sanitizeSchemaName(schema || readPostgresConfig().schema);
  return `${quotePgIdent(s)}.${quotePgIdent(table)}`;
}

function parseJsonValue(raw: unknown): Record<string, unknown> {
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

function toIsoIfDate(val: unknown): unknown {
  if (val instanceof Date) return val.toISOString();
  return val ?? null;
}

function normalizePgRow(row: Record<string, unknown>): Record<string, unknown> {
  const data = parseJsonValue(row.data);
  return {
    ...data,
    id: String(row.id ?? data.id ?? ''),
    slug: row.slug ?? data.slug ?? null,
    title: row.title ?? data.title ?? null,
    status: row.status ?? data.status ?? null,
    created_at: toIsoIfDate(row.created_at),
    updated_at: toIsoIfDate(row.updated_at),
    data,
  };
}

function maskHost(host: string): string {
  if (!host) return '';
  return host.length > 6 ? `${host.slice(0, 3)}•••${host.slice(-4)}` : 'configured';
}

export async function checkPostgresReadiness(params: {
  activeProvider: 'postgres' | 'mysql' | 'firebase';
  canonicalTables: readonly string[];
  encryptionKeyPersistent: boolean;
}): Promise<PgReadinessResult> {
  const cfg = readPostgresConfig();
  const hostMasked = maskHost(cfg.host);

  if (!cfg.configured) {
    return {
      ok: false,
      provider: params.activeProvider,
      engine: 'postgres',
      configured: false,
      connected: false,
      missingEnv: cfg.missingFields,
      hostMasked,
      database: cfg.database,
      schema: cfg.schema,
      serverVersion: null,
      presentTables: [],
      missingTables: [...params.canonicalTables],
      totalTables: params.canonicalTables.length,
      encryptionKeyPersistent: params.encryptionKeyPersistent,
      error: `Missing environment variables: ${cfg.missingFields.join(', ')} (or set DATABASE_URL).`,
    };
  }

  try {
    const pool = getPostgresPool();
    const verRes = await pool.query<{ version: string }>('SELECT version() AS version');
    const rawVer = String(verRes.rows[0]?.version ?? 'unknown');
    const shortVer = rawVer.match(/PostgreSQL\s+[\d.]+/i)?.[0] || rawVer.slice(0, 60);

    const tableRes = await pool.query<{ table_name: string }>(
      `SELECT table_name
         FROM information_schema.tables
        WHERE table_schema = $1
          AND table_type = 'BASE TABLE'`,
      [cfg.schema],
    );
    const existingSet = new Set<string>(
      tableRes.rows.map((r) => String(r.table_name ?? '').toLowerCase()),
    );

    const presentTables = params.canonicalTables.filter((t) => existingSet.has(t));
    const missingTables = params.canonicalTables.filter((t) => !existingSet.has(t));

    return {
      ok: missingTables.length === 0,
      provider: params.activeProvider,
      engine: 'postgres',
      configured: true,
      connected: true,
      missingEnv: [],
      hostMasked,
      database: cfg.database,
      schema: cfg.schema,
      serverVersion: shortVer,
      presentTables: [...presentTables],
      missingTables: [...missingTables],
      totalTables: params.canonicalTables.length,
      encryptionKeyPersistent: params.encryptionKeyPersistent,
      error:
        missingTables.length > 0
          ? `Connected to PostgreSQL, but ${missingTables.length} table(s) are missing in schema "${cfg.schema}". Import docs/cpanel-postgres-schema.sql via phpPgAdmin or psql.`
          : undefined,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message.slice(0, 240) : 'PostgreSQL connection failed.';
    return {
      ok: false,
      provider: params.activeProvider,
      engine: 'postgres',
      configured: true,
      connected: false,
      missingEnv: [],
      hostMasked,
      database: cfg.database,
      schema: cfg.schema,
      serverVersion: null,
      presentTables: [],
      missingTables: [...params.canonicalTables],
      totalTables: params.canonicalTables.length,
      encryptionKeyPersistent: params.encryptionKeyPersistent,
      error: msg,
    };
  }
}

export async function listPostgresRows(
  table: string,
  opts: PgListRowsOptions = {},
): Promise<Record<string, unknown>[]> {
  const pool = getPostgresPool();
  const limit = Math.max(1, Math.min(200, Math.round(Number(opts.limit) || 50)));
  const offset = Math.max(0, Math.round(Number(opts.offset) || 0));

  const allowedOrder: Record<string, string> = {
    updated_at: 'updated_at',
    created_at: 'created_at',
    title: 'title',
    id: 'id',
  };
  const orderCol = quotePgIdent(allowedOrder[opts.orderBy || 'updated_at'] || 'updated_at');
  const orderDir = opts.orderDir === 'ASC' ? 'ASC' : 'DESC';

  const whereParts: string[] = [];
  const params: (string | number)[] = [];

  if (opts.status && opts.status.trim()) {
    params.push(opts.status.trim().slice(0, 40));
    whereParts.push(`"status" = $${params.length}`);
  }
  if (opts.search && opts.search.trim()) {
    params.push(`%${opts.search.trim().slice(0, 100)}%`);
    const p = `$${params.length}`;
    whereParts.push(`("title" ILIKE ${p} OR "slug" ILIKE ${p} OR "id" ILIKE ${p})`);
  }

  params.push(limit);
  const limitPlaceholder = `$${params.length}`;
  params.push(offset);
  const offsetPlaceholder = `$${params.length}`;

  const whereSql = whereParts.length > 0 ? `WHERE ${whereParts.join(' AND ')}` : '';
  const sql = `SELECT * FROM ${tableRef(table)} ${whereSql} ORDER BY ${orderCol} ${orderDir} LIMIT ${limitPlaceholder} OFFSET ${offsetPlaceholder}`;

  const result = await pool.query<Record<string, unknown>>(sql, params);
  return result.rows.map((r) => normalizePgRow(r));
}

export async function getPostgresRowById(
  table: string,
  cleanId: string,
): Promise<Record<string, unknown> | null> {
  const pool = getPostgresPool();
  const result = await pool.query<Record<string, unknown>>(
    `SELECT * FROM ${tableRef(table)} WHERE "id" = $1 LIMIT 1`,
    [cleanId],
  );
  if (!result.rows.length) return null;
  return normalizePgRow(result.rows[0]);
}

export async function countPostgresRows(table: string): Promise<number> {
  const pool = getPostgresPool();
  const result = await pool.query<{ cnt: string }>(
    `SELECT COUNT(*)::text AS cnt FROM ${tableRef(table)}`,
  );
  return Number(result.rows[0]?.cnt ?? 0);
}

export async function createPostgresRow(
  table: string,
  id: string,
  meta: { slug: string | null; title: string | null; status: string | null },
  cleanPayload: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const pool = getPostgresPool();
  const result = await pool.query<Record<string, unknown>>(
    `INSERT INTO ${tableRef(table)} ("id", "slug", "title", "status", "data", "created_at", "updated_at")
     VALUES ($1, $2, $3, $4, $5::jsonb, NOW(), NOW())
     RETURNING *`,
    [id, meta.slug, meta.title, meta.status, JSON.stringify(cleanPayload)],
  );
  return result.rows[0] ? normalizePgRow(result.rows[0]) : { ...cleanPayload, id };
}

export async function upsertPostgresRow(
  table: string,
  cleanId: string,
  meta: { slug: string | null; title: string | null; status: string | null },
  cleanPayload: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const pool = getPostgresPool();
  const result = await pool.query<Record<string, unknown>>(
    `INSERT INTO ${tableRef(table)} ("id", "slug", "title", "status", "data", "created_at", "updated_at")
     VALUES ($1, $2, $3, $4, $5::jsonb, NOW(), NOW())
     ON CONFLICT ("id") DO UPDATE SET
       "slug" = EXCLUDED."slug",
       "title" = EXCLUDED."title",
       "status" = EXCLUDED."status",
       "data" = EXCLUDED."data",
       "updated_at" = NOW()
     RETURNING *`,
    [cleanId, meta.slug, meta.title, meta.status, JSON.stringify(cleanPayload)],
  );
  return result.rows[0] ? normalizePgRow(result.rows[0]) : cleanPayload;
}

export async function updatePostgresRow(
  table: string,
  before: Record<string, unknown>,
  meta: { slug: string | null; title: string | null; status: string | null },
  mergedData: Record<string, unknown>,
): Promise<{ before: Record<string, unknown>; after: Record<string, unknown> }> {
  const pool = getPostgresPool();
  const result = await pool.query<Record<string, unknown>>(
    `UPDATE ${tableRef(table)}
        SET "slug" = $1, "title" = $2, "status" = $3, "data" = $4::jsonb, "updated_at" = NOW()
      WHERE "id" = $5
      RETURNING *`,
    [meta.slug, meta.title, meta.status, JSON.stringify(mergedData), String(before.id)],
  );
  const after = result.rows[0] ? normalizePgRow(result.rows[0]) : mergedData;
  return { before, after };
}

export async function deletePostgresRow(
  table: string,
  cleanId: string,
): Promise<Record<string, unknown> | null> {
  const pool = getPostgresPool();
  const result = await pool.query<Record<string, unknown>>(
    `DELETE FROM ${tableRef(table)} WHERE "id" = $1 RETURNING *`,
    [cleanId],
  );
  if (!result.rows.length) return null;
  return normalizePgRow(result.rows[0]);
}
