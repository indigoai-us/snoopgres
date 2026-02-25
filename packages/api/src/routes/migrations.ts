/**
 * Migration management routes.
 *
 * POST /databases/:name/migrations        — Apply migrations to a database.
 * POST /databases/:name/migrations/status  — Get migration status (applied vs pending).
 *
 * All routes require API key authentication.
 * Migrations run server-side: the CLI uploads SQL files, the API connects
 * to the customer's Postgres and applies them.
 */

import type { FastifyInstance } from 'fastify';
import { requireAuth } from '../auth/middleware.js';
import { getDb } from '../db/sqlite.js';
import type {
  RunMigrationsRequest,
  MigrationStatusRequest,
} from '@snoopgres/shared';
import { runMigrations, getMigrationStatus } from '../migrations/runner.js';

/** Row shape returned by SQLite for database queries. */
interface DatabaseRow {
  id: number;
  user_id: number;
  name: string;
  connstring: string | null;
  status: string;
}

/** Look up a database by name for the authenticated user. Returns null if not found. */
function findDatabase(userId: number, name: string): DatabaseRow | null {
  const db = getDb();
  const row = db
    .prepare(
      'SELECT id, user_id, name, connstring, status FROM databases WHERE user_id = ? AND name = ?',
    )
    .get(userId, name) as DatabaseRow | undefined;
  return row ?? null;
}

/** Register migration routes on the Fastify instance. */
// eslint-disable-next-line @typescript-eslint/require-await -- Fastify plugin signature requires async
export async function migrationRoutes(app: FastifyInstance): Promise<void> {
  /**
   * POST /databases/:name/migrations — Apply migrations.
   *
   * Accepts an array of migration files (filename + SQL content).
   * Applies them in lexicographic order, skipping already-applied ones.
   * Supports dry_run mode to preview what would be applied.
   */
  app.post<{
    Params: { name: string };
    Body: RunMigrationsRequest;
  }>(
    '/databases/:name/migrations',
    {
      preHandler: [requireAuth],
      schema: {
        description: 'Apply SQL migrations to a database.',
        tags: ['migrations'],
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
        body: {
          type: 'object' as const,
          required: ['files'],
          properties: {
            files: {
              type: 'array' as const,
              items: {
                type: 'object' as const,
                required: ['filename', 'sql'],
                properties: {
                  filename: { type: 'string' as const },
                  sql: { type: 'string' as const },
                },
              },
              description: 'Migration files to apply.',
            },
            dry_run: {
              type: 'boolean' as const,
              description: 'Preview only — do not execute.',
              default: false,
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
                  applied: {
                    type: 'array' as const,
                    items: { type: 'string' as const },
                  },
                  skipped: {
                    type: 'array' as const,
                    items: { type: 'string' as const },
                  },
                  pending: {
                    type: 'array' as const,
                    items: { type: 'string' as const },
                  },
                  error: { type: ['string', 'null'] as const },
                  failed_file: { type: ['string', 'null'] as const },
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
      const { files, dry_run = false } = request.body;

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
          error: `Database "${name}" is not running (status: ${database.status}). Migrations can only be applied to running databases.`,
          code: 'DB_NOT_RUNNING',
          statusCode: 400,
        });
      }

      // Ensure we have a connection string.
      if (!database.connstring) {
        return reply.status(500).send({
          error: `Database "${name}" has no connection string. This should not happen — please contact support.`,
          code: 'DB_NO_CONNSTRING',
          statusCode: 500,
        });
      }

      // Validate that files are non-empty.
      if (files.length === 0) {
        return reply.status(400).send({
          error: 'No migration files provided.',
          code: 'NO_MIGRATION_FILES',
          statusCode: 400,
        });
      }

      // Validate filenames end with .sql.
      const invalidFiles = files.filter((f) => !f.filename.endsWith('.sql'));
      if (invalidFiles.length > 0) {
        return reply.status(400).send({
          error: `Invalid migration files (must end with .sql): ${invalidFiles.map((f) => f.filename).join(', ')}`,
          code: 'INVALID_MIGRATION_FILES',
          statusCode: 400,
        });
      }

      try {
        const result = await runMigrations({
          connstring: database.connstring,
          files,
          dryRun: dry_run,
        });

        // If there was an error, return 422 (the operation partially succeeded).
        if (result.error) {
          return reply.status(422).send({ data: result });
        }

        return reply.send({ data: result });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Unknown migration error';
        return reply.status(500).send({
          error: `Migration failed: ${message}`,
          code: 'MIGRATION_ERROR',
          statusCode: 500,
        });
      }
    },
  );

  /**
   * POST /databases/:name/migrations/status — Get migration status.
   *
   * Accepts an array of filenames and returns which are applied vs pending.
   */
  app.post<{
    Params: { name: string };
    Body: MigrationStatusRequest;
  }>(
    '/databases/:name/migrations/status',
    {
      preHandler: [requireAuth],
      schema: {
        description: 'Get migration status for a database.',
        tags: ['migrations'],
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
        body: {
          type: 'object' as const,
          required: ['filenames'],
          properties: {
            filenames: {
              type: 'array' as const,
              items: { type: 'string' as const },
              description: 'Migration filenames to check.',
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
                  applied: {
                    type: 'array' as const,
                    items: {
                      type: 'object' as const,
                      properties: {
                        filename: { type: 'string' as const },
                        checksum: { type: 'string' as const },
                        applied_at: { type: 'string' as const },
                      },
                    },
                  },
                  pending: {
                    type: 'array' as const,
                    items: { type: 'string' as const },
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
      const { filenames } = request.body;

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
          error: `Database "${name}" is not running (status: ${database.status}).`,
          code: 'DB_NOT_RUNNING',
          statusCode: 400,
        });
      }

      if (!database.connstring) {
        return reply.status(500).send({
          error: `Database "${name}" has no connection string.`,
          code: 'DB_NO_CONNSTRING',
          statusCode: 500,
        });
      }

      try {
        const status = await getMigrationStatus(
          database.connstring,
          filenames,
        );
        return reply.send({ data: status });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Unknown error';
        return reply.status(500).send({
          error: `Failed to get migration status: ${message}`,
          code: 'MIGRATION_STATUS_ERROR',
          statusCode: 500,
        });
      }
    },
  );
}
