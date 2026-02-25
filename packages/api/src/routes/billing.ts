/**
 * Billing routes.
 *
 * GET    /billing           — Billing overview (plan, usage, next invoice).
 * POST   /billing/upgrade/:name — Upgrade a database to a new plan.
 * POST   /billing/portal    — Get a Stripe billing portal URL.
 *
 * All routes require API key authentication.
 */

import type { FastifyInstance } from 'fastify';
import { requireAuth } from '../auth/middleware.js';
import { getDb } from '../db/sqlite.js';
import {
  PLAN_PRICING,
} from '@snoopgres/shared';
import type {
  Plan,
  BillingOverviewResponse,
  BillingPortalResponse,
  UpgradePlanRequest,
  UpgradePlanResponse,
  DatabaseBillingSummary,
} from '@snoopgres/shared';
import {
  ensureStripeCustomer,
  getStripeCustomerId,
  createBillingPortalUrl,
  getUpcomingInvoice,
  createOrUpdateSubscriptionItem,
  updateSubscriptionItemPrice,
} from '../billing/stripe.js';
import { isFreeTierEligible } from '../billing/plans.js';
import { getAllDatabaseUsage, calculateMonthlyCostCents } from '../billing/metering.js';

/** Row shape for database queries with billing-relevant fields. */
interface DatabaseBillingRow {
  id: number;
  name: string;
  plan: string;
  status: string;
  stripe_subscription_item_id: string | null;
}

/** Register billing routes on the Fastify instance. */
// eslint-disable-next-line @typescript-eslint/require-await -- Fastify plugin signature requires async
export async function billingRoutes(app: FastifyInstance): Promise<void> {
  /**
   * GET /billing — Billing overview.
   *
   * Shows current plan, per-database usage, and next invoice info.
   */
  app.get(
    '/billing',
    {
      preHandler: [requireAuth],
      schema: {
        description: 'Get billing overview: plan details, usage, and next invoice.',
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
                  total_cents: { type: 'number' as const },
                  free_tier: { type: 'boolean' as const },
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

      const freeTier = isFreeTierEligible(user.userId);
      const usageMap = getAllDatabaseUsage(user.userId);
      const totalCents = calculateMonthlyCostCents(user.userId, freeTier);

      // Build per-database billing summaries.
      const databases: DatabaseBillingSummary[] = [];
      let starterCount = 0;

      for (const [, dbUsage] of usageMap) {
        let priceCents = PLAN_PRICING[dbUsage.plan].priceCents;

        // Free tier: first starter DB is free.
        if (dbUsage.plan === 'starter') {
          starterCount++;
          if (freeTier && starterCount === 1) {
            priceCents = 0;
          }
        }

        databases.push({
          name: dbUsage.name,
          plan: dbUsage.plan,
          status: dbUsage.status,
          price_cents: priceCents,
          usage: dbUsage.usage,
        });
      }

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
        total_cents: totalCents,
        free_tier: freeTier,
        next_invoice_date: nextInvoiceDate,
      };

      return reply.send({ data: responseData });
    },
  );

  /**
   * POST /billing/upgrade/:name — Upgrade a database plan.
   *
   * Upgrades the given database to the specified plan (e.g., starter -> pro).
   */
  app.post<{
    Params: { name: string };
    Body: UpgradePlanRequest;
  }>(
    '/billing/upgrade/:name',
    {
      preHandler: [requireAuth],
      schema: {
        description: 'Upgrade a database to a new plan.',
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
          required: ['plan'],
          properties: {
            plan: {
              type: 'string' as const,
              enum: ['starter', 'pro'],
              description: 'Target plan',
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
                  previous_plan: { type: 'string' as const },
                  new_plan: { type: 'string' as const },
                  new_price_cents: { type: 'number' as const },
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
      const { plan: newPlan } = request.body;

      // Fastify schema validation ensures plan is 'starter' | 'pro'.
      // No runtime check needed — the enum constraint handles it.

      const db = getDb();

      // Look up the database.
      const dbRow = db
        .prepare(
          'SELECT id, name, plan, status, stripe_subscription_item_id FROM databases WHERE user_id = ? AND name = ?',
        )
        .get(user.userId, name) as DatabaseBillingRow | undefined;

      if (!dbRow) {
        return reply.status(404).send({
          error: `Database "${name}" not found.`,
          code: 'DB_NOT_FOUND',
          statusCode: 404,
        });
      }

      const previousPlan = dbRow.plan as Plan;

      if (previousPlan === newPlan) {
        return reply.status(400).send({
          error: `Database "${name}" is already on the ${newPlan} plan.`,
          code: 'PLAN_ALREADY_SET',
          statusCode: 400,
        });
      }

      // Ensure Stripe customer exists.
      const customerId = await ensureStripeCustomer(
        user.userId,
        user.email,
      );

      // Update Stripe subscription.
      if (dbRow.stripe_subscription_item_id) {
        // Update existing subscription item.
        await updateSubscriptionItemPrice(
          dbRow.stripe_subscription_item_id,
          newPlan,
        );
      } else {
        // Create a new subscription item for this database.
        const result = await createOrUpdateSubscriptionItem(
          customerId,
          newPlan,
          name,
        );

        // Store the subscription item ID for future updates.
        db.prepare(
          'UPDATE databases SET stripe_subscription_item_id = ?, updated_at = datetime(\'now\') WHERE id = ?',
        ).run(result.itemId, dbRow.id);
      }

      // Update the plan in our database.
      db.prepare(
        'UPDATE databases SET plan = ?, updated_at = datetime(\'now\') WHERE id = ? AND user_id = ?',
      ).run(newPlan, dbRow.id, user.userId);

      const responseData: UpgradePlanResponse = {
        name,
        previous_plan: previousPlan,
        new_plan: newPlan,
        new_price_cents: PLAN_PRICING[newPlan].priceCents,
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
