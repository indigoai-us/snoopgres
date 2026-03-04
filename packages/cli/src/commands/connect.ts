/**
 * snoopgres connect <name> — Open a psql session to a database.
 *
 * Fetches the connection string from the API and spawns a child_process
 * running psql. Checks if psql is installed first and suggests install
 * instructions if missing.
 */

import type { Command } from 'commander';
import { spawnSync, execSync } from 'node:child_process';
import { getAuthed } from '../api-client.js';
import { info, fail } from '../output.js';
import { ExitCode } from '@snoopgres/shared';
import type { ApiResponse, InfoDatabaseResponse } from '@snoopgres/shared';

/** Check whether psql is available on the system PATH. */
function isPsqlInstalled(): boolean {
  try {
    execSync('psql --version', { stdio: 'pipe' });
    return true;
  } catch {
    return false;
  }
}

/** Platform-specific install instructions for psql. */
function getPsqlInstallHint(): string {
  const platform = process.platform;
  if (platform === 'darwin') {
    return 'Install via Homebrew: brew install libpq && brew link --force libpq';
  }
  if (platform === 'win32') {
    return 'Install PostgreSQL from https://www.postgresql.org/download/windows/ or via Scoop: scoop install postgresql';
  }
  // Linux and others.
  return 'Install via your package manager, e.g.: sudo apt install postgresql-client';
}

export function registerConnect(program: Command): void {
  program
    .command('connect <name>')
    .description('Open psql session')
    .action(async (name: string) => {
      // Verify psql is installed before making the API call.
      if (!isPsqlInstalled()) {
        fail(
          [
            'psql is not installed or not found in PATH.',
            '',
            getPsqlInstallHint(),
            '',
            'Alternatively, use `snoopgres connstring ' + name + '` to get the connection string and use any Postgres client.',
          ].join('\n'),
          ExitCode.ERROR,
        );
      }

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

        if (db.status !== 'running') {
          fail(
            `Database "${name}" is not running (status: ${db.status}). Cannot connect to a non-running database.`,
            ExitCode.ERROR,
          );
        }

        // Ensure sslmode=require is present in the connection string.
        // The API returns it, but guard against older records without it.
        let connStr = db.connstring;
        if (!connStr.includes('sslmode=')) {
          connStr += (connStr.includes('?') ? '&' : '?') + 'sslmode=require';
        }

        info(`Connecting to "${name}" (TLS)...`);

        // Spawn psql with the connection string, inheriting stdio so the
        // user gets a full interactive terminal.
        const result = spawnSync('psql', [connStr], {
          stdio: 'inherit',
        });

        if (result.error) {
          fail(`Failed to start psql: ${result.error.message}`, ExitCode.ERROR);
        }

        process.exit(result.status ?? 0);
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Unknown error';
        fail(message, ExitCode.ERROR);
      }
    });
}
