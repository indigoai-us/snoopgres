/**
 * Usage metering for snoopgres billing.
 *
 * Tracks storage GB, compute hours, and snapshot count per database.
 * Metrics are derived from database state and snapshot records.
 */

import { getDb } from '../db/sqlite.js';
import type { UsageMetrics, Plan, DatabaseStatus } from '@snoopgres/shared';
import { PLAN_PRICING } from '@snoopgres/shared';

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
 * Calculate the total monthly cost in cents for a user.
 *
 * Sums up per-database plan prices. The free tier (1 starter DB) is
 * handled by not charging for the first starter DB if the user qualifies.
 */
export function calculateMonthlyCostCents(
  userId: number,
  freeTierActive: boolean,
): number {
  const db = getDb();

  const databases = db
    .prepare(
      `SELECT plan FROM databases
       WHERE user_id = ? AND status != 'error'
       ORDER BY created_at ASC`,
    )
    .all(userId) as Array<{ plan: string }>;

  let totalCents = 0;
  let starterCount = 0;

  for (const row of databases) {
    const plan = row.plan as Plan;
    const price = PLAN_PRICING[plan].priceCents;

    if (plan === 'starter') {
      starterCount++;
      // Free tier: first starter DB is free.
      if (freeTierActive && starterCount === 1) {
        continue;
      }
    }

    totalCents += price;
  }

  return totalCents;
}
