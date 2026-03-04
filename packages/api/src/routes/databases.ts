/**
 * Database management routes.
 *
 * POST   /databases       — Create (provision) a new Postgres database.
 * GET    /databases       — List all databases for the authenticated user.
 * GET    /databases/:name — Get detailed info for a single database.
 * DELETE /databases/:name — Destroy a database (requires ?confirm=true).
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
  Region,
  DatabaseStatus,
  CreateDatabaseRequest,
  CreateDatabaseResponse,
  DatabaseSummary,
  DatabaseInfo,
  DestroyDatabaseResponse,
} from '@snoopgres/shared';
import {
  provisionDatabase,
  waitForMachine,
  generatePassword,
  destroyMachine,
} from '../provisioner/fly.js';
import { createDump } from '../snapshots/dumper.js';
import {
  snapshotKey,
  uploadSnapshot,
  deleteSnapshot,
} from '../snapshots/storage.js';
import {
  ensureStripeCustomer,
  createMeteredSubscriptionItems,
  cancelMeteredSubscriptionItems,
} from '../billing/stripe.js';
import type { MeteredSubscriptionItems } from '../billing/stripe.js';
import { reportUsageForUser } from '../billing/usage-reporter.js';
import { randomUUID } from 'node:crypto';

/** Row shape returned by SQLite for database queries. */
interface DatabaseRow {
  id: number;
  user_id: number;
  name: string;
  region: string;
  plan: string;
  status: string;
  connstring: string | null;
  fly_machine_id: string | null;
  fly_app_name: string | null;
  compute_hours_item_id: string | null;
  storage_gb_item_id: string | null;
  snapshot_count_item_id: string | null;
  created_at: string;
  updated_at: string;
}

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
                  fly_app_name: { type: 'string' as const },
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
        // Provision on Fly.io (creates a per-database Fly app + machine).
        const result = await provisionDatabase({
          name,
          region,
          plan,
          planConfig,
          password,
        });

        // Wait for the machine to start.
        await waitForMachine(result.machineId, result.flyAppName);

        // Update the database record with provisioning details.
        const now = new Date().toISOString();
        db.prepare(
          `UPDATE databases
           SET status = 'running',
               connstring = ?,
               fly_machine_id = ?,
               fly_app_name = ?,
               updated_at = ?
           WHERE id = ?`,
        ).run(result.connstring, result.machineId, result.flyAppName, now, dbId);

        // Create metered subscription items for usage-based billing (3 per DB).
        try {
          const customerId = await ensureStripeCustomer(
            user.userId,
            user.email,
          );

          const { items } = await createMeteredSubscriptionItems(
            customerId,
            name,
          );

          // Store the 3 subscription item IDs on the database record.
          db.prepare(
            `UPDATE databases
             SET compute_hours_item_id = ?,
                 storage_gb_item_id = ?,
                 snapshot_count_item_id = ?,
                 updated_at = ?
             WHERE id = ?`,
          ).run(
            items.compute_hours_item_id,
            items.storage_gb_item_id,
            items.snapshot_count_item_id,
            now,
            dbId,
          );
        } catch {
          // Billing setup failure is non-fatal — the database is still usable.
          // Metered items can be retried later or created manually.
        }

        const responseData: CreateDatabaseResponse = {
          name,
          connstring: result.connstring,
          region,
          plan,
          status: 'running',
          fly_app_name: result.flyAppName,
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

  /**
   * GET /databases — List all databases for the authenticated user.
   *
   * Returns a summary of each database (no connection strings for security).
   */
  app.get(
    '/databases',
    {
      preHandler: [requireAuth],
      schema: {
        description: 'List all databases for the authenticated user.',
        tags: ['databases'],
        security: [{ apiKey: [] }],
        response: {
          200: {
            type: 'object' as const,
            properties: {
              data: {
                type: 'object' as const,
                properties: {
                  databases: {
                    type: 'array' as const,
                    items: {
                      type: 'object' as const,
                      properties: {
                        name: { type: 'string' as const },
                        region: { type: 'string' as const },
                        plan: { type: 'string' as const },
                        status: { type: 'string' as const },
                        fly_app_name: { type: 'string' as const },
                        created_at: { type: 'string' as const },
                      },
                    },
                  },
                  count: { type: 'number' as const },
                },
              },
            },
          },
        },
      },
    },
    async (request, reply) => {
      // requireAuth preHandler guarantees authUser is set; this is a safety assertion.
      const user = request.authUser!;

      const db = getDb();
      const rows = db
        .prepare(
          'SELECT name, region, plan, status, fly_app_name, created_at FROM databases WHERE user_id = ? ORDER BY created_at DESC',
        )
        .all(user.userId) as DatabaseRow[];

      const databases: DatabaseSummary[] = rows.map((row) => ({
        name: row.name,
        region: row.region as Region,
        plan: row.plan as Plan,
        status: row.status as DatabaseStatus,
        fly_app_name: row.fly_app_name ?? `snoopgres-db-${row.name}`,
        created_at: row.created_at,
      }));

      return reply.send({
        data: {
          databases,
          count: databases.length,
        },
      });
    },
  );

  /**
   * GET /databases/:name — Get detailed info for a single database.
   *
   * Returns full details including connection string.
   */
  app.get(
    '/databases/:name',
    {
      preHandler: [requireAuth],
      schema: {
        description: 'Get detailed info for a database.',
        tags: ['databases'],
        security: [{ apiKey: [] }],
        params: {
          type: 'object' as const,
          required: ['name'],
          properties: {
            name: {
              type: 'string' as const,
              description: 'Database name',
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
                  connstring: { type: 'string' as const },
                  region: { type: 'string' as const },
                  plan: { type: 'string' as const },
                  status: { type: 'string' as const },
                  fly_app_name: { type: 'string' as const },
                  hostname: { type: 'string' as const },
                  created_at: { type: 'string' as const },
                  updated_at: { type: 'string' as const },
                },
              },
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

      const { name } = (request.params as { name: string });
      const db = getDb();

      const row = db
        .prepare(
          'SELECT name, region, plan, status, connstring, fly_app_name, created_at, updated_at FROM databases WHERE user_id = ? AND name = ?',
        )
        .get(user.userId, name) as DatabaseRow | undefined;

      if (!row) {
        return reply.status(404).send({
          error: `Database "${name}" not found.`,
          code: 'DB_NOT_FOUND',
          statusCode: 404,
        });
      }

      const flyAppName = row.fly_app_name ?? `snoopgres-db-${row.name}`;
      const dbInfo: DatabaseInfo = {
        name: row.name,
        connstring: row.connstring ?? '',
        region: row.region as Region,
        plan: row.plan as Plan,
        status: row.status as DatabaseStatus,
        fly_app_name: flyAppName,
        hostname: `${flyAppName}.fly.dev`,
        created_at: row.created_at,
        updated_at: row.updated_at,
      };

      return reply.send({ data: dbInfo });
    },
  );

  /**
   * DELETE /databases/:name — Destroy a database.
   *
   * Takes a final safety snapshot (retrievable for 24h), destroys the
   * Fly.io machine, deletes all stored snapshots from R2, and removes
   * the database record from metadata.
   *
   * Requires ?confirm=true query parameter as a safety guard.
   */
  app.delete<{
    Params: { name: string };
    Querystring: { confirm?: string };
  }>(
    '/databases/:name',
    {
      preHandler: [requireAuth],
      schema: {
        description:
          'Destroy a database. Takes a final safety snapshot, then deletes the Fly.io machine and all data. Requires confirm=true.',
        tags: ['databases'],
        security: [{ apiKey: [] }],
        params: {
          type: 'object' as const,
          required: ['name'],
          properties: {
            name: {
              type: 'string' as const,
              description: 'Database name',
            },
          },
        },
        querystring: {
          type: 'object' as const,
          properties: {
            confirm: {
              type: 'string' as const,
              description: 'Must be "true" to confirm destructive destroy.',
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
                  destroyed: { type: 'boolean' as const },
                  name: { type: 'string' as const },
                  final_snapshot_id: {
                    type: ['string', 'null'] as const,
                  },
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

      const { name } = request.params;
      const { confirm } = request.query;

      // Safety guard: require explicit confirmation.
      if (confirm !== 'true') {
        return reply.status(400).send({
          error:
            'Destroy is a permanent, irreversible operation. Pass ?confirm=true to proceed.',
          code: 'DESTROY_NOT_CONFIRMED',
          statusCode: 400,
        });
      }

      const db = getDb();

      // Look up the database.
      const row = db
        .prepare(
          `SELECT id, user_id, name, region, plan, status, connstring, fly_machine_id, fly_app_name,
                  compute_hours_item_id, storage_gb_item_id, snapshot_count_item_id
           FROM databases WHERE user_id = ? AND name = ?`,
        )
        .get(user.userId, name) as DatabaseRow | undefined;

      if (!row) {
        return reply.status(404).send({
          error: `Database "${name}" not found.`,
          code: 'DB_NOT_FOUND',
          statusCode: 404,
        });
      }

      // --- Step 0: Report final usage to Stripe (best-effort) ---
      // Mark the database as destroyed so the usage reporter can calculate
      // final delta usage up to this moment, then report it.
      const hasMeteredItems =
        row.compute_hours_item_id ||
        row.storage_gb_item_id ||
        row.snapshot_count_item_id;

      if (hasMeteredItems) {
        try {
          // Set destroyed_at so the metering engine caps usage at this moment.
          db.prepare(
            "UPDATE databases SET destroyed_at = datetime('now'), updated_at = datetime('now') WHERE id = ?",
          ).run(row.id);

          // Report final usage for this user (covers all their databases).
          await reportUsageForUser(user.userId);
        } catch {
          // Best-effort — continue with destruction even if reporting fails.
        }
      }

      let finalSnapshotId: string | null = null;

      // --- Step 1: Take a final safety snapshot (best-effort) ---
      if (
        row.status === 'running' &&
        row.connstring &&
        row.fly_machine_id &&
        row.fly_app_name
      ) {
        try {
          const connUrl = new URL(row.connstring);
          const username = connUrl.username || 'snoopgres';
          const dbName =
            connUrl.pathname.replace(/^\//, '') || 'snoopgres';

          const dumpData = await createDump({
            machineId: row.fly_machine_id,
            flyAppName: row.fly_app_name,
            dbName,
            username,
          });

          finalSnapshotId = randomUUID();
          const r2Key = snapshotKey(
            user.userId,
            name,
            finalSnapshotId,
          );
          const sizeBytes = await uploadSnapshot(r2Key, dumpData);

          // Final snapshot expires after 24 hours regardless of plan.
          const FINAL_SNAPSHOT_HOURS = 24;
          const expiresAt = new Date();
          expiresAt.setHours(
            expiresAt.getHours() + FINAL_SNAPSHOT_HOURS,
          );

          const now = new Date().toISOString();
          db.prepare(
            `INSERT INTO snapshots (id, database_id, user_id, size_bytes, compressed, r2_key, created_at, expires_at)
             VALUES (?, ?, ?, ?, 1, ?, ?, ?)`,
          ).run(
            finalSnapshotId,
            row.id,
            user.userId,
            sizeBytes,
            r2Key,
            now,
            expiresAt.toISOString(),
          );
        } catch {
          // Best-effort — if final snapshot fails, we still destroy.
          // The user is explicitly requesting destruction.
          finalSnapshotId = null;
        }
      }

      // --- Step 2: Destroy the Fly.io machine and its per-database app ---
      if (row.fly_machine_id && row.fly_app_name) {
        try {
          await destroyMachine(row.fly_machine_id, row.fly_app_name);
        } catch (err) {
          const message =
            err instanceof Error ? err.message : 'Unknown error';
          return reply.status(500).send({
            error: `Failed to destroy Fly.io machine: ${message}`,
            code: 'DESTROY_MACHINE_FAILED',
            statusCode: 500,
          });
        }
      }

      // --- Step 3: Delete non-final snapshots from R2 storage ---
      // Fetch all snapshot R2 keys for this database (excluding the
      // final safety snapshot we just created, which stays for 24h).
      interface SnapshotKeyRow {
        id: string;
        r2_key: string;
      }
      const snapshotRows = db
        .prepare(
          'SELECT id, r2_key FROM snapshots WHERE database_id = ? AND user_id = ?',
        )
        .all(row.id, user.userId) as SnapshotKeyRow[];

      for (const snap of snapshotRows) {
        // Skip the final safety snapshot — it stays in R2 for 24h.
        if (snap.id === finalSnapshotId) continue;
        try {
          await deleteSnapshot(snap.r2_key);
        } catch {
          // Best-effort cleanup — continue even if individual deletes fail.
        }
      }

      // --- Step 4: Delete non-final snapshot records from DB ---
      if (finalSnapshotId) {
        db.prepare(
          'DELETE FROM snapshots WHERE database_id = ? AND user_id = ? AND id != ?',
        ).run(row.id, user.userId, finalSnapshotId);
      } else {
        db.prepare(
          'DELETE FROM snapshots WHERE database_id = ? AND user_id = ?',
        ).run(row.id, user.userId);
      }

      // --- Step 5: Cancel metered subscription items in Stripe ---
      if (hasMeteredItems) {
        try {
          const items: MeteredSubscriptionItems = {
            compute_hours_item_id: row.compute_hours_item_id ?? '',
            storage_gb_item_id: row.storage_gb_item_id ?? '',
            snapshot_count_item_id: row.snapshot_count_item_id ?? '',
          };
          await cancelMeteredSubscriptionItems(items);
        } catch {
          // Best-effort — subscription items can be cleaned up manually.
        }
      }

      // --- Step 6: Delete the database record ---
      db.prepare('DELETE FROM databases WHERE id = ? AND user_id = ?').run(
        row.id,
        user.userId,
      );

      const responseData: DestroyDatabaseResponse = {
        destroyed: true,
        name,
        final_snapshot_id: finalSnapshotId,
      };

      return reply.send({ data: responseData });
    },
  );
}
