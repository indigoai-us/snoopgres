/**
 * @snoopgres/sdk — TypeScript SDK for the snoopgres platform.
 * Provides a typed client for managing Postgres databases programmatically.
 */

export { VERSION } from '@snoopgres/shared';
export type {
  Database,
  Snapshot,
  Plan,
  Region,
  DatabaseStatus,
  ApiError,
  ApiResponse,
} from '@snoopgres/shared';

/**
 * SnoopgresClient — programmatic access to the snoopgres API.
 * Full implementation in US-012.
 */
export class SnoopgresClient {
  private readonly apiKey: string;
  private readonly baseUrl: string;

  constructor(options?: { apiKey?: string; baseUrl?: string }) {
    this.apiKey = options?.apiKey ?? process.env['SNOOPGRES_API_KEY'] ?? '';
    this.baseUrl = options?.baseUrl ?? 'https://api.snoopgres.dev';
  }

  /** Check if the client has a configured API key. */
  isAuthenticated(): boolean {
    return this.apiKey.length > 0;
  }

  /** Get the configured base URL. */
  getBaseUrl(): string {
    return this.baseUrl;
  }
}
