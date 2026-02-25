/**
 * Usage reporting engine for snoopgres billing.
 *
 * Calculates per-database usage deltas since last report, deducts free tier
 * allowance at the account level, and pushes metered usage records to Stripe.
 *
 * This module is separate from metering.ts (which calculates raw metrics).
 * The reporter orchestrates: gather deltas -> apply free tier -> push to Stripe.
 *
 * Can be called on-demand (from billing endpoint) or on a schedule.
 */

import { FREE_TIER_LIMITS } from '@snoopgres/shared';
import type { FreeTierLimits } from '@snoopgres/shared';
import { reportUsageRecord } from './stripe.js';
import {
  getAggregateDeltaUsage,
  getUsersWithMeteredDatabases,
  updateLastReportedAt,
} from './metering.js';
import type { DatabaseDeltaReport, DeltaUsageMetrics } from './metering.js';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** Result of reporting usage for a single database. */
export interface DatabaseReportResult {
  databaseId: number;
  databaseName: string;
  /** Raw delta usage before free tier deduction. */
  rawDelta: DeltaUsageMetrics;
  /** Billable usage after free tier deduction (what was sent to Stripe). */
  billable: DeltaUsageMetrics;
  /** Free tier amounts applied to this database. */
  freeTierApplied: DeltaUsageMetrics;
  /** Whether Stripe records were successfully submitted. */
  reported: boolean;
  /** Error message if reporting failed for this database. */
  error?: string;
}

/** Result of reporting usage for a single user account. */
export interface UserReportResult {
  userId: number;
  databases: DatabaseReportResult[];
  /** Account-level free tier remaining after all deductions. */
  freeTierRemaining: FreeTierLimits;
  /** Total raw usage across all databases. */
  totalRaw: DeltaUsageMetrics;
  /** Total billable usage after free tier. */
  totalBillable: DeltaUsageMetrics;
  /** Timestamp when this report was generated. */
  reportedAt: Date;
}

/** Result of a full reporting run across all users. */
export interface ReportingRunResult {
  users: UserReportResult[];
  totalUsersProcessed: number;
  totalDatabasesProcessed: number;
  totalErrors: number;
  startedAt: Date;
  completedAt: Date;
}

// ---------------------------------------------------------------------------
// Free tier deduction
// ---------------------------------------------------------------------------

/**
 * Apply free tier deductions across a set of database delta reports.
 *
 * Free tier is applied at the account level, distributed across databases
 * in creation order (oldest first). Each dimension is deducted independently.
 *
 * @param reports - Database delta reports sorted by creation date (oldest first).
 * @returns Per-database billable amounts and remaining free tier.
 */
export function applyFreeTierDeductions(
  reports: DatabaseDeltaReport[],
): {
  results: Array<{
    report: DatabaseDeltaReport;
    billable: DeltaUsageMetrics;
    freeTierApplied: DeltaUsageMetrics;
  }>;
  freeTierRemaining: FreeTierLimits;
} {
  let remainingCompute = FREE_TIER_LIMITS.compute_hours;
  let remainingStorage = FREE_TIER_LIMITS.storage_gb;
  let remainingSnapshots = FREE_TIER_LIMITS.snapshot_count;

  const results = reports.map((report) => {
    const { delta } = report;

    // Deduct free tier from compute hours.
    const freeCompute = Math.min(delta.compute_hours, remainingCompute);
    const billableCompute = delta.compute_hours - freeCompute;
    remainingCompute -= freeCompute;

    // Deduct free tier from storage GB.
    const freeStorage = Math.min(delta.storage_gb, remainingStorage);
    const billableStorage = delta.storage_gb - freeStorage;
    remainingStorage -= freeStorage;

    // Deduct free tier from snapshot-days.
    const freeSnapshots = Math.min(delta.snapshot_days, remainingSnapshots);
    const billableSnapshots = delta.snapshot_days - freeSnapshots;
    remainingSnapshots -= freeSnapshots;

    return {
      report,
      billable: {
        compute_hours: Math.round(billableCompute * 10000) / 10000,
        storage_gb: Math.round(billableStorage * 100) / 100,
        snapshot_days: billableSnapshots,
      },
      freeTierApplied: {
        compute_hours: Math.round(freeCompute * 10000) / 10000,
        storage_gb: Math.round(freeStorage * 100) / 100,
        snapshot_days: freeSnapshots,
      },
    };
  });

  return {
    results,
    freeTierRemaining: {
      compute_hours: Math.round(remainingCompute * 10000) / 10000,
      storage_gb: Math.round(remainingStorage * 100) / 100,
      snapshot_count: remainingSnapshots,
    },
  };
}

// ---------------------------------------------------------------------------
// Stripe usage record submission
// ---------------------------------------------------------------------------

/**
 * Submit a usage record to Stripe for a specific dimension.
 *
 * Only submits if:
 * - The subscription item ID exists (database has metered billing set up).
 * - The quantity is > 0 (avoid noise in Stripe).
 *
 * @returns true if the record was submitted (or skipped because quantity=0).
 */
async function submitUsageRecord(
  subscriptionItemId: string | null,
  quantity: number,
  timestamp: number,
): Promise<void> {
  if (!subscriptionItemId) {
    return;
  }

  // Skip zero-quantity records to avoid Stripe noise.
  if (quantity <= 0) {
    return;
  }

  await reportUsageRecord(subscriptionItemId, quantity, timestamp);
}

// ---------------------------------------------------------------------------
// Per-user reporting
// ---------------------------------------------------------------------------

/**
 * Report usage for a single user account.
 *
 * 1. Calculates delta usage for each database since last report.
 * 2. Applies free tier deductions at the account level.
 * 3. Submits billable usage to Stripe via usage records.
 * 4. Updates last_usage_reported_at for each database.
 *
 * @param userId - The user to report usage for.
 * @param now - Optional override for current time (useful for testing).
 * @returns Detailed report of what was submitted.
 */
export async function reportUsageForUser(
  userId: number,
  now?: Date,
): Promise<UserReportResult> {
  const reportTime = now ?? new Date();
  const timestamp = Math.floor(reportTime.getTime() / 1000);

  // 1. Gather delta usage for all metered databases.
  const { reports, totals } = getAggregateDeltaUsage(userId, reportTime);

  // 2. Apply free tier deductions at account level.
  const { results: deducted, freeTierRemaining } = applyFreeTierDeductions(reports);

  // 3. Submit to Stripe and update last_reported_at.
  const databaseResults: DatabaseReportResult[] = [];
  let totalBillableCompute = 0;
  let totalBillableStorage = 0;
  let totalBillableSnapshots = 0;

  for (const { report, billable, freeTierApplied } of deducted) {
    const { database, delta } = report;
    let reported = false;
    let error: string | undefined;

    try {
      // Submit each dimension's billable usage to Stripe.
      await submitUsageRecord(
        database.compute_hours_item_id,
        billable.compute_hours,
        timestamp,
      );
      await submitUsageRecord(
        database.storage_gb_item_id,
        billable.storage_gb,
        timestamp,
      );
      await submitUsageRecord(
        database.snapshot_count_item_id,
        billable.snapshot_days,
        timestamp,
      );

      // Update the last_reported_at timestamp.
      updateLastReportedAt(database.id, reportTime);
      reported = true;
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }

    totalBillableCompute += billable.compute_hours;
    totalBillableStorage += billable.storage_gb;
    totalBillableSnapshots += billable.snapshot_days;

    databaseResults.push({
      databaseId: database.id,
      databaseName: database.name,
      rawDelta: delta,
      billable,
      freeTierApplied,
      reported,
      error,
    });
  }

  return {
    userId,
    databases: databaseResults,
    freeTierRemaining,
    totalRaw: totals,
    totalBillable: {
      compute_hours: Math.round(totalBillableCompute * 10000) / 10000,
      storage_gb: Math.round(totalBillableStorage * 100) / 100,
      snapshot_days: totalBillableSnapshots,
    },
    reportedAt: reportTime,
  };
}

// ---------------------------------------------------------------------------
// Batch reporting (all users)
// ---------------------------------------------------------------------------

/**
 * Run usage reporting for all users with metered databases.
 *
 * This is the entry point for scheduled (cron) reporting. It:
 * 1. Finds all users with metered databases.
 * 2. Reports usage for each user sequentially (to avoid Stripe rate limits).
 * 3. Returns a summary of the entire run.
 *
 * Errors for individual users do not abort the entire run.
 */
export async function reportUsageForAllUsers(
  now?: Date,
): Promise<ReportingRunResult> {
  const startedAt = now ?? new Date();
  const userIds = getUsersWithMeteredDatabases();

  const users: UserReportResult[] = [];
  let totalDatabases = 0;
  let totalErrors = 0;

  for (const userId of userIds) {
    try {
      const result = await reportUsageForUser(userId, startedAt);
      users.push(result);
      totalDatabases += result.databases.length;
      totalErrors += result.databases.filter((d) => !d.reported).length;
    } catch (err) {
      // Log but don't abort for individual user failures.
      const errorMsg = err instanceof Error ? err.message : String(err);
      const errorResult: UserReportResult = {
        userId,
        databases: [
          {
            databaseId: 0,
            databaseName: '__account_error__',
            rawDelta: { compute_hours: 0, storage_gb: 0, snapshot_days: 0 },
            billable: { compute_hours: 0, storage_gb: 0, snapshot_days: 0 },
            freeTierApplied: { compute_hours: 0, storage_gb: 0, snapshot_days: 0 },
            reported: false,
            error: errorMsg,
          },
        ],
        freeTierRemaining: { ...FREE_TIER_LIMITS },
        totalRaw: { compute_hours: 0, storage_gb: 0, snapshot_days: 0 },
        totalBillable: { compute_hours: 0, storage_gb: 0, snapshot_days: 0 },
        reportedAt: startedAt,
      };
      users.push(errorResult);
      totalErrors += 1;
    }
  }

  return {
    users,
    totalUsersProcessed: userIds.length,
    totalDatabasesProcessed: totalDatabases,
    totalErrors,
    startedAt,
    completedAt: new Date(),
  };
}
