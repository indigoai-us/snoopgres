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
  CreateDatabaseResponse,
  ListDatabasesResponse,
  InfoDatabaseResponse,
  DestroyDatabaseResponse,
  MigrateResult,
  MigrationFile,
  CreateSnapshotResponse,
  ListSnapshotsResponse,
  RestoreSnapshotResponse,
} from '@snoopgres/shared';

export { SnoopgresClient, SnoopgresApiError } from './client.js';
export type { SnoopgresClientOptions } from './client.js';
