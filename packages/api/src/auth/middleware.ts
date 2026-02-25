/**
 * API key authentication middleware for Fastify.
 *
 * Extracts Bearer token from Authorization header,
 * validates it against the database, and decorates
 * the request with user information.
 */

import type { FastifyRequest, FastifyReply } from 'fastify';
import { validateApiKey } from './keys.js';

/** User context attached to authenticated requests. */
export interface AuthUser {
  userId: number;
  email: string;
}

/**
 * Fastify preHandler hook that requires a valid API key.
 * Expects: Authorization: Bearer snpg_...
 */
export async function requireAuth(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  const authHeader = request.headers.authorization;

  if (!authHeader) {
    await reply.status(401).send({
      error: 'Missing Authorization header',
      code: 'AUTH_REQUIRED',
      statusCode: 401,
    });
    return;
  }

  const match = /^Bearer\s+(.+)$/i.exec(authHeader);
  if (!match?.[1]) {
    await reply.status(401).send({
      error: 'Invalid Authorization header format. Expected: Bearer <api_key>',
      code: 'AUTH_INVALID_FORMAT',
      statusCode: 401,
    });
    return;
  }

  const apiKey = match[1];
  const user = validateApiKey(apiKey);

  if (!user) {
    await reply.status(401).send({
      error: 'Invalid API key',
      code: 'AUTH_INVALID_KEY',
      statusCode: 401,
    });
    return;
  }

  // Decorate request with user context.
  request.authUser = user;
}
