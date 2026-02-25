/**
 * Stripe integration for snoopgres billing.
 *
 * Handles Stripe Customer creation on signup, metered subscription management
 * with usage-based pricing (compute hours, storage GB, snapshots), and
 * billing portal URL generation.
 *
 * Requires STRIPE_SECRET_KEY env var.
 */

import { getDb } from '../db/sqlite.js';
import type { UsageDimension } from '@snoopgres/shared';
import { USAGE_PRICING, USAGE_DIMENSIONS } from '@snoopgres/shared';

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
// Subscription management (usage-based metered billing)
// ---------------------------------------------------------------------------

interface StripeSubscription {
  id: string;
  status: string;
  current_period_start: number;
  current_period_end: number;
  items: {
    data: Array<{
      id: string;
      price: { id: string; unit_amount: number | null; recurring: { interval: string; usage_type?: string } };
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

/** IDs for the 3 metered subscription items created per database. */
export interface MeteredSubscriptionItems {
  compute_hours_item_id: string;
  storage_gb_item_id: string;
  snapshot_count_item_id: string;
}

/**
 * Create metered subscription items for a new database.
 *
 * Each database gets 3 subscription items (one per usage dimension):
 * compute_hours, storage_gb, snapshot_count. All are metered with
 * aggregate_usage: sum.
 *
 * If the customer has no active subscription, one is created with the
 * first dimension's price, then the remaining two are added as items.
 */
export async function createMeteredSubscriptionItems(
  customerId: string,
  databaseName: string,
): Promise<{ subscriptionId: string; items: MeteredSubscriptionItems }> {
  // Ensure all 3 metered prices exist.
  const priceIds = await ensureUsageMeteredPrices();

  // Check for existing subscription.
  let subscription = await getActiveSubscription(customerId);

  const itemIds: Record<UsageDimension, string> = {
    compute_hours: '',
    storage_gb: '',
    snapshot_count: '',
  };

  if (!subscription) {
    // Create a new subscription with all 3 metered items.
    const params: Record<string, string> = {
      customer: customerId,
    };

    for (const [idx, dim] of USAGE_DIMENSIONS.entries()) {
      const i = String(idx);
      params[`items[${i}][price]`] = priceIds[dim];
      params[`items[${i}][metadata][snoopgres_dimension]`] = dim;
      params[`items[${i}][metadata][snoopgres_database]`] = databaseName;
    }

    subscription = await stripeRequest<StripeSubscription>(
      'POST',
      '/subscriptions',
      params,
    );

    // Map the created items back to dimensions by matching price IDs.
    for (const item of subscription.items.data) {
      for (const dim of USAGE_DIMENSIONS) {
        if (item.price.id === priceIds[dim]) {
          itemIds[dim] = item.id;
        }
      }
    }
  } else {
    // Add 3 new items to existing subscription.
    for (const dim of USAGE_DIMENSIONS) {
      interface StripeSubscriptionItem {
        id: string;
        subscription: string;
      }
      const item = await stripeRequest<StripeSubscriptionItem>(
        'POST',
        '/subscription_items',
        {
          subscription: subscription.id,
          price: priceIds[dim],
          'metadata[snoopgres_dimension]': dim,
          'metadata[snoopgres_database]': databaseName,
        },
      );
      itemIds[dim] = item.id;
    }
  }

  return {
    subscriptionId: subscription.id,
    items: {
      compute_hours_item_id: itemIds.compute_hours,
      storage_gb_item_id: itemIds.storage_gb,
      snapshot_count_item_id: itemIds.snapshot_count,
    },
  };
}

/**
 * Cancel (remove) all metered subscription items for a destroyed database.
 */
export async function cancelMeteredSubscriptionItems(
  items: MeteredSubscriptionItems,
): Promise<void> {
  const ids = [
    items.compute_hours_item_id,
    items.storage_gb_item_id,
    items.snapshot_count_item_id,
  ];

  for (const itemId of ids) {
    if (itemId) {
      await stripeRequest<unknown>('DELETE', `/subscription_items/${itemId}`, {
        proration_behavior: 'none',
      });
    }
  }
}

/**
 * Report usage to Stripe for a specific dimension and subscription item.
 *
 * @param subscriptionItemId - The Stripe subscription item ID.
 * @param quantity - The quantity of usage to report (in the dimension's unit).
 * @param timestamp - Unix timestamp for the usage record.
 */
export async function reportUsageRecord(
  subscriptionItemId: string,
  quantity: number,
  timestamp?: number,
): Promise<void> {
  const params: Record<string, string> = {
    quantity: String(Math.round(quantity)),
    action: 'set',
  };

  if (timestamp) {
    params['timestamp'] = String(timestamp);
  }

  await stripeRequest<unknown>(
    'POST',
    `/subscription_items/${subscriptionItemId}/usage_records`,
    params,
  );
}

// ---------------------------------------------------------------------------
// Price management (usage-based metered prices)
// ---------------------------------------------------------------------------

interface StripePrice {
  id: string;
  unit_amount: number | null;
  unit_amount_decimal: string | null;
  recurring: { interval: string; usage_type?: string };
  metadata: Record<string, string>;
}

interface StripePriceList {
  data: StripePrice[];
}

/**
 * Ensure Stripe Products and metered Prices exist for all 3 usage dimensions.
 *
 * Creates Products and Prices as needed. Prices are metered (usage_type: metered)
 * with aggregate_usage: sum, billed monthly.
 *
 * @returns Map of dimension -> Stripe Price ID.
 */
export async function ensureUsageMeteredPrices(): Promise<Record<UsageDimension, string>> {
  const result: Record<UsageDimension, string> = {
    compute_hours: '',
    storage_gb: '',
    snapshot_count: '',
  };

  for (const dim of USAGE_DIMENSIONS) {
    result[dim] = await ensureMeteredPriceForDimension(dim);
  }

  return result;
}

/**
 * Ensure a metered Stripe Price exists for a single usage dimension.
 */
async function ensureMeteredPriceForDimension(dim: UsageDimension): Promise<string> {
  const pricing = USAGE_PRICING[dim];

  // Search for existing price by lookup key.
  const existing = await stripeRequest<StripePriceList>(
    'GET',
    `/prices?lookup_keys[]=${encodeURIComponent(pricing.stripeLookupKey)}`,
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
    (p) => p.metadata['snoopgres_dimension'] === dim,
  );

  if (found) {
    return found.id;
  }

  // Create a new product and metered price.
  interface StripeProduct {
    id: string;
  }
  const product = await stripeRequest<StripeProduct>('POST', '/products', {
    name: pricing.productName,
    'metadata[snoopgres_dimension]': dim,
    unit_label: pricing.unit,
  });

  // Stripe metered prices: unit_amount_decimal for sub-cent precision.
  // Price is in cents per unit (e.g., 2 cents per compute hour).
  const price = await stripeRequest<StripePrice>('POST', '/prices', {
    product: product.id,
    currency: 'usd',
    'recurring[interval]': 'month',
    'recurring[usage_type]': 'metered',
    'recurring[aggregate_usage]': 'sum',
    unit_amount_decimal: String(pricing.priceCentsPerUnit),
    lookup_key: pricing.stripeLookupKey,
    'metadata[snoopgres_dimension]': dim,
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
