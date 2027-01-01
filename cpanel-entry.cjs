'use strict';

// Phusion Passenger startup file for cPanel "Setup Node.js App" (crm.igdma.com).
// Loads the compiled ESM Express server bundle (dist-server/server.mjs) safely on Node 18/20/22.
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');

if (!process.env.NODE_ENV) {
  process.env.NODE_ENV = 'production';
}

const serverEntry = path.resolve(__dirname, 'dist-server', 'server.mjs');

if (!fs.existsSync(serverEntry)) {
  console.error(
    '[IGDMA cPanel] Missing dist-server/server.mjs. Run "npm run build:cpanel" before starting the app.',
  );
  process.exit(1);
}

import(pathToFileURL(serverEntry).href).catch((err) => {
  console.error('[IGDMA cPanel] Failed to start server:', err);
  process.exit(1);
});
