/**
 * snoopgres destroy <name> — Destroy a database permanently.
 *
 * Destroys the Fly.io machine, deletes all data and snapshots.
 * A final safety snapshot is taken automatically before destroy
 * and is retrievable for 24 hours.
 *
 * Options:
 *   --confirm    Skip confirmation and destroy immediately
 *   --json       Output structured JSON (inherited global flag)
 *
 * Without --confirm:
 *   - Default (non-interactive / piped): prints warning and exits with error
 *   - Interactive (TTY): prompts user to type the database name to confirm
 */

import { createInterface } from 'node:readline';
import type { Command } from 'commander';
import { apiRequest, ApiError } from '../api-client.js';
import { output, info, fail } from '../output.js';
import { ExitCode } from '@snoopgres/shared';
import type { ApiResponse, DestroyDatabaseResponse } from '@snoopgres/shared';

interface DestroyOptions {
  confirm?: boolean;
}

/**
 * Prompt the user to type the database name to confirm destruction.
 * Returns true if the user typed the name correctly, false otherwise.
 */
function promptConfirmation(name: string): Promise<boolean> {
  return new Promise((resolve) => {
    const rl = createInterface({
      input: process.stdin,
      output: process.stderr,
    });

    console.error('');
    console.error(
      `  WARNING: This will permanently destroy database "${name}" and all its data.`,
    );
    console.error(
      '  The associated Fly app will also be deleted.',
    );
    console.error(
      '  A final safety snapshot will be taken (retrievable for 24 hours).',
    );
    console.error('');
    console.error(`  Type the database name to confirm: `);

    rl.question('  > ', (answer) => {
      rl.close();
      resolve(answer.trim() === name);
    });
  });
}

export function registerDestroy(program: Command): void {
  program
    .command('destroy <name>')
    .description('Destroy a database permanently (takes a final safety snapshot)')
    .option('--confirm', 'Skip confirmation prompt and destroy immediately')
    .action(async (name: string, opts: DestroyOptions) => {
      // Without --confirm, handle confirmation.
      if (!opts.confirm) {
        // Check if we're running in an interactive terminal (TTY).
        const isInteractive = process.stdin.isTTY === true;

        if (isInteractive) {
          // Interactive mode: prompt for database name confirmation.
          const confirmed = await promptConfirmation(name);
          if (!confirmed) {
            fail(
              'Database name did not match. Destroy cancelled.',
              ExitCode.ERROR,
            );
          }
        } else {
          // Non-interactive / piped: print warning and exit.
          fail(
            'Destroy is a permanent, irreversible operation. ' +
              'The database and its Fly app will be deleted. ' +
              'Pass --confirm to proceed.\n' +
              `\n  snoopgres destroy ${name} --confirm`,
            ExitCode.ERROR,
          );
        }
      }

      info(`Destroying database "${name}"...`);
      info(
        'A final safety snapshot will be taken (retrievable for 24 hours).',
      );

      try {
        const response = await apiRequest<
          ApiResponse<DestroyDatabaseResponse>
        >({
          method: 'DELETE',
          path: `/databases/${encodeURIComponent(name)}?confirm=true`,
          requiresAuth: true,
        });

        const result = response.data;

        output(
          {
            destroyed: result.destroyed,
            name: result.name,
            final_snapshot_id: result.final_snapshot_id,
          },
          [
            '',
            `  Database "${result.name}" has been destroyed.`,
            '',
            result.final_snapshot_id
              ? `  Final snapshot: ${result.final_snapshot_id}`
              : '  Final snapshot: none (database was not running)',
            result.final_snapshot_id
              ? '  This snapshot is retrievable for 24 hours.'
              : '',
            '',
          ]
            .filter((line) => line !== undefined)
            .join('\n'),
        );
      } catch (err) {
        if (err instanceof ApiError) {
          fail(err.message, ExitCode.ERROR);
        }
        const message =
          err instanceof Error ? err.message : 'Unknown error';
        fail(message, ExitCode.ERROR);
      }
    });
}
