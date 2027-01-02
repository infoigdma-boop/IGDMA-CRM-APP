# Deploy IGDMA Agency CRM to cPanel with PostgreSQL (`crm.igdma.com`)

Pipeline: **AI Studio → GitHub (`avijitshill2120-byte/igdma-website`) → cPanel (`crm.igdma.com`)**
Main website: **`https://igdma.com`** (CORS is pre-allowlisted for `igdma.com`, `www.igdma.com`, and `crm.igdma.com`).
Supported `DB_PROVIDER` values: **`postgres`** (recommended for cPanel PostgreSQL), **`mysql`** (legacy cPanel MySQL), or **`firebase`** (fallback). Firebase Authentication is always used for Admin/User sign-in.

---

## 1. Create the PostgreSQL Database in cPanel
1. Open **cPanel → PostgreSQL® Databases**.
2. Under **Create New Database**, create a database (example: `CPANEL_USER_igdma_crm`).
3. Under **PostgreSQL Users → Add New User**, create a user with a strong password.
4. Under **Add User to Database**, assign that user to your new database with full privileges.
5. Note down these exact details from your hosting provider:
   - **Host** (usually `localhost` if the Node.js app runs on the same cPanel server, or the remote host provided by your host)
   - **Port** (usually `5432`)
   - **Database name** (usually prefixed like `CPANEL_USER_igdma_crm`)
   - **Database username** (usually prefixed like `CPANEL_USER_igdma_user`)
   - **Database password**
   - **Schema** (usually `public`)
   - **SSL requirement** (`false` for local cPanel Unix/localhost PostgreSQL; `true` if your host requires TLS)

## 2. Import the PostgreSQL Schema (Safe & Idempotent)
The schema **`docs/cpanel-postgres-schema.sql`** uses `CREATE TABLE IF NOT EXISTS` for all 20 tables (`JSONB` + `TIMESTAMPTZ` + indexes + `updated_at` trigger). It never drops or overwrites existing tables or data.

Choose either method:
- **Option A — phpPgAdmin (cPanel GUI)**:
  1. Open **cPanel → phpPgAdmin**.
  2. Click your new database → open the **SQL** tab.
  3. Paste the full contents of **`docs/cpanel-postgres-schema.sql`** (or copy it from **Settings → Connections → Copy PostgreSQL Schema** after deploy).
  4. Click **Execute**.
- **Option B — SSH / Terminal (`psql`)**:
  ```bash
  psql -h PG_HOST -p 5432 -U PG_USER -d PG_DATABASE -f docs/cpanel-postgres-schema.sql
  ```
  *(If using a custom `PG_SCHEMA` other than `public`, run `CREATE SCHEMA IF NOT EXISTS your_schema; SET search_path TO your_schema;` before executing the SQL.)*

## 3. Create Subdomain, SSL & Firebase Auth Domains
1. Open **cPanel → Domains** and create **`crm.igdma.com`**.
2. Run **cPanel → SSL/TLS Status → Run AutoSSL**.
3. Open **Firebase Console → Authentication → Settings → Authorized domains** and add **`crm.igdma.com`** and **`igdma.com`**.

## 4. Push Code from AI Studio to GitHub
Push this project to `https://github.com/avijitshill2120-byte/igdma-website/`.
GitHub Actions (**`.github/workflows/cpanel-verify.yml`**) automatically runs `npm run lint`, `npm run test:db`, and `npm run build:cpanel`, then attaches the **`igdma-cpanel-release`** zip on every push to `main`.

## 5. Set Up the Node.js App in cPanel
1. Open **cPanel → Setup Node.js App → Create Application**:
   - **Node.js version**: `20.x` or `22.x`
   - **Application mode**: `Production`
   - **Application root**: `crm.igdma.com` (`/home/CPANEL_USER/crm.igdma.com`)
   - **Application URL**: `crm.igdma.com`
   - **Application startup file**: `cpanel-entry.cjs`
2. Extract **`igdma-cpanel-release`** into `/home/CPANEL_USER/crm.igdma.com` (never overwrite an existing `.env` or `uploads/` folder).
3. Copy **`docs/cpanel.env.example`** to **`/home/CPANEL_USER/crm.igdma.com/.env`** (this file stays git-ignored) and fill in:
   - `DB_PROVIDER="postgres"`
   - Either **`PG_HOST`**, **`PG_PORT`**, **`PG_USER`**, **`PG_PASSWORD`**, **`PG_DATABASE`**, **`PG_SCHEMA="public"`**, **`PG_SSL="false"`** — **or** a single **`DATABASE_URL="postgresql://..."`**
   - **`SETTINGS_ENCRYPTION_KEY`** (generate with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`)
   - **`VITE_FIREBASE_*`** keys from Firebase Project Settings (for Auth)
   - **`GEMINI_API_KEY`** (optional; can also be stored encrypted in **Admin AI Agent → AI Config**)
   - **`SMTP_*`** credentials for OTP and email notifications
4. In **Setup Node.js App**, click **Run NPM Install** (installs `pg`, `mysql2`, `express`, `dotenv`, `nodemailer`, `@google/genai`, etc.).
5. Click **Restart** (or run `touch ~/crm.igdma.com/tmp/restart.txt`).

## 6. Verify PostgreSQL Is Active & Ready
1. Visit **`https://crm.igdma.com/api/health`** → confirm:
   ```json
   { "ok": true, "mode": "production", "provider": "postgres", "databaseConfigured": true }
   ```
2. Sign in as admin at **`https://crm.igdma.com`**.
3. Open **Settings → Connections** (or **Admin AI Agent**) and click **Check PostgreSQL Readiness** → confirms live PostgreSQL version, schema, and `20/20` tables present.

## 7. Safe Data Migration Procedure (Zero Auto-Deletion)
This app **never** automatically migrates, deletes, or overwrites existing MySQL or Firebase data. If you need to copy existing data into PostgreSQL:
1. **Back up first**:
   - MySQL: `mysqldump -u USER -p DATABASE > mysql-backup-$(date +%F).sql`
   - PostgreSQL: `pg_dump -h PG_HOST -U PG_USER -d PG_DATABASE > pg-backup-$(date +%F).sql`
   - Firebase: export Firestore collections via Firebase Console / `gcloud firestore export`.
2. **Keep `DB_PROVIDER` unchanged** (`mysql` or `firebase`) until PostgreSQL is verified.
3. **Create the 20 empty PostgreSQL tables** using `docs/cpanel-postgres-schema.sql` and verify `20/20` via **Check PostgreSQL Readiness**.
4. **Copy records table-by-table in read-only mode** from MySQL into PostgreSQL using the built-in safe migration helper (never deletes or overwrites existing rows — uses `ON CONFLICT ("id") DO NOTHING`):
   ```bash
   # Step 1: Dry-run (read-only row count comparison)
   npm run migrate:mysql-to-pg

   # Step 2: Copy only missing rows after verifying counts & backups
   npm run migrate:mysql-to-pg -- --execute
   ```
   Each table shares the exact columns `("id", "slug", "title", "status", "data", "created_at", "updated_at")`.
5. **Note on encrypted AI keys**: If you keep the exact same `SETTINGS_ENCRYPTION_KEY`, encrypted `settings.ai_agent_config` values decrypt identically in PostgreSQL; otherwise simply re-enter keys once in **Admin AI Agent → AI Config**.
6. **Verify row counts** in both source and target:
   ```sql
   SELECT table_name, (xpath('/row/cnt/text()', query_to_xml(format('SELECT count(*) AS cnt FROM %I.%I', table_schema, table_name), false, true, '')))[1]::text::int AS row_count
   FROM information_schema.tables
   WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
   ORDER BY table_name;
   ```
7. **Switch over**: Update `DB_PROVIDER="postgres"` in `~/crm.igdma.com/.env`, restart Passenger, and verify `/api/health` + Admin Dashboard. Keep the old backup/database untouched until you confirm everything works for several days.

## 8. Future Updates (AI Studio → GitHub → cPanel)
1. Push changes from **AI Studio** to **GitHub**.
2. On cPanel:
   - **With SSH**: `cd ~/igdma-website && git pull origin main && npm install && npm run test:db && npm run build:cpanel`, then deploy via `.cpanel.yml`.
   - **Without SSH**: extract the latest **`igdma-cpanel-release`** zip from GitHub Actions into `~/crm.igdma.com` (never overwrite `.env` or `uploads/`), and click **Restart** in **Setup Node.js App**.

The GitHub workflow validates the build and publishes the release artifact; it does not connect to cPanel. A GitHub push deploys automatically only if cPanel Git Version Control is connected and its deployment is triggered there.
