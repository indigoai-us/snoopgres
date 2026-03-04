/**
 * snoopgres admin — Administrative commands for operators.
 *
 * Subcommands:
 *   migrate-isolation  Migrate databases from shared app to per-database Fly apps
 *
 * These commands call admin API endpoints. They require authentication and
 * are intended for operators, not end users.
 */

import type { Command } from 'commander';
import { apiRequest, ApiError } from '../api-client.js';
import { output, info, fail } from '../output.js';
import { ExitCode } from '@snoopgres/shared';

/** Migration result for a single database. */
interface MigrationResult {
  name: string;
  status: 'migrated' | 'skipped' | 'failed';
  oldApp: string;
  newApp: string | null;
  oldMachineId: string | null;
  newMachineId: string | null;
  error?: string;
}

/** Summary of the full migration run. */
interface MigrationSummary {
  total: number;
  migrated: number;
  skipped: number;
  failed: number;
  results: MigrationResult[];
  logs?: string[];
}

/** Migration candidate from the status endpoint. */
interface MigrationCandidate {
  id: number;
  name: string;
  region: string;
  plan: string;
  fly_machine_id: string | null;
  fly_app_name: string | null;
}

/** API response wrapper. */
interface ApiResponse<T> {
  data: T;
}

interface MigrateIsolationOptions {
  dryRun?: boolean;
}

export function registerAdmin(program: Command): void {
  const admin = program
    .command('admin')
    .description('Administrative commands (operator use only)');

  admin
    .command('migrate-isolation')
    .description(
      'Migrate existing databases from the shared snoopgres-db-engine app to individual per-database Fly apps',
    )
    .option('--dry-run', 'Preview what would happen without making changes')
    .action(async (opts: MigrateIsolationOptions) => {
      const dryRun = opts.dryRun === true;

      try {
        if (dryRun) {
          info('Checking databases on the shared app (dry-run mode)...');
          info('');

          // First show the status (what needs migration).
          const statusResponse = await apiRequest<
            ApiResponse<{ candidates: MigrationCandidate[]; count: number }>
          >({
            method: 'GET',
            path: '/admin/migrate-isolation/status',
            requiresAuth: true,
          });

          const { candidates, count } = statusResponse.data;

          if (count === 0) {
            output(
              { total: 0, message: 'No databases need migration' },
              'No databases found on the shared app. Nothing to migrate.',
            );
            return;
          }

          info(
            `Found ${String(count)} database(s) on the shared app:`,
          );
          info('');

          for (const c of candidates) {
            info(
              `  - ${c.name} (region: ${c.region}, plan: ${c.plan}, machine: ${c.fly_machine_id ?? 'none'})`,
            );
          }
          info('');

          // Run the dry-run endpoint for detailed preview.
          const dryRunResponse = await apiRequest<
            ApiResponse<MigrationSummary>
          >({
            method: 'POST',
            path: '/admin/migrate-isolation/dry-run',
            requiresAuth: true,
          });

          const summary = dryRunResponse.data;

          info('Each database would be migrated to its own Fly app:');
          info('');
          for (const r of summary.results) {
            info(`  ${r.name}:`);
            info(
              `    Old: ${r.oldApp} / machine ${r.oldMachineId ?? '(none)'}`,
            );
            info(`    New: ${r.newApp ?? 'unknown'} / new machine`);
            info('');
          }

          info(
            'Rollback: Old machines will be stopped (not deleted) on the shared app.',
          );
          info(
            'To restart an old machine: fly machines start <machine-id> -a snoopgres-db-engine',
          );
          info(
            'To delete a migrated per-database app: fly apps destroy snoopgres-db-<name>',
          );

          output(summary, '');
        } else {
          // Live migration.
          info('Running isolation migration (LIVE mode)...');
          info('');
          info(
            'This will create new per-database Fly apps and migrate data.',
          );
          info(
            'Old machines will be stopped (not deleted) for rollback safety.',
          );
          info('');

          const response = await apiRequest<
            ApiResponse<MigrationSummary>
          >({
            method: 'POST',
            path: '/admin/migrate-isolation',
            requiresAuth: true,
          });

          const summary = response.data;

          // Print server-side logs.
          if (summary.logs) {
            for (const line of summary.logs) {
              info(line);
            }
          }

          info('');
          info('--- Migration Summary ---');
          info(`Total:    ${String(summary.total)}`);
          info(`Migrated: ${String(summary.migrated)}`);
          info(`Skipped:  ${String(summary.skipped)}`);
          info(`Failed:   ${String(summary.failed)}`);
          info('');

          // Show details for each database.
          for (const r of summary.results) {
            const icon =
              r.status === 'migrated'
                ? 'OK'
                : r.status === 'skipped'
                  ? 'SKIP'
                  : 'FAIL';
            const detail = r.error ? ` (${r.error})` : '';
            info(
              `  [${icon}] ${r.name}: ${r.oldApp} -> ${r.newApp ?? 'n/a'}${detail}`,
            );
          }

          if (summary.migrated > 0) {
            info('');
            info('Rollback instructions:');
            info(
              '  Old machines are stopped (not deleted) on snoopgres-db-engine.',
            );
            info('  To roll back a database:');
            info(
              '    1. Restart the old machine: fly machines start <old-machine-id> -a snoopgres-db-engine',
            );
            info(
              '    2. Update the database record via the API or direct SQLite access',
            );
            info(
              '    3. Delete the new per-database app: fly apps destroy snoopgres-db-<name>',
            );
          }

          output(summary, '');

          if (summary.failed > 0) {
            process.exit(ExitCode.ERROR);
          }
        }
      } catch (err) {
        if (err instanceof ApiError) {
          fail(err.message, ExitCode.ERROR);
        }
        const message =
          err instanceof Error ? err.message : 'Unknown error';
        fail(`Migration failed: ${message}`, ExitCode.ERROR);
      }
    });
}
