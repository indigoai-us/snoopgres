/**
 * Snapshot management routes.
 *
 * POST   /databases/:name/snapshots             — Create a new snapshot.
 * GET    /databases/:name/snapshots              — List all snapshots for a database.
 * POST   /databases/:name/snapshots/:id/restore  — Restore a database from a snapshot.
 *
 * All routes require API key authentication.
 */

import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { requireAuth } from '../auth/middleware.js';
import { getDb } from '../db/sqlite.js';
import { SNAPSHOT_RETENTION_DAYS } from '@snoopgres/shared';
import type { Plan } from '@snoopgres/shared';
import { createDump, restoreDump } from '../snapshots/dumper.js';
import {
  snapshotKey,
  uploadSnapshot,
  downloadSnapshot,
} from '../snapshots/storage.js';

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
}

/** Row shape for snapshot records in SQLite. */
interface SnapshotRow {
  id: string;
  database_id: number;
  user_id: number;
  size_bytes: number;
  compressed: number;
  r2_key: string;
  created_at: string;
  expires_at: string;
}

/** Look up a database by name for the authenticated user. Returns null if not found. */
function findDatabase(userId: number, name: string): DatabaseRow | null {
  const db = getDb();
  const row = db
    .prepare(
      'SELECT id, user_id, name, region, plan, status, connstring, fly_machine_id, fly_app_name FROM databases WHERE user_id = ? AND name = ?',
    )
    .get(userId, name) as DatabaseRow | undefined;
  return row ?? null;
}

/**
 * Parse the connection string to extract username and database name.
 * Format: postgres://user:pass@host:port/dbname
 */
function parseConnstring(connstring: string): { username: string; dbName: string } {
  const url = new URL(connstring);
  return {
    username: url.username || 'snoopgres',
    dbName: url.pathname.replace(/^\//, '') || 'snoopgres',
  };
}

/** Calculate the expiration date for a snapshot based on the plan. */
function calculateExpiry(plan: string): string {
  const days = SNAPSHOT_RETENTION_DAYS[plan as Plan] ?? 7;
  const expiry = new Date();
  expiry.setDate(expiry.getDate() + days);
  return expiry.toISOString();
}

/** Register snapshot routes on the Fastify instance. */
// eslint-disable-next-line @typescript-eslint/require-await -- Fastify plugin signature requires async
export async function snapshotRoutes(app: FastifyInstance): Promise<void> {
  /**
   * POST /databases/:name/snapshots — Create a new snapshot.
   *
   * Runs pg_dump on the Fly.io machine, compresses with gzip,
   * and uploads to Cloudflare R2.
   */
  app.post<{ Params: { name: string } }>(
    '/databases/:name/snapshots',
    {
      preHandler: [requireAuth],
      schema: {
        description: 'Create a database snapshot (pg_dump, gzip-compressed, stored in R2).',
        tags: ['snapshots'],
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
          201: {
            type: 'object' as const,
            properties: {
              data: {
                type: 'object' as const,
                properties: {
                  id: { type: 'string' as const },
                  database_name: { type: 'string' as const },
                  size_bytes: { type: 'number' as const },
                  compressed: { type: 'boolean' as const },
                  created_at: { type: 'string' as const },
                  expires_at: { type: 'string' as const },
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

      // Look up the database.
      const database = findDatabase(user.userId, name);
      if (!database) {
        return reply.status(404).send({
          error: `Database "${name}" not found.`,
          code: 'DB_NOT_FOUND',
          statusCode: 404,
        });
      }

      // Ensure the database is running.
      if (database.status !== 'running') {
        return reply.status(400).send({
          error: `Database "${name}" is not running (status: ${database.status}). Snapshots can only be created for running databases.`,
          code: 'DB_NOT_RUNNING',
          statusCode: 400,
        });
      }

      if (!database.connstring || !database.fly_machine_id || !database.fly_app_name) {
        return reply.status(500).send({
          error: `Database "${name}" is missing connection info. Please contact support.`,
          code: 'DB_MISSING_INFO',
          statusCode: 500,
        });
      }

      const snapshotId = randomUUID();
      const { username, dbName } = parseConnstring(database.connstring);
      const expiresAt = calculateExpiry(database.plan);

      try {
        // Run pg_dump on the Fly.io machine and compress.
        const dumpData = await createDump({
          machineId: database.fly_machine_id,
          flyAppName: database.fly_app_name,
          dbName,
          username,
        });

        // Upload to R2.
        const r2Key = snapshotKey(user.userId, name, snapshotId);
        const sizeBytes = await uploadSnapshot(r2Key, dumpData);

        // Record in metadata DB.
        const db = getDb();
        const now = new Date().toISOString();
        db.prepare(
          `INSERT INTO snapshots (id, database_id, user_id, size_bytes, compressed, r2_key, created_at, expires_at)
           VALUES (?, ?, ?, ?, 1, ?, ?, ?)`,
        ).run(snapshotId, database.id, user.userId, sizeBytes, r2Key, now, expiresAt);

        return reply.status(201).send({
          data: {
            id: snapshotId,
            database_name: name,
            size_bytes: sizeBytes,
            compressed: true,
            created_at: now,
            expires_at: expiresAt,
          },
        });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Unknown snapshot error';
        return reply.status(500).send({
          error: `Failed to create snapshot: ${message}`,
          code: 'SNAPSHOT_FAILED',
          statusCode: 500,
        });
      }
    },
  );

  /**
   * GET /databases/:name/snapshots — List all snapshots for a database.
   *
   * Returns snapshots sorted by creation date (newest first).
   * Expired snapshots are excluded.
   */
  app.get<{ Params: { name: string } }>(
    '/databases/:name/snapshots',
    {
      preHandler: [requireAuth],
      schema: {
        description: 'List all snapshots for a database.',
        tags: ['snapshots'],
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
                  snapshots: {
                    type: 'array' as const,
                    items: {
                      type: 'object' as const,
                      properties: {
                        id: { type: 'string' as const },
                        size_bytes: { type: 'number' as const },
                        compressed: { type: 'boolean' as const },
                        created_at: { type: 'string' as const },
                        expires_at: { type: 'string' as const },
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
      const user = request.authUser;
      if (!user) {
        return reply.status(401).send({
          error: 'Authentication required',
          code: 'AUTH_REQUIRED',
          statusCode: 401,
        });
      }

      const { name } = request.params;

      // Look up the database.
      const database = findDatabase(user.userId, name);
      if (!database) {
        return reply.status(404).send({
          error: `Database "${name}" not found.`,
          code: 'DB_NOT_FOUND',
          statusCode: 404,
        });
      }

      const db = getDb();
      const now = new Date().toISOString();

      // Fetch non-expired snapshots, newest first.
      const rows = db
        .prepare(
          `SELECT id, size_bytes, compressed, created_at, expires_at
           FROM snapshots
           WHERE database_id = ? AND user_id = ? AND expires_at > ?
           ORDER BY created_at DESC`,
        )
        .all(database.id, user.userId, now) as SnapshotRow[];

      const snapshots = rows.map((row) => ({
        id: row.id,
        size_bytes: row.size_bytes,
        compressed: row.compressed === 1,
        created_at: row.created_at,
        expires_at: row.expires_at,
      }));

      return reply.send({
        data: {
          snapshots,
          count: snapshots.length,
        },
      });
    },
  );

  /**
   * POST /databases/:name/snapshots/:id/restore — Restore from a snapshot.
   *
   * Downloads the snapshot from R2, decompresses, and executes via psql
   * on the Fly.io machine. This is destructive — it drops and recreates objects.
   *
   * Requires ?confirm=true query parameter as a safety guard.
   */
  app.post<{
    Params: { name: string; id: string };
    Querystring: { confirm?: string };
  }>(
    '/databases/:name/snapshots/:id/restore',
    {
      preHandler: [requireAuth],
      schema: {
        description: 'Restore a database from a snapshot. Destructive — requires confirm=true.',
        tags: ['snapshots'],
        security: [{ apiKey: [] }],
        params: {
          type: 'object' as const,
          required: ['name', 'id'],
          properties: {
            name: {
              type: 'string' as const,
              description: 'Database name',
            },
            id: {
              type: 'string' as const,
              description: 'Snapshot ID',
            },
          },
        },
        querystring: {
          type: 'object' as const,
          properties: {
            confirm: {
              type: 'string' as const,
              description: 'Must be "true" to confirm destructive restore.',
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
                  restored: { type: 'boolean' as const },
                  snapshot_id: { type: 'string' as const },
                  database_name: { type: 'string' as const },
                  restored_at: { type: 'string' as const },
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

      const { name, id: snapshotId } = request.params;
      const { confirm } = request.query;

      // Safety guard: require explicit confirmation.
      if (confirm !== 'true') {
        return reply.status(400).send({
          error: 'Restore is a destructive operation. Pass ?confirm=true to proceed.',
          code: 'RESTORE_NOT_CONFIRMED',
          statusCode: 400,
        });
      }

      // Look up the database.
      const database = findDatabase(user.userId, name);
      if (!database) {
        return reply.status(404).send({
          error: `Database "${name}" not found.`,
          code: 'DB_NOT_FOUND',
          statusCode: 404,
        });
      }

      // Ensure the database is running.
      if (database.status !== 'running') {
        return reply.status(400).send({
          error: `Database "${name}" is not running (status: ${database.status}). Can only restore to running databases.`,
          code: 'DB_NOT_RUNNING',
          statusCode: 400,
        });
      }

      if (!database.connstring || !database.fly_machine_id || !database.fly_app_name) {
        return reply.status(500).send({
          error: `Database "${name}" is missing connection info. Please contact support.`,
          code: 'DB_MISSING_INFO',
          statusCode: 500,
        });
      }

      // Look up the snapshot.
      const db = getDb();
      const snapshot = db
        .prepare(
          'SELECT id, r2_key, expires_at FROM snapshots WHERE id = ? AND database_id = ? AND user_id = ?',
        )
        .get(snapshotId, database.id, user.userId) as SnapshotRow | undefined;

      if (!snapshot) {
        return reply.status(404).send({
          error: `Snapshot "${snapshotId}" not found for database "${name}".`,
          code: 'SNAPSHOT_NOT_FOUND',
          statusCode: 404,
        });
      }

      // Check if snapshot has expired.
      if (new Date(snapshot.expires_at) < new Date()) {
        return reply.status(410).send({
          error: `Snapshot "${snapshotId}" has expired (expired at ${snapshot.expires_at}).`,
          code: 'SNAPSHOT_EXPIRED',
          statusCode: 410,
        });
      }

      const { username, dbName } = parseConnstring(database.connstring);

      try {
        // Download snapshot from R2.
        const data = await downloadSnapshot(snapshot.r2_key);

        // Restore via psql on the Fly.io machine.
        await restoreDump({
          machineId: database.fly_machine_id,
          flyAppName: database.fly_app_name,
          dbName,
          username,
          data,
        });

        return reply.send({
          data: {
            restored: true,
            snapshot_id: snapshotId,
            database_name: name,
            restored_at: new Date().toISOString(),
          },
        });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Unknown restore error';
        return reply.status(500).send({
          error: `Failed to restore snapshot: ${message}`,
          code: 'RESTORE_FAILED',
          statusCode: 500,
        });
      }
    },
  );
}
