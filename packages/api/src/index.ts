/**
 * @snoopgres/api — Snoopgres API server entry point.
 * Manages database provisioning, auth, billing, and migrations.
 */

import { VERSION } from '@snoopgres/shared';
import { startServer } from './server.js';

const PORT = parseInt(process.env['PORT'] ?? '3100', 10);
const HOST = process.env['HOST'] ?? '0.0.0.0';

async function main() {
  console.log(`snoopgres-api v${VERSION}`);
  await startServer({ port: PORT, host: HOST });
}

main().catch((err: unknown) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
