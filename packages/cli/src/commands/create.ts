/**
 * snoopgres create <name> — Provision a new Postgres database.
 *
 * Calls the API to provision a Fly.io Postgres machine and returns
 * the connection string on success.
 *
 * Options:
 *   --region <region>  Region to provision in (default: ord)
 *   --plan <plan>      Plan: starter or pro (default: starter)
 */

import type { Command } from 'commander';
import { postAuthed } from '../api-client.js';
import { output, info, fail } from '../output.js';
import {
  DEFAULT_REGION,
  DEFAULT_PLAN,
  VALID_REGIONS,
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
  plan: string;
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
      '-p, --plan <plan>',
      `Plan: starter (256MB, shared CPU) or pro (1GB, dedicated) (default: ${DEFAULT_PLAN})`,
      DEFAULT_PLAN,
    )
    .action(async (name: string, opts: CreateOptions) => {
      const { region, plan } = opts;

      // Client-side validation: region.
      if (!VALID_REGIONS.has(region)) {
        fail(
          `Invalid region "${region}". Valid regions: ${[...VALID_REGIONS].join(', ')}`,
          ExitCode.ERROR,
        );
      }

      // Client-side validation: plan.
      const validPlans: string[] = ['starter', 'pro'];
      if (!validPlans.includes(plan)) {
        fail(
          `Invalid plan "${plan}". Valid plans: starter, pro`,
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

      info(`Creating database "${name}" in ${region} on ${plan} plan...`);

      try {
        const response = await postAuthed<ApiResponse<CreateDatabaseResponse>>(
          '/databases',
          {
            name,
            region: region as Region,
            plan: plan as Plan,
          },
        );

        const db = response.data;

        output(
          {
            name: db.name,
            connstring: db.connstring,
            region: db.region,
            plan: db.plan,
            status: db.status,
            created_at: db.created_at,
          },
          [
            '',
            `  Database created successfully!`,
            '',
            `  Name:       ${db.name}`,
            `  Region:     ${db.region}`,
            `  Plan:       ${db.plan}`,
            `  Status:     ${db.status}`,
            `  Created:    ${db.created_at}`,
            '',
            `  Connection string:`,
            `  ${db.connstring}`,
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
