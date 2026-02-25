/**
 * @snoopgres/sdk — TypeScript types for all SDK request/response shapes.
 *
 * Re-exports relevant types from @snoopgres/shared and defines SDK-specific
 * convenience types used by the SnoopgresClient.
 */

// ---------------------------------------------------------------------------
// Core domain types
// ---------------------------------------------------------------------------

export type {
  Plan,
  Region,
  DatabaseStatus,
  Database,
  Snapshot,
  SnapshotSummary,
} from '@snoopgres/shared';

// ---------------------------------------------------------------------------
// API response types
// ---------------------------------------------------------------------------

export type {
  ApiError,
  ApiResponse,
  CreateDatabaseResponse,
  ListDatabasesResponse,
  InfoDatabaseResponse,
  DestroyDatabaseResponse,
  MigrateResult,
  CreateSnapshotResponse,
  ListSnapshotsResponse,
  RestoreSnapshotResponse,
} from '@snoopgres/shared';

// ---------------------------------------------------------------------------
// API request types
// ---------------------------------------------------------------------------

export type {
  CreateDatabaseRequest,
  RunMigrationsRequest,
  MigrationFile,
  MigrationStatusRequest,
} from '@snoopgres/shared';

// ---------------------------------------------------------------------------
// Database detail types
// ---------------------------------------------------------------------------

export type { DatabaseSummary, DatabaseInfo } from '@snoopgres/shared';

// ---------------------------------------------------------------------------
// Migration types
// ---------------------------------------------------------------------------

export type { MigrationRecord, MigrationStatusResponse } from '@snoopgres/shared';

// ---------------------------------------------------------------------------
// Billing types (usage-based)
// ---------------------------------------------------------------------------

export type {
  UsageDimension,
  DimensionPricing,
  UsagePricing,
  FreeTierLimits,
  ResourceTierInfo,
  UsageMetrics,
  UsageCostBreakdown,
  FreeTierApplied,
  DatabaseBillingSummary,
  BillingOverviewResponse,
  BillingPortalResponse,
  UpgradeTierRequest,
  UpgradeTierResponse,
  UpgradePlanRequest,
  UpgradePlanResponse,
} from '@snoopgres/shared';

// ---------------------------------------------------------------------------
// SDK-specific types
// ---------------------------------------------------------------------------

export type { SnoopgresClientOptions } from './client.js';

/** Options for the `create` method. */
export interface CreateOptions {
  /** Fly.io region (default: 'ord'). */
  region?: import('@snoopgres/shared').Region;
  /** Database plan (default: 'starter'). */
  plan?: import('@snoopgres/shared').Plan;
}

/** Options for the `migrate` method. */
export interface MigrateOptions {
  /** If true, report what would happen without executing. */
  dryRun?: boolean;
}

/** Connection info returned by the `connect` method. */
export interface ConnectionInfo {
  /** Full postgres:// connection string. */
  connstring: string;
  /** Database host. */
  host: string;
  /** Database port. */
  port: number;
  /** Database user. */
  user: string;
  /** Database password. */
  password: string;
  /** Database name. */
  database: string;
}
