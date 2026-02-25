/**
 * @snoopgres/api — Snoopgres API server.
 * Manages database provisioning, auth, billing, and migrations.
 */

import { VERSION } from '@snoopgres/shared';

const PORT = parseInt(process.env['PORT'] ?? '3100', 10);
const HOST = process.env['HOST'] ?? '0.0.0.0';

function start(): void {
  console.log(`snoopgres-api v${VERSION}`);
  console.log(`Listening on ${HOST}:${PORT}`);
  console.log('Server implementation pending -- see US-003');
}

start();
