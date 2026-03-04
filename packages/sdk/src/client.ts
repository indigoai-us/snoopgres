/**
 * SnoopgresClient — programmatic TypeScript client for the snoopgres API.
 *
 * Wraps the snoopgres REST API with typed methods for all database operations.
 * Uses native Node fetch (no dependencies beyond @snoopgres/shared types).
 *
 * Usage:
 *   import { SnoopgresClient } from '@snoopgres/sdk';
 *   const client = new SnoopgresClient({ apiKey: 'sk_...' });
 *   const db = await client.create('mydb');
 *   console.log(db.connstring);
 */

import type {
  CreateDatabaseResponse,
  ListDatabasesResponse,
  InfoDatabaseResponse,
  DestroyDatabaseResponse,
  MigrateResult,
  MigrationFile,
  CreateSnapshotResponse,
  ListSnapshotsResponse,
  RestoreSnapshotResponse,
  BillingOverviewResponse,
  BillingPortalResponse,
  UpgradeTierResponse,
  ApiResponse,
  Plan,
} from '@snoopgres/shared';

import type { ConnectionInfo, CreateOptions, MigrateOptions } from './types.js';

/** Options for constructing a SnoopgresClient. */
export interface SnoopgresClientOptions {
  /** API key for authentication. Falls back to SNOOPGRES_API_KEY env var. */
  apiKey?: string;
  /** Base URL of the snoopgres API. Defaults to https://snoopgres-api.fly.dev. */
  baseUrl?: string;
}

/** Error thrown on API failures. */
export class SnoopgresApiError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
    public readonly code?: string,
  ) {
    super(message);
    this.name = 'SnoopgresApiError';
  }
}

/**
 * Typed client for the snoopgres managed Postgres API.
 *
 * Provides methods for all database lifecycle operations:
 * create, list, info, connect, migrate, snapshot, restore, destroy.
 */
export class SnoopgresClient {
  private readonly apiKey: string;
  private readonly baseUrl: string;

  constructor(options?: SnoopgresClientOptions) {
    this.apiKey = options?.apiKey ?? process.env['SNOOPGRES_API_KEY'] ?? '';
    this.baseUrl = options?.baseUrl ?? 'https://snoopgres-api.fly.dev';
  }

  /** Check if the client has a configured API key. */
  isAuthenticated(): boolean {
    return this.apiKey.length > 0;
  }

  /** Get the configured base URL. */
  getBaseUrl(): string {
    return this.baseUrl;
  }

  // -----------------------------------------------------------------------
  // Internal HTTP helpers
  // -----------------------------------------------------------------------

  private async request<T>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<T> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };

    if (this.apiKey) {
      headers['Authorization'] = `Bearer ${this.apiKey}`;
    }

    const url = `${this.baseUrl}${path}`;

    let response: Response;
    try {
      response = await fetch(url, {
        method,
        headers,
        body: body != null ? JSON.stringify(body) : undefined,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Network error';
      throw new SnoopgresApiError(
        `Failed to connect to snoopgres API: ${message}`,
        0,
        'NETWORK_ERROR',
      );
    }

    let json: unknown;
    try {
      json = await response.json();
    } catch {
      throw new SnoopgresApiError(
        `Unexpected response (status ${String(response.status)})`,
        response.status,
        'INVALID_RESPONSE',
      );
    }

    if (!response.ok) {
      const errBody = json as { error?: string; code?: string };
      throw new SnoopgresApiError(
        errBody.error ?? `Request failed (${String(response.status)})`,
        response.status,
        errBody.code,
      );
    }

    return json as T;
  }

  private async get<T>(path: string): Promise<T> {
    return this.request<T>('GET', path);
  }

  private async post<T>(path: string, body?: unknown): Promise<T> {
    return this.request<T>('POST', path, body);
  }

  private async del<T>(path: string): Promise<T> {
    return this.request<T>('DELETE', path);
  }

  // -----------------------------------------------------------------------
  // Database lifecycle
  // -----------------------------------------------------------------------

  /**
   * Create a new Postgres database.
   *
   * @param name - Database name (3-63 chars, lowercase, letters/numbers/hyphens).
   * @param options - Region and resource tier configuration.
   * @returns The created database details including the connection string.
   */
  async create(name: string, options?: CreateOptions): Promise<CreateDatabaseResponse> {
    const res = await this.post<ApiResponse<CreateDatabaseResponse>>('/databases', {
      name,
      region: options?.region ?? 'ord',
      plan: options?.tier ?? 'starter',
    });
    return res.data;
  }

  /**
   * List all databases for the authenticated user.
   */
  async list(): Promise<ListDatabasesResponse> {
    const res = await this.get<ApiResponse<ListDatabasesResponse>>(
      '/databases',
    );
    return res.data;
  }

  /**
   * Get detailed info for a specific database.
   *
   * @param name - Database name.
   * @returns Full database details including connection string.
   */
  async info(name: string): Promise<InfoDatabaseResponse> {
    const res = await this.get<ApiResponse<InfoDatabaseResponse>>(
      `/databases/${encodeURIComponent(name)}`,
    );
    return res.data;
  }

  /**
   * Get the connection string for a database.
   *
   * @param name - Database name.
   * @returns The postgres:// connection string.
   */
  async connstring(name: string): Promise<string> {
    const info = await this.info(name);
    return info.connstring;
  }

  /**
   * Get parsed connection info for a database, useful for passing to pg clients.
   *
   * @param name - Database name.
   * @returns Parsed connection info with host, port, user, password, database, and connstring.
   */
  async connect(name: string): Promise<ConnectionInfo> {
    const dbInfo = await this.info(name);
    const url = new URL(dbInfo.connstring);
    return {
      connstring: dbInfo.connstring,
      host: url.hostname,
      port: url.port ? parseInt(url.port, 10) : 5432,
      user: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
      database: url.pathname.slice(1), // remove leading '/'
    };
  }

  /**
   * Run SQL migrations against a database.
   *
   * @param name - Database name.
   * @param files - Array of migration files to apply.
   * @param options - Optional dry-run flag.
   * @returns Migration result with applied/skipped/pending lists.
   */
  async migrate(
    name: string,
    files: MigrationFile[],
    options?: MigrateOptions,
  ): Promise<MigrateResult> {
    const res = await this.post<ApiResponse<MigrateResult>>(
      `/databases/${encodeURIComponent(name)}/migrations`,
      {
        files,
        dry_run: options?.dryRun ?? false,
      },
    );
    return res.data;
  }

  /**
   * Create a snapshot of a database.
   *
   * @param name - Database name.
   * @returns Snapshot details (id, size, timestamps).
   */
  async snapshot(name: string): Promise<CreateSnapshotResponse> {
    const res = await this.post<ApiResponse<CreateSnapshotResponse>>(
      `/databases/${encodeURIComponent(name)}/snapshots`,
      {},
    );
    return res.data;
  }

  /**
   * List all snapshots for a database.
   *
   * @param name - Database name.
   * @returns List of snapshot summaries.
   */
  async snapshots(name: string): Promise<ListSnapshotsResponse> {
    const res = await this.get<ApiResponse<ListSnapshotsResponse>>(
      `/databases/${encodeURIComponent(name)}/snapshots`,
    );
    return res.data;
  }

  /**
   * Restore a database from a snapshot.
   *
   * @param name - Database name.
   * @param snapshotId - ID of the snapshot to restore from.
   * @returns Restore confirmation with timestamp.
   */
  async restore(
    name: string,
    snapshotId: string,
  ): Promise<RestoreSnapshotResponse> {
    const res = await this.post<ApiResponse<RestoreSnapshotResponse>>(
      `/databases/${encodeURIComponent(name)}/snapshots/${encodeURIComponent(snapshotId)}/restore`,
      {},
    );
    return res.data;
  }

  /**
   * Destroy a database permanently. A final safety snapshot is taken automatically.
   *
   * @param name - Database name.
   * @returns Destruction confirmation with final snapshot ID.
   */
  async destroy(name: string): Promise<DestroyDatabaseResponse> {
    const res = await this.del<ApiResponse<DestroyDatabaseResponse>>(
      `/databases/${encodeURIComponent(name)}?confirm=true`,
    );
    return res.data;
  }

  // -----------------------------------------------------------------------
  // Billing (usage-based)
  // -----------------------------------------------------------------------

  /**
   * Get the billing overview for the authenticated account.
   *
   * Returns per-database usage breakdown (compute hours, storage GB, snapshots),
   * estimated cost, free tier credits, and account totals.
   */
  async billing(): Promise<BillingOverviewResponse> {
    const res = await this.get<ApiResponse<BillingOverviewResponse>>(
      '/billing',
    );
    return res.data;
  }

  /**
   * Change a database's resource tier (starter or pro).
   *
   * Tier controls VM size and resources (CPU, RAM), not billing model.
   * All databases are usage-billed regardless of tier. Pro tier has a higher
   * compute hourly rate due to dedicated CPU.
   *
   * @param name - Database name.
   * @param tier - Target resource tier ('starter' or 'pro').
   * @returns The previous and new tier.
   */
  async upgradeTier(name: string, tier: Plan): Promise<UpgradeTierResponse> {
    const res = await this.post<ApiResponse<UpgradeTierResponse>>(
      `/billing/upgrade/${encodeURIComponent(name)}`,
      { tier },
    );
    return res.data;
  }

  /**
   * Get a URL to the Stripe billing portal where the user can manage
   * payment methods, view invoices, and update subscription details.
   */
  async billingPortal(): Promise<BillingPortalResponse> {
    const res = await this.post<ApiResponse<BillingPortalResponse>>(
      '/billing/portal',
      {},
    );
    return res.data;
  }
}
