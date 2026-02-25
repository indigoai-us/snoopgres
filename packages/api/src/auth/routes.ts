/**
 * Authentication routes: signup and login.
 *
 * POST /auth/signup — Create account, return API key.
 * POST /auth/login  — Authenticate, return API key.
 */

import type { FastifyInstance } from 'fastify';
import bcrypt from 'bcryptjs';
import { getDb } from '../db/sqlite.js';
import { createApiKey } from './keys.js';

interface AuthBody {
  email: string;
  password: string;
}

const authBodySchema = {
  type: 'object' as const,
  required: ['email', 'password'],
  properties: {
    email: { type: 'string' as const, format: 'email', description: 'User email address' },
    password: {
      type: 'string' as const,
      minLength: 8,
      description: 'Password (minimum 8 characters)',
    },
  },
};

const authResponseSchema = {
  type: 'object' as const,
  properties: {
    data: {
      type: 'object' as const,
      properties: {
        api_key: { type: 'string' as const, description: 'API key (shown only once)' },
        email: { type: 'string' as const },
      },
    },
  },
};

/** Register authentication routes on the Fastify instance. */
// eslint-disable-next-line @typescript-eslint/require-await -- Fastify plugin signature requires async
export async function authRoutes(app: FastifyInstance): Promise<void> {
  app.post<{ Body: AuthBody }>(
    '/auth/signup',
    {
      schema: {
        description: 'Create a new account and receive an API key.',
        tags: ['auth'],
        body: authBodySchema,
        response: { 201: authResponseSchema },
      },
    },
    async (request, reply) => {
      const { email, password } = request.body;

      const db = getDb();

      // Check if user already exists.
      const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email) as
        | { id: number }
        | undefined;

      if (existing) {
        return reply.status(409).send({
          error: 'Account already exists',
          code: 'AUTH_ACCOUNT_EXISTS',
          statusCode: 409,
        });
      }

      // Hash password with bcrypt (cost factor 12).
      const passwordHash = await bcrypt.hash(password, 12);

      // Create user.
      const result = db
        .prepare('INSERT INTO users (email, password_hash) VALUES (?, ?)')
        .run(email, passwordHash);

      const userId = result.lastInsertRowid as number;

      // Generate API key.
      const apiKey = createApiKey(userId);

      return reply.status(201).send({
        data: {
          api_key: apiKey,
          email,
        },
      });
    },
  );

  app.post<{ Body: AuthBody }>(
    '/auth/login',
    {
      schema: {
        description: 'Authenticate with email and password, receive an API key.',
        tags: ['auth'],
        body: authBodySchema,
        response: { 200: authResponseSchema },
      },
    },
    async (request, reply) => {
      const { email, password } = request.body;

      const db = getDb();

      // Look up user.
      const user = db.prepare('SELECT id, password_hash FROM users WHERE email = ?').get(email) as
        | { id: number; password_hash: string }
        | undefined;

      if (!user) {
        return reply.status(401).send({
          error: 'Invalid credentials',
          code: 'AUTH_INVALID_CREDENTIALS',
          statusCode: 401,
        });
      }

      // Verify password.
      const valid = await bcrypt.compare(password, user.password_hash);

      if (!valid) {
        return reply.status(401).send({
          error: 'Invalid credentials',
          code: 'AUTH_INVALID_CREDENTIALS',
          statusCode: 401,
        });
      }

      // Generate new API key for this session.
      const apiKey = createApiKey(user.id);

      return reply.status(200).send({
        data: {
          api_key: apiKey,
          email,
        },
      });
    },
  );
}
