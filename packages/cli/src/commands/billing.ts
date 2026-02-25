/**
 * snoopgres billing — Manage billing and usage.
 *
 * Subcommands:
 *   billing               — Show current plan, usage, and next invoice.
 *   billing upgrade <name> --plan <plan> — Upgrade a database to a new plan.
 *   billing portal        — Print Stripe billing portal URL.
 */

import type { Command } from 'commander';
import { getAuthed, postAuthed } from '../api-client.js';
import { output, info, fail } from '../output.js';
import { ExitCode, PLAN_PRICING } from '@snoopgres/shared';
import type {
  ApiResponse,
  BillingOverviewResponse,
  BillingPortalResponse,
  UpgradePlanResponse,
  DatabaseBillingSummary,
} from '@snoopgres/shared';

/** Format cents as a dollar string (e.g., 300 -> "$3.00"). */
function formatCents(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

/** Pad a string to a fixed width. */
function pad(text: string, width: number): string {
  return text.padEnd(width);
}

/** Format a billing overview as a human-readable table. */
function formatOverview(data: BillingOverviewResponse): string {
  const lines: string[] = [''];

  if (data.free_tier) {
    lines.push('  Plan: Free Tier (1 starter DB included)');
  }
  lines.push(`  Billing Period: ${data.period_start.slice(0, 10)} to ${data.period_end.slice(0, 10)}`);
  lines.push(`  Next Invoice:   ${data.next_invoice_date.slice(0, 10)}`);
  lines.push(`  Total:          ${formatCents(data.total_cents)}/mo`);
  lines.push('');

  if (data.databases.length === 0) {
    lines.push('  No databases. Run `snoopgres create <name>` to get started.');
  } else {
    lines.push(formatDatabaseTable(data.databases));
  }

  lines.push('');
  lines.push('  Manage payment methods: snoopgres billing portal');
  lines.push('');

  return lines.join('\n');
}

/** Format the per-database billing table. */
function formatDatabaseTable(databases: DatabaseBillingSummary[]): string {
  const header = `  ${pad('DATABASE', 20)} ${pad('PLAN', 10)} ${pad('PRICE', 10)} ${pad('STORAGE', 10)} ${pad('COMPUTE', 12)} SNAPSHOTS`;
  const separator = `  ${'-'.repeat(header.length - 2)}`;

  const rows = databases.map((db) => {
    const price = db.price_cents === 0 ? 'free' : formatCents(db.price_cents);
    const storage = `${String(db.usage.storage_gb)} GB`;
    const compute = `${String(db.usage.compute_hours)} hrs`;
    const snapshots = String(db.usage.snapshot_count);

    return `  ${pad(db.name, 20)} ${pad(db.plan, 10)} ${pad(price, 10)} ${pad(storage, 10)} ${pad(compute, 12)} ${snapshots}`;
  });

  return [header, separator, ...rows].join('\n');
}

export function registerBilling(program: Command): void {
  const billing = program
    .command('billing')
    .description('Manage billing and usage');

  // Default action (no subcommand) — show billing overview.
  billing.action(async () => {
    try {
      const response = await getAuthed<ApiResponse<BillingOverviewResponse>>(
        '/billing',
      );

      output(response.data, formatOverview(response.data));
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unknown error';
      fail(message, ExitCode.ERROR);
    }
  });

  // billing upgrade <name> --plan <plan>
  billing
    .command('upgrade <name>')
    .description('Upgrade a database to a new plan')
    .requiredOption(
      '-p, --plan <plan>',
      'Target plan: starter or pro',
    )
    .action(async (name: string, opts: { plan: string }) => {
      const { plan } = opts;

      // Client-side validation.
      const validPlans = ['starter', 'pro'];
      if (!validPlans.includes(plan)) {
        fail(
          `Invalid plan "${plan}". Valid plans: ${validPlans.join(', ')}`,
          ExitCode.ERROR,
        );
      }

      info(`Upgrading database "${name}" to ${plan} plan...`);

      try {
        const response = await postAuthed<ApiResponse<UpgradePlanResponse>>(
          `/billing/upgrade/${encodeURIComponent(name)}`,
          { plan },
        );

        const result = response.data;
        const pricing = PLAN_PRICING[result.new_plan];

        output(
          result,
          [
            '',
            `  Database "${result.name}" upgraded successfully!`,
            '',
            `  Previous plan: ${result.previous_plan}`,
            `  New plan:      ${result.new_plan}`,
            `  New price:     ${formatCents(result.new_price_cents)}/mo`,
            `  Includes:      ${pricing.description}`,
            '',
          ].join('\n'),
        );
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Unknown error';
        fail(message, ExitCode.ERROR);
      }
    });

  // billing portal
  billing
    .command('portal')
    .description('Open Stripe billing portal to manage payment methods and invoices')
    .action(async () => {
      try {
        const response = await postAuthed<ApiResponse<BillingPortalResponse>>(
          '/billing/portal',
          {},
        );

        output(
          response.data,
          [
            '',
            '  Stripe Billing Portal:',
            `  ${response.data.url}`,
            '',
            '  Open this URL to manage payment methods, view invoices, and update subscriptions.',
            '',
          ].join('\n'),
        );
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Unknown error';
        fail(message, ExitCode.ERROR);
      }
    });
}
