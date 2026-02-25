/**
 * snoopgres snapshot <name> — Create a database snapshot.
 *
 * Triggers a pg_dump on the server, compresses with gzip, and stores in R2.
 *
 * Options:
 *   --json   Output structured JSON (inherited global flag)
 */

import type { Command } from 'commander';
import { postAuthed } from '../api-client.js';
import { output, info, fail } from '../output.js';
import { ExitCode } from '@snoopgres/shared';
import type { ApiResponse, CreateSnapshotResponse } from '@snoopgres/shared';

/** Format bytes into a human-readable string. */
function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  const size = bytes / Math.pow(1024, i);
  return `${size.toFixed(1)} ${units[i] ?? 'B'}`;
}

export function registerSnapshot(program: Command): void {
  program
    .command('snapshot <name>')
    .description('Create a database snapshot (pg_dump, gzip-compressed)')
    .action(async (name: string) => {
      info(`Creating snapshot for database "${name}"...`);

      try {
        const response = await postAuthed<ApiResponse<CreateSnapshotResponse>>(
          `/databases/${encodeURIComponent(name)}/snapshots`,
          {},
        );

        const snap = response.data;

        output(
          {
            id: snap.id,
            database_name: snap.database_name,
            size_bytes: snap.size_bytes,
            compressed: snap.compressed,
            created_at: snap.created_at,
            expires_at: snap.expires_at,
          },
          [
            '',
            '  Snapshot created successfully!',
            '',
            `  ID:          ${snap.id}`,
            `  Database:    ${snap.database_name}`,
            `  Size:        ${formatBytes(snap.size_bytes)}`,
            `  Compressed:  ${snap.compressed ? 'yes (gzip)' : 'no'}`,
            `  Created:     ${snap.created_at}`,
            `  Expires:     ${snap.expires_at}`,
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
