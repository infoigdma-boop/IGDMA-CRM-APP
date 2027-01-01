/**
 * cPanel Deployment Preflight Check for crm.igdma.com
 *
 * Usage:
 *   npm run cpanel:preflight            # verifies build artifacts, clean URLs, and env readiness
 *   npm run cpanel:preflight -- --live  # also pings the configured PostgreSQL/MySQL server & checks 20/20 tables
 *
 * Never prints secret values or passwords.
 */
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import {
  checkMysqlReadiness,
  getDbProvider,
  isEncryptionKeyPersistent,
  readActiveSqlConfigStatus,
} from '../server/mysqlDb.ts';
import { closePostgresPool } from '../server/postgresDb.ts';

const CHECK_LIVE = process.argv.includes('--live');

let errors = 0;
let warnings = 0;

function pass(msg: string) {
  console.log(`  [PASS] ${msg}`);
}
function warn(msg: string) {
  warnings += 1;
  console.log(`  [WARN] ${msg}`);
}
function fail(msg: string) {
  errors += 1;
  console.log(`  [FAIL] ${msg}`);
}

async function main() {
  console.log('=== IGDMA cPanel Preflight Check (crm.igdma.com) ===');

  const requiredFiles = [
    'cpanel-entry.cjs',
    'package.json',
    'dist/index.html',
    'dist-server/server.mjs',
    'docs/cpanel-postgres-schema.sql',
    'docs/cpanel-mysql-schema.sql',
    'docs/cpanel.env.example',
    '.cpanel.yml',
  ];

  for (const rel of requiredFiles) {
    if (fs.existsSync(path.resolve(process.cwd(), rel))) {
      pass(`Found ${rel}`);
    } else {
      fail(`Missing ${rel} — run "npm run build:cpanel"`);
    }
  }

  // Ensure clean real URL asset paths inside dist/index.html
  const indexHtmlPath = path.resolve(process.cwd(), 'dist', 'index.html');
  if (fs.existsSync(indexHtmlPath)) {
    const html = fs.readFileSync(indexHtmlPath, 'utf8');
    if (/src="\.\/assets\/|href="\.\/assets\//.test(html)) {
      fail('dist/index.html uses relative ./assets/ — rebuild web bundle with "npm run build:cpanel" (not VITE_CLIENT_ONLY=true)');
    } else if (/src="\/assets\//.test(html)) {
      pass('dist/index.html uses root-relative /assets/ (safe for clean URLs like /leads/persons)');
    } else {
      warn('Could not detect /assets/ script tag in dist/index.html');
    }
  }

  // Ensure no .env accidentally ended up inside dist/
  if (fs.existsSync(path.resolve(process.cwd(), 'dist'))) {
    const distEntries = fs.readdirSync(path.resolve(process.cwd(), 'dist'));
    if (distEntries.some((f) => f.startsWith('.env'))) {
      fail('Found .env file inside dist/ — remove immediately!');
    } else {
      pass('No .env files inside dist/');
    }
  }

  // Ensure uploads/ directory exists (or can be created)
  const uploadsDir = path.resolve(process.cwd(), (process.env.UPLOADS_DIR || 'uploads').trim());
  if (fs.existsSync(uploadsDir)) {
    pass(`Uploads directory exists (${path.basename(uploadsDir)}/)`);
  } else {
    warn(`Uploads directory missing — will be auto-created on first upload`);
  }

  // Database provider check (never prints secrets)
  const provider = getDbProvider();
  const sqlStatus = readActiveSqlConfigStatus();
  console.log(`\n  Active DB_PROVIDER: ${provider}`);

  if (provider === 'firebase') {
    warn('DB_PROVIDER is "firebase" (fallback). Set DB_PROVIDER="postgres" and PG_* / DATABASE_URL in cPanel .env for live PostgreSQL.');
  } else if (sqlStatus.configured) {
    pass(`${provider} environment variables are present`);
  } else {
    fail(`${provider} missing required env vars: ${sqlStatus.missingFields.join(', ')}`);
  }

  // Encryption key check
  const encKey = (process.env.SETTINGS_ENCRYPTION_KEY || '').trim();
  if (!isEncryptionKeyPersistent()) {
    warn('SETTINGS_ENCRYPTION_KEY is not set — stored AI keys will not persist across restarts.');
  } else if (encKey.length < 32) {
    warn('SETTINGS_ENCRYPTION_KEY is shorter than 32 characters — use a 64-char random hex key.');
  } else {
    pass('SETTINGS_ENCRYPTION_KEY is set and persistent');
  }

  // Firebase Auth config check (required for Admin sign-in)
  const hasFbJson = fs.existsSync(path.resolve(process.cwd(), 'firebase-applet-config.json'));
  const hasFbEnv = Boolean(
    (process.env.VITE_FIREBASE_API_KEY || '').trim() &&
      (process.env.VITE_FIREBASE_PROJECT_ID || '').trim(),
  );
  if (hasFbJson || hasFbEnv) {
    pass(`Firebase Auth config present (${hasFbJson ? 'firebase-applet-config.json' : 'VITE_FIREBASE_*'})`);
  } else {
    fail('Missing Firebase Auth config (need firebase-applet-config.json or VITE_FIREBASE_* env vars)');
  }

  // Optional live DB connection & 20-table verification
  if (CHECK_LIVE && (provider === 'postgres' || provider === 'mysql')) {
    console.log(`\n  Running live ${provider} readiness check...`);
    const readiness = await checkMysqlReadiness();
    if (readiness.ok) {
      pass(`Live ${readiness.engine} connected (${readiness.database}, ${readiness.presentTables.length}/${readiness.totalTables} tables)`);
    } else if (readiness.connected) {
      fail(`Connected, but missing ${readiness.missingTables.length} table(s): ${readiness.missingTables.join(', ')}`);
    } else {
      fail(`Live ${readiness.engine} connection failed: ${readiness.error || 'unknown error'}`);
    }
    await closePostgresPool();
  }

  console.log(`\n=== Result: ${errors} error(s), ${warnings} warning(s) ===`);
  if (errors > 0) process.exit(1);
}

main().catch(async (err) => {
  console.error('Preflight error:', err instanceof Error ? err.message : err);
  await closePostgresPool();
  process.exit(1);
});
