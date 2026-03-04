/**
 * Admin routes — operator-only endpoints for migration and maintenance.
 *
 * POST /admin/migrate-isolation       — Run isolation migration (live)
 * POST /admin/migrate-isolation/dry-run — Preview migration (dry-run)
 * GET  /admin/migrate-isolation/status — List databases needing migration
 *
 * All routes require API key authentication. In production, these should
 * be further restricted to admin users.
 */

import type { FastifyInstance } from 'fastify';
import { requireAuth } from '../auth/middleware.js';
import {
  findMigrationCandidates,
  runMigrateIsolation,
} from '../admin/migrate-isolation.js';

/** Register admin routes on the Fastify instance. */
// eslint-disable-next-line @typescript-eslint/require-await -- Fastify plugin signature requires async
export async function adminRoutes(app: FastifyInstance): Promise<void> {
  /**
   * GET /admin/migrate-isolation/status — List databases needing migration.
   */
  app.get(
    '/admin/migrate-isolation/status',
    {
      preHandler: [requireAuth],
      schema: {
        description:
          'List databases still on the old shared app that need migration.',
        tags: ['admin'],
        security: [{ apiKey: [] }],
      },
    },
    async (_request, reply) => {
      const candidates = findMigrationCandidates();
      return reply.send({
        data: {
          candidates,
          count: candidates.length,
        },
      });
    },
  );

  /**
   * POST /admin/migrate-isolation/dry-run — Preview migration.
   */
  app.post(
    '/admin/migrate-isolation/dry-run',
    {
      preHandler: [requireAuth],
      schema: {
        description:
          'Preview what the isolation migration would do (no changes made).',
        tags: ['admin'],
        security: [{ apiKey: [] }],
      },
    },
    async (_request, reply) => {
      const summary = await runMigrateIsolation({
        dryRun: true,
      });
      return reply.send({ data: summary });
    },
  );

  /**
   * POST /admin/migrate-isolation — Run isolation migration (live).
   */
  app.post(
    '/admin/migrate-isolation',
    {
      preHandler: [requireAuth],
      schema: {
        description:
          'Migrate databases from the shared app to per-database Fly apps. This is a destructive operation.',
        tags: ['admin'],
        security: [{ apiKey: [] }],
      },
    },
    async (_request, reply) => {
      const logs: string[] = [];

      const summary = await runMigrateIsolation({
        dryRun: false,
        onProgress: (message: string) => {
          logs.push(message);
        },
      });

      return reply.send({
        data: {
          ...summary,
          logs,
        },
      });
    },
  );
}
