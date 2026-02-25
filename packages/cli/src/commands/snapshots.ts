/**
 * snoopgres snapshots <name> — List available snapshots for a database.
 *
 * Displays snapshots sorted by creation date (newest first)
 * with id, size, and created_at.
 *
 * Options:
 *   --json   Output structured JSON (inherited global flag)
 */

import type { Command } from 'commander';
import { getAuthed } from '../api-client.js';
import { output, info, fail } from '../output.js';
import { ExitCode } from '@snoopgres/shared';
import type { ApiResponse, ListSnapshotsResponse } from '@snoopgres/shared';

/** Pad a string to a fixed width for table formatting. */
function pad(text: string, width: number): string {
  return text.padEnd(width);
}

/** Format bytes into a human-readable string. */
function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  const size = bytes / Math.pow(1024, i);
  return `${size.toFixed(1)} ${units[i] ?? 'B'}`;
}

export function registerSnapshots(program: Command): void {
  program
    .command('snapshots <name>')
    .description('List available snapshots for a database')
    .action(async (name: string) => {
      info(`Listing snapshots for database "${name}"...`);

      try {
        const response = await getAuthed<ApiResponse<ListSnapshotsResponse>>(
          `/databases/${encodeURIComponent(name)}/snapshots`,
        );

        const { snapshots, count } = response.data;

        if (count === 0) {
          output(
            { snapshots: [], count: 0 },
            `No snapshots found for database "${name}".`,
          );
          return;
        }

        output(
          { snapshots, count },
          formatSnapshotTable(name, snapshots),
        );
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Unknown error';
        fail(message, ExitCode.ERROR);
      }
    });
}

/** Format snapshots as a human-readable table. */
function formatSnapshotTable(
  dbName: string,
  snapshots: Array<{
    id: string;
    size_bytes: number;
    created_at: string;
    expires_at: string;
  }>,
): string {
  const lines: string[] = [''];
  lines.push(`Snapshots for "${dbName}" (${String(snapshots.length)} total):`);
  lines.push('');

  const header = `  ${pad('ID', 38)} ${pad('SIZE', 12)} ${pad('CREATED', 24)} EXPIRES`;
  lines.push(header);
  lines.push(`  ${'-'.repeat(header.length - 2)}`);

  for (const snap of snapshots) {
    lines.push(
      `  ${pad(snap.id, 38)} ${pad(formatBytes(snap.size_bytes), 12)} ${pad(snap.created_at, 24)} ${snap.expires_at}`,
    );
  }

  lines.push('');
  return lines.join('\n');
}
