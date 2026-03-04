/**
 * snoopgres list — List all databases for the authenticated user.
 *
 * Displays a table with name, region, plan, status, and created_at.
 * Supports --json flag for machine-readable output.
 */

import type { Command } from 'commander';
import { getAuthed } from '../api-client.js';
import { output, fail } from '../output.js';
import { ExitCode } from '@snoopgres/shared';
import type { ApiResponse, ListDatabasesResponse, DatabaseSummary } from '@snoopgres/shared';

/** Status display with color indicators for human-readable output. */
const STATUS_ICONS: Record<string, string> = {
  running: 'running',
  stopped: 'stopped',
  provisioning: 'provisioning',
  error: 'ERROR',
};

/** Pad a string to a fixed width. */
function pad(text: string, width: number): string {
  return text.padEnd(width);
}

export function registerList(program: Command): void {
  program
    .command('list')
    .alias('ls')
    .description('List all databases')
    .action(async () => {
      try {
        const response = await getAuthed<ApiResponse<ListDatabasesResponse>>(
          '/databases',
        );

        const { databases, count } = response.data;

        if (count === 0) {
          output(
            { databases: [], count: 0 },
            'No databases found. Run `snoopgres create <name>` to create one.',
          );
          return;
        }

        output(
          { databases, count },
          formatTable(databases),
        );
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Unknown error';
        fail(message, ExitCode.ERROR);
      }
    });
}

/** Derive the hostname from the fly_app_name. */
function getHostname(db: DatabaseSummary): string {
  return db.fly_app_name ? `${db.fly_app_name}.fly.dev` : '-';
}

/** Format databases as a human-readable table. */
function formatTable(
  databases: DatabaseSummary[],
): string {
  const header = `${pad('NAME', 24)} ${pad('HOSTNAME', 34)} ${pad('REGION', 8)} ${pad('PLAN', 10)} ${pad('STATUS', 16)} CREATED`;
  const separator = '-'.repeat(header.length);

  const rows = databases.map((db) => {
    const status = STATUS_ICONS[db.status] ?? db.status;
    const hostname = getHostname(db);
    return `${pad(db.name, 24)} ${pad(hostname, 34)} ${pad(db.region, 8)} ${pad(db.plan, 10)} ${pad(status, 16)} ${db.created_at}`;
  });

  return ['', header, separator, ...rows, '', `${String(databases.length)} database(s)`].join(
    '\n',
  );
}
