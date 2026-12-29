# iTracker (Windows Desktop App)

**iTracker** is the Electron desktop time tracker for approved **IGDMA Agency CRM** team members. It uses **Firebase Firestore + Auth (free tier)** for CRM data and each team member's **own free 15 GB Google Drive** for screenshots — **no credit card or Firebase Storage billing plan required**.

## Features
- **Team-only access gate** — verifies the signed-in user has an approved staff role in `crm_users`; users without a team role see a **Request Team Role** form that submits directly to **Team & Audit → Role Requests**.
- **Assigned & hourly projects** — pulls your assigned projects, optional tasks, hourly rates, and weekly hour caps live from Firestore.
- **Free Google Drive screenshot storage** — uses least-privilege `drive.file` permission (only files created by iTracker itself), organizes shots into `iTracker Screenshots/<Project Name>/` on the member's Google Drive, shares them for Admin & Client viewing, and stores only lightweight metadata/links in Firestore.
- **Randomized screenshots (6–9/hour by default)** — jittered intervals with a minimum 4-minute buffer, JPEG compressed (~80–220 KB).
- **Privacy-safe activity %** — measures mouse movement and OS input presence ticks only (**zero keystroke content logging**).
- **Active app & window title logging** — records the foreground Windows app name and window title per capture using built-in Win32 PowerShell (no native C++ addons).
- **10-minute idle auto-pause** — pauses automatically after 10 minutes idle and prompts to discard idle time or stay paused.
- **Offline queue** — saves screenshots locally in Electron `userData/offline-queue` when disconnected or Drive session expires, and retries automatically once reconnected.
- **Versioned updates** — displays the installed version, includes a **Check Updates** button (supports an optional `updateManifestUrl` JSON feed in `firebase-config.json`), and produces versioned `iTracker-Setup-<version>.exe` installers.
- **System tray** — keeps tracking cleanly when minimized to tray.

## One-Time Free Setup (Google Drive — No Billing Card)
Because `striped-hybrid-1bcxw` is managed by AI Studio, create a separate **free Google Cloud project** (keep your Firebase database right where it is — nothing is migrated):

1. Open [Google Cloud Console](https://console.cloud.google.com/) and click **New Project** (name it `igdma-itracker`).
2. Go to **APIs & Services → Library**, search for **Google Drive API**, and click **Enable**.
3. Go to **Google Auth Platform / OAuth consent screen**: choose **External**, fill in your app name (`iTracker`) and email (`info.igdma@gmail.com`), and add your team members' Gmail addresses under **Test users** (or click **Publish app**).
4. Go to **APIs & Services → Credentials → Create Credentials → OAuth client ID**:
   - Application type: **Web application**
   - Name: `iTracker Desktop`
   - Under **Authorized redirect URIs**, add:
     ```
     http://127.0.0.1:42813/callback
     ```
   - Click **Create** and copy the **Client ID**.
5. Paste that Client ID into `desktop-tracker/firebase-config.json` as `"driveOAuthClientId": "YOUR_NEW_CLIENT_ID.apps.googleusercontent.com"`.
6. *(Optional privacy mode)* In `firebase-config.json`, `driveShareMode` defaults to `"anyone_reader"` (unlisted view-only link so CRM thumbnails load smoothly across browsers). Change to `"restricted"` to share strictly with `info.igdma@gmail.com` and the project's client email.

## Download & Release Updates via GitHub Actions (Recommended)
1. Push this repository to GitHub.
2. Open the **Actions** tab → **Build iTracker (Windows)** → **Run workflow**.
3. Choose the version update type: `none`, `patch`, `minor`, or `major`.
4. Download **`iTracker-Setup-<version>.exe`** from the workflow **Artifacts** (or push a version tag like `v1.0.1` to publish a GitHub Release automatically).

## Build & Release Locally on Windows
```bash
cd desktop-tracker
npm install
npm run start           # run locally in dev
npm run dist:win        # outputs release/iTracker-Setup-<version>.exe
npm run release:patch   # bump patch (1.0.0 -> 1.0.1) & build
npm run release:minor   # bump minor (1.0.0 -> 1.1.0) & build
npm run release:major   # bump major (1.0.0 -> 2.0.0) & build
```
