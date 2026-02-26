/**
 * API client module — shared HTTP client for all CLI commands.
 *
 * Wraps native fetch with:
 * - Automatic Bearer token injection from stored API key
 * - Base URL configuration (env var or default)
 * - Typed request/response helpers
 * - Consistent error handling
 */

import { getApiKey } from './config.js';

/** Base URL for the snoopgres API. Override with SNOOPGRES_API_URL env var. */
const DEFAULT_API_URL = 'https://snoopgres-db-engine.fly.dev';

function getBaseUrl(): string {
  return process.env['SNOOPGRES_API_URL'] ?? DEFAULT_API_URL;
}

/** Shape of an API error response from the server. */
export interface ApiErrorResponse {
  error: string;
  code?: string;
  statusCode?: number;
}

/** Custom error class for API request failures. */
export class ApiError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
    public readonly code?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** Options for an API request. */
interface RequestOptions {
  /** HTTP method. */
  method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH';
  /** URL path (relative to base URL, e.g. '/auth/login'). */
  path: string;
  /** JSON body to send. */
  body?: unknown;
  /** Whether this request requires authentication. */
  requiresAuth?: boolean;
}

/**
 * Make an HTTP request to the snoopgres API.
 *
 * @returns The parsed JSON response body.
 * @throws {ApiError} on non-2xx responses.
 */
export async function apiRequest<T>(options: RequestOptions): Promise<T> {
  const { method, path, body, requiresAuth = false } = options;

  const headers: Record<string, string> = {
    Accept: 'application/json',
  };

  if (body != null) {
    headers['Content-Type'] = 'application/json';
  }

  if (requiresAuth) {
    const apiKey = getApiKey();
    if (!apiKey) {
      throw new ApiError(
        'Not authenticated. Run `snoopgres login` or `snoopgres signup` first.',
        401,
        'AUTH_NOT_AUTHENTICATED',
      );
    }
    headers['Authorization'] = `Bearer ${apiKey}`;
  }

  const url = `${getBaseUrl()}${path}`;

  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers,
      body: body != null ? JSON.stringify(body) : undefined,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Unknown network error';
    throw new ApiError(
      `Failed to connect to snoopgres API at ${getBaseUrl()}: ${message}`,
      0,
      'NETWORK_ERROR',
    );
  }

  // Parse JSON response (even errors return JSON from the API).
  let json: unknown;
  try {
    json = await response.json();
  } catch {
    throw new ApiError(
      `Unexpected response from API (status ${String(response.status)})`,
      response.status,
      'INVALID_RESPONSE',
    );
  }

  if (!response.ok) {
    const errorBody = json as ApiErrorResponse;
    throw new ApiError(
      errorBody.error ?? `Request failed with status ${String(response.status)}`,
      response.status,
      errorBody.code,
    );
  }

  return json as T;
}

/** Convenience: POST without auth (used by signup/login). */
export async function postPublic<T>(
  path: string,
  body: unknown,
): Promise<T> {
  return apiRequest<T>({ method: 'POST', path, body, requiresAuth: false });
}

/** Convenience: GET with auth. */
export async function getAuthed<T>(path: string): Promise<T> {
  return apiRequest<T>({ method: 'GET', path, requiresAuth: true });
}

/** Convenience: POST with auth. */
export async function postAuthed<T>(
  path: string,
  body: unknown,
): Promise<T> {
  return apiRequest<T>({ method: 'POST', path, body, requiresAuth: true });
}

/** Convenience: DELETE with auth. */
export async function deleteAuthed<T>(path: string): Promise<T> {
  return apiRequest<T>({ method: 'DELETE', path, requiresAuth: true });
}
