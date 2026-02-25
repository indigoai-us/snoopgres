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

const planSchema = z
  .enum(['starter', 'pro'])
  .describe('Database plan: starter (256MB, shared CPU) or pro (1GB, dedicated)');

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
  plan: planSchema.default('starter').describe('Plan (default: starter)'),
};

export const createDatabaseOutputSchema = z.object({
  name: z.string(),
  connstring: z.string(),
  region: regionSchema,
  plan: planSchema,
  status: z.string(),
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
      plan: planSchema,
      status: z.string(),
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
  plan: planSchema,
  status: z.string(),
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
      'Provision a new Postgres database. Returns the connection string on success.',
  },
  {
    name: 'list_databases',
    description: 'List all databases for the authenticated user.',
  },
  {
    name: 'get_info',
    description: 'Get detailed information about a database including its connection string.',
  },
  {
    name: 'run_migration',
    description:
      'Apply SQL migration files to a database. Tracks applied migrations to avoid re-runs.',
  },
  {
    name: 'create_snapshot',
    description: 'Create a pg_dump snapshot of a database, compressed and stored in R2.',
  },
  {
    name: 'restore_snapshot',
    description:
      'Restore a database from a snapshot. This is a destructive operation that replaces all data.',
  },
  {
    name: 'destroy_database',
    description:
      'Permanently destroy a database. A final safety snapshot is taken and is retrievable for 24 hours.',
  },
  {
    name: 'get_connstring',
    description: 'Get the bare connection string (postgres://...) for a database.',
  },
];
