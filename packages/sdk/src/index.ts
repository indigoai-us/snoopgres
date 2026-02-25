/**
 * @snoopgres/sdk — TypeScript SDK for the snoopgres platform.
 * Provides a typed client for managing Postgres databases programmatically.
 */

export { VERSION } from '@snoopgres/shared';

// Re-export all types from the consolidated types module
export type {
  // Core domain types
  Plan,
  Region,
  DatabaseStatus,
  Database,
  Snapshot,
  SnapshotSummary,
  // API response types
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
  // API request types
  CreateDatabaseRequest,
  RunMigrationsRequest,
  MigrationFile,
  MigrationStatusRequest,
  // Database detail types
  DatabaseSummary,
  DatabaseInfo,
  // Migration types
  MigrationRecord,
  MigrationStatusResponse,
  // Billing types (usage-based)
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
  // SDK-specific types
  SnoopgresClientOptions,
  CreateOptions,
  MigrateOptions,
  ConnectionInfo,
} from './types.js';

// Client class and error
export { SnoopgresClient, SnoopgresApiError } from './client.js';
