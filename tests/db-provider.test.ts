import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  CANONICAL_TABLES,
  decryptSecret,
  detectImageMagicType,
  encryptSecret,
  getDbProvider,
  maskSecret,
  readActiveSqlConfigStatus,
  readMysqlConfig,
  resolveAllowedTable,
  sanitizeRowForClient,
} from '../server/mysqlDb.ts';
import { quotePgIdent, readPostgresConfig } from '../server/postgresDb.ts';

function withEnv(vars: Record<string, string | undefined>, fn: () => void): void {
  const backup: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(vars)) {
    backup[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    fn();
  } finally {
    for (const [k, v] of Object.entries(backup)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

test('getDbProvider normalizes postgres aliases, mysql, and firebase fallback', () => {
  withEnv({ DB_PROVIDER: 'postgres' }, () => assert.equal(getDbProvider(), 'postgres'));
  withEnv({ DB_PROVIDER: 'POSTGRESQL' }, () => assert.equal(getDbProvider(), 'postgres'));
  withEnv({ DB_PROVIDER: 'pg' }, () => assert.equal(getDbProvider(), 'postgres'));
  withEnv({ DB_PROVIDER: 'mysql' }, () => assert.equal(getDbProvider(), 'mysql'));
  withEnv({ DB_PROVIDER: 'firebase' }, () => assert.equal(getDbProvider(), 'firebase'));
  withEnv({ DB_PROVIDER: 'unknown_value' }, () => assert.equal(getDbProvider(), 'firebase'));
  withEnv({ DB_PROVIDER: undefined }, () => assert.equal(getDbProvider(), 'firebase'));
});

test('resolveAllowedTable accepts allowlisted tables + 404_logs alias and rejects unsafe names', () => {
  assert.equal(resolveAllowedTable('posts'), 'posts');
  assert.equal(resolveAllowedTable('404_logs'), 'not_found_logs');
  assert.equal(resolveAllowedTable('AI_VERSIONS'), 'ai_versions');
  assert.equal(resolveAllowedTable('posts; DROP TABLE users;--'), null);
  assert.equal(resolveAllowedTable('pg_shadow'), null);
  assert.equal(resolveAllowedTable('../.env'), null);
  assert.equal(CANONICAL_TABLES.length, 20);
});

test('readPostgresConfig parses individual PG_* env vars and reports missing fields', () => {
  withEnv(
    {
      DATABASE_URL: '',
      PG_HOST: 'localhost',
      PG_PORT: '5432',
      PG_USER: 'demo_user',
      PG_PASSWORD: 'demo_value',
      PG_DATABASE: 'demo_db',
      PG_SCHEMA: 'crm_data',
      PG_SSL: 'true',
      PG_SSL_REJECT_UNAUTHORIZED: 'true',
      PG_CONNECTION_LIMIT: '8',
    },
    () => {
      const cfg = readPostgresConfig();
      assert.equal(cfg.configured, true);
      assert.equal(cfg.source, 'pg_vars');
      assert.equal(cfg.host, 'localhost');
      assert.equal(cfg.port, 5432);
      assert.equal(cfg.database, 'demo_db');
      assert.equal(cfg.schema, 'crm_data');
      assert.equal(cfg.ssl, true);
      assert.equal(cfg.sslRejectUnauthorized, true);
      assert.equal(cfg.connectionLimit, 8);
    },
  );

  withEnv(
    {
      DATABASE_URL: '',
      PG_HOST: '',
      PG_USER: '',
      PG_PASSWORD: '',
      PG_DATABASE: '',
    },
    () => {
      const cfg = readPostgresConfig();
      assert.equal(cfg.configured, false);
      assert.deepEqual(cfg.missingFields, ['PG_HOST', 'PG_USER', 'PG_PASSWORD', 'PG_DATABASE']);
    },
  );
});

test('readPostgresConfig parses DATABASE_URL and sanitizes invalid schema names', () => {
  withEnv(
    {
      DATABASE_URL: 'postgresql://appuser:placeholder@db.example.com:5433/igdma_crm?sslmode=require',
      PG_SCHEMA: 'public; DROP TABLE posts;',
    },
    () => {
      const cfg = readPostgresConfig();
      assert.equal(cfg.configured, true);
      assert.equal(cfg.source, 'database_url');
      assert.equal(cfg.host, 'db.example.com');
      assert.equal(cfg.port, 5433);
      assert.equal(cfg.database, 'igdma_crm');
      assert.equal(cfg.ssl, true);
      assert.equal(cfg.schema, 'public');
    },
  );
});

test('readMysqlConfig and readActiveSqlConfigStatus preserve MySQL and dispatch PostgreSQL correctly', () => {
  withEnv(
    {
      DB_PROVIDER: 'mysql',
      MYSQL_HOST: 'localhost',
      MYSQL_USER: 'my_user',
      MYSQL_PASSWORD: 'my_value',
      MYSQL_DATABASE: 'my_db',
    },
    () => {
      assert.equal(readMysqlConfig().configured, true);
      const status = readActiveSqlConfigStatus();
      assert.equal(status.provider, 'mysql');
      assert.equal(status.engine, 'mysql');
      assert.equal(status.configured, true);
    },
  );

  withEnv(
    {
      DB_PROVIDER: 'postgres',
      DATABASE_URL: '',
      PG_HOST: 'localhost',
      PG_USER: 'pg_user',
      PG_PASSWORD: 'pg_value',
      PG_DATABASE: 'pg_db',
    },
    () => {
      const status = readActiveSqlConfigStatus();
      assert.equal(status.provider, 'postgres');
      assert.equal(status.engine, 'postgres');
      assert.equal(status.configured, true);
    },
  );
});

test('quotePgIdent allows safe SQL identifiers and blocks injection characters', () => {
  assert.equal(quotePgIdent('posts'), '"posts"');
  assert.equal(quotePgIdent('ai_agent_runs'), '"ai_agent_runs"');
  assert.throws(() => quotePgIdent('posts"; DROP TABLE settings;--'));
  assert.throws(() => quotePgIdent('123bad'));
});

test('PostgreSQL schema SQL defines all 20 tables cleanly with JSONB, TIMESTAMPTZ, and no MySQL syntax', () => {
  const schemaPath = path.resolve(process.cwd(), 'docs', 'cpanel-postgres-schema.sql');
  const sql = fs.readFileSync(schemaPath, 'utf8');

  assert.ok(!sql.includes('`'), 'PostgreSQL schema must not contain MySQL backticks');
  assert.ok(!/ENGINE\s*=\s*InnoDB/i.test(sql), 'Must not contain InnoDB engine clause');
  assert.ok(!/ON\s+DUPLICATE\s+KEY/i.test(sql), 'Must not contain MySQL upsert syntax');
  assert.ok(!/DROP\s+TABLE/i.test(sql), 'Schema must not drop tables');
  assert.ok(!/TRUNCATE\s+TABLE/i.test(sql), 'Schema must not truncate tables');
  assert.ok(sql.includes('JSONB NOT NULL'), 'Must use JSONB columns');
  assert.ok(sql.includes('TIMESTAMPTZ NOT NULL'), 'Must use TIMESTAMPTZ columns');
  assert.ok(sql.includes('igdma_set_updated_at'), 'Must define updated_at trigger function');

  for (const table of CANONICAL_TABLES) {
    assert.ok(
      sql.includes(`CREATE TABLE IF NOT EXISTS "${table}"`),
      `Missing table definition for ${table}`,
    );
  }
});

test('AES-256-GCM encryption round-trip and secret redaction protect stored keys', () => {
  withEnv({ SETTINGS_ENCRYPTION_KEY: 'test-key-material-for-unit-tests-only-32bytes' }, () => {
    const sample = 'unit-test-token-value-1234';
    const enc = encryptSecret(sample);
    assert.ok(enc.startsWith('enc:v1:'));
    assert.notEqual(enc, sample);
    assert.equal(decryptSecret(enc), sample);

    const masked = maskSecret(sample);
    assert.equal(masked.configured, true);
    assert.equal(masked.hint, '••••1234');

    const redacted = sanitizeRowForClient('settings', {
      id: 'ai_agent_config',
      settingKey: 'ai_agent_config',
      isSecret: true,
      value: enc,
      data: { geminiApiKey: sample, provider: 'gemini' },
    });
    assert.equal(redacted.value, '');
    assert.equal((redacted.data as Record<string, unknown>).geminiApiKey, '••••');
    assert.equal((redacted.data as Record<string, unknown>).provider, 'gemini');
  });
});

test('detectImageMagicType validates real PNG signature and rejects arbitrary text', () => {
  const pngHeader = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
  ]);
  assert.deepEqual(detectImageMagicType(pngHeader), { ext: 'png', mime: 'image/png' });
  assert.equal(detectImageMagicType(Buffer.from('not an image file')), null);
});
