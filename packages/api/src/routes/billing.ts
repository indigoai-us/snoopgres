/**
 * Billing routes.
 *
 * GET    /billing           — Billing overview (usage, costs, free tier).
 * POST   /billing/upgrade/:name — Change a database resource tier.
 * POST   /billing/portal    — Get a Stripe billing portal URL.
 *
 * All routes require API key authentication.
 */

import type { FastifyInstance } from 'fastify';
import { requireAuth } from '../auth/middleware.js';
import { getDb } from '../db/sqlite.js';
import {
  RESOURCE_TIERS,
  PLAN_CONFIGS,
} from '@snoopgres/shared';
import type {
  Plan,
  PlanConfig,
  BillingOverviewResponse,
  BillingPortalResponse,
  UpgradeTierRequest,
  UpgradeTierResponse,
  DatabaseBillingSummary,
} from '@snoopgres/shared';
import {
  ensureStripeCustomer,
  getStripeCustomerId,
  createBillingPortalUrl,
  getUpcomingInvoice,
} from '../billing/stripe.js';
import { calculateUsageCost, getFreeTierLimits } from '../billing/plans.js';
import { getAllDatabaseUsage } from '../billing/metering.js';
import { resizeMachine } from '../provisioner/fly.js';

/** Row shape for database queries with billing-relevant fields. */
interface DatabaseBillingRow {
  id: number;
  name: string;
  plan: string;
  status: string;
  fly_machine_id: string | null;
  fly_app_name: string | null;
}

/** Register billing routes on the Fastify instance. */
// eslint-disable-next-line @typescript-eslint/require-await -- Fastify plugin signature requires async
export async function billingRoutes(app: FastifyInstance): Promise<void> {
  /**
   * GET /billing — Billing overview.
   *
   * Shows usage-based billing: per-database usage, costs, and free tier status.
   */
  app.get(
    '/billing',
    {
      preHandler: [requireAuth],
      schema: {
        description: 'Get billing overview: usage, costs, and free tier status.',
        tags: ['billing'],
        security: [{ apiKey: [] }],
        response: {
          200: {
            type: 'object' as const,
            properties: {
              data: {
                type: 'object' as const,
                properties: {
                  customer_id: { type: 'string' as const },
                  period_start: { type: 'string' as const },
                  period_end: { type: 'string' as const },
                  databases: { type: 'array' as const },
                  account_totals: {
                    type: 'object' as const,
                    properties: {
                      gross_cents: { type: 'number' as const },
                      free_tier_credit_cents: { type: 'number' as const },
                      net_cents: { type: 'number' as const },
                    },
                  },
                  free_tier_remaining: {
                    type: 'object' as const,
                    properties: {
                      compute_hours: { type: 'number' as const },
                      storage_gb: { type: 'number' as const },
                      snapshot_count: { type: 'number' as const },
                    },
                  },
                  next_invoice_date: { type: 'string' as const },
                },
              },
            },
          },
          401: {
            type: 'object' as const,
            properties: {
              error: { type: 'string' as const },
              code: { type: 'string' as const },
              statusCode: { type: 'number' as const },
            },
          },
        },
      },
    },
    async (request, reply) => {
      // requireAuth preHandler guarantees authUser is set; this is a safety assertion.
      const user = request.authUser!;

      // Ensure the user has a Stripe customer.
      const customerId = await ensureStripeCustomer(
        user.userId,
        user.email,
      );

      const usageMap = getAllDatabaseUsage(user.userId);

      // Build per-database billing summaries with usage-based costs.
      const databases: DatabaseBillingSummary[] = [];
      let freeTierRemaining = getFreeTierLimits();
      let grossCents = 0;
      let freeTierCreditCents = 0;

      for (const [, dbUsage] of usageMap) {
        const { cost, freeTierApplied, freeTierAfter } = calculateUsageCost(
          dbUsage.usage,
          freeTierRemaining,
        );

        // Calculate what the cost would have been without free tier.
        const { cost: grossCost } = calculateUsageCost(
          dbUsage.usage,
          { compute_hours: 0, storage_gb: 0, snapshot_count: 0 },
        );

        grossCents += grossCost.total_cents;
        freeTierCreditCents += grossCost.total_cents - cost.total_cents;
        freeTierRemaining = freeTierAfter;

        databases.push({
          name: dbUsage.name,
          plan: dbUsage.plan,
          status: dbUsage.status,
          usage: dbUsage.usage,
          cost,
          free_tier_applied: freeTierApplied,
        });
      }

      const netCents = grossCents - freeTierCreditCents;

      // Get upcoming invoice from Stripe for period info.
      const upcoming = await getUpcomingInvoice(customerId);

      const now = new Date();
      const periodStart = upcoming
        ? new Date(upcoming.period_start * 1000).toISOString()
        : new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
      const periodEnd = upcoming
        ? new Date(upcoming.period_end * 1000).toISOString()
        : new Date(now.getFullYear(), now.getMonth() + 1, 1).toISOString();
      const nextInvoiceDate = upcoming?.next_payment_attempt
        ? new Date(upcoming.next_payment_attempt * 1000).toISOString()
        : periodEnd;

      const responseData: BillingOverviewResponse = {
        customer_id: customerId,
        period_start: periodStart,
        period_end: periodEnd,
        databases,
        account_totals: {
          gross_cents: Math.round(grossCents * 100) / 100,
          free_tier_credit_cents: Math.round(freeTierCreditCents * 100) / 100,
          net_cents: Math.round(netCents * 100) / 100,
        },
        free_tier_remaining: freeTierRemaining,
        next_invoice_date: nextInvoiceDate,
      };

      return reply.send({ data: responseData });
    },
  );

  /**
   * POST /billing/upgrade/:name — Change a database resource tier.
   *
   * Changes the resource tier (starter/pro) which affects VM size.
   * Billing remains usage-based — tier only affects resource allocation.
   */
  app.post<{
    Params: { name: string };
    Body: UpgradeTierRequest;
  }>(
    '/billing/upgrade/:name',
    {
      preHandler: [requireAuth],
      schema: {
        description: 'Change a database resource tier (starter/pro).',
        tags: ['billing'],
        security: [{ apiKey: [] }],
        params: {
          type: 'object' as const,
          required: ['name'],
          properties: {
            name: { type: 'string' as const, description: 'Database name' },
          },
        },
        body: {
          type: 'object' as const,
          required: ['tier'],
          properties: {
            tier: {
              type: 'string' as const,
              enum: ['starter', 'pro'],
              description: 'Target resource tier',
            },
          },
        },
        response: {
          200: {
            type: 'object' as const,
            properties: {
              data: {
                type: 'object' as const,
                properties: {
                  name: { type: 'string' as const },
                  previous_tier: { type: 'string' as const },
                  new_tier: { type: 'string' as const },
                },
              },
            },
          },
          400: {
            type: 'object' as const,
            properties: {
              error: { type: 'string' as const },
              code: { type: 'string' as const },
              statusCode: { type: 'number' as const },
            },
          },
          404: {
            type: 'object' as const,
            properties: {
              error: { type: 'string' as const },
              code: { type: 'string' as const },
              statusCode: { type: 'number' as const },
            },
          },
        },
      },
    },
    async (request, reply) => {
      // requireAuth preHandler guarantees authUser is set; this is a safety assertion.
      const user = request.authUser!;

      const { name } = request.params;
      const { tier: newTier } = request.body;

      const db = getDb();

      // Look up the database.
      const dbRow = db
        .prepare(
          'SELECT id, name, plan, status, fly_machine_id, fly_app_name FROM databases WHERE user_id = ? AND name = ?',
        )
        .get(user.userId, name) as DatabaseBillingRow | undefined;

      if (!dbRow) {
        return reply.status(404).send({
          error: `Database "${name}" not found.`,
          code: 'DB_NOT_FOUND',
          statusCode: 404,
        });
      }

      const previousTier = dbRow.plan as Plan;

      if (previousTier === newTier) {
        return reply.status(400).send({
          error: `Database "${name}" is already on the ${RESOURCE_TIERS[newTier].name} tier.`,
          code: 'TIER_ALREADY_SET',
          statusCode: 400,
        });
      }

      // Resize the Fly.io machine to match the new tier's resources.
      const newConfig: PlanConfig = PLAN_CONFIGS[newTier];

      if (dbRow.fly_machine_id && dbRow.fly_app_name) {
        try {
          await resizeMachine(dbRow.fly_machine_id, dbRow.fly_app_name, {
            cpu_kind: newConfig.cpuKind,
            cpus: newConfig.cpus,
            memory_mb: newConfig.memoryMb,
          });
        } catch (err) {
          const message =
            err instanceof Error ? err.message : 'Unknown error';
          return reply.status(500).send({
            error: `Failed to resize machine: ${message}`,
            code: 'RESIZE_FAILED',
            statusCode: 500,
          });
        }
      }

      // Update the tier in our database.
      db.prepare(
        'UPDATE databases SET plan = ?, updated_at = datetime(\'now\') WHERE id = ? AND user_id = ?',
      ).run(newTier, dbRow.id, user.userId);

      const responseData: UpgradeTierResponse = {
        name,
        previous_tier: previousTier,
        new_tier: newTier,
      };

      return reply.send({ data: responseData });
    },
  );

  /**
   * POST /billing/portal — Get Stripe billing portal URL.
   *
   * Returns a URL that the user can visit to manage payment methods,
   * view invoices, and cancel subscriptions.
   */
  app.post(
    '/billing/portal',
    {
      preHandler: [requireAuth],
      schema: {
        description: 'Get a Stripe billing portal URL for self-service billing management.',
        tags: ['billing'],
        security: [{ apiKey: [] }],
        response: {
          200: {
            type: 'object' as const,
            properties: {
              data: {
                type: 'object' as const,
                properties: {
                  url: { type: 'string' as const },
                },
              },
            },
          },
          400: {
            type: 'object' as const,
            properties: {
              error: { type: 'string' as const },
              code: { type: 'string' as const },
              statusCode: { type: 'number' as const },
            },
          },
        },
      },
    },
    async (request, reply) => {
      // requireAuth preHandler guarantees authUser is set; this is a safety assertion.
      const user = request.authUser!;

      const customerId = getStripeCustomerId(user.userId);

      if (!customerId) {
        return reply.status(400).send({
          error: 'No billing account found. Create a database first.',
          code: 'NO_BILLING_ACCOUNT',
          statusCode: 400,
        });
      }

      const url = await createBillingPortalUrl(customerId);

      const responseData: BillingPortalResponse = { url };

      return reply.send({ data: responseData });
    },
  );
}
