/**
 * snoopgres migrate <name> <path> — Apply SQL migrations to a database.
 *
 * Reads .sql files from the given directory, uploads them to the API,
 * and the API applies them server-side to the customer's Postgres.
 *
 * Options:
 *   --status    Show which migrations are applied vs pending
 *   --dry-run   Show what would be applied without executing
 *   --json      Output structured JSON (inherited global flag)
 */

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve, join } from 'node:path';
import type { Command } from 'commander';
import { postAuthed } from '../api-client.js';
import { output, info, fail } from '../output.js';
import { ExitCode } from '@snoopgres/shared';
import type {
  ApiResponse,
  MigrateResult,
  MigrationFile,
  MigrationStatusResponse,
} from '@snoopgres/shared';

interface MigrateOptions {
  status?: boolean;
  dryRun?: boolean;
}

/** Pad a string to a fixed width for table formatting. */
function pad(text: string, width: number): string {
  return text.padEnd(width);
}

export function registerMigrate(program: Command): void {
  program
    .command('migrate <name> [path]')
    .description('Apply SQL migrations to a database')
    .option('-s, --status', 'Show migration status (applied vs pending)')
    .option('--dry-run', 'Preview what would be applied without executing')
    .action(async (name: string, dirPath: string | undefined, opts: MigrateOptions) => {
      const migrationDir = resolve(dirPath ?? './migrations');

      // Validate the migrations directory exists.
      try {
        const stat = statSync(migrationDir);
        if (!stat.isDirectory()) {
          fail(`"${migrationDir}" is not a directory.`, ExitCode.ERROR);
        }
      } catch {
        fail(
          `Migrations directory not found: ${migrationDir}`,
          ExitCode.ERROR,
        );
      }

      // Read all .sql files from the directory.
      const allFiles = readdirSync(migrationDir).sort();
      const sqlFiles = allFiles.filter((f) => f.endsWith('.sql'));

      if (sqlFiles.length === 0) {
        fail(
          `No .sql files found in ${migrationDir}`,
          ExitCode.ERROR,
        );
      }

      // --- Status mode ---
      if (opts.status) {
        await handleStatus(name, sqlFiles);
        return;
      }

      // --- Migrate (or dry-run) mode ---
      await handleMigrate(name, migrationDir, sqlFiles, opts.dryRun === true);
    });
}

/**
 * Handle --status: query the API for migration status and display it.
 */
async function handleStatus(name: string, filenames: string[]): Promise<void> {
  info(`Checking migration status for "${name}"...`);

  try {
    const response = await postAuthed<ApiResponse<MigrationStatusResponse>>(
      `/databases/${encodeURIComponent(name)}/migrations/status`,
      { filenames },
    );

    const { applied, pending } = response.data;

    output(
      { applied, pending },
      formatStatusTable(applied, pending),
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    fail(message, ExitCode.ERROR);
  }
}

/**
 * Handle migrate / --dry-run: upload SQL files to the API and apply them.
 */
async function handleMigrate(
  name: string,
  migrationDir: string,
  sqlFiles: string[],
  dryRun: boolean,
): Promise<void> {
  // Read file contents.
  const files: MigrationFile[] = sqlFiles.map((filename) => ({
    filename,
    sql: readFileSync(join(migrationDir, filename), 'utf-8'),
  }));

  if (dryRun) {
    info(`Dry run: checking what would be applied to "${name}"...`);
  } else {
    info(`Applying ${String(files.length)} migration(s) to "${name}"...`);
  }

  try {
    const response = await postAuthed<ApiResponse<MigrateResult>>(
      `/databases/${encodeURIComponent(name)}/migrations`,
      { files, dry_run: dryRun },
    );

    const result = response.data;

    // If there was an error, show it and exit with error code.
    if (result.error) {
      output(
        result,
        formatMigrateResult(result, dryRun),
      );
      process.exit(ExitCode.ERROR);
    }

    output(result, formatMigrateResult(result, dryRun));
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    fail(message, ExitCode.ERROR);
  }
}

/**
 * Format the migration status as a human-readable table.
 */
function formatStatusTable(
  applied: Array<{ filename: string; checksum: string; applied_at: string }>,
  pending: string[],
): string {
  const lines: string[] = [''];

  if (applied.length > 0) {
    lines.push('Applied migrations:');
    const header = `  ${pad('FILENAME', 40)} ${pad('CHECKSUM', 12)} APPLIED AT`;
    lines.push(header);
    lines.push(`  ${'-'.repeat(header.length - 2)}`);
    for (const m of applied) {
      lines.push(`  ${pad(m.filename, 40)} ${pad(m.checksum, 12)} ${m.applied_at}`);
    }
    lines.push('');
  }

  if (pending.length > 0) {
    lines.push('Pending migrations:');
    for (const f of pending) {
      lines.push(`  ${f}`);
    }
    lines.push('');
  }

  if (applied.length === 0 && pending.length === 0) {
    lines.push('No migrations found.');
  }

  lines.push(`${String(applied.length)} applied, ${String(pending.length)} pending`);
  return lines.join('\n');
}

/**
 * Format the migration result as human-readable text.
 */
function formatMigrateResult(result: MigrateResult, dryRun: boolean): string {
  const lines: string[] = [''];

  if (dryRun) {
    lines.push('Dry run results:');
    lines.push('');
  }

  if (result.skipped.length > 0) {
    lines.push(`Skipped (already applied): ${String(result.skipped.length)}`);
    for (const f of result.skipped) {
      lines.push(`  - ${f}`);
    }
    lines.push('');
  }

  if (dryRun && result.pending.length > 0) {
    lines.push(`Would apply: ${String(result.pending.length)}`);
    for (const f of result.pending) {
      lines.push(`  + ${f}`);
    }
    lines.push('');
  }

  if (!dryRun && result.applied.length > 0) {
    lines.push(`Applied: ${String(result.applied.length)}`);
    for (const f of result.applied) {
      lines.push(`  + ${f}`);
    }
    lines.push('');
  }

  if (result.error) {
    lines.push(`Error: ${result.error}`);
    if (result.failed_file) {
      lines.push(`Failed file: ${result.failed_file}`);
    }

    // Show remaining pending if partial failure.
    if (result.pending.length > 0) {
      lines.push('');
      lines.push(`Remaining pending: ${String(result.pending.length)}`);
      for (const f of result.pending) {
        lines.push(`  ? ${f}`);
      }
    }
  } else if (!dryRun) {
    if (result.applied.length === 0 && result.skipped.length > 0) {
      lines.push('All migrations already applied. Nothing to do.');
    } else if (result.applied.length > 0) {
      lines.push('All migrations applied successfully.');
    }
  }

  return lines.join('\n');
}
