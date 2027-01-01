'use strict';

// Phusion Passenger startup file for cPanel "Setup Node.js App" (crm.igdma.com).
// Forces cwd to the application root so .env, dist/, uploads/, docs/, and
// firebase-applet-config.json always resolve reliably under Passenger.
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');

const appRoot = __dirname;
process.chdir(appRoot);

if (!process.env.NODE_ENV) {
  process.env.NODE_ENV = 'production';
}

const serverEntry = path.resolve(appRoot, 'dist-server', 'server.mjs');

if (!fs.existsSync(serverEntry)) {
  console.error(
    '[IGDMA cPanel] Missing dist-server/server.mjs. Run "npm run build:cpanel" before starting the app.',
  );
  process.exit(1);
}

const distIndex = path.resolve(appRoot, 'dist', 'index.html');
if (!fs.existsSync(distIndex)) {
  console.error(
    '[IGDMA cPanel] Missing dist/index.html. Run "npm run build:cpanel" before starting the app.',
  );
  process.exit(1);
}

import(pathToFileURL(serverEntry).href).catch((err) => {
  console.error('[IGDMA cPanel] Failed to start server:', err);
  process.exit(1);
});
