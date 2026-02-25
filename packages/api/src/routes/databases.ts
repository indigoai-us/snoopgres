/**
 * Database management routes.
 *
 * POST /databases — Create (provision) a new Postgres database.
 *
 * All routes require API key authentication.
 */

import type { FastifyInstance } from 'fastify';
import { requireAuth } from '../auth/middleware.js';
import { getDb } from '../db/sqlite.js';
import {
  DEFAULT_REGION,
  DEFAULT_PLAN,
  PLAN_CONFIGS,
  VALID_REGIONS,
} from '@snoopgres/shared';
import type {
  Plan,
  CreateDatabaseRequest,
  CreateDatabaseResponse,
} from '@snoopgres/shared';
import {
  provisionDatabase,
  waitForMachine,
  generatePassword,
} from '../provisioner/fly.js';

/** Validate a database name: lowercase letters, numbers, hyphens. 3-63 chars. */
function isValidDbName(name: string): boolean {
  return /^[a-z][a-z0-9-]{1,61}[a-z0-9]$/.test(name);
}

/** Register database management routes on the Fastify instance. */
// eslint-disable-next-line @typescript-eslint/require-await -- Fastify plugin signature requires async
export async function databaseRoutes(app: FastifyInstance): Promise<void> {
  /**
   * POST /databases — Create a new database.
   *
   * Provisions a Postgres instance on Fly.io and returns the connection string.
   */
  app.post<{ Body: CreateDatabaseRequest }>(
    '/databases',
    {
      preHandler: [requireAuth],
      schema: {
        description: 'Provision a new Postgres database.',
        tags: ['databases'],
        security: [{ apiKey: [] }],
        body: {
          type: 'object' as const,
          required: ['name'],
          properties: {
            name: {
              type: 'string' as const,
              description:
                'Database name (lowercase letters, numbers, hyphens, 3-63 chars)',
              minLength: 3,
              maxLength: 63,
            },
            region: {
              type: 'string' as const,
              description: 'Fly.io region code',
              default: DEFAULT_REGION,
            },
            plan: {
              type: 'string' as const,
              enum: ['starter', 'pro'],
              description: 'Database plan',
              default: DEFAULT_PLAN,
            },
          },
        },
        response: {
          201: {
            type: 'object' as const,
            properties: {
              data: {
                type: 'object' as const,
                properties: {
                  name: { type: 'string' as const },
                  connstring: { type: 'string' as const },
                  region: { type: 'string' as const },
                  plan: { type: 'string' as const },
                  status: { type: 'string' as const },
                  created_at: { type: 'string' as const },
                },
              },
            },
          },
        },
      },
    },
    async (request, reply) => {
      const user = request.authUser;
      if (!user) {
        return reply.status(401).send({
          error: 'Authentication required',
          code: 'AUTH_REQUIRED',
          statusCode: 401,
        });
      }

      const {
        name,
        region = DEFAULT_REGION,
        plan = DEFAULT_PLAN,
      } = request.body;

      // Validate database name format.
      if (!isValidDbName(name)) {
        return reply.status(400).send({
          error:
            'Invalid database name. Use lowercase letters, numbers, and hyphens. Must be 3-63 characters, start with a letter, and end with a letter or number.',
          code: 'INVALID_DB_NAME',
          statusCode: 400,
        });
      }

      // Validate region.
      if (!VALID_REGIONS.has(region)) {
        return reply.status(400).send({
          error: `Invalid region "${region}". Valid regions: ${[...VALID_REGIONS].join(', ')}`,
          code: 'INVALID_REGION',
          statusCode: 400,
        });
      }

      // Validate plan.
      const validPlans: Plan[] = ['starter', 'pro'];
      if (!validPlans.includes(plan)) {
        return reply.status(400).send({
          error: `Invalid plan "${plan}". Valid plans: starter, pro`,
          code: 'INVALID_PLAN',
          statusCode: 400,
        });
      }

      const db = getDb();

      // Check if name is already taken for this user.
      const existing = db
        .prepare(
          'SELECT id FROM databases WHERE user_id = ? AND name = ?',
        )
        .get(user.userId, name) as { id: number } | undefined;

      if (existing) {
        return reply.status(409).send({
          error: `Database "${name}" already exists. Choose a different name.`,
          code: 'DB_NAME_TAKEN',
          statusCode: 409,
        });
      }

      const password = generatePassword();
      const planConfig = PLAN_CONFIGS[plan];

      // Insert the database record in "provisioning" state.
      const insertResult = db
        .prepare(
          `INSERT INTO databases (user_id, name, region, plan, status)
           VALUES (?, ?, ?, ?, 'provisioning')`,
        )
        .run(user.userId, name, region, plan);

      const dbId = insertResult.lastInsertRowid as number;

      try {
        // Provision on Fly.io.
        const result = await provisionDatabase({
          name,
          region,
          plan,
          planConfig,
          password,
        });

        // Wait for the machine to start.
        await waitForMachine(result.machineId);

        // Update the database record with provisioning details.
        const now = new Date().toISOString();
        db.prepare(
          `UPDATE databases
           SET status = 'running',
               connstring = ?,
               fly_machine_id = ?,
               updated_at = ?
           WHERE id = ?`,
        ).run(result.connstring, result.machineId, now, dbId);

        const responseData: CreateDatabaseResponse = {
          name,
          connstring: result.connstring,
          region,
          plan,
          status: 'running',
          created_at: now,
        };

        return reply.status(201).send({ data: responseData });
      } catch (err) {
        // Update the database record to error state.
        const errorMessage =
          err instanceof Error ? err.message : 'Unknown provisioning error';
        db.prepare(
          `UPDATE databases
           SET status = 'error',
               updated_at = datetime('now')
           WHERE id = ?`,
        ).run(dbId);

        return reply.status(500).send({
          error: `Failed to provision database: ${errorMessage}`,
          code: 'PROVISIONING_FAILED',
          statusCode: 500,
        });
      }
    },
  );
}
