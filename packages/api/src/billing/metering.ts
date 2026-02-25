/**
 * Usage metering for snoopgres billing.
 *
 * Tracks storage GB, compute hours, and snapshot count per database.
 * Metrics are derived from database state and snapshot records.
 *
 * With usage-based billing, costs are calculated from actual usage
 * rather than fixed per-plan prices. See plans.ts for cost calculation.
 */

import { getDb } from '../db/sqlite.js';
import type { UsageMetrics, Plan, DatabaseStatus } from '@snoopgres/shared';

/** Database row shape for usage queries. */
interface DatabaseUsageRow {
  id: number;
  name: string;
  plan: string;
  status: string;
  created_at: string;
}

/** Snapshot count row shape. */
interface SnapshotCountRow {
  database_id: number;
  count: number;
  total_bytes: number;
}

/**
 * Get usage metrics for a single database.
 *
 * - storage_gb: estimated from snapshot sizes (sum of snapshot bytes / 1GB)
 * - compute_hours: hours since creation if running, 0 if stopped
 * - snapshot_count: number of active (non-expired) snapshots
 */
export function getDatabaseUsage(
  databaseId: number,
  userId: number,
): UsageMetrics {
  const db = getDb();

  // Count active snapshots and total size.
  const snapRow = db
    .prepare(
      `SELECT COUNT(*) as count, COALESCE(SUM(size_bytes), 0) as total_bytes
       FROM snapshots
       WHERE database_id = ? AND user_id = ? AND expires_at > datetime('now')`,
    )
    .get(databaseId, userId) as SnapshotCountRow;

  // Get database created_at and status for compute hours.
  const dbRow = db
    .prepare('SELECT created_at, status FROM databases WHERE id = ? AND user_id = ?')
    .get(databaseId, userId) as { created_at: string; status: string } | undefined;

  // Storage: estimate from snapshot data (proxy for actual DB size).
  // In production this would query Fly.io Machines API for actual disk usage.
  const storageGb = snapRow.total_bytes / (1024 * 1024 * 1024);

  // Compute hours: time since creation if database is running.
  let computeHours = 0;
  if (dbRow?.status === 'running') {
    const created = new Date(dbRow.created_at).getTime();
    const now = Date.now();
    computeHours = (now - created) / (1000 * 60 * 60);
  }

  return {
    storage_gb: Math.round(storageGb * 100) / 100,
    compute_hours: Math.round(computeHours * 100) / 100,
    snapshot_count: snapRow.count,
  };
}

/**
 * Get usage metrics for all databases owned by a user.
 *
 * Returns a map of database name -> usage metrics.
 */
export function getAllDatabaseUsage(
  userId: number,
): Map<string, { id: number; name: string; plan: Plan; status: DatabaseStatus; usage: UsageMetrics }> {
  const db = getDb();

  const databases = db
    .prepare(
      `SELECT id, name, plan, status, created_at FROM databases
       WHERE user_id = ? AND status != 'error'
       ORDER BY created_at ASC`,
    )
    .all(userId) as DatabaseUsageRow[];

  const result = new Map<
    string,
    { id: number; name: string; plan: Plan; status: DatabaseStatus; usage: UsageMetrics }
  >();

  for (const row of databases) {
    const usage = getDatabaseUsage(row.id, userId);
    result.set(row.name, {
      id: row.id,
      name: row.name,
      plan: row.plan as Plan,
      status: row.status as DatabaseStatus,
      usage,
    });
  }

  return result;
}

/**
 * Get aggregate usage across all databases for a user.
 *
 * Sums compute_hours, storage_gb, and snapshot_count across all active databases.
 * Used for free tier calculations and account-level billing summaries.
 */
export function getAggregateUsage(userId: number): UsageMetrics {
  const usageMap = getAllDatabaseUsage(userId);

  let totalCompute = 0;
  let totalStorage = 0;
  let totalSnapshots = 0;

  for (const [, entry] of usageMap) {
    totalCompute += entry.usage.compute_hours;
    totalStorage += entry.usage.storage_gb;
    totalSnapshots += entry.usage.snapshot_count;
  }

  return {
    compute_hours: Math.round(totalCompute * 100) / 100,
    storage_gb: Math.round(totalStorage * 100) / 100,
    snapshot_count: totalSnapshots,
  };
}
