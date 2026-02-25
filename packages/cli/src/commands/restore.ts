/**
 * snoopgres restore <name> <snapshot-id> — Restore a database from a snapshot.
 *
 * Downloads the snapshot from R2, decompresses, and applies via psql
 * on the Fly.io machine. This is a destructive operation — all current
 * data is replaced with the snapshot contents.
 *
 * Options:
 *   --confirm  Required flag to confirm destructive restore
 *   --json     Output structured JSON (inherited global flag)
 */

import type { Command } from 'commander';
import { postAuthed } from '../api-client.js';
import { output, info, fail } from '../output.js';
import { ExitCode } from '@snoopgres/shared';
import type { ApiResponse, RestoreSnapshotResponse } from '@snoopgres/shared';

interface RestoreOptions {
  confirm?: boolean;
}

export function registerRestore(program: Command): void {
  program
    .command('restore <name> <snapshot-id>')
    .description('Restore a database from a snapshot (destructive)')
    .option(
      '--confirm',
      'Confirm the destructive restore operation',
    )
    .action(async (name: string, snapshotId: string, opts: RestoreOptions) => {
      // Safety guard: require --confirm flag.
      if (!opts.confirm) {
        fail(
          'Restore is a destructive operation that replaces all current data. ' +
            'Pass --confirm to proceed.\n' +
            `\n  snoopgres restore ${name} ${snapshotId} --confirm`,
          ExitCode.ERROR,
        );
      }

      info(`Restoring database "${name}" from snapshot "${snapshotId}"...`);
      info('WARNING: This will replace all current data in the database.');

      try {
        const response = await postAuthed<ApiResponse<RestoreSnapshotResponse>>(
          `/databases/${encodeURIComponent(name)}/snapshots/${encodeURIComponent(snapshotId)}/restore?confirm=true`,
          {},
        );

        const result = response.data;

        output(
          {
            restored: result.restored,
            snapshot_id: result.snapshot_id,
            database_name: result.database_name,
            restored_at: result.restored_at,
          },
          [
            '',
            '  Database restored successfully!',
            '',
            `  Database:     ${result.database_name}`,
            `  Snapshot ID:  ${result.snapshot_id}`,
            `  Restored at:  ${result.restored_at}`,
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
