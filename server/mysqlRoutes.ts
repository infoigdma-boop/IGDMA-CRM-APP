import express from 'express';
import fs from 'fs';
import path from 'path';
import { GoogleGenAI } from '@google/genai';
import type { Express, NextFunction, Request, Response } from 'express';
import {
  CANONICAL_TABLES,
  buildMysqlAgentContext,
  checkMysqlReadiness,
  createMysqlRow,
  deleteMysqlRow,
  getDbProvider,
  getMysqlRowById,
  getPublicSiteDataFromMysql,
  isSqlProviderActive,
  listMysqlRows,
  logMysqlActivity,
  makeRecordId,
  readActiveSqlConfigStatus,
  readResolvedAiConfig,
  resolveAllowedTable,
  resolveSafeUploadFile,
  sanitizeId,
  sanitizeRowForClient,
  saveAiConfigToMysql,
  saveValidatedImageUpload,
  updateMysqlRow,
  upsertMysqlRow,
  SECRET_SETTING_KEY_PATTERN,
  type CanonicalTableName,
} from './mysqlDb.ts';

interface CallerInfo {
  uid: string;
  email: string;
  role: string;
  isOwnerOrAdmin: boolean;
}

interface MountOptions {
  requireAdmin: (req: Request, res: Response, next: NextFunction) => Promise<void> | void;
}

interface ProposedAgentAction {
  id: string;
  operation: 'create' | 'update' | 'delete' | 'upsert_setting' | 'update_media_seo';
  table: CanonicalTableName;
  recordId?: string;
  summary: string;
  payload: Record<string, unknown>;
}

const VALID_OPERATIONS = new Set<ProposedAgentAction['operation']>([
  'create',
  'update',
  'delete',
  'upsert_setting',
  'update_media_seo',
]);

// --- Lightweight in-memory per-admin rate limiter ---
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

function checkRateLimit(key: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  const bucket = rateBuckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (bucket.count >= maxRequests) return false;
  bucket.count += 1;
  return true;
}

function enforceRateLimit(scope: string, maxRequests: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const caller = res.locals.caller as CallerInfo | undefined;
    const actor = caller?.uid || req.ip || 'anon';
    if (!checkRateLimit(`${scope}:${actor}`, maxRequests, windowMs)) {
      res.status(429).json({ ok: false, error: 'Too many requests. Please wait a moment and try again.' });
      return;
    }
    next();
  };
}

function ensureMysqlActive(res: Response): boolean {
  const status = readActiveSqlConfigStatus();
  if (status.provider === 'firebase') {
    res.status(409).json({
      ok: false,
      provider: 'firebase',
      error:
        'DB_PROVIDER is currently set to "firebase". Set DB_PROVIDER=postgres (recommended) with PG_* / DATABASE_URL, or DB_PROVIDER=mysql with MYSQL_*, in your server .env.',
    });
    return false;
  }
  if (!status.configured) {
    const label = status.provider === 'postgres' ? 'cPanel PostgreSQL' : 'cPanel MySQL';
    res.status(503).json({
      ok: false,
      provider: status.provider,
      error: `Missing ${label} configuration: ${status.missingFields.join(', ')}.`,
    });
    return false;
  }
  return true;
}

function sanitizeJsonObject(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const serialized = JSON.stringify(raw);
  if (serialized.length > 65000) return null;
  return raw as Record<string, unknown>;
}

function isProtectedSettingKey(value: unknown): boolean {
  const normalized = String(value ?? '').trim().toLowerCase();
  if (!normalized) return false;
  return normalized === 'ai_agent_config' || SECRET_SETTING_KEY_PATTERN.test(normalized);
}

function stripSecretWritesOnGenericCrud(
  table: CanonicalTableName,
  payload: Record<string, unknown>,
  explicitId?: string,
): Record<string, unknown> {
  if (table !== 'settings') return payload;
  if (
    isProtectedSettingKey(explicitId) ||
    isProtectedSettingKey(payload.id) ||
    isProtectedSettingKey(payload.settingKey) ||
    isProtectedSettingKey(payload.key)
  ) {
    throw new Error('Secret settings and AI API keys must be updated via /api/admin/settings/ai-config.');
  }
  return payload;
}

async function runConfiguredAiCompletion(params: {
  systemPrompt: string;
  userPrompt: string;
  overrideProvider?: string;
  overrideModelId?: string;
}): Promise<{ text: string; provider: string; modelId: string }> {
  const { config } = await readResolvedAiConfig();
  const provider = (params.overrideProvider || config.provider || 'gemini') as typeof config.provider;
  const modelId = (params.overrideModelId || config.modelId || 'gemini-4-hydrogen').trim();

  if (provider === 'gemini') {
    const apiKey = config.geminiApiKey || '';
    if (!apiKey) {
      throw new Error('No Gemini API key configured. Save one in Admin AI Config or set GEMINI_API_KEY in server Secrets.');
    }
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    const interaction = await ai.interactions.create({
      model: modelId.includes('gemini') ? modelId : 'gemini-4-hydrogen',
      input: `${params.systemPrompt}\n\n${params.userPrompt}`,
      store: false,
    });
    return {
      text: (interaction.output_text || '').trim(),
      provider: 'gemini',
      modelId: modelId.includes('gemini') ? modelId : 'gemini-4-hydrogen',
    };
  }

  const endpointMap: Record<string, { url: string; key: string; label: string }> = {
    openrouter: {
      url: 'https://openrouter.ai/api/v1/chat/completions',
      key: config.openrouterApiKey || '',
      label: 'OpenRouter',
    },
    groq: {
      url: 'https://api.groq.com/openai/v1/chat/completions',
      key: config.groqApiKey || '',
      label: 'Groq',
    },
    huggingface: {
      url: 'https://router.huggingface.co/v1/chat/completions',
      key: config.hfToken || '',
      label: 'Hugging Face',
    },
    github_models: {
      url: 'https://models.inference.ai.azure.com/chat/completions',
      key: config.githubModelsToken || '',
      label: 'GitHub Models',
    },
  };

  const target = endpointMap[provider];
  if (!target || !target.key) {
    throw new Error(`No API key configured for ${provider}. Save one in Admin AI Config or switch to Gemini.`);
  }

  const resp = await fetch(target.url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${target.key}`,
    },
    body: JSON.stringify({
      model: modelId,
      messages: [
        { role: 'system', content: params.systemPrompt },
        { role: 'user', content: params.userPrompt },
      ],
      temperature: 0.2,
    }),
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`${target.label} API error (${resp.status}): ${errText.slice(0, 180)}`);
  }

  const json = (await resp.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const text = String(json.choices?.[0]?.message?.content ?? '').trim();
  return { text, provider, modelId };
}

function parsePlannedActions(rawText: string): {
  reply: string;
  actions: ProposedAgentAction[];
} {
  const fenced =
    rawText.match(/```(?:agent_plan_json|json)\s*([\s\S]*?)```/i) ||
    rawText.match(/<agent_plan>\s*([\s\S]*?)<\/agent_plan>/i);

  let parsedObj: { summary?: unknown; reply?: unknown; actions?: unknown } | null = null;
  if (fenced) {
    try {
      parsedObj = JSON.parse(fenced[1].trim());
    } catch {
      parsedObj = null;
    }
  } else {
    const start = rawText.indexOf('{');
    const end = rawText.lastIndexOf('}');
    if (start !== -1 && end > start) {
      try {
        parsedObj = JSON.parse(rawText.slice(start, end + 1));
      } catch {
        parsedObj = null;
      }
    }
  }

  const rawActions = Array.isArray(parsedObj?.actions) ? parsedObj.actions : [];
  const actions: ProposedAgentAction[] = [];

  for (const rawItem of rawActions.slice(0, 20)) {
    const item = (rawItem ?? {}) as Record<string, unknown>;
    const op = String(item.operation || '').trim().toLowerCase() as ProposedAgentAction['operation'];
    const table = resolveAllowedTable(String(item.table || ''));
    if (!VALID_OPERATIONS.has(op) || !table) continue;

    // Never allow AI agent to touch secret keys directly
    if (table === 'settings') {
      const p = (item.payload as Record<string, unknown> | undefined) ?? {};
      if (
        isProtectedSettingKey(item.recordId) ||
        isProtectedSettingKey(p.settingKey) ||
        isProtectedSettingKey(p.id) ||
        isProtectedSettingKey(p.key)
      ) {
        continue;
      }
    }

    const payloadObj = sanitizeJsonObject(item.payload) ?? {};
    actions.push({
      id: makeRecordId('act'),
      operation: op,
      table,
      recordId: item.recordId ? sanitizeId(item.recordId) : undefined,
      summary: String(item.summary || `${op} ${table}`).trim().slice(0, 240),
      payload: payloadObj,
    });
  }

  const cleanReply =
    typeof parsedObj?.reply === 'string' && parsedObj.reply.trim()
      ? parsedObj.reply.trim()
      : typeof parsedObj?.summary === 'string' && parsedObj.summary.trim()
        ? parsedObj.summary.trim()
        : rawText.replace(/```(?:agent_plan_json|json)[\s\S]*?```/gi, '').trim() ||
          (actions.length > 0
            ? `Prepared ${actions.length} safe database change(s) for your review.`
            : 'No database changes were proposed.');

  return { reply: cleanReply, actions };
}

export function mountMysqlRoutes(app: Express, opts: MountOptions): void {
  const { requireAdmin } = opts;

  // 1. Public read-only site data endpoint (published CMS/SEO/redirects/settings only)
  app.get('/api/public/site-data', async (_req, res) => {
    const provider = getDbProvider();
    if (provider === 'firebase') {
      res.json({
        ok: true,
        provider: 'firebase',
        message: 'Public site data is served via Firebase fallback (DB_PROVIDER=firebase).',
      });
      return;
    }
    try {
      const data = await getPublicSiteDataFromMysql();
      res.json({ ok: true, ...data });
    } catch (err) {
      res.status(502).json({
        ok: false,
        provider,
        error: err instanceof Error ? err.message.slice(0, 200) : `Could not load public ${provider} site data.`,
      });
    }
  });

  // 2. Safe static image serving strictly confined to /uploads/
  app.get('/uploads/:filename', (req, res) => {
    const resolved = resolveSafeUploadFile(req.params.filename);
    if (!resolved) {
      res.status(404).send('Not found');
      return;
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'");
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.sendFile(resolved);
  });

  // 3. Database Provider Status & One-Click SQL Readiness Check
  app.get('/api/admin/data/status', requireAdmin, async (_req, res) => {
    const readiness = await checkMysqlReadiness();
    const { safeView } = await readResolvedAiConfig();
    res.json({
      ok: true,
      activeProvider: getDbProvider(),
      activeEngine: readiness.engine,
      authProvider: 'firebase',
      allowedTables: [...CANONICAL_TABLES],
      database: readiness,
      mysql: readiness,
      aiConfig: safeView,
      safetyBoundaries: {
        shellAccess: false,
        envFileAccess: false,
        serverSourceEdits: false,
        credentialsExposedToBrowser: false,
        parameterizedSqlOnly: true,
        uploadsMagicBytesCheck: true,
        uploadsMaxBytes: 8 * 1024 * 1024,
      },
    });
  });

  app.post(
    '/api/admin/data/test-connection',
    requireAdmin,
    enforceRateLimit('sql_test', 20, 60_000),
    async (req, res) => {
      const requested = String(req.query.provider || (req.body as Record<string, unknown> | undefined)?.provider || '')
        .trim()
        .toLowerCase();
      const preferred =
        requested === 'postgres' || requested === 'postgresql' || requested === 'pg'
          ? 'postgres'
          : requested === 'mysql'
            ? 'mysql'
            : undefined;
      const readiness = await checkMysqlReadiness(preferred);
      res.status(readiness.connected ? 200 : 503).json(readiness);
    },
  );

  // 4. Downloadable / Copyable SQL Schema Endpoint (Admin only — PostgreSQL or MySQL)
  app.get('/api/admin/data/schema-sql', requireAdmin, (req, res) => {
    const requested = String(req.query.provider || '').trim().toLowerCase();
    const active = getDbProvider();
    const target: 'postgres' | 'mysql' =
      requested === 'mysql'
        ? 'mysql'
        : requested === 'postgres' || requested === 'postgresql' || requested === 'pg'
          ? 'postgres'
          : active === 'mysql'
            ? 'mysql'
            : 'postgres';
    const filename = target === 'postgres' ? 'cpanel-postgres-schema.sql' : 'cpanel-mysql-schema.sql';
    const sqlPath = path.resolve(process.cwd(), 'docs', filename);
    if (!fs.existsSync(sqlPath)) {
      res.status(404).json({ ok: false, error: `Schema SQL file (${filename}) not found.` });
      return;
    }
    res.json({ ok: true, provider: target, filename, sql: fs.readFileSync(sqlPath, 'utf8') });
  });

  // 5. Encrypted Admin AI Agent Configuration (stored in MySQL `settings` table when DB_PROVIDER=mysql)
  app.get('/api/admin/settings/ai-config', requireAdmin, async (_req, res) => {
    const { safeView } = await readResolvedAiConfig();
    res.json({ ok: true, config: safeView });
  });

  app.put(
    '/api/admin/settings/ai-config',
    requireAdmin,
    enforceRateLimit('ai_config_save', 20, 60_000),
    async (req, res) => {
      if (!ensureMysqlActive(res)) return;
      const caller = res.locals.caller as CallerInfo;
      const body = sanitizeJsonObject(req.body);
      if (!body) {
        res.status(400).json({ ok: false, error: 'Invalid configuration payload.' });
        return;
      }
      try {
        const safeView = await saveAiConfigToMysql(
          {
            provider: typeof body.provider === 'string' ? body.provider : undefined,
            modelId: typeof body.modelId === 'string' ? body.modelId : undefined,
            geminiApiKey: typeof body.geminiApiKey === 'string' ? body.geminiApiKey : undefined,
            openrouterApiKey: typeof body.openrouterApiKey === 'string' ? body.openrouterApiKey : undefined,
            groqApiKey: typeof body.groqApiKey === 'string' ? body.groqApiKey : undefined,
            hfToken: typeof body.hfToken === 'string' ? body.hfToken : undefined,
            githubModelsToken: typeof body.githubModelsToken === 'string' ? body.githubModelsToken : undefined,
            clearKeys: Array.isArray(body.clearKeys)
              ? body.clearKeys.map((k) => String(k))
              : undefined,
          },
          caller.email,
        );
        await logMysqlActivity({
          actorUid: caller.uid,
          actorEmail: caller.email,
          action: 'update_ai_config',
          tableName: 'settings',
          recordId: 'ai_agent_config',
          summary: `Updated Admin AI Agent config (provider: ${safeView.provider}, model: ${safeView.modelId}). Secret keys never logged.`,
          source: 'admin_dashboard',
        });
        res.json({ ok: true, config: safeView });
      } catch (err) {
        res.status(500).json({
          ok: false,
          error: err instanceof Error ? err.message.slice(0, 200) : 'Could not save AI config.',
        });
      }
    },
  );

  // 6. Safe Media Upload with Magic Bytes Verification, 8 MB limit, and SEO Metadata
  app.post(
    '/api/admin/media/upload',
    express.json({ limit: '12mb' }),
    requireAdmin,
    enforceRateLimit('media_upload', 30, 60_000),
    async (req, res) => {
      const caller = res.locals.caller as CallerInfo;
      const body = (req.body ?? {}) as Record<string, unknown>;
      const base64Data = typeof body.base64Data === 'string' ? body.base64Data : '';
      if (!base64Data) {
        res.status(400).json({ ok: false, error: 'Missing image base64Data.' });
        return;
      }

      try {
        const saved = saveValidatedImageUpload({
          base64Data,
          originalName: typeof body.originalName === 'string' ? body.originalName : 'media',
        });

        const altText = String(body.altText ?? '').trim().slice(0, 280);
        const title = String(body.title ?? body.originalName ?? saved.filename).trim().slice(0, 200);
        const caption = String(body.caption ?? '').trim().slice(0, 500);

        let record: Record<string, unknown> | null = null;
        if (isSqlProviderActive() && readActiveSqlConfigStatus().configured) {
          record = await createMysqlRow('media', {
            filename: saved.filename,
            url: saved.url,
            mime: saved.mime,
            sizeBytes: saved.sizeBytes,
            title,
            altText,
            caption,
            uploadedBy: caller.email,
            status: 'active',
          });
          await logMysqlActivity({
            actorUid: caller.uid,
            actorEmail: caller.email,
            action: 'upload_media',
            tableName: 'media',
            recordId: String(record.id),
            summary: `Uploaded image ${saved.filename} (${Math.round(saved.sizeBytes / 1024)} KB) with SEO metadata.`,
            source: 'admin_dashboard',
          });
        }

        res.json({
          ok: true,
          provider: getDbProvider(),
          file: saved,
          record,
        });
      } catch (err) {
        res.status(400).json({
          ok: false,
          error: err instanceof Error ? err.message.slice(0, 200) : 'Image upload failed.',
        });
      }
    },
  );

  // 7. Authenticated Generic MySQL CRUD across all Allowlisted Tables
  app.get(
    '/api/admin/data/:table',
    requireAdmin,
    enforceRateLimit('mysql_read', 120, 60_000),
    async (req, res) => {
      if (!ensureMysqlActive(res)) return;
      const table = resolveAllowedTable(req.params.table);
      if (!table) {
        res.status(400).json({ ok: false, error: `Table "${req.params.table}" is not in the allowlist.` });
        return;
      }
      try {
        const rows = await listMysqlRows(table, {
          limit: Number(req.query.limit) || 50,
          offset: Number(req.query.offset) || 0,
          status: typeof req.query.status === 'string' ? req.query.status : undefined,
          search: typeof req.query.search === 'string' ? req.query.search : undefined,
          orderBy:
            req.query.orderBy === 'created_at' ||
            req.query.orderBy === 'title' ||
            req.query.orderBy === 'id'
              ? req.query.orderBy
              : 'updated_at',
          orderDir: req.query.orderDir === 'ASC' ? 'ASC' : 'DESC',
        });
        res.json({
          ok: true,
          provider: getDbProvider(),
          table,
          rows: rows.map((r) => sanitizeRowForClient(table, r)),
        });
      } catch (err) {
        res.status(502).json({
          ok: false,
          error: err instanceof Error ? err.message.slice(0, 200) : 'Database query failed.',
        });
      }
    },
  );

  app.get(
    '/api/admin/data/:table/:id',
    requireAdmin,
    enforceRateLimit('mysql_read', 120, 60_000),
    async (req, res) => {
      if (!ensureMysqlActive(res)) return;
      const table = resolveAllowedTable(req.params.table);
      if (!table) {
        res.status(400).json({ ok: false, error: 'Table not allowed.' });
        return;
      }
      try {
        const row = await getMysqlRowById(table, req.params.id);
        if (!row) {
          res.status(404).json({ ok: false, error: 'Record not found.' });
          return;
        }
        res.json({ ok: true, table, row: sanitizeRowForClient(table, row) });
      } catch (err) {
        res.status(502).json({
          ok: false,
          error: err instanceof Error ? err.message.slice(0, 200) : 'Could not fetch record.',
        });
      }
    },
  );

  app.post(
    '/api/admin/data/:table',
    requireAdmin,
    enforceRateLimit('mysql_write', 60, 60_000),
    async (req, res) => {
      if (!ensureMysqlActive(res)) return;
      const caller = res.locals.caller as CallerInfo;
      const table = resolveAllowedTable(req.params.table);
      if (!table) {
        res.status(400).json({ ok: false, error: 'Table not allowed.' });
        return;
      }
      const body = sanitizeJsonObject(req.body);
      if (!body) {
        res.status(400).json({ ok: false, error: 'Invalid JSON payload.' });
        return;
      }
      try {
        const safePayload = stripSecretWritesOnGenericCrud(table, body);
        const created = await createMysqlRow(table, {
          ...safePayload,
          createdBy: caller.email,
        });
        await logMysqlActivity({
          actorUid: caller.uid,
          actorEmail: caller.email,
          action: 'create',
          tableName: table,
          recordId: String(created.id),
          summary: `Created ${table} record ${String(created.title || created.id)}.`,
          source: 'admin_dashboard',
        });
        res.status(201).json({ ok: true, table, row: sanitizeRowForClient(table, created) });
      } catch (err) {
        res.status(400).json({
          ok: false,
          error: err instanceof Error ? err.message.slice(0, 200) : 'Could not create record.',
        });
      }
    },
  );

  app.patch(
    '/api/admin/data/:table/:id',
    requireAdmin,
    enforceRateLimit('mysql_write', 60, 60_000),
    async (req, res) => {
      if (!ensureMysqlActive(res)) return;
      const caller = res.locals.caller as CallerInfo;
      const table = resolveAllowedTable(req.params.table);
      if (!table) {
        res.status(400).json({ ok: false, error: 'Table not allowed.' });
        return;
      }
      const body = sanitizeJsonObject(req.body);
      if (!body) {
        res.status(400).json({ ok: false, error: 'Invalid JSON payload.' });
        return;
      }
      try {
        const safePayload = stripSecretWritesOnGenericCrud(table, body, req.params.id);
        const updated = await updateMysqlRow(table, req.params.id, {
          ...safePayload,
          updatedBy: caller.email,
        });
        if (!updated) {
          res.status(404).json({ ok: false, error: 'Record not found.' });
          return;
        }
        await logMysqlActivity({
          actorUid: caller.uid,
          actorEmail: caller.email,
          action: 'update',
          tableName: table,
          recordId: String(updated.after.id),
          summary: `Updated ${table} record ${String(updated.after.title || updated.after.id)}.`,
          source: 'admin_dashboard',
        });
        res.json({ ok: true, table, row: sanitizeRowForClient(table, updated.after) });
      } catch (err) {
        res.status(400).json({
          ok: false,
          error: err instanceof Error ? err.message.slice(0, 200) : 'Could not update record.',
        });
      }
    },
  );

  app.delete(
    '/api/admin/data/:table/:id',
    requireAdmin,
    enforceRateLimit('mysql_write', 40, 60_000),
    async (req, res) => {
      if (!ensureMysqlActive(res)) return;
      const caller = res.locals.caller as CallerInfo;
      const table = resolveAllowedTable(req.params.table);
      if (!table) {
        res.status(400).json({ ok: false, error: 'Table not allowed.' });
        return;
      }
      if (table === 'settings' && isProtectedSettingKey(req.params.id)) {
        res.status(403).json({ ok: false, error: 'Cannot delete protected settings via generic delete.' });
        return;
      }
      try {
        const removed = await deleteMysqlRow(table, req.params.id);
        if (!removed) {
          res.status(404).json({ ok: false, error: 'Record not found.' });
          return;
        }
        await logMysqlActivity({
          actorUid: caller.uid,
          actorEmail: caller.email,
          action: 'delete',
          tableName: table,
          recordId: String(removed.id),
          summary: `Deleted ${table} record ${String(removed.title || removed.id)}.`,
          source: 'admin_dashboard',
        });
        res.json({ ok: true, table, deletedId: String(removed.id) });
      } catch (err) {
        res.status(502).json({
          ok: false,
          error: err instanceof Error ? err.message.slice(0, 200) : 'Could not delete record.',
        });
      }
    },
  );

  // 8. Controlled Admin AI Agent: PLAN (read live context, preview ONLY — zero mutations)
  app.post(
    '/api/admin-agent/plan',
    requireAdmin,
    enforceRateLimit('admin_agent_plan', 25, 60_000),
    async (req, res) => {
      const body = (req.body ?? {}) as {
        prompt?: unknown;
        provider?: unknown;
        modelId?: unknown;
      };
      const prompt = String(body.prompt || '').trim().slice(0, 4000);
      if (!prompt) {
        res.status(400).json({ ok: false, error: 'Please enter a prompt or task for the Admin AI Agent.' });
        return;
      }

      const providerMode = getDbProvider();
      let contextBlock =
        'Active DB provider: firebase (safe fallback mode). No SQL writes will be applied until DB_PROVIDER=postgres (or mysql) is configured.';
      if (isSqlProviderActive() && readActiveSqlConfigStatus().configured) {
        try {
          const ctx = await buildMysqlAgentContext();
          contextBlock = JSON.stringify(ctx, null, 2);
        } catch (err) {
          contextBlock = `${providerMode} context temporarily unavailable: ${err instanceof Error ? err.message.slice(0, 120) : 'error'}`;
        }
      }

      const systemPrompt = [
        'You are the IGDMA Admin AI Agent operating under strict safety boundaries.',
        'You may ONLY propose structured database actions across these allowlisted tables:',
        CANONICAL_TABLES.join(', '),
        'You have ZERO access to shell commands, .env files, server source files, database credentials, API keys, or cPanel passwords. Refuse any request asking for those.',
        'NEVER propose changing ai_agent_config or secret API keys.',
        'Always output a concise plain-English reply followed by ONE fenced ```agent_plan_json block with this exact schema:',
        '{',
        '  "reply": "Short explanation of the proposed changes.",',
        '  "actions": [',
        '    {',
        '      "operation": "create" | "update" | "delete" | "upsert_setting" | "update_media_seo",',
        '      "table": "<allowlisted table name>",',
        '      "recordId": "<optional existing id for update/delete/upsert_setting>",',
        '      "summary": "Clear 1-line human-readable summary",',
        '      "payload": { "title": "...", "slug": "...", "status": "draft|published|active", ... }',
        '    }',
        '  ]',
        '}',
        'If the user only asks a question/audit and needs no changes, return "actions": [].',
      ].join('\n');

      const userPrompt = [
        `Active DB Provider: ${providerMode}`,
        'Live Database Context (non-secret counts & recent records):',
        contextBlock,
        '',
        `Admin Request: ${prompt}`,
      ].join('\n');

      try {
        const result = await runConfiguredAiCompletion({
          systemPrompt,
          userPrompt,
          overrideProvider: typeof body.provider === 'string' ? body.provider : undefined,
          overrideModelId: typeof body.modelId === 'string' ? body.modelId : undefined,
        });
        const parsed = parsePlannedActions(result.text);

        res.json({
          ok: true,
          provider: providerMode,
          aiProvider: result.provider,
          modelId: result.modelId,
          reply: parsed.reply,
          actions: parsed.actions,
          requiresApproval: true,
        });
      } catch (err) {
        res.status(502).json({
          ok: false,
          error: err instanceof Error ? err.message.slice(0, 240) : 'AI Agent planning failed.',
        });
      }
    },
  );

  // 9. Controlled Admin AI Agent: APPLY (explicit admin approval + before/after ai_versions + activity_logs)
  app.post(
    '/api/admin-agent/apply',
    requireAdmin,
    enforceRateLimit('admin_agent_apply', 20, 60_000),
    async (req, res) => {
      if (!ensureMysqlActive(res)) return;
      const caller = res.locals.caller as CallerInfo;
      const body = (req.body ?? {}) as {
        prompt?: unknown;
        summary?: unknown;
        actions?: unknown;
      };
      const rawActions = Array.isArray(body.actions) ? body.actions : [];
      if (rawActions.length === 0) {
        res.status(400).json({ ok: false, error: 'No approved actions to apply.' });
        return;
      }
      if (rawActions.length > 25) {
        res.status(400).json({ ok: false, error: 'Maximum 25 actions can be applied per approved run.' });
        return;
      }

      const runId = makeRecordId('run');
      const appliedResults: Array<{
        actionId: string;
        operation: string;
        table: CanonicalTableName;
        recordId: string;
        versionId: string;
        status: 'applied' | 'skipped' | 'error';
        message: string;
      }> = [];

      for (const raw of rawActions) {
        const item = (raw ?? {}) as Partial<ProposedAgentAction>;
        const table = resolveAllowedTable(String(item.table || ''));
        const operation = String(item.operation || '').trim().toLowerCase() as ProposedAgentAction['operation'];
        const actionId = item.id ? sanitizeId(item.id) : makeRecordId('act');

        if (!table || !VALID_OPERATIONS.has(operation)) {
          appliedResults.push({
            actionId,
            operation: operation || 'invalid',
            table: (table || 'posts') as CanonicalTableName,
            recordId: '',
            versionId: '',
            status: 'skipped',
            message: 'Skipped: table or operation is not allowed.',
          });
          continue;
        }

        const payload = sanitizeJsonObject(item.payload) ?? {};
        try {
          if (table === 'settings') {
            if (
              isProtectedSettingKey(item.recordId) ||
              isProtectedSettingKey(payload.settingKey) ||
              isProtectedSettingKey(payload.id) ||
              isProtectedSettingKey(payload.key)
            ) {
              throw new Error('Secret settings cannot be modified by AI Agent.');
            }
          }

          let beforeSnapshot: Record<string, unknown> | null = null;
          let afterSnapshot: Record<string, unknown> | null = null;
          let affectedId = '';

          if (operation === 'create') {
            const created = await createMysqlRow(table, {
              ...payload,
              aiRunId: runId,
              createdBy: caller.email,
            });
            affectedId = String(created.id);
            afterSnapshot = sanitizeRowForClient(table, created);
          } else if (operation === 'update' || operation === 'update_media_seo') {
            if (!item.recordId) throw new Error('recordId is required for update operations.');
            const safePatch =
              operation === 'update_media_seo'
                ? {
                    ...(payload.altText !== undefined ? { altText: String(payload.altText).slice(0, 280) } : {}),
                    ...(payload.title !== undefined ? { title: String(payload.title).slice(0, 200) } : {}),
                    ...(payload.caption !== undefined ? { caption: String(payload.caption).slice(0, 500) } : {}),
                    ...(payload.seoKeywords !== undefined ? { seoKeywords: String(payload.seoKeywords).slice(0, 300) } : {}),
                  }
                : payload;
            const resUpd = await updateMysqlRow(table, item.recordId, {
              ...safePatch,
              updatedBy: caller.email,
              lastAiRunId: runId,
            });
            if (!resUpd) throw new Error(`Record ${item.recordId} not found in ${table}.`);
            affectedId = String(resUpd.after.id);
            beforeSnapshot = sanitizeRowForClient(table, resUpd.before);
            afterSnapshot = sanitizeRowForClient(table, resUpd.after);
          } else if (operation === 'upsert_setting') {
            const sid = sanitizeId(item.recordId || payload.settingKey || payload.id);
            if (isProtectedSettingKey(sid)) {
              throw new Error('Secret settings cannot be modified by AI Agent.');
            }
            const beforeRaw = await getMysqlRowById(table, sid);
            beforeSnapshot = beforeRaw ? sanitizeRowForClient(table, beforeRaw) : null;
            const upserted = await upsertMysqlRow(table, sid, {
              ...payload,
              id: sid,
              settingKey: sid,
              updatedBy: caller.email,
              lastAiRunId: runId,
            });
            affectedId = sid;
            afterSnapshot = sanitizeRowForClient(table, upserted);
          } else if (operation === 'delete') {
            if (!item.recordId) throw new Error('recordId is required for delete operations.');
            const deleted = await deleteMysqlRow(table, item.recordId);
            if (!deleted) throw new Error(`Record ${item.recordId} not found in ${table}.`);
            affectedId = String(deleted.id);
            beforeSnapshot = sanitizeRowForClient(table, deleted);
          }

          const verDoc = await createMysqlRow('ai_versions', {
            runId,
            slug: runId,
            title: `${operation.toUpperCase()} ${table}/${affectedId}`,
            status: 'captured',
            tableName: table,
            recordId: affectedId,
            operation,
            beforeSnapshot,
            afterSnapshot,
            actorEmail: caller.email,
            capturedAt: new Date().toISOString(),
          });

          await logMysqlActivity({
            actorUid: caller.uid,
            actorEmail: caller.email,
            action: `ai_${operation}`,
            tableName: table,
            recordId: affectedId,
            summary: String(item.summary || `AI ${operation} on ${table}/${affectedId}`),
            source: 'admin_ai_agent',
          });

          appliedResults.push({
            actionId,
            operation,
            table,
            recordId: affectedId,
            versionId: String(verDoc.id),
            status: 'applied',
            message: `Applied ${operation} on ${table}/${affectedId}.`,
          });
        } catch (err) {
          appliedResults.push({
            actionId,
            operation,
            table,
            recordId: item.recordId || '',
            versionId: '',
            status: 'error',
            message: err instanceof Error ? err.message.slice(0, 180) : 'Action failed.',
          });
        }
      }

      const successCount = appliedResults.filter((r) => r.status === 'applied').length;
      const runRecord = await createMysqlRow(
        'ai_agent_runs',
        {
          id: runId,
          slug: runId,
          title: String(body.summary || body.prompt || `AI Run (${successCount} change(s))`).slice(0, 220),
          prompt: String(body.prompt || '').slice(0, 4000),
          status: successCount > 0 ? 'applied' : 'failed',
          actorUid: caller.uid,
          actorEmail: caller.email,
          actionCount: appliedResults.length,
          appliedCount: successCount,
          results: appliedResults,
          rolledBack: false,
          executedAt: new Date().toISOString(),
        },
        runId,
      );

      res.json({
        ok: true,
        runId,
        run: sanitizeRowForClient('ai_agent_runs', runRecord),
        results: appliedResults,
      });
    },
  );

  // 10. List AI Agent Runs & Snapshots
  app.get('/api/admin-agent/runs', requireAdmin, async (_req, res) => {
    if (!ensureMysqlActive(res)) return;
    try {
      const [runs, versions] = await Promise.all([
        listMysqlRows('ai_agent_runs', { limit: 30, orderBy: 'created_at', orderDir: 'DESC' }),
        listMysqlRows('ai_versions', { limit: 120, orderBy: 'created_at', orderDir: 'DESC' }),
      ]);
      res.json({
        ok: true,
        runs: runs.map((r) => sanitizeRowForClient('ai_agent_runs', r)),
        versions: versions.map((v) => sanitizeRowForClient('ai_versions', v)),
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message.slice(0, 200) : 'Could not load AI run history.',
      });
    }
  });

  // 11. 1-Click Rollback of an AI Agent Run using `ai_versions` before-snapshots
  app.post(
    '/api/admin-agent/rollback/:runId',
    requireAdmin,
    enforceRateLimit('admin_agent_rollback', 15, 60_000),
    async (req, res) => {
      if (!ensureMysqlActive(res)) return;
      const caller = res.locals.caller as CallerInfo;
      const runId = sanitizeId(req.params.runId);

      try {
        const runRow = await getMysqlRowById('ai_agent_runs', runId);
        if (!runRow) {
          res.status(404).json({ ok: false, error: 'AI run not found.' });
          return;
        }
        const allVersions = await listMysqlRows('ai_versions', { limit: 200, orderBy: 'created_at', orderDir: 'DESC' });
        const runVersions = allVersions.filter((v) => {
          const data = (v.data || v) as Record<string, unknown>;
          return String(data.runId || v.slug) === runId;
        });

        const restored: Array<{ table: string; recordId: string; status: string }> = [];

        for (const v of runVersions) {
          const vd = (v.data || v) as Record<string, unknown>;
          const table = resolveAllowedTable(String(vd.tableName || ''));
          const recordId = String(vd.recordId || '');
          const operation = String(vd.operation || '');
          const beforeSnap = vd.beforeSnapshot as Record<string, unknown> | null | undefined;
          if (!table || !recordId) continue;

          if (table === 'settings' && isProtectedSettingKey(recordId)) continue;

          if (operation === 'create' || (operation === 'upsert_setting' && !beforeSnap)) {
            await deleteMysqlRow(table, recordId);
            restored.push({ table, recordId, status: 'deleted_created_row' });
          } else if (beforeSnap && typeof beforeSnap === 'object') {
            const restoreData =
              beforeSnap.data && typeof beforeSnap.data === 'object'
                ? (beforeSnap.data as Record<string, unknown>)
                : beforeSnap;
            await upsertMysqlRow(table, recordId, restoreData);
            restored.push({ table, recordId, status: 'restored_previous_snapshot' });
          }
        }

        await updateMysqlRow('ai_agent_runs', runId, {
          status: 'rolled_back',
          rolledBack: true,
          rolledBackBy: caller.email,
          rolledBackAt: new Date().toISOString(),
          restoredCount: restored.length,
        });

        await logMysqlActivity({
          actorUid: caller.uid,
          actorEmail: caller.email,
          action: 'ai_rollback',
          tableName: 'ai_agent_runs',
          recordId: runId,
          summary: `Rolled back AI run ${runId} (${restored.length} record(s) restored).`,
          source: 'admin_ai_agent',
        });

        res.json({ ok: true, runId, restoredCount: restored.length, restored });
      } catch (err) {
        res.status(502).json({
          ok: false,
          error: err instanceof Error ? err.message.slice(0, 200) : 'Rollback failed.',
        });
      }
    },
  );
}
