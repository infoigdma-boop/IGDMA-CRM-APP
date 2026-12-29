const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const RENDERER_DIR = path.join(ROOT, 'renderer');
const RELEASE_DIR = path.join(ROOT, 'release');
const PKG_PATH = path.join(ROOT, 'package.json');
const CONFIG_PATH = path.join(ROOT, 'firebase-config.json');

const BUNDLE_FILES = [
  { name: 'index.html', src: path.join(RENDERER_DIR, 'index.html'), encoding: 'utf8' },
  { name: 'bundle.js', src: path.join(RENDERER_DIR, 'bundle.js'), encoding: 'utf8' },
  { name: 'styles.css', src: path.join(RENDERER_DIR, 'styles.css'), encoding: 'utf8' },
  { name: 'logo.png', src: path.join(RENDERER_DIR, 'logo.png'), encoding: 'base64' },
  { name: 'tray-icon.png', src: path.join(RENDERER_DIR, 'tray-icon.png'), encoding: 'base64' },
  { name: 'firebase-config.json', src: CONFIG_PATH, encoding: 'utf8' },
];

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  const data = fs.readFileSync(filePath);
  hash.update(data);
  return { hex: hash.digest('hex'), size: data.length };
}

function main() {
  const pkg = JSON.parse(fs.readFileSync(PKG_PATH, 'utf8'));
  const version = String(pkg.version || '1.0.4');
  const repoSlug = process.env.GITHUB_REPOSITORY || '';
  const releaseNotes = process.env.UPDATE_NOTES || `iTracker v${version} update`;

  if (!fs.existsSync(RELEASE_DIR)) {
    fs.mkdirSync(RELEASE_DIR, { recursive: true });
  }

  const files = {};
  for (const entry of BUNDLE_FILES) {
    if (!fs.existsSync(entry.src)) {
      throw new Error(`Missing required bundle file: ${entry.src}`);
    }
    const rawBuf = fs.readFileSync(entry.src);
    files[entry.name] = {
      encoding: entry.encoding,
      sha256: sha256(rawBuf),
      content: entry.encoding === 'base64' ? rawBuf.toString('base64') : rawBuf.toString('utf8'),
    };
  }

  const bundleObj = {
    app: 'iTracker',
    version,
    createdAt: new Date().toISOString(),
    files,
  };

  const bundleJson = JSON.stringify(bundleObj);
  const bundleHash = sha256(Buffer.from(bundleJson, 'utf8'));
  const bundleFileName = `itracker-bundle-${version}.json`;
  const appZipFileName = `iTracker-app-${version}.zip`;
  const appZipPath = path.join(RELEASE_DIR, appZipFileName);
  const launcherExeName = 'iTracker-Launcher.exe';

  fs.writeFileSync(path.join(RELEASE_DIR, bundleFileName), bundleJson, 'utf8');

  let appZipSha256 = '';
  let appZipSizeBytes = 0;
  if (fs.existsSync(appZipPath)) {
    const zipMeta = sha256File(appZipPath);
    appZipSha256 = zipMeta.hex;
    appZipSizeBytes = zipMeta.size;
  }

  const baseReleaseUrl = repoSlug
    ? `https://github.com/${repoSlug}/releases/download/v${version}`
    : '';

  const manifest = {
    app: 'iTracker',
    version,
    releaseDate: new Date().toISOString(),
    notes: releaseNotes,
    bundleFileName,
    bundleSha256: bundleHash,
    bundleSizeBytes: Buffer.byteLength(bundleJson, 'utf8'),
    bundleUrl: baseReleaseUrl ? `${baseReleaseUrl}/${bundleFileName}` : '',
    appZipFileName,
    appZipSha256,
    appZipSizeBytes,
    appZipUrl: baseReleaseUrl && appZipSizeBytes > 0 ? `${baseReleaseUrl}/${appZipFileName}` : '',
    exeUrl: baseReleaseUrl ? `${baseReleaseUrl}/${launcherExeName}` : '',
    minShellVersion: '1.0.3',
  };

  fs.writeFileSync(
    path.join(RELEASE_DIR, 'update-manifest.json'),
    JSON.stringify(manifest, null, 2),
    'utf8'
  );

  console.log(
    `Built safe update bundle ${bundleFileName} (${Math.round(manifest.bundleSizeBytes / 1024)} KB)` +
      (appZipSizeBytes > 0 ? ` + app zip (${Math.round(appZipSizeBytes / (1024 * 1024))} MB)` : '') +
      ' and update-manifest.json'
  );
}

main();
