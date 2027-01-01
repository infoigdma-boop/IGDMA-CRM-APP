import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getDbProvider, readPostgresConfig } from '../../server/mysqlDb.ts';

test('selects and validates PostgreSQL configuration', (t) => {
  const envKeys = [
    'DB_PROVIDER',
    'POSTGRES_HOST',
    'POSTGRES_PORT',
    'POSTGRES_USER',
    'POSTGRES_PASSWORD',
    'POSTGRES_DATABASE',
    'POSTGRES_SSL',
    'POSTGRES_CONNECTION_LIMIT',
  ] as const;
  const previous = new Map(envKeys.map((key) => [key, process.env[key]]));
  t.after(() => {
    for (const key of envKeys) {
      const value = previous.get(key);
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  process.env.DB_PROVIDER = ' PostgreS ';
  for (const key of envKeys.slice(1)) delete process.env[key];
  assert.equal(getDbProvider(), 'postgres');
  assert.deepEqual(readPostgresConfig().missingFields, [
    'POSTGRES_HOST',
    'POSTGRES_USER',
    'POSTGRES_PASSWORD',
    'POSTGRES_DATABASE',
  ]);

  process.env.POSTGRES_HOST = 'db.example.test';
  process.env.POSTGRES_PORT = '5544';
  process.env.POSTGRES_USER = 'app_user';
  process.env.POSTGRES_PASSWORD = 'example';
  process.env.POSTGRES_DATABASE = 'app_db';
  process.env.POSTGRES_SSL = 'true';
  process.env.POSTGRES_CONNECTION_LIMIT = '8';
  assert.deepEqual(readPostgresConfig(), {
    host: 'db.example.test',
    port: 5544,
    user: 'app_user',
    password: 'example',
    database: 'app_db',
    ssl: true,
    connectionLimit: 8,
    configured: true,
    missingFields: [],
  });
});
