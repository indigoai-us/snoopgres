/**
 * snoopgres info <name> — Show detailed database information.
 *
 * Displays connection string, region, plan, status, size, and timestamps.
 * Supports --json flag for machine-readable output.
 */

import type { Command } from 'commander';
import { getAuthed } from '../api-client.js';
import { output, fail } from '../output.js';
import { ExitCode } from '@snoopgres/shared';
import type { ApiResponse, InfoDatabaseResponse } from '@snoopgres/shared';

export function registerInfo(program: Command): void {
  program
    .command('info <name>')
    .description('Show database details')
    .action(async (name: string) => {
      try {
        const response = await getAuthed<ApiResponse<InfoDatabaseResponse>>(
          `/databases/${encodeURIComponent(name)}`,
        );

        const db = response.data;

        output(
          {
            name: db.name,
            connstring: db.connstring,
            region: db.region,
            plan: db.plan,
            status: db.status,
            created_at: db.created_at,
            updated_at: db.updated_at,
          },
          [
            '',
            `  Database: ${db.name}`,
            '',
            `  Status:       ${db.status}`,
            `  Region:       ${db.region}`,
            `  Plan:         ${db.plan}`,
            `  Created:      ${db.created_at}`,
            `  Updated:      ${db.updated_at}`,
            '',
            `  Connection string:`,
            `  ${db.connstring || '(not available — database may still be provisioning)'}`,
            '',
          ].join('\n'),
        );
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Unknown error';
        fail(message, ExitCode.ERROR);
      }
    });
}
