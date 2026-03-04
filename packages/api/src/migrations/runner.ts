/**
 * Migration runner — applies SQL migration files to a customer's Postgres database.
 *
 * The runner:
 * 1. Connects to the customer's Postgres using their connection string
 * 2. Ensures the _snoopgres_migrations tracking table exists
 * 3. Compares uploaded files against already-applied migrations
 * 4. Applies pending migrations in lexicographic order
 * 5. Fails on first error, reporting which file failed and the SQL error
 *
 * Migrations run inside individual transactions — each file is atomic,
 * but the full batch is NOT wrapped in a single transaction (partial
 * progress is preserved on failure).
 */

import type { MigrationFile, MigrateResult } from '@snoopgres/shared';
import {
  ensureTrackingTable,
  getAppliedMigrations,
  recordMigration,
  computeChecksum,
} from './tracker.js';
import type { PgQuery } from './tracker.js';

/** Options for the migration runner. */
export interface RunMigrationsOptions {
  /** Postgres connection string for the target database. */
  connstring: string;
  /** Migration files to apply, already sorted by the caller. */
  files: MigrationFile[];
  /** If true, do not execute — just report what would happen. */
  dryRun: boolean;
}

/**
 * Create a PgQuery function that connects to a Postgres database.
 *
 * We dynamically import pg to keep it optional at the module level
 * (the API may not always need Postgres connectivity for all routes).
 */
async function createPgQuery(connstring: string): Promise<{ query: PgQuery; close: () => Promise<void> }> {
  // Dynamic import so pg is only loaded when migrations run.
  const { default: pg } = await import('pg');
  const client = new pg.Client({
    connectionString: connstring,
    // Fly.io's TLS proxy uses its own certs — accept them without
    // validating against the system CA store.
    ssl: { rejectUnauthorized: false },
  });
  await client.connect();

  const query: PgQuery = async (sql: string, params?: unknown[]) => {
    const result = await client.query(sql, params);
    return { rows: result.rows as Record<string, unknown>[] };
  };

  const close = async () => {
    await client.end();
  };

  return { query, close };
}

/**
 * Run migrations against a customer's Postgres database.
 *
 * Files are applied in lexicographic order of their filenames.
 * Already-applied migrations are skipped (idempotent).
 * Stops on first error and reports which file failed.
 */
export async function runMigrations(
  options: RunMigrationsOptions,
): Promise<MigrateResult> {
  const { connstring, files, dryRun } = options;

  // Sort files lexicographically by filename.
  const sorted = [...files].sort((a, b) => a.filename.localeCompare(b.filename));

  const result: MigrateResult = {
    applied: [],
    skipped: [],
    pending: [],
    error: null,
    failed_file: null,
  };

  const { query, close } = await createPgQuery(connstring);

  try {
    // Ensure tracking table exists.
    await ensureTrackingTable(query);

    // Get already-applied migrations.
    const applied = await getAppliedMigrations(query);
    const appliedSet = new Set(applied.map((m) => m.filename));

    // Classify each file.
    for (const file of sorted) {
      if (appliedSet.has(file.filename)) {
        result.skipped.push(file.filename);
      } else {
        result.pending.push(file.filename);
      }
    }

    // In dry-run mode, return the classification without executing.
    if (dryRun) {
      return result;
    }

    // Apply pending migrations one by one.
    const pendingFiles = sorted.filter((f) => !appliedSet.has(f.filename));

    for (const file of pendingFiles) {
      try {
        // Run each migration in its own transaction.
        await query('BEGIN');
        await query(file.sql);
        const checksum = computeChecksum(file.sql);
        await recordMigration(query, file.filename, checksum);
        await query('COMMIT');

        // Move from pending to applied in the result.
        result.pending = result.pending.filter((f) => f !== file.filename);
        result.applied.push(file.filename);
      } catch (err) {
        // Rollback the failed transaction.
        try {
          await query('ROLLBACK');
        } catch {
          // Ignore rollback errors.
        }

        const message = err instanceof Error ? err.message : 'Unknown SQL error';
        result.error = `Migration "${file.filename}" failed: ${message}`;
        result.failed_file = file.filename;

        // Stop on first error.
        return result;
      }
    }

    return result;
  } finally {
    await close();
  }
}

/**
 * Get migration status (applied vs pending) without running anything.
 */
export async function getMigrationStatus(
  connstring: string,
  filenames: string[],
): Promise<{ applied: Array<{ filename: string; checksum: string; applied_at: string }>; pending: string[] }> {
  const { query, close } = await createPgQuery(connstring);

  try {
    await ensureTrackingTable(query);
    const applied = await getAppliedMigrations(query);
    const appliedSet = new Set(applied.map((m) => m.filename));

    const sorted = [...filenames].sort((a, b) => a.localeCompare(b));
    const pending = sorted.filter((f) => !appliedSet.has(f));

    // Only return applied records that match the requested filenames.
    const relevantApplied = applied.filter((m) => filenames.includes(m.filename));

    return { applied: relevantApplied, pending };
  } finally {
    await close();
  }
}
