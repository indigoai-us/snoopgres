/**
 * Agent tool schemas — typed input/output definitions for all MCP tools and skills.
 *
 * Each tool maps 1:1 to a CLI command and an API endpoint.
 * Schemas use Zod for runtime validation and JSON Schema generation
 * (used by MCP protocol for tool definitions).
 */

import { z } from 'zod';

// ---------------------------------------------------------------------------
// Shared schema fragments
// ---------------------------------------------------------------------------

const regionSchema = z
  .enum(['ord', 'sea', 'iad', 'lax', 'ams', 'fra', 'sin', 'syd'])
  .describe('Fly.io region code');

const tierSchema = z
  .enum(['starter', 'pro'])
  .describe('Resource tier: starter (shared CPU, 256MB) or pro (dedicated CPU, 1GB). Controls VM size, not billing.');

const databaseNameSchema = z
  .string()
  .min(3)
  .max(63)
  .regex(
    /^[a-z][a-z0-9-]*[a-z0-9]$/,
    'Lowercase letters, numbers, hyphens. Starts with letter, ends with letter or number.',
  )
  .describe('Database name');

// ---------------------------------------------------------------------------
// create_database
// ---------------------------------------------------------------------------

export const createDatabaseInput = {
  name: databaseNameSchema,
  region: regionSchema.default('ord').describe('Region to provision in (default: ord)'),
  tier: tierSchema.default('starter').describe('Resource tier (default: starter). All databases are usage-billed regardless of tier.'),
};

export const createDatabaseOutputSchema = z.object({
  name: z.string(),
  connstring: z.string(),
  region: regionSchema,
  plan: tierSchema.describe('Resource tier of the database'),
  status: z.string(),
  fly_app_name: z.string().describe('Fly app name hosting this database (e.g. snoopgres-db-{name})'),
  created_at: z.string(),
});

// ---------------------------------------------------------------------------
// list_databases
// ---------------------------------------------------------------------------

/** list_databases takes no input arguments. */
export const listDatabasesInput = {};

export const listDatabasesOutputSchema = z.object({
  databases: z.array(
    z.object({
      name: z.string(),
      region: regionSchema,
      plan: tierSchema.describe('Resource tier of the database'),
      status: z.string(),
      fly_app_name: z.string().describe('Fly app name hosting this database'),
      created_at: z.string(),
    }),
  ),
  count: z.number(),
});

// ---------------------------------------------------------------------------
// get_info
// ---------------------------------------------------------------------------

export const getInfoInput = {
  name: databaseNameSchema,
};

export const getInfoOutputSchema = z.object({
  name: z.string(),
  connstring: z.string(),
  region: regionSchema,
  plan: tierSchema.describe('Resource tier of the database'),
  status: z.string(),
  fly_app_name: z.string().describe('Fly app name hosting this database (e.g. snoopgres-db-{name})'),
  hostname: z.string().describe('Hostname for external connections (e.g. snoopgres-db-{name}.fly.dev)'),
  created_at: z.string(),
  updated_at: z.string(),
});

// ---------------------------------------------------------------------------
// run_migration
// ---------------------------------------------------------------------------

export const runMigrationInput = {
  name: databaseNameSchema,
  files: z
    .array(
      z.object({
        filename: z.string().describe('Migration filename (e.g. "001_create_users.sql")'),
        sql: z.string().describe('SQL content of the migration file'),
      }),
    )
    .describe('Migration files to apply, in lexicographic order'),
  dry_run: z
    .boolean()
    .default(false)
    .describe('If true, report what would happen without executing'),
};

export const runMigrationOutputSchema = z.object({
  applied: z.array(z.string()),
  skipped: z.array(z.string()),
  pending: z.array(z.string()),
  error: z.string().nullable(),
  failed_file: z.string().nullable(),
});

// ---------------------------------------------------------------------------
// create_snapshot
// ---------------------------------------------------------------------------

export const createSnapshotInput = {
  name: databaseNameSchema,
};

export const createSnapshotOutputSchema = z.object({
  id: z.string(),
  database_name: z.string(),
  size_bytes: z.number(),
  compressed: z.boolean(),
  created_at: z.string(),
  expires_at: z.string(),
});

// ---------------------------------------------------------------------------
// restore_snapshot
// ---------------------------------------------------------------------------

export const restoreSnapshotInput = {
  name: databaseNameSchema,
  snapshot_id: z.string().describe('Snapshot ID to restore from'),
};

export const restoreSnapshotOutputSchema = z.object({
  restored: z.literal(true),
  snapshot_id: z.string(),
  database_name: z.string(),
  restored_at: z.string(),
});

// ---------------------------------------------------------------------------
// destroy_database
// ---------------------------------------------------------------------------

export const destroyDatabaseInput = {
  name: databaseNameSchema,
  confirm: z
    .boolean()
    .default(true)
    .describe('Must be true to confirm destruction (always true in agent mode)'),
};

export const destroyDatabaseOutputSchema = z.object({
  destroyed: z.literal(true),
  name: z.string(),
  final_snapshot_id: z.string().nullable(),
});

// ---------------------------------------------------------------------------
// get_connstring
// ---------------------------------------------------------------------------

export const getConnstringInput = {
  name: databaseNameSchema,
};

export const getConnstringOutputSchema = z.object({
  name: z.string(),
  connstring: z.string(),
});

// ---------------------------------------------------------------------------
// Tool metadata (descriptions for MCP tool listing)
// ---------------------------------------------------------------------------

export interface ToolMeta {
  name: string;
  description: string;
}

export const TOOL_METADATA: ToolMeta[] = [
  {
    name: 'create_database',
    description:
      'Provision a new Postgres database in its own Fly app. Choose a resource tier (starter/pro) for VM size. All databases are usage-billed (compute hours, storage, snapshots). Returns the TLS-enabled connection string (sslmode=require) and fly_app_name on success.',
  },
  {
    name: 'list_databases',
    description: 'List all databases for the authenticated user with their resource tier and status.',
  },
  {
    name: 'get_info',
    description: 'Get detailed information about a database including its TLS-enabled connection string, fly_app_name, hostname, and resource tier.',
  },
  {
    name: 'run_migration',
    description:
      'Apply SQL migration files to a database. Tracks applied migrations to avoid re-runs.',
  },
  {
    name: 'create_snapshot',
    description: 'Create a pg_dump snapshot of a database, compressed and stored in R2. Snapshots are billed per snapshot-day.',
  },
  {
    name: 'restore_snapshot',
    description:
      'Restore a database from a snapshot. This is a destructive operation that replaces all data.',
  },
  {
    name: 'destroy_database',
    description:
      'Permanently destroy a database. Final usage is reported to billing and a safety snapshot is taken (retrievable for 24 hours).',
  },
  {
    name: 'get_connstring',
    description: 'Get the TLS-enabled connection string (postgres://...?sslmode=require) for a database.',
  },
];
