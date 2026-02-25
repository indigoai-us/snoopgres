/**
 * Stripe integration for snoopgres billing.
 *
 * Handles Stripe Customer creation on signup, subscription management,
 * and billing portal URL generation.
 *
 * Requires STRIPE_SECRET_KEY env var.
 */

import { getDb } from '../db/sqlite.js';
import type { Plan } from '@snoopgres/shared';
import { PLAN_PRICING } from '@snoopgres/shared';

// ---------------------------------------------------------------------------
// Stripe API helpers (using raw fetch — avoids stripe SDK dependency)
// ---------------------------------------------------------------------------

const STRIPE_API_BASE = 'https://api.stripe.com/v1';

function getStripeKey(): string {
  const key = process.env['STRIPE_SECRET_KEY'];
  if (!key) {
    throw new Error(
      'STRIPE_SECRET_KEY environment variable is not set. Stripe billing is unavailable.',
    );
  }
  return key;
}

/** URL-encode an object for Stripe's form-encoded API. */
function encodeParams(params: Record<string, string>): string {
  return Object.entries(params)
    .map(
      ([k, v]) =>
        `${encodeURIComponent(k)}=${encodeURIComponent(v)}`,
    )
    .join('&');
}

/** Make a request to the Stripe API. */
async function stripeRequest<T>(
  method: string,
  path: string,
  params?: Record<string, string>,
): Promise<T> {
  const url = `${STRIPE_API_BASE}${path}`;
  const key = getStripeKey();

  const headers: Record<string, string> = {
    Authorization: `Bearer ${key}`,
    'Content-Type': 'application/x-www-form-urlencoded',
  };

  const response = await fetch(url, {
    method,
    headers,
    body: params ? encodeParams(params) : undefined,
  });

  const json = (await response.json()) as T & { error?: { message: string } };

  if (!response.ok) {
    const errMsg =
      (json as { error?: { message: string } }).error?.message ??
      `Stripe API error (${String(response.status)})`;
    throw new Error(`Stripe: ${errMsg}`);
  }

  return json;
}

// ---------------------------------------------------------------------------
// Customer management
// ---------------------------------------------------------------------------

interface StripeCustomer {
  id: string;
  email: string;
  metadata: Record<string, string>;
}

/**
 * Create a Stripe Customer for a newly signed-up user.
 *
 * Stores the customer ID in the users table (stripe_customer_id column).
 * If the user already has a Stripe customer, returns the existing ID.
 */
export async function ensureStripeCustomer(
  userId: number,
  email: string,
): Promise<string> {
  const db = getDb();

  // Check if user already has a Stripe customer ID.
  const row = db
    .prepare('SELECT stripe_customer_id FROM users WHERE id = ?')
    .get(userId) as { stripe_customer_id: string | null } | undefined;

  if (row?.stripe_customer_id) {
    return row.stripe_customer_id;
  }

  // Create a new Stripe customer.
  const customer = await stripeRequest<StripeCustomer>(
    'POST',
    '/customers',
    {
      email,
      'metadata[snoopgres_user_id]': String(userId),
    },
  );

  // Store the Stripe customer ID.
  db.prepare(
    'UPDATE users SET stripe_customer_id = ?, updated_at = datetime(\'now\') WHERE id = ?',
  ).run(customer.id, userId);

  return customer.id;
}

/**
 * Get the Stripe customer ID for a user.
 * Returns null if not yet created.
 */
export function getStripeCustomerId(userId: number): string | null {
  const db = getDb();
  const row = db
    .prepare('SELECT stripe_customer_id FROM users WHERE id = ?')
    .get(userId) as { stripe_customer_id: string | null } | undefined;

  return row?.stripe_customer_id ?? null;
}

// ---------------------------------------------------------------------------
// Subscription management
// ---------------------------------------------------------------------------

interface StripeSubscription {
  id: string;
  status: string;
  current_period_start: number;
  current_period_end: number;
  items: {
    data: Array<{
      id: string;
      price: { id: string; unit_amount: number; recurring: { interval: string } };
    }>;
  };
}

interface StripeSubscriptionList {
  data: StripeSubscription[];
}

/**
 * Get the active subscription for a Stripe customer.
 * Returns null if no active subscription exists.
 */
export async function getActiveSubscription(
  customerId: string,
): Promise<StripeSubscription | null> {
  const result = await stripeRequest<StripeSubscriptionList>(
    'GET',
    `/subscriptions?customer=${encodeURIComponent(customerId)}&status=active&limit=1`,
  );

  return result.data[0] ?? null;
}

/**
 * Create or update a subscription for a database.
 *
 * In snoopgres, each database is a line item on the customer's subscription.
 * When upgrading a DB, we update the price on the subscription item.
 */
export async function createOrUpdateSubscriptionItem(
  customerId: string,
  plan: Plan,
  _databaseName: string,
): Promise<{ subscriptionId: string; itemId: string }> {
  // Look up or create the Stripe Price for this plan.
  const priceId = await ensureStripePriceId(plan);

  // Check for existing subscription.
  let subscription = await getActiveSubscription(customerId);

  if (!subscription) {
    // Create a new subscription with a single item.
    subscription = await stripeRequest<StripeSubscription>(
      'POST',
      '/subscriptions',
      {
        customer: customerId,
        'items[0][price]': priceId,
      },
    );

    const item = subscription.items.data[0];
    if (!item) {
      throw new Error('Stripe subscription created but has no items');
    }

    return {
      subscriptionId: subscription.id,
      itemId: item.id,
    };
  }

  // Add a new item to the existing subscription.
  interface StripeSubscriptionItem {
    id: string;
    subscription: string;
  }
  const item = await stripeRequest<StripeSubscriptionItem>(
    'POST',
    '/subscription_items',
    {
      subscription: subscription.id,
      price: priceId,
    },
  );

  return {
    subscriptionId: subscription.id,
    itemId: item.id,
  };
}

/**
 * Update a subscription item's price (for plan upgrades).
 */
export async function updateSubscriptionItemPrice(
  subscriptionItemId: string,
  newPlan: Plan,
): Promise<void> {
  const priceId = await ensureStripePriceId(newPlan);

  await stripeRequest<unknown>('POST', `/subscription_items/${subscriptionItemId}`, {
    price: priceId,
    proration_behavior: 'create_prorations',
  });
}

// ---------------------------------------------------------------------------
// Price management
// ---------------------------------------------------------------------------

interface StripePrice {
  id: string;
  unit_amount: number;
  recurring: { interval: string };
  metadata: Record<string, string>;
}

interface StripePriceList {
  data: StripePrice[];
}

/**
 * Ensure a Stripe Price object exists for a given plan.
 * Uses metadata lookup to find existing prices, creates if missing.
 */
async function ensureStripePriceId(plan: Plan): Promise<string> {
  const pricing = PLAN_PRICING[plan];

  // Search for existing price with our metadata tag.
  const existing = await stripeRequest<StripePriceList>(
    'GET',
    `/prices?lookup_keys[]=${encodeURIComponent(`snoopgres_${plan}`)}`,
  );

  if (existing.data.length > 0 && existing.data[0]) {
    return existing.data[0].id;
  }

  // Search by metadata as fallback.
  const byMetadata = await stripeRequest<StripePriceList>(
    'GET',
    `/prices?active=true&limit=100`,
  );

  const found = byMetadata.data.find(
    (p) => p.metadata['snoopgres_plan'] === plan,
  );

  if (found) {
    return found.id;
  }

  // Create a new product and price.
  interface StripeProduct {
    id: string;
  }
  const product = await stripeRequest<StripeProduct>('POST', '/products', {
    name: `Snoopgres ${pricing.name} (per DB)`,
    'metadata[snoopgres_plan]': plan,
  });

  const price = await stripeRequest<StripePrice>('POST', '/prices', {
    product: product.id,
    unit_amount: String(pricing.priceCents),
    currency: 'usd',
    'recurring[interval]': 'month',
    lookup_key: `snoopgres_${plan}`,
    'metadata[snoopgres_plan]': plan,
  });

  return price.id;
}

// ---------------------------------------------------------------------------
// Billing portal
// ---------------------------------------------------------------------------

interface StripeBillingPortalSession {
  url: string;
}

/**
 * Create a Stripe Billing Portal session URL.
 * Allows users to manage payment methods, view invoices, and cancel subscriptions.
 */
export async function createBillingPortalUrl(
  customerId: string,
  returnUrl?: string,
): Promise<string> {
  const params: Record<string, string> = {
    customer: customerId,
  };

  if (returnUrl) {
    params['return_url'] = returnUrl;
  }

  const session = await stripeRequest<StripeBillingPortalSession>(
    'POST',
    '/billing_portal/sessions',
    params,
  );

  return session.url;
}

// ---------------------------------------------------------------------------
// Invoice / upcoming charges
// ---------------------------------------------------------------------------

interface StripeInvoice {
  amount_due: number;
  period_start: number;
  period_end: number;
  next_payment_attempt: number | null;
}

/**
 * Get the upcoming invoice for a customer.
 * Returns null if no upcoming invoice exists (e.g., free tier only).
 */
export async function getUpcomingInvoice(
  customerId: string,
): Promise<StripeInvoice | null> {
  try {
    return await stripeRequest<StripeInvoice>(
      'GET',
      `/invoices/upcoming?customer=${encodeURIComponent(customerId)}`,
    );
  } catch {
    // No upcoming invoice (e.g., no active subscription).
    return null;
  }
}
