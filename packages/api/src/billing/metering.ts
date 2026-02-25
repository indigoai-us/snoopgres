/**
 * Usage metering for snoopgres billing.
 *
 * Tracks storage GB, compute hours, and snapshot count per database.
 * Metrics are derived from database state and snapshot records.
 *
 * Supports two modes:
 * - **Cumulative** (for billing display): total usage since creation.
 * - **Delta** (for Stripe reporting): usage since last_usage_reported_at.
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
  last_usage_reported_at: string | null;
  destroyed_at: string | null;
}

/** Snapshot count row shape. */
interface SnapshotCountRow {
  database_id: number;
  count: number;
  total_bytes: number;
}

/** Extended usage info for a single database, including metering metadata. */
export interface DatabaseUsageInfo {
  id: number;
  name: string;
  plan: Plan;
  status: DatabaseStatus;
  usage: UsageMetrics;
}

/**
 * Get cumulative usage metrics for a single database.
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
 * Get cumulative usage metrics for all databases owned by a user.
 *
 * Returns a map of database name -> usage metrics.
 */
export function getAllDatabaseUsage(
  userId: number,
): Map<string, DatabaseUsageInfo> {
  const db = getDb();

  const databases = db
    .prepare(
      `SELECT id, name, plan, status, created_at FROM databases
       WHERE user_id = ? AND status != 'error'
       ORDER BY created_at ASC`,
    )
    .all(userId) as DatabaseUsageRow[];

  const result = new Map<string, DatabaseUsageInfo>();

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

// ---------------------------------------------------------------------------
// Delta-based usage calculation (for Stripe reporting)
// ---------------------------------------------------------------------------

/** Database row shape for delta usage queries, includes billing item IDs. */
export interface DatabaseBillingRow {
  id: number;
  user_id: number;
  name: string;
  plan: string;
  status: string;
  created_at: string;
  last_usage_reported_at: string | null;
  destroyed_at: string | null;
  compute_hours_item_id: string | null;
  storage_gb_item_id: string | null;
  snapshot_count_item_id: string | null;
}

/** Delta usage metrics since last report for a single database. */
export interface DeltaUsageMetrics {
  /** Compute hours accrued since last report (only while status=running). */
  compute_hours: number;
  /** Current storage GB (point-in-time snapshot, not a delta). */
  storage_gb: number;
  /** Current snapshot-days: count of active snapshots (point-in-time). */
  snapshot_days: number;
}

/** Full delta report for a single database. */
export interface DatabaseDeltaReport {
  database: DatabaseBillingRow;
  delta: DeltaUsageMetrics;
}

/**
 * Calculate delta usage for a single database since its last report.
 *
 * Compute hours: elapsed time between `since` and `now` only if the database
 * was running. Handles:
 * - DB created mid-period: `since` falls back to `created_at`.
 * - DB destroyed mid-period: `until` caps at `destroyed_at`.
 * - DB stopped: compute_hours = 0 for that interval.
 *
 * Storage GB: current point-in-time snapshot of storage (not a delta).
 * Stripe uses `action: 'set'` so we report the current level each period.
 *
 * Snapshot-days: number of active snapshots * 1 (reported per reporting interval).
 * Each report covers one unit interval, so snapshot_days = count of active snapshots.
 */
export function calculateDeltaUsage(
  dbRow: DatabaseBillingRow,
  userId: number,
  now?: Date,
): DeltaUsageMetrics {
  const db = getDb();
  const currentTime = now ?? new Date();

  // Determine the start of this delta period.
  const since = dbRow.last_usage_reported_at
    ? new Date(dbRow.last_usage_reported_at)
    : new Date(dbRow.created_at);

  // Determine the end of this delta period.
  const until = dbRow.destroyed_at
    ? new Date(Math.min(new Date(dbRow.destroyed_at).getTime(), currentTime.getTime()))
    : currentTime;

  // Compute hours: only if the DB is (or was) running during the period.
  let computeHours = 0;
  if (dbRow.status === 'running' || dbRow.destroyed_at) {
    // If destroyed, it was running until destroyed_at (or we count up to destroyed_at).
    // If currently running, count from since to until.
    const start = since.getTime();
    const end = until.getTime();
    if (end > start) {
      // Only count compute if DB is/was running. For stopped DBs, compute = 0.
      if (dbRow.status === 'running' || dbRow.destroyed_at) {
        computeHours = (end - start) / (1000 * 60 * 60);
      }
    }
  }

  // Storage GB: current snapshot-based estimate (point-in-time).
  const snapRow = db
    .prepare(
      `SELECT COUNT(*) as count, COALESCE(SUM(size_bytes), 0) as total_bytes
       FROM snapshots
       WHERE database_id = ? AND user_id = ? AND expires_at > datetime('now')`,
    )
    .get(dbRow.id, userId) as SnapshotCountRow;

  const storageGb = snapRow.total_bytes / (1024 * 1024 * 1024);

  // Snapshot-days: number of active snapshots (each report interval = 1 day unit).
  const snapshotDays = snapRow.count;

  return {
    compute_hours: Math.round(computeHours * 10000) / 10000,
    storage_gb: Math.round(storageGb * 100) / 100,
    snapshot_days: snapshotDays,
  };
}

/**
 * Get all databases that need usage reporting for a given user.
 *
 * Returns databases that have metered subscription items and are either:
 * - Currently active (running/stopped/provisioning)
 * - Recently destroyed (destroyed_at is set but final usage not yet reported)
 */
export function getDatabasesForReporting(userId: number): DatabaseBillingRow[] {
  const db = getDb();

  return db
    .prepare(
      `SELECT id, user_id, name, plan, status, created_at,
              last_usage_reported_at, destroyed_at,
              compute_hours_item_id, storage_gb_item_id, snapshot_count_item_id
       FROM databases
       WHERE user_id = ?
         AND status != 'error'
         AND compute_hours_item_id IS NOT NULL
       ORDER BY created_at ASC`,
    )
    .all(userId) as DatabaseBillingRow[];
}

/**
 * Get all users that have databases needing usage reporting.
 *
 * Returns distinct user IDs that have at least one database with
 * metered subscription items.
 */
export function getUsersWithMeteredDatabases(): number[] {
  const db = getDb();

  const rows = db
    .prepare(
      `SELECT DISTINCT user_id FROM databases
       WHERE status != 'error'
         AND compute_hours_item_id IS NOT NULL`,
    )
    .all() as Array<{ user_id: number }>;

  return rows.map((r) => r.user_id);
}

/**
 * Update the last_usage_reported_at timestamp for a database.
 */
export function updateLastReportedAt(
  databaseId: number,
  reportedAt: Date,
): void {
  const db = getDb();
  db.prepare(
    "UPDATE databases SET last_usage_reported_at = ?, updated_at = datetime('now') WHERE id = ?",
  ).run(reportedAt.toISOString(), databaseId);
}

/**
 * Get aggregate delta usage across all of a user's databases.
 *
 * Used for free tier deduction at the account level before reporting to Stripe.
 */
export function getAggregateDeltaUsage(
  userId: number,
  now?: Date,
): { reports: DatabaseDeltaReport[]; totals: DeltaUsageMetrics } {
  const databases = getDatabasesForReporting(userId);

  const reports: DatabaseDeltaReport[] = [];
  let totalCompute = 0;
  let totalStorage = 0;
  let totalSnapshotDays = 0;

  for (const dbRow of databases) {
    const delta = calculateDeltaUsage(dbRow, userId, now);
    reports.push({ database: dbRow, delta });
    totalCompute += delta.compute_hours;
    totalStorage += delta.storage_gb;
    totalSnapshotDays += delta.snapshot_days;
  }

  return {
    reports,
    totals: {
      compute_hours: Math.round(totalCompute * 10000) / 10000,
      storage_gb: Math.round(totalStorage * 100) / 100,
      snapshot_days: totalSnapshotDays,
    },
  };
}
