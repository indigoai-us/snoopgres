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

/** Version string — kept in sync across packages. */
export const VERSION = '0.1.0';

// ---------------------------------------------------------------------------
// Billing types
// ---------------------------------------------------------------------------

/** Pricing for each plan (monthly, per database, in cents). */
export interface PlanPricing {
  /** Human-readable plan name. */
  name: string;
  /** Monthly price per database in cents. */
  priceCents: number;
  /** Approximate infrastructure cost in cents (for internal reference). */
  costCents: number;
  /** Description of what the plan includes. */
  description: string;
}

/** Pricing map for all plans. */
export const PLAN_PRICING: Record<Plan, PlanPricing> = {
  starter: {
    name: 'Starter',
    priceCents: 300,
    costCents: 150,
    description: '256MB RAM, shared CPU, weekly snapshots, 7-day retention',
  },
  pro: {
    name: 'Pro',
    priceCents: 1200,
    costCents: 700,
    description: '1GB RAM, dedicated CPU, daily snapshots, 30-day retention',
  },
};

/** Number of free starter databases allowed without a credit card. */
export const FREE_TIER_STARTER_DBS = 1;

/** Usage metrics tracked for billing. */
export interface UsageMetrics {
  /** Storage used in GB. */
  storage_gb: number;
  /** Compute hours consumed. */
  compute_hours: number;
  /** Number of snapshots stored. */
  snapshot_count: number;
}

/** Summary of a single database's billing info. */
export interface DatabaseBillingSummary {
  name: string;
  plan: Plan;
  status: DatabaseStatus;
  price_cents: number;
  usage: UsageMetrics;
}

/** Response from the billing overview endpoint. */
export interface BillingOverviewResponse {
  /** Stripe customer ID. */
  customer_id: string;
  /** Current billing period start. */
  period_start: string;
  /** Current billing period end. */
  period_end: string;
  /** Per-database billing summaries. */
  databases: DatabaseBillingSummary[];
  /** Total amount due in cents. */
  total_cents: number;
  /** Whether the user is on the free tier. */
  free_tier: boolean;
  /** Next invoice date. */
  next_invoice_date: string;
}

/** Response from the billing portal endpoint. */
export interface BillingPortalResponse {
  /** URL to the Stripe billing portal. */
  url: string;
}

/** Request body for upgrading a database plan. */
export interface UpgradePlanRequest {
  /** Target plan to upgrade to. */
  plan: Plan;
}

/** Response from upgrading a database plan. */
export interface UpgradePlanResponse {
  name: string;
  previous_plan: Plan;
  new_plan: Plan;
  new_price_cents: number;
}
