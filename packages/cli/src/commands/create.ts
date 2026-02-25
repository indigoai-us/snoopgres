/**
 * snoopgres create <name> -- Provision a new Postgres database.
 *
 * Calls the API to provision a Fly.io Postgres machine and returns
 * the connection string on success.
 *
 * Options:
 *   --region <region>  Region to provision in (default: ord)
 *   --tier <tier>      Resource tier: starter or pro (default: starter)
 */

import type { Command } from 'commander';
import { postAuthed } from '../api-client.js';
import { output, info, fail } from '../output.js';
import {
  DEFAULT_REGION,
  DEFAULT_TIER,
  VALID_REGIONS,
  RESOURCE_TIERS,
  ExitCode,
} from '@snoopgres/shared';
import type {
  Plan,
  Region,
  CreateDatabaseResponse,
  ApiResponse,
} from '@snoopgres/shared';

interface CreateOptions {
  region: string;
  tier: string;
}

export function registerCreate(program: Command): void {
  program
    .command('create <name>')
    .description('Provision a new Postgres database')
    .option(
      '-r, --region <region>',
      `Region to provision in (default: ${DEFAULT_REGION})`,
      DEFAULT_REGION,
    )
    .option(
      '-t, --tier <tier>',
      `Resource tier: starter (shared CPU, 256MB) or pro (dedicated CPU, 1GB) (default: ${DEFAULT_TIER})`,
      DEFAULT_TIER,
    )
    .action(async (name: string, opts: CreateOptions) => {
      const { region, tier } = opts;

      // Client-side validation: region.
      if (!VALID_REGIONS.has(region)) {
        fail(
          `Invalid region "${region}". Valid regions: ${[...VALID_REGIONS].join(', ')}`,
          ExitCode.ERROR,
        );
      }

      // Client-side validation: tier.
      const validTiers: string[] = ['starter', 'pro'];
      if (!validTiers.includes(tier)) {
        fail(
          `Invalid tier "${tier}". Valid tiers: starter, pro`,
          ExitCode.ERROR,
        );
      }

      // Client-side validation: name format.
      if (!/^[a-z][a-z0-9-]{1,61}[a-z0-9]$/.test(name)) {
        fail(
          'Invalid database name. Use lowercase letters, numbers, and hyphens. Must be 3-63 characters, start with a letter, and end with a letter or number.',
          ExitCode.ERROR,
        );
      }

      const tierInfo = RESOURCE_TIERS[tier as Plan];
      info(`Creating database "${name}" in ${region} on ${tier} tier (${tierInfo.description})...`);
      info('All databases are billed on usage: compute hours, storage, snapshots.');

      try {
        const response = await postAuthed<ApiResponse<CreateDatabaseResponse>>(
          '/databases',
          {
            name,
            region: region as Region,
            plan: tier as Plan,
          },
        );

        const db = response.data;

        output(
          {
            name: db.name,
            connstring: db.connstring,
            region: db.region,
            tier: db.plan,
            status: db.status,
            created_at: db.created_at,
          },
          [
            '',
            `  Database created successfully!`,
            '',
            `  Name:       ${db.name}`,
            `  Region:     ${db.region}`,
            `  Tier:       ${db.plan}`,
            `  Status:     ${db.status}`,
            `  Created:    ${db.created_at}`,
            '',
            `  Connection string:`,
            `  ${db.connstring}`,
            '',
            '  Billing: usage-based (compute hours, storage, snapshots).',
            '  Free tier: 100 compute hrs, 1 GB storage, 10 snapshots/mo.',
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
