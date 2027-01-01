# Deploy IGDMA Agency CRM to cPanel (`crm.igdma.com`)

Pipeline: **AI Studio → GitHub (`avijitshill2120-byte/igdma-website`) → cPanel (`crm.igdma.com`)**
Main website: **`https://igdma.com`** (CORS is pre-allowlisted for `igdma.com`, `www.igdma.com`, and `crm.igdma.com`).

---

## 1. Create the MySQL Database in cPanel
1. Open **cPanel → MySQL® Databases**.
2. Create a database (example: `CPANEL_USER_igdma_crm`).
3. Create a MySQL user with a strong password and assign **ALL PRIVILEGES** to that database.
4. Open **cPanel → phpMyAdmin**, select the new database, click **Import**, and upload **`docs/cpanel-mysql-schema.sql`** to create all 20 tables.

## 2. Create the Subdomain & SSL
1. Open **cPanel → Domains** and create subdomain **`crm.igdma.com`**.
2. Run **cPanel → SSL/TLS Status → Run AutoSSL** so `https://crm.igdma.com` is active.

## 3. Add Firebase Authorized Domains (for Admin Sign-In)
1. Open **Firebase Console → Authentication → Settings → Authorized domains**.
2. Add **`crm.igdma.com`** and **`igdma.com`**.

## 4. Push Code from AI Studio to GitHub
1. Use the **GitHub** button in AI Studio to push this repo to `https://github.com/avijitshill2120-byte/igdma-website/`.
2. The GitHub workflow **`.github/workflows/cpanel-verify.yml`** automatically runs `npm run lint` and `npm run build:cpanel` and uploads a ready-to-deploy **`igdma-cpanel-release`** artifact on every push to `main`.

## 5. Set Up the Node.js App in cPanel
1. Open **cPanel → Setup Node.js App → Create Application**:
   - **Node.js version**: `20.x` or `22.x`
   - **Application mode**: `Production`
   - **Application root**: `crm.igdma.com` (full path `/home/CPANEL_USER/crm.igdma.com`)
   - **Application URL**: `crm.igdma.com`
   - **Application startup file**: `cpanel-entry.cjs`
2. Click **Create**, then upload your built files into `/home/CPANEL_USER/crm.igdma.com` (either via SSH/Git pull + `npm run build:cpanel`, or by extracting the `igdma-cpanel-release` artifact from GitHub Actions).
3. Copy **`docs/cpanel.env.example`** to **`/home/CPANEL_USER/crm.igdma.com/.env`** and fill in your real:
   - `DB_PROVIDER="mysql"`
   - `MYSQL_HOST="localhost"`, `MYSQL_USER`, `MYSQL_PASSWORD`, `MYSQL_DATABASE`
   - `SETTINGS_ENCRYPTION_KEY` (generate with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`)
   - `VITE_FIREBASE_*` values from your Firebase project
   - `GEMINI_API_KEY` (optional: you can also store encrypted keys in Admin AI Config)
   - `SMTP_*` values for email/OTP
   *(Never commit `.env` to GitHub!)*
4. In cPanel **Setup Node.js App**, click **Run NPM Install** (installs `express`, `mysql2`, `dotenv`, `nodemailer`, `@google/genai`, etc.).
5. Click **Restart** (or run `touch ~/crm.igdma.com/tmp/restart.txt`).

## 6. Verify Everything Is Live
1. Visit **`https://crm.igdma.com/api/health`** → should return `{"ok":true,"mode":"production","provider":"mysql"}`.
2. Sign in as admin at **`https://crm.igdma.com`**.
3. Open **Settings → Connections** (or **Admin AI Agent**) and click **Check MySQL Readiness** → confirms all 20 tables are ready.

## 7. Future Updates (AI Studio → GitHub → cPanel)
1. Make changes in **AI Studio** and push to **GitHub**.
2. On **cPanel**:
   - **Via SSH / Terminal** (fastest):
     ```bash
     cd ~/igdma-website && git pull origin main && npm install && npm run build:cpanel
     ```
     Then run **cPanel → Git™ Version Control → Manage → Update from Remote → Deploy HEAD Commit** (`.cpanel.yml` automatically copies `dist/` and `dist-server/`, keeps `.env` and `uploads/` safe, and restarts Passenger).
   - **Without SSH**: download the latest **`igdma-cpanel-release`** zip from GitHub Actions, extract into `~/crm.igdma.com` (never overwrite `.env` or `uploads/`), and click **Restart** in **Setup Node.js App**.
3. Connecting the main site **`https://igdma.com`**: point its public data fetch to **`https://crm.igdma.com/api/public/site-data`** (or set `VITE_API_BASE_URL=https://crm.igdma.com` if building a separate frontend for `igdma.com`).
