/**
 * Plan definitions and pricing logic.
 *
 * Centralizes plan validation, pricing lookups, and free-tier eligibility
 * checks for the snoopgres billing system.
 */

import { getDb } from '../db/sqlite.js';
import {
  PLAN_PRICING,
  FREE_TIER_STARTER_DBS,
} from '@snoopgres/shared';
import type { Plan } from '@snoopgres/shared';

/** Check if a plan name is valid. */
export function isValidPlan(plan: string): plan is Plan {
  return plan === 'starter' || plan === 'pro';
}

/** Get the monthly price in cents for a plan. */
export function getPlanPriceCents(plan: Plan): number {
  return PLAN_PRICING[plan].priceCents;
}

/**
 * Check if a user is eligible for the free tier.
 *
 * Free tier: 1 starter DB, no credit card required.
 * Returns true if the user has fewer than FREE_TIER_STARTER_DBS starter databases.
 */
export function isFreeTierEligible(userId: number): boolean {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT COUNT(*) as count FROM databases
       WHERE user_id = ? AND plan = 'starter' AND status != 'error'`,
    )
    .get(userId) as { count: number };

  return row.count < FREE_TIER_STARTER_DBS;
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
