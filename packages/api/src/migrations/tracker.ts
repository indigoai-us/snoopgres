/**
 * Migration tracker — manages the _snoopgres_migrations table on customer databases.
 *
 * This table lives on the customer's Postgres (not our SQLite metadata DB).
 * It tracks which migration files have been applied and their checksums.
 */

import type { MigrationRecord } from '@snoopgres/shared';

/**
 * SQL to create the migrations tracking table.
 * Uses IF NOT EXISTS so it is safe to run on every migration invocation.
 */
const CREATE_TRACKING_TABLE = `
  CREATE TABLE IF NOT EXISTS _snoopgres_migrations (
    id SERIAL PRIMARY KEY,
    filename TEXT NOT NULL UNIQUE,
    checksum TEXT NOT NULL,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
`;

/**
 * Compute a simple checksum for a SQL string.
 * Uses a basic hash for change detection (not cryptographic).
 */
export function computeChecksum(sql: string): string {
  // Simple djb2 hash — deterministic, fast, good enough for change detection.
  let hash = 5381;
  for (let i = 0; i < sql.length; i++) {
    hash = (hash * 33) ^ sql.charCodeAt(i);
  }
  // Convert to unsigned 32-bit hex string.
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/** Postgres query function signature (abstracted for testability). */
export interface PgQuery {
  (sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
}

/**
 * Ensure the _snoopgres_migrations tracking table exists on the target database.
 */
export async function ensureTrackingTable(query: PgQuery): Promise<void> {
  await query(CREATE_TRACKING_TABLE);
}

/**
 * Get all applied migrations from the tracking table.
 * Returns them sorted by filename (lexicographic).
 */
export async function getAppliedMigrations(
  query: PgQuery,
): Promise<MigrationRecord[]> {
  const result = await query(
    'SELECT filename, checksum, applied_at::text as applied_at FROM _snoopgres_migrations ORDER BY filename',
  );
  return result.rows.map((row) => ({
    filename: row['filename'] as string,
    checksum: row['checksum'] as string,
    applied_at: row['applied_at'] as string,
  }));
}

/**
 * Record a migration as applied in the tracking table.
 */
export async function recordMigration(
  query: PgQuery,
  filename: string,
  checksum: string,
): Promise<void> {
  await query(
    'INSERT INTO _snoopgres_migrations (filename, checksum) VALUES ($1, $2)',
    [filename, checksum],
  );
}
