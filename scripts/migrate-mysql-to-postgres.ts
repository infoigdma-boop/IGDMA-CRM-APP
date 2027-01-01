/**
 * Safe, non-destructive MySQL -> PostgreSQL data copy utility.
 *
 * Defaults to DRY-RUN mode (read-only — writes zero rows).
 * To copy missing rows into PostgreSQL, run:
 *   npm run migrate:mysql-to-pg -- --execute
 *
 * Guarantees:
 *   • Never deletes, truncates, or modifies source MySQL tables.
 *   • Never overwrites existing PostgreSQL rows (uses ON CONFLICT ("id") DO NOTHING).
 *   • Reads credentials solely from environment / .env (never hardcoded).
 */
import 'dotenv/config';
import {
  CANONICAL_TABLES,
  getMysqlPool,
  readMysqlConfig,
  type CanonicalTableName,
} from '../server/mysqlDb.ts';
import {
  closePostgresPool,
  getPostgresPool,
  quotePgIdent,
  readPostgresConfig,
} from '../server/postgresDb.ts';
import type { RowDataPacket } from 'mysql2/promise';

const EXECUTE = process.argv.includes('--execute');

function parseJsonObject(raw: unknown): Record<string, unknown> {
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

async function copyTable(
  table: CanonicalTableName,
  pgSchema: string,
): Promise<{ table: string; sourceCount: number; targetBefore: number; inserted: number; skipped: number; targetAfter: number }> {
  const mysqlPool = getMysqlPool();
  const pgPool = getPostgresPool();
  const qualifiedPg = `${quotePgIdent(pgSchema)}.${quotePgIdent(table)}`;

  const [countRows] = await mysqlPool.query<RowDataPacket[]>(`SELECT COUNT(*) AS cnt FROM \`${table}\``);
  const sourceCount = Number(countRows[0]?.cnt ?? 0);

  const beforeRes = await pgPool.query<{ cnt: string }>(`SELECT COUNT(*)::text AS cnt FROM ${qualifiedPg}`);
  const targetBefore = Number(beforeRes.rows[0]?.cnt ?? 0);

  if (!EXECUTE || sourceCount === 0) {
    return {
      table,
      sourceCount,
      targetBefore,
      inserted: 0,
      skipped: sourceCount,
      targetAfter: targetBefore,
    };
  }

  let inserted = 0;
  let skipped = 0;
  const pageSize = 200;

  for (let offset = 0; offset < sourceCount; offset += pageSize) {
    const [rows] = await mysqlPool.query<RowDataPacket[]>(
      `SELECT \`id\`, \`slug\`, \`title\`, \`status\`, \`data\`, \`created_at\`, \`updated_at\`
         FROM \`${table}\`
         ORDER BY \`created_at\` ASC, \`id\` ASC
         LIMIT ? OFFSET ?`,
      [pageSize, offset],
    );

    for (const row of rows) {
      const id = String(row.id ?? '').trim();
      if (!id) {
        skipped += 1;
        continue;
      }
      const dataObj = parseJsonObject(row.data);
      const res = await pgPool.query(
        `INSERT INTO ${qualifiedPg} ("id", "slug", "title", "status", "data", "created_at", "updated_at")
         VALUES ($1, $2, $3, $4, $5::jsonb, COALESCE($6::timestamptz, NOW()), COALESCE($7::timestamptz, NOW()))
         ON CONFLICT ("id") DO NOTHING`,
        [
          id,
          row.slug ? String(row.slug) : null,
          row.title ? String(row.title) : null,
          row.status ? String(row.status) : null,
          JSON.stringify(dataObj),
          row.created_at ? String(row.created_at) : null,
          row.updated_at ? String(row.updated_at) : null,
        ],
      );
      if ((res.rowCount ?? 0) > 0) inserted += 1;
      else skipped += 1;
    }
  }

  const afterRes = await pgPool.query<{ cnt: string }>(`SELECT COUNT(*)::text AS cnt FROM ${qualifiedPg}`);
  const targetAfter = Number(afterRes.rows[0]?.cnt ?? 0);

  return { table, sourceCount, targetBefore, inserted, skipped, targetAfter };
}

async function main() {
  const mysqlCfg = readMysqlConfig();
  const pgCfg = readPostgresConfig();

  if (!mysqlCfg.configured) {
    console.error(`Missing MySQL source env vars: ${mysqlCfg.missingFields.join(', ')}`);
    process.exit(1);
  }
  if (!pgCfg.configured) {
    console.error(`Missing PostgreSQL target env vars: ${pgCfg.missingFields.join(', ')} (or set DATABASE_URL)`);
    process.exit(1);
  }

  console.log(
    EXECUTE
      ? `Running SAFE COPY (ON CONFLICT DO NOTHING) into PostgreSQL schema "${pgCfg.schema}"...`
      : `DRY RUN (read-only) — comparing MySQL source vs PostgreSQL target (schema "${pgCfg.schema}"). Pass --execute to copy missing rows.`,
  );

  const summary = [];
  for (const table of CANONICAL_TABLES) {
    const result = await copyTable(table, pgCfg.schema);
    summary.push(result);
  }

  console.table(summary);

  const mysqlPool = getMysqlPool();
  await mysqlPool.end().catch(() => {});
  await closePostgresPool();
}

main().catch(async (err) => {
  console.error('Migration failed:', err instanceof Error ? err.message : err);
  await closePostgresPool();
  process.exit(1);
});
