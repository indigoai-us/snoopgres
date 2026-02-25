/**
 * Plan definitions and tier logic.
 *
 * Centralizes plan validation, resource tier lookups, and free-tier eligibility
 * checks for the snoopgres usage-based billing system.
 *
 * Note: "plans" (starter/pro) are now resource tiers (VM size), not billing plans.
 * All databases are billed on usage (compute hours, storage GB, snapshots).
 */

import { getDb } from '../db/sqlite.js';
import {
  FREE_TIER_LIMITS,
  USAGE_PRICING,
} from '@snoopgres/shared';
import type { Plan, UsageMetrics, UsageCostBreakdown, FreeTierLimits } from '@snoopgres/shared';

/** Check if a plan name is valid. */
export function isValidPlan(plan: string): plan is Plan {
  return plan === 'starter' || plan === 'pro';
}

/**
 * Check if a user has any free tier allowance remaining.
 *
 * With usage-based billing, free tier is per-account per-period:
 * 100 compute hours, 1 GB storage, 10 snapshots.
 * Returns true if the user has not exceeded all free tier limits.
 */
export function isFreeTierEligible(_userId: number): boolean {
  // In usage-based billing, every account gets free tier allowance.
  // Eligibility is always true — the free tier is applied as a credit
  // against usage, not as a gate on database creation.
  return true;
}

/**
 * Get free tier limits.
 */
export function getFreeTierLimits(): FreeTierLimits {
  return { ...FREE_TIER_LIMITS };
}

/**
 * Calculate the remaining free tier allowance for an account.
 *
 * @param totalUsage - Aggregate usage across all databases for the period.
 * @returns Remaining free tier per dimension.
 */
export function calculateFreeTierRemaining(
  totalUsage: UsageMetrics,
): FreeTierLimits {
  return {
    compute_hours: Math.max(0, FREE_TIER_LIMITS.compute_hours - totalUsage.compute_hours),
    storage_gb: Math.max(0, FREE_TIER_LIMITS.storage_gb - totalUsage.storage_gb),
    snapshot_count: Math.max(0, FREE_TIER_LIMITS.snapshot_count - totalUsage.snapshot_count),
  };
}

/**
 * Calculate usage cost for given metrics, applying free tier deduction.
 *
 * @param usage - Raw usage metrics for a database.
 * @param freeTierRemaining - Remaining free tier allowance to apply.
 * @returns Cost breakdown and updated free tier remaining.
 */
export function calculateUsageCost(
  usage: UsageMetrics,
  freeTierRemaining: FreeTierLimits,
): { cost: UsageCostBreakdown; freeTierApplied: FreeTierLimits; freeTierAfter: FreeTierLimits } {
  // Compute hours
  const freeCompute = Math.min(usage.compute_hours, freeTierRemaining.compute_hours);
  const billableCompute = usage.compute_hours - freeCompute;
  const computeCents = billableCompute * USAGE_PRICING.compute_hours.priceCentsPerUnit;

  // Storage GB
  const freeStorage = Math.min(usage.storage_gb, freeTierRemaining.storage_gb);
  const billableStorage = usage.storage_gb - freeStorage;
  const storageCents = billableStorage * USAGE_PRICING.storage_gb.priceCentsPerUnit;

  // Snapshots
  const freeSnapshots = Math.min(usage.snapshot_count, freeTierRemaining.snapshot_count);
  const billableSnapshots = usage.snapshot_count - freeSnapshots;
  const snapshotCents = billableSnapshots * USAGE_PRICING.snapshot_count.priceCentsPerUnit;

  const totalCents = computeCents + storageCents + snapshotCents;

  return {
    cost: {
      compute_cents: Math.round(computeCents * 100) / 100,
      storage_cents: Math.round(storageCents * 100) / 100,
      snapshot_cents: Math.round(snapshotCents * 100) / 100,
      total_cents: Math.round(totalCents * 100) / 100,
    },
    freeTierApplied: {
      compute_hours: freeCompute,
      storage_gb: freeStorage,
      snapshot_count: freeSnapshots,
    },
    freeTierAfter: {
      compute_hours: freeTierRemaining.compute_hours - freeCompute,
      storage_gb: freeTierRemaining.storage_gb - freeStorage,
      snapshot_count: freeTierRemaining.snapshot_count - freeSnapshots,
    },
  };
}

/**
 * Count the number of databases by plan for a user.
 */
export function countDatabasesByPlan(
  userId: number,
): Record<Plan, number> {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT plan, COUNT(*) as count FROM databases
       WHERE user_id = ? AND status != 'error'
       GROUP BY plan`,
    )
    .all(userId) as Array<{ plan: string; count: number }>;

  const counts: Record<Plan, number> = { starter: 0, pro: 0 };
  for (const row of rows) {
    if (isValidPlan(row.plan)) {
      counts[row.plan] = row.count;
    }
  }
  return counts;
}
