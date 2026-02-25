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
  createdAt: string;
}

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
