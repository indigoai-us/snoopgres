/**
 * snoopgres billing — Manage billing and usage.
 *
 * Subcommands:
 *   billing               — Show usage, costs, and free tier status.
 *   billing upgrade <name> --tier <tier> — Change a database resource tier.
 *   billing portal        — Print Stripe billing portal URL.
 */

import type { Command } from 'commander';
import { getAuthed, postAuthed } from '../api-client.js';
import { output, info, fail } from '../output.js';
import { ExitCode, RESOURCE_TIERS } from '@snoopgres/shared';
import type {
  ApiResponse,
  BillingOverviewResponse,
  BillingPortalResponse,
  UpgradeTierResponse,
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
  const totals = data.account_totals ?? { gross_cents: 0, free_tier_credit_cents: 0, net_cents: 0 };

  lines.push(`  Billing Period: ${data.period_start.slice(0, 10)} to ${data.period_end.slice(0, 10)}`);
  lines.push(`  Next Invoice:   ${data.next_invoice_date.slice(0, 10)}`);
  lines.push('');

  // Account totals: gross, free tier credit, net
  lines.push(`  Gross Cost:       ${formatCents(totals.gross_cents ?? 0)}`);
  if ((totals.free_tier_credit_cents ?? 0) > 0) {
    lines.push(`  Free Tier Credit: -${formatCents(totals.free_tier_credit_cents)}`);
  }
  lines.push(`  Net Cost:          ${formatCents(totals.net_cents ?? 0)}/mo`);
  lines.push('');

  // Free tier remaining
  const ft = data.free_tier_remaining ?? { compute_hours: 100, storage_gb: 1, snapshot_count: 10 };
  lines.push(`  Free tier: ${String(ft.compute_hours ?? 100)}/${String(100)} compute hrs, ${String(ft.storage_gb ?? 1)}/${String(1.0)} GB storage, ${String(ft.snapshot_count ?? 10)}/${String(10)} snapshots remaining`);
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
  const header = `  ${pad('DATABASE', 20)} ${pad('TIER', 10)} ${pad('EST. COST', 10)} ${pad('STORAGE', 10)} ${pad('COMPUTE', 12)} SNAPSHOTS`;
  const separator = `  ${'-'.repeat(header.length - 2)}`;

  const rows = databases.map((db) => {
    const cost = db.cost.total_cents === 0 ? 'free' : formatCents(db.cost.total_cents);
    const storage = `${String(db.usage.storage_gb)} GB`;
    const compute = `${String(db.usage.compute_hours)} hrs`;
    const snapshots = String(db.usage.snapshot_count);

    return `  ${pad(db.name, 20)} ${pad(db.plan, 10)} ${pad(cost, 10)} ${pad(storage, 10)} ${pad(compute, 12)} ${snapshots}`;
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

  // billing upgrade <name> --tier <tier>
  billing
    .command('upgrade <name>')
    .description('Change a database resource tier')
    .requiredOption(
      '-t, --tier <tier>',
      'Target resource tier: starter or pro',
    )
    .action(async (name: string, opts: { tier: string }) => {
      const { tier } = opts;

      // Client-side validation.
      const validTiers = ['starter', 'pro'];
      if (!validTiers.includes(tier)) {
        fail(
          `Invalid tier "${tier}". Valid tiers: ${validTiers.join(', ')}`,
          ExitCode.ERROR,
        );
      }

      info(`Changing database "${name}" to ${tier} tier...`);

      try {
        const response = await postAuthed<ApiResponse<UpgradeTierResponse>>(
          `/billing/upgrade/${encodeURIComponent(name)}`,
          { tier },
        );

        const result = response.data;
        const tierInfo = RESOURCE_TIERS[result.new_tier];

        output(
          result,
          [
            '',
            `  Database "${result.name}" tier changed successfully!`,
            '',
            `  Previous tier: ${result.previous_tier}`,
            `  New tier:      ${result.new_tier}`,
            `  Includes:      ${tierInfo.description}`,
            '',
            '  Note: All databases are billed on usage (compute hours, storage, snapshots).',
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
