-- IGDMA CRM schema for cPanel PostgreSQL.
-- Import once into the selected database using phpPgAdmin or psql.

CREATE TABLE IF NOT EXISTS posts (
  id VARCHAR(128) PRIMARY KEY,
  slug VARCHAR(191),
  title VARCHAR(255),
  status VARCHAR(40) DEFAULT 'draft',
  data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_posts_slug ON posts (slug);
CREATE INDEX IF NOT EXISTS idx_posts_status ON posts (status);
CREATE INDEX IF NOT EXISTS idx_posts_updated ON posts (updated_at);

CREATE TABLE IF NOT EXISTS services (
  id VARCHAR(128) PRIMARY KEY,
  slug VARCHAR(191),
  title VARCHAR(255),
  status VARCHAR(40) DEFAULT 'active',
  data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_services_slug ON services (slug);
CREATE INDEX IF NOT EXISTS idx_services_status ON services (status);

CREATE TABLE IF NOT EXISTS case_studies (
  id VARCHAR(128) PRIMARY KEY,
  slug VARCHAR(191),
  title VARCHAR(255),
  status VARCHAR(40) DEFAULT 'draft',
  data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_case_studies_slug ON case_studies (slug);
CREATE INDEX IF NOT EXISTS idx_case_studies_status ON case_studies (status);

CREATE TABLE IF NOT EXISTS pages (
  id VARCHAR(128) PRIMARY KEY,
  slug VARCHAR(191),
  title VARCHAR(255),
  status VARCHAR(40) DEFAULT 'draft',
  data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_pages_slug ON pages (slug);
CREATE INDEX IF NOT EXISTS idx_pages_status ON pages (status);

CREATE TABLE IF NOT EXISTS popups (
  id VARCHAR(128) PRIMARY KEY,
  slug VARCHAR(191),
  title VARCHAR(255),
  status VARCHAR(40) DEFAULT 'active',
  data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_popups_status ON popups (status);

CREATE TABLE IF NOT EXISTS leads (
  id VARCHAR(128) PRIMARY KEY,
  slug VARCHAR(191),
  title VARCHAR(255),
  status VARCHAR(40) DEFAULT 'new',
  data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_leads_status ON leads (status);
CREATE INDEX IF NOT EXISTS idx_leads_created ON leads (created_at);

CREATE TABLE IF NOT EXISTS subscribers (
  id VARCHAR(128) PRIMARY KEY,
  slug VARCHAR(191),
  title VARCHAR(255),
  status VARCHAR(40) DEFAULT 'active',
  data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_subscribers_status ON subscribers (status);

CREATE TABLE IF NOT EXISTS media (
  id VARCHAR(128) PRIMARY KEY,
  slug VARCHAR(191),
  title VARCHAR(255),
  status VARCHAR(40) DEFAULT 'active',
  data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_media_created ON media (created_at);

CREATE TABLE IF NOT EXISTS settings (
  id VARCHAR(128) PRIMARY KEY,
  slug VARCHAR(191),
  title VARCHAR(255),
  status VARCHAR(40) DEFAULT 'active',
  data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS seo_config (
  id VARCHAR(128) PRIMARY KEY,
  slug VARCHAR(191),
  title VARCHAR(255),
  status VARCHAR(40) DEFAULT 'active',
  data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_seo_slug ON seo_config (slug);

CREATE TABLE IF NOT EXISTS integrations (
  id VARCHAR(128) PRIMARY KEY,
  slug VARCHAR(191),
  title VARCHAR(255),
  status VARCHAR(40) DEFAULT 'inactive',
  data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS page_control (
  id VARCHAR(128) PRIMARY KEY,
  slug VARCHAR(191),
  title VARCHAR(255),
  status VARCHAR(40) DEFAULT 'active',
  data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_page_control_slug ON page_control (slug);

CREATE TABLE IF NOT EXISTS redirects (
  id VARCHAR(128) PRIMARY KEY,
  slug VARCHAR(191),
  title VARCHAR(255),
  status VARCHAR(40) DEFAULT 'active',
  data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_redirects_slug ON redirects (slug);
CREATE INDEX IF NOT EXISTS idx_redirects_status ON redirects (status);

CREATE TABLE IF NOT EXISTS link_rules (
  id VARCHAR(128) PRIMARY KEY,
  slug VARCHAR(191),
  title VARCHAR(255),
  status VARCHAR(40) DEFAULT 'active',
  data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_link_rules_status ON link_rules (status);

CREATE TABLE IF NOT EXISTS not_found_logs (
  id VARCHAR(128) PRIMARY KEY,
  slug VARCHAR(191),
  title VARCHAR(255),
  status VARCHAR(40) DEFAULT 'open',
  data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_404_slug ON not_found_logs (slug);
CREATE INDEX IF NOT EXISTS idx_404_created ON not_found_logs (created_at);

CREATE TABLE IF NOT EXISTS analytics_events (
  id VARCHAR(128) PRIMARY KEY,
  slug VARCHAR(191),
  title VARCHAR(255),
  status VARCHAR(40) DEFAULT 'recorded',
  data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_analytics_created ON analytics_events (created_at);

CREATE TABLE IF NOT EXISTS activity_logs (
  id VARCHAR(128) PRIMARY KEY,
  slug VARCHAR(191),
  title VARCHAR(255),
  status VARCHAR(40) DEFAULT 'logged',
  data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_activity_created ON activity_logs (created_at);

CREATE TABLE IF NOT EXISTS admins (
  id VARCHAR(128) PRIMARY KEY,
  slug VARCHAR(191),
  title VARCHAR(255),
  status VARCHAR(40) DEFAULT 'active',
  data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_admins_status ON admins (status);

CREATE TABLE IF NOT EXISTS ai_agent_runs (
  id VARCHAR(128) PRIMARY KEY,
  slug VARCHAR(191),
  title VARCHAR(255),
  status VARCHAR(40) DEFAULT 'applied',
  data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ai_runs_status ON ai_agent_runs (status);
CREATE INDEX IF NOT EXISTS idx_ai_runs_created ON ai_agent_runs (created_at);

CREATE TABLE IF NOT EXISTS ai_versions (
  id VARCHAR(128) PRIMARY KEY,
  slug VARCHAR(191),
  title VARCHAR(255),
  status VARCHAR(40) DEFAULT 'captured',
  data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ai_versions_slug ON ai_versions (slug);
CREATE INDEX IF NOT EXISTS idx_ai_versions_created ON ai_versions (created_at);
