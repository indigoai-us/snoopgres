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
} from '@snoopgres/shared';

/**
 * Convenience alias: cost breakdown per usage dimension.
 * Re-exports UsageCostBreakdown under a shorter name.
 */
export type { UsageCostBreakdown as UsageCost } from '@snoopgres/shared';

/**
 * Free tier remaining allowances for the current billing period.
 * Alias for FreeTierLimits (used in BillingOverviewResponse.free_tier_remaining).
 */
export type { FreeTierLimits as FreeTierStatus } from '@snoopgres/shared';

// ---------------------------------------------------------------------------
// SDK-specific types
// ---------------------------------------------------------------------------

export type { SnoopgresClientOptions } from './client.js';

/** Options for the `create` method. */
export interface CreateOptions {
  /** Fly.io region (default: 'ord'). */
  region?: import('@snoopgres/shared').Region;
  /** Resource tier: 'starter' (shared CPU, 256MB) or 'pro' (dedicated CPU, 1GB). Default: 'starter'. */
  tier?: import('@snoopgres/shared').Plan;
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
