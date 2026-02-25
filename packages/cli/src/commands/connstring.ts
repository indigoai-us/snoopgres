/**
 * snoopgres connstring <name> — Print the bare connection string.
 *
 * The simplest command: fetches and prints the connection URI.
 * Pipe-friendly — outputs nothing but the connection string to stdout.
 * In --json mode, wraps it in { connstring }.
 */

import type { Command } from 'commander';
import { getAuthed } from '../api-client.js';
import { isJsonMode, fail } from '../output.js';
import { ExitCode } from '@snoopgres/shared';
import type { ApiResponse, InfoDatabaseResponse } from '@snoopgres/shared';

export function registerConnstring(program: Command): void {
  program
    .command('connstring <name>')
    .description('Print connection string')
    .action(async (name: string) => {
      try {
        const response = await getAuthed<ApiResponse<InfoDatabaseResponse>>(
          `/databases/${encodeURIComponent(name)}`,
        );

        const db = response.data;

        if (!db.connstring) {
          fail(
            `Database "${name}" does not have a connection string yet (status: ${db.status}). Wait for provisioning to complete.`,
            ExitCode.ERROR,
          );
        }

        if (isJsonMode()) {
          console.log(
            JSON.stringify({ name: db.name, connstring: db.connstring }),
          );
        } else {
          // Print bare connection string — no decoration, pipe-friendly.
          process.stdout.write(db.connstring + '\n');
        }
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Unknown error';
        fail(message, ExitCode.ERROR);
      }
    });
}
