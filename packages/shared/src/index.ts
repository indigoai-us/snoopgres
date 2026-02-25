/**
 * @snoopgres/shared — Shared types and utilities for the snoopgres platform.
 */

/** Database plans available for provisioning. */
export type Plan = 'starter' | 'pro';

/** Current status of a provisioned database. */
export type DatabaseStatus = 'provisioning' | 'running' | 'stopped' | 'error';

/** Regions where databases can be provisioned (Fly.io regions). */
export type Region = 'ord' | 'sea' | 'iad' | 'lax' | 'ams' | 'fra' | 'sin' | 'syd';

/** Metadata for a provisioned database. */
export interface Database {
  name: string;
  region: Region;
  plan: Plan;
  status: DatabaseStatus;
  connstring: string;
  flyMachineId: string;
  createdAt: string;
  updatedAt: string;
}

/** Snapshot of a database backup. */
export interface Snapshot {
  id: string;
  databaseName: string;
  sizeBytes: number;
  compressed: boolean;
  createdAt: string;
  expiresAt: string;
}

/** Response from creating a snapshot. */
export interface CreateSnapshotResponse {
  id: string;
  database_name: string;
  size_bytes: number;
  compressed: boolean;
  created_at: string;
  expires_at: string;
}

/** Response from listing snapshots. */
export interface ListSnapshotsResponse {
  snapshots: SnapshotSummary[];
  count: number;
}

/** Summary of a snapshot in list responses. */
export interface SnapshotSummary {
  id: string;
  size_bytes: number;
  compressed: boolean;
  created_at: string;
  expires_at: string;
}

/** Response from restoring a snapshot. */
export interface RestoreSnapshotResponse {
  restored: true;
  snapshot_id: string;
  database_name: string;
  restored_at: string;
}

/** Snapshot retention configuration by plan. */
export const SNAPSHOT_RETENTION_DAYS: Record<Plan, number> = {
  starter: 7,
  pro: 30,
};

/** Auto-snapshot schedule description by plan. */
export const AUTO_SNAPSHOT_SCHEDULE: Record<Plan, string> = {
  starter: 'weekly',
  pro: 'daily',
};

/** Standard API error response. */
export interface ApiError {
  error: string;
  code: string;
  statusCode: number;
}

/** Standard API success response wrapper. */
export interface ApiResponse<T> {
  data: T;
}

/** Request body for creating a new database. */
export interface CreateDatabaseRequest {
  name: string;
  region?: Region;
  plan?: Plan;
}

/** Response from a successful database creation. */
export interface CreateDatabaseResponse {
  name: string;
  connstring: string;
  region: Region;
  plan: Plan;
  status: DatabaseStatus;
  created_at: string;
}

/** Summary returned in list responses (no connstring for security). */
export interface DatabaseSummary {
  name: string;
  region: Region;
  plan: Plan;
  status: DatabaseStatus;
  created_at: string;
}

/** Detailed info returned for a single database. */
export interface DatabaseInfo {
  name: string;
  connstring: string;
  region: Region;
  plan: Plan;
  status: DatabaseStatus;
  created_at: string;
  updated_at: string;
}

/** Response from listing all databases. */
export interface ListDatabasesResponse {
  databases: DatabaseSummary[];
  count: number;
}

/** Response from getting database info. */
export type InfoDatabaseResponse = DatabaseInfo;

/** Response from destroying a database. */
export interface DestroyDatabaseResponse {
  destroyed: true;
  name: string;
  final_snapshot_id: string | null;
}

// ---------------------------------------------------------------------------
// Migration types
// ---------------------------------------------------------------------------

/** A single migration file record. */
export interface MigrationFile {
  /** Filename (e.g. "001_create_users.sql"). */
  filename: string;
  /** Full SQL content of the file. */
  sql: string;
}

/** Status of a single migration in the tracking table. */
export interface MigrationRecord {
  filename: string;
  applied_at: string;
  checksum: string;
}

/** Result of running migrations against a database. */
export interface MigrateResult {
  /** Migrations that were applied this run. */
  applied: string[];
  /** Migrations that were already applied (skipped). */
  skipped: string[];
  /** Migrations that are pending (not yet applied). */
  pending: string[];
  /** Error message if a migration failed, null on success. */
  error: string | null;
  /** The filename that failed, if any. */
  failed_file: string | null;
}

/** Request body for the migration API endpoint. */
export interface RunMigrationsRequest {
  /** Migration files to apply, in order. */
  files: MigrationFile[];
  /** If true, do not actually execute -- just report what would happen. */
  dry_run?: boolean;
}

/** Request to get migration status. */
export interface MigrationStatusRequest {
  /** Filenames to check status for. */
  filenames: string[];
}

/** Response from migration status endpoint. */
export interface MigrationStatusResponse {
  applied: MigrationRecord[];
  pending: string[];
}

/** Plan configuration details. */
export interface PlanConfig {
  /** RAM in MB. */
  memoryMb: number;
  /** CPU kind: shared or dedicated. */
  cpuKind: 'shared' | 'performance';
  /** Number of CPUs. */
  cpus: number;
}

/** Plan configuration map. */
export const PLAN_CONFIGS: Record<Plan, PlanConfig> = {
  starter: {
    memoryMb: 256,
    cpuKind: 'shared',
    cpus: 1,
  },
  pro: {
    memoryMb: 1024,
    cpuKind: 'performance',
    cpus: 1,
  },
};

/** Valid regions set for validation. */
export const VALID_REGIONS: ReadonlySet<string> = new Set<string>([
  'ord',
  'sea',
  'iad',
  'lax',
  'ams',
  'fra',
  'sin',
  'syd',
]);

/** CLI exit codes. */
export const ExitCode = {
  SUCCESS: 0,
  ERROR: 1,
  AUTH_ERROR: 2,
} as const;

/** Default region for database provisioning. */
export const DEFAULT_REGION: Region = 'ord';

/** Default plan for database provisioning. */
export const DEFAULT_PLAN: Plan = 'starter';

/** Default resource tier (alias for DEFAULT_PLAN — tier = VM size, not billing plan). */
export const DEFAULT_TIER: Plan = 'starter';

/** Version string — kept in sync across packages. */
export const VERSION = '0.1.0';

// ---------------------------------------------------------------------------
// Billing types — usage-based pricing model
// ---------------------------------------------------------------------------

/** Usage dimensions that are metered and billed. */
export type UsageDimension = 'compute_hours' | 'storage_gb' | 'snapshot_count';

/** Pricing for a single usage dimension. */
export interface DimensionPricing {
  /** Stripe product name for this dimension. */
  productName: string;
  /** Unit for display (e.g., "hour", "GB-mo", "snapshot-day"). */
  unit: string;
  /** Infrastructure cost per unit in cents. */
  costCentsPerUnit: number;
  /** Customer price per unit in cents (cost + margin). */
  priceCentsPerUnit: number;
  /** Stripe lookup key for this dimension's metered price. */
  stripeLookupKey: string;
}

/** Usage pricing map for all dimensions. */
export type UsagePricing = Record<UsageDimension, DimensionPricing>;

/**
 * Usage-based pricing: cost + margin per dimension.
 *
 * - compute_hours: $0.015/hr cost, $0.02/hr price (~33% margin)
 * - storage_gb: $0.10/GB-mo cost, $0.15/GB-mo price (50% margin)
 * - snapshot_count: $0.005/snapshot-day cost, $0.008/snapshot-day price (60% margin)
 */
export const USAGE_PRICING: UsagePricing = {
  compute_hours: {
    productName: 'Snoopgres Compute Hours',
    unit: 'hour',
    costCentsPerUnit: 1.5,
    priceCentsPerUnit: 2,
    stripeLookupKey: 'snoopgres_compute_hours',
  },
  storage_gb: {
    productName: 'Snoopgres Storage (GB-month)',
    unit: 'GB-mo',
    costCentsPerUnit: 10,
    priceCentsPerUnit: 15,
    stripeLookupKey: 'snoopgres_storage_gb',
  },
  snapshot_count: {
    productName: 'Snoopgres Snapshots (per day)',
    unit: 'snapshot-day',
    costCentsPerUnit: 0.5,
    priceCentsPerUnit: 0.8,
    stripeLookupKey: 'snoopgres_snapshot_count',
  },
};

/** All usage dimensions in iteration order. */
export const USAGE_DIMENSIONS: readonly UsageDimension[] = [
  'compute_hours',
  'storage_gb',
  'snapshot_count',
] as const;

/** Free tier limits per account per billing period. */
export interface FreeTierLimits {
  /** Free compute hours per month. */
  compute_hours: number;
  /** Free storage in GB per month. */
  storage_gb: number;
  /** Free snapshots per month. */
  snapshot_count: number;
}

/** Free tier: first 100 compute hours, 1 GB storage, 10 snapshots per month. */
export const FREE_TIER_LIMITS: FreeTierLimits = {
  compute_hours: 100,
  storage_gb: 1,
  snapshot_count: 10,
};

/** Resource tier description (starter/pro define VM size, not billing plan). */
export interface ResourceTierInfo {
  /** Human-readable tier name. */
  name: string;
  /** Description of what the tier provides. */
  description: string;
}

/** Resource tier descriptions. Plans are resource tiers, not billing plans. */
export const RESOURCE_TIERS: Record<Plan, ResourceTierInfo> = {
  starter: {
    name: 'Starter',
    description: 'Shared CPU, 256MB RAM, weekly snapshots, 7-day retention',
  },
  pro: {
    name: 'Pro',
    description: 'Dedicated CPU, 1GB RAM, daily snapshots, 30-day retention',
  },
};

/** Usage metrics tracked for billing. */
export interface UsageMetrics {
  /** Storage used in GB. */
  storage_gb: number;
  /** Compute hours consumed. */
  compute_hours: number;
  /** Number of snapshots stored. */
  snapshot_count: number;
}

/** Cost breakdown per usage dimension in cents. */
export interface UsageCostBreakdown {
  compute_cents: number;
  storage_cents: number;
  snapshot_cents: number;
  total_cents: number;
}

/** Free tier amounts applied to a database or account. */
export interface FreeTierApplied {
  compute_hours: number;
  storage_gb: number;
  snapshot_count: number;
}

/** Summary of a single database's billing info (usage-based). */
export interface DatabaseBillingSummary {
  name: string;
  plan: Plan;
  status: DatabaseStatus;
  usage: UsageMetrics;
  cost: UsageCostBreakdown;
  free_tier_applied: FreeTierApplied;
}

/** Response from the billing overview endpoint (usage-based). */
export interface BillingOverviewResponse {
  /** Stripe customer ID. */
  customer_id: string;
  /** Current billing period start. */
  period_start: string;
  /** Current billing period end. */
  period_end: string;
  /** Per-database billing summaries. */
  databases: DatabaseBillingSummary[];
  /** Account totals. */
  account_totals: {
    gross_cents: number;
    free_tier_credit_cents: number;
    net_cents: number;
  };
  /** Free tier remaining for the current period. */
  free_tier_remaining: FreeTierLimits;
  /** Next invoice date. */
  next_invoice_date: string;
}

/** Response from the billing portal endpoint. */
export interface BillingPortalResponse {
  /** URL to the Stripe billing portal. */
  url: string;
}

/** Request body for changing a database resource tier. */
export interface UpgradeTierRequest {
  /** Target resource tier. */
  tier: Plan;
}

/** Response from changing a database resource tier. */
export interface UpgradeTierResponse {
  name: string;
  previous_tier: Plan;
  new_tier: Plan;
}

// ---------------------------------------------------------------------------
// Legacy billing type aliases (for consumers migrating in later stories)
// ---------------------------------------------------------------------------

/**
 * @deprecated Use UpgradeTierRequest instead. Will be removed in a future story.
 */
export type UpgradePlanRequest = UpgradeTierRequest;

/**
 * @deprecated Use UpgradeTierResponse instead. Will be removed in a future story.
 */
export type UpgradePlanResponse = UpgradeTierResponse;
