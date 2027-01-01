-- =====================================================================
-- IGDMA Website, Admin Dashboard & Admin AI Agent — cPanel PostgreSQL Schema
-- Safe & idempotent for PostgreSQL 12+ (uses IF NOT EXISTS — never drops
-- or overwrites existing tables or data).
--
-- Import once via:
--   • cPanel -> phpPgAdmin -> select database -> SQL -> Execute, OR
--   • psql "$DATABASE_URL" -f docs/cpanel-postgres-schema.sql
-- =====================================================================

-- Reusable trigger function to keep updated_at synchronized on UPDATE
CREATE OR REPLACE FUNCTION igdma_set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TABLE IF NOT EXISTS "posts" (
  "id" VARCHAR(128) PRIMARY KEY,
  "slug" VARCHAR(191),
  "title" VARCHAR(255),
  "status" VARCHAR(40) DEFAULT 'draft',
  "data" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS "idx_posts_slug" ON "posts" ("slug");
CREATE INDEX IF NOT EXISTS "idx_posts_status" ON "posts" ("status");
CREATE INDEX IF NOT EXISTS "idx_posts_updated" ON "posts" ("updated_at" DESC);
DROP TRIGGER IF EXISTS "trg_posts_updated_at" ON "posts";
CREATE TRIGGER "trg_posts_updated_at" BEFORE UPDATE ON "posts" FOR EACH ROW EXECUTE FUNCTION igdma_set_updated_at();

CREATE TABLE IF NOT EXISTS "services" (
  "id" VARCHAR(128) PRIMARY KEY,
  "slug" VARCHAR(191),
  "title" VARCHAR(255),
  "status" VARCHAR(40) DEFAULT 'active',
  "data" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS "idx_services_slug" ON "services" ("slug");
CREATE INDEX IF NOT EXISTS "idx_services_status" ON "services" ("status");
DROP TRIGGER IF EXISTS "trg_services_updated_at" ON "services";
CREATE TRIGGER "trg_services_updated_at" BEFORE UPDATE ON "services" FOR EACH ROW EXECUTE FUNCTION igdma_set_updated_at();

CREATE TABLE IF NOT EXISTS "case_studies" (
  "id" VARCHAR(128) PRIMARY KEY,
  "slug" VARCHAR(191),
  "title" VARCHAR(255),
  "status" VARCHAR(40) DEFAULT 'draft',
  "data" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS "idx_case_studies_slug" ON "case_studies" ("slug");
CREATE INDEX IF NOT EXISTS "idx_case_studies_status" ON "case_studies" ("status");
DROP TRIGGER IF EXISTS "trg_case_studies_updated_at" ON "case_studies";
CREATE TRIGGER "trg_case_studies_updated_at" BEFORE UPDATE ON "case_studies" FOR EACH ROW EXECUTE FUNCTION igdma_set_updated_at();

CREATE TABLE IF NOT EXISTS "pages" (
  "id" VARCHAR(128) PRIMARY KEY,
  "slug" VARCHAR(191),
  "title" VARCHAR(255),
  "status" VARCHAR(40) DEFAULT 'draft',
  "data" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS "idx_pages_slug" ON "pages" ("slug");
CREATE INDEX IF NOT EXISTS "idx_pages_status" ON "pages" ("status");
DROP TRIGGER IF EXISTS "trg_pages_updated_at" ON "pages";
CREATE TRIGGER "trg_pages_updated_at" BEFORE UPDATE ON "pages" FOR EACH ROW EXECUTE FUNCTION igdma_set_updated_at();

CREATE TABLE IF NOT EXISTS "popups" (
  "id" VARCHAR(128) PRIMARY KEY,
  "slug" VARCHAR(191),
  "title" VARCHAR(255),
  "status" VARCHAR(40) DEFAULT 'active',
  "data" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS "idx_popups_status" ON "popups" ("status");
DROP TRIGGER IF EXISTS "trg_popups_updated_at" ON "popups";
CREATE TRIGGER "trg_popups_updated_at" BEFORE UPDATE ON "popups" FOR EACH ROW EXECUTE FUNCTION igdma_set_updated_at();

CREATE TABLE IF NOT EXISTS "leads" (
  "id" VARCHAR(128) PRIMARY KEY,
  "slug" VARCHAR(191),
  "title" VARCHAR(255),
  "status" VARCHAR(40) DEFAULT 'new',
  "data" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS "idx_leads_status" ON "leads" ("status");
CREATE INDEX IF NOT EXISTS "idx_leads_created" ON "leads" ("created_at" DESC);
DROP TRIGGER IF EXISTS "trg_leads_updated_at" ON "leads";
CREATE TRIGGER "trg_leads_updated_at" BEFORE UPDATE ON "leads" FOR EACH ROW EXECUTE FUNCTION igdma_set_updated_at();

CREATE TABLE IF NOT EXISTS "subscribers" (
  "id" VARCHAR(128) PRIMARY KEY,
  "slug" VARCHAR(191),
  "title" VARCHAR(255),
  "status" VARCHAR(40) DEFAULT 'active',
  "data" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS "idx_subscribers_status" ON "subscribers" ("status");
DROP TRIGGER IF EXISTS "trg_subscribers_updated_at" ON "subscribers";
CREATE TRIGGER "trg_subscribers_updated_at" BEFORE UPDATE ON "subscribers" FOR EACH ROW EXECUTE FUNCTION igdma_set_updated_at();

CREATE TABLE IF NOT EXISTS "media" (
  "id" VARCHAR(128) PRIMARY KEY,
  "slug" VARCHAR(191),
  "title" VARCHAR(255),
  "status" VARCHAR(40) DEFAULT 'active',
  "data" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS "idx_media_created" ON "media" ("created_at" DESC);
DROP TRIGGER IF EXISTS "trg_media_updated_at" ON "media";
CREATE TRIGGER "trg_media_updated_at" BEFORE UPDATE ON "media" FOR EACH ROW EXECUTE FUNCTION igdma_set_updated_at();

CREATE TABLE IF NOT EXISTS "settings" (
  "id" VARCHAR(128) PRIMARY KEY,
  "slug" VARCHAR(191),
  "title" VARCHAR(255),
  "status" VARCHAR(40) DEFAULT 'active',
  "data" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
DROP TRIGGER IF EXISTS "trg_settings_updated_at" ON "settings";
CREATE TRIGGER "trg_settings_updated_at" BEFORE UPDATE ON "settings" FOR EACH ROW EXECUTE FUNCTION igdma_set_updated_at();

CREATE TABLE IF NOT EXISTS "seo_config" (
  "id" VARCHAR(128) PRIMARY KEY,
  "slug" VARCHAR(191),
  "title" VARCHAR(255),
  "status" VARCHAR(40) DEFAULT 'active',
  "data" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS "idx_seo_slug" ON "seo_config" ("slug");
DROP TRIGGER IF EXISTS "trg_seo_config_updated_at" ON "seo_config";
CREATE TRIGGER "trg_seo_config_updated_at" BEFORE UPDATE ON "seo_config" FOR EACH ROW EXECUTE FUNCTION igdma_set_updated_at();

CREATE TABLE IF NOT EXISTS "integrations" (
  "id" VARCHAR(128) PRIMARY KEY,
  "slug" VARCHAR(191),
  "title" VARCHAR(255),
  "status" VARCHAR(40) DEFAULT 'inactive',
  "data" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
DROP TRIGGER IF EXISTS "trg_integrations_updated_at" ON "integrations";
CREATE TRIGGER "trg_integrations_updated_at" BEFORE UPDATE ON "integrations" FOR EACH ROW EXECUTE FUNCTION igdma_set_updated_at();

CREATE TABLE IF NOT EXISTS "page_control" (
  "id" VARCHAR(128) PRIMARY KEY,
  "slug" VARCHAR(191),
  "title" VARCHAR(255),
  "status" VARCHAR(40) DEFAULT 'active',
  "data" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS "idx_page_control_slug" ON "page_control" ("slug");
DROP TRIGGER IF EXISTS "trg_page_control_updated_at" ON "page_control";
CREATE TRIGGER "trg_page_control_updated_at" BEFORE UPDATE ON "page_control" FOR EACH ROW EXECUTE FUNCTION igdma_set_updated_at();

CREATE TABLE IF NOT EXISTS "redirects" (
  "id" VARCHAR(128) PRIMARY KEY,
  "slug" VARCHAR(191),
  "title" VARCHAR(255),
  "status" VARCHAR(40) DEFAULT 'active',
  "data" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS "idx_redirects_slug" ON "redirects" ("slug");
CREATE INDEX IF NOT EXISTS "idx_redirects_status" ON "redirects" ("status");
DROP TRIGGER IF EXISTS "trg_redirects_updated_at" ON "redirects";
CREATE TRIGGER "trg_redirects_updated_at" BEFORE UPDATE ON "redirects" FOR EACH ROW EXECUTE FUNCTION igdma_set_updated_at();

CREATE TABLE IF NOT EXISTS "link_rules" (
  "id" VARCHAR(128) PRIMARY KEY,
  "slug" VARCHAR(191),
  "title" VARCHAR(255),
  "status" VARCHAR(40) DEFAULT 'active',
  "data" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS "idx_link_rules_status" ON "link_rules" ("status");
DROP TRIGGER IF EXISTS "trg_link_rules_updated_at" ON "link_rules";
CREATE TRIGGER "trg_link_rules_updated_at" BEFORE UPDATE ON "link_rules" FOR EACH ROW EXECUTE FUNCTION igdma_set_updated_at();

CREATE TABLE IF NOT EXISTS "not_found_logs" (
  "id" VARCHAR(128) PRIMARY KEY,
  "slug" VARCHAR(191),
  "title" VARCHAR(255),
  "status" VARCHAR(40) DEFAULT 'open',
  "data" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS "idx_404_slug" ON "not_found_logs" ("slug");
CREATE INDEX IF NOT EXISTS "idx_404_created" ON "not_found_logs" ("created_at" DESC);
DROP TRIGGER IF EXISTS "trg_not_found_logs_updated_at" ON "not_found_logs";
CREATE TRIGGER "trg_not_found_logs_updated_at" BEFORE UPDATE ON "not_found_logs" FOR EACH ROW EXECUTE FUNCTION igdma_set_updated_at();

CREATE TABLE IF NOT EXISTS "analytics_events" (
  "id" VARCHAR(128) PRIMARY KEY,
  "slug" VARCHAR(191),
  "title" VARCHAR(255),
  "status" VARCHAR(40) DEFAULT 'recorded',
  "data" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS "idx_analytics_created" ON "analytics_events" ("created_at" DESC);
DROP TRIGGER IF EXISTS "trg_analytics_events_updated_at" ON "analytics_events";
CREATE TRIGGER "trg_analytics_events_updated_at" BEFORE UPDATE ON "analytics_events" FOR EACH ROW EXECUTE FUNCTION igdma_set_updated_at();

CREATE TABLE IF NOT EXISTS "activity_logs" (
  "id" VARCHAR(128) PRIMARY KEY,
  "slug" VARCHAR(191),
  "title" VARCHAR(255),
  "status" VARCHAR(40) DEFAULT 'logged',
  "data" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS "idx_activity_created" ON "activity_logs" ("created_at" DESC);
DROP TRIGGER IF EXISTS "trg_activity_logs_updated_at" ON "activity_logs";
CREATE TRIGGER "trg_activity_logs_updated_at" BEFORE UPDATE ON "activity_logs" FOR EACH ROW EXECUTE FUNCTION igdma_set_updated_at();

CREATE TABLE IF NOT EXISTS "admins" (
  "id" VARCHAR(128) PRIMARY KEY,
  "slug" VARCHAR(191),
  "title" VARCHAR(255),
  "status" VARCHAR(40) DEFAULT 'active',
  "data" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS "idx_admins_status" ON "admins" ("status");
DROP TRIGGER IF EXISTS "trg_admins_updated_at" ON "admins";
CREATE TRIGGER "trg_admins_updated_at" BEFORE UPDATE ON "admins" FOR EACH ROW EXECUTE FUNCTION igdma_set_updated_at();

CREATE TABLE IF NOT EXISTS "ai_agent_runs" (
  "id" VARCHAR(128) PRIMARY KEY,
  "slug" VARCHAR(191),
  "title" VARCHAR(255),
  "status" VARCHAR(40) DEFAULT 'applied',
  "data" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS "idx_ai_runs_status" ON "ai_agent_runs" ("status");
CREATE INDEX IF NOT EXISTS "idx_ai_runs_created" ON "ai_agent_runs" ("created_at" DESC);
DROP TRIGGER IF EXISTS "trg_ai_agent_runs_updated_at" ON "ai_agent_runs";
CREATE TRIGGER "trg_ai_agent_runs_updated_at" BEFORE UPDATE ON "ai_agent_runs" FOR EACH ROW EXECUTE FUNCTION igdma_set_updated_at();

CREATE TABLE IF NOT EXISTS "ai_versions" (
  "id" VARCHAR(128) PRIMARY KEY,
  "slug" VARCHAR(191),
  "title" VARCHAR(255),
  "status" VARCHAR(40) DEFAULT 'captured',
  "data" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS "idx_ai_versions_slug" ON "ai_versions" ("slug");
CREATE INDEX IF NOT EXISTS "idx_ai_versions_created" ON "ai_versions" ("created_at" DESC);
DROP TRIGGER IF EXISTS "trg_ai_versions_updated_at" ON "ai_versions";
CREATE TRIGGER "trg_ai_versions_updated_at" BEFORE UPDATE ON "ai_versions" FOR EACH ROW EXECUTE FUNCTION igdma_set_updated_at();
