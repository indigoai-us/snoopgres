/**
 * Fastify server setup with plugins, middleware, and route registration.
 *
 * Features:
 * - API key authentication middleware
 * - Rate limiting (100 req/min per API key)
 * - CORS disabled (CLI-only, no browser access)
 * - OpenAPI spec auto-generated from routes
 * - /health endpoint for monitoring
 */

import Fastify from 'fastify';
import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import { VERSION } from '@snoopgres/shared';
import { getDb, closeDb } from './db/sqlite.js';
import { authRoutes } from './auth/routes.js';
import { databaseRoutes } from './routes/databases.js';
import { migrationRoutes } from './routes/migrations.js';
import { snapshotRoutes } from './routes/snapshots.js';
import { billingRoutes } from './routes/billing.js';
import { adminRoutes } from './routes/admin.js';
import type { AuthUser } from './auth/middleware.js';

// Extend Fastify request with auth user context.
declare module 'fastify' {
  interface FastifyRequest {
    authUser?: AuthUser;
  }
}

export interface ServerOptions {
  port: number;
  host: string;
}

/** Build and configure the Fastify server (does not start listening). */
export async function buildServer() {
  const app = Fastify({
    logger: {
      level: process.env['LOG_LEVEL'] ?? 'info',
    },
  });

  // Initialize database on startup.
  getDb();

  // --- Plugins ---

  // OpenAPI / Swagger documentation.
  await app.register(swagger, {
    openapi: {
      info: {
        title: 'Snoopgres API',
        description: 'CLI-first managed Postgres. No dashboard, no bloat, just database.',
        version: VERSION,
      },
      servers: [
        { url: 'https://snoopgres-api.fly.dev', description: 'Production' },
        { url: 'http://localhost:3100', description: 'Local development' },
      ],
      components: {
        securitySchemes: {
          apiKey: {
            type: 'http',
            scheme: 'bearer',
            bearerFormat: 'API Key',
            description: 'API key from signup/login. Format: snpg_...',
          },
        },
      },
    },
  });

  await app.register(swaggerUi, {
    routePrefix: '/docs',
  });

  // Rate limiting: 100 requests per minute, keyed by API key or IP.
  await app.register(rateLimit, {
    max: 100,
    timeWindow: '1 minute',
    keyGenerator: (request) => {
      // Use API key if present, otherwise fall back to IP.
      const authHeader = request.headers.authorization;
      if (authHeader) {
        const match = /^Bearer\s+(.+)$/i.exec(authHeader);
        if (match?.[1]) return match[1];
      }
      return request.ip;
    },
    errorResponseBuilder: (_request, context) => ({
      error: `Rate limit exceeded. Try again in ${Math.ceil(context.ttl / 1000)} seconds.`,
      code: 'RATE_LIMIT_EXCEEDED',
      statusCode: 429,
    }),
  });

  // --- Routes ---

  // Health check (no auth required).
  app.get(
    '/health',
    {
      schema: {
        description: 'Health check endpoint.',
        tags: ['system'],
        response: {
          200: {
            type: 'object',
            properties: {
              status: { type: 'string' },
              version: { type: 'string' },
              timestamp: { type: 'string' },
            },
          },
        },
      },
    },
    () => ({
      status: 'ok',
      version: VERSION,
      timestamp: new Date().toISOString(),
    }),
  );

  // Auth routes (signup, login — no auth required).
  await app.register(authRoutes);

  // Database management routes (auth required).
  await app.register(databaseRoutes);

  // Migration routes (auth required).
  await app.register(migrationRoutes);

  // Snapshot routes (auth required).
  await app.register(snapshotRoutes);

  // Billing routes (auth required).
  await app.register(billingRoutes);

  // Admin routes (auth required, operator use only).
  await app.register(adminRoutes);

  // --- Graceful shutdown ---
  app.addHook('onClose', () => {
    closeDb();
  });

  return app;
}

/** Start the server. */
export async function startServer(options: ServerOptions) {
  const app = await buildServer();

  await app.listen({ port: options.port, host: options.host });

  return app;
}
