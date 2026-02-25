/**
 * Skills module — executable skill definitions that map 1:1 to MCP tools.
 *
 * Each skill wraps the same API client calls used by CLI commands but
 * operates in pure structured I/O mode: JSON in, JSON out, no prompts,
 * no spinners, no human-friendly formatting.
 */

import {
  getAuthed,
  postAuthed,
  apiRequest,
  ApiError,
} from '../api-client.js';
import type {
  ApiResponse,
  CreateDatabaseResponse,
  ListDatabasesResponse,
  InfoDatabaseResponse,
  MigrateResult,
  RunMigrationsRequest,
  CreateSnapshotResponse,
  RestoreSnapshotResponse,
  DestroyDatabaseResponse,
} from '@snoopgres/shared';
import type { Region, Plan } from '@snoopgres/shared';

// ---------------------------------------------------------------------------
// Skill result type — every skill returns this shape
// ---------------------------------------------------------------------------

export interface SkillResult {
  ok: boolean;
  data?: unknown;
  error?: string;
}

// ---------------------------------------------------------------------------
// Input types for each skill
// ---------------------------------------------------------------------------

export interface CreateDatabaseInput {
  name: string;
  region?: string;
  /** Resource tier: 'starter' or 'pro'. Controls VM size, not billing model. */
  tier?: string;
}

/** list_databases takes no input parameters. */
export type ListDatabasesInput = Record<string, never>;

export interface GetInfoInput {
  name: string;
}

export interface RunMigrationInput {
  name: string;
  files: Array<{ filename: string; sql: string }>;
  dry_run?: boolean;
}

export interface CreateSnapshotInput {
  name: string;
}

export interface RestoreSnapshotInput {
  name: string;
  snapshot_id: string;
}

export interface DestroyDatabaseInput {
  name: string;
  confirm?: boolean;
}

export interface GetConnstringInput {
  name: string;
}

// ---------------------------------------------------------------------------
// Skill implementations
// ---------------------------------------------------------------------------

async function createDatabase(input: CreateDatabaseInput): Promise<SkillResult> {
  try {
    const response = await postAuthed<ApiResponse<CreateDatabaseResponse>>(
      '/databases',
      {
        name: input.name,
        region: (input.region ?? 'ord') as Region,
        plan: (input.tier ?? 'starter') as Plan,
      },
    );
    return { ok: true, data: response.data };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Unknown error' };
  }
}

async function listDatabases(_input: ListDatabasesInput): Promise<SkillResult> {
  try {
    const response = await getAuthed<ApiResponse<ListDatabasesResponse>>(
      '/databases',
    );
    return { ok: true, data: response.data };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Unknown error' };
  }
}

async function getInfo(input: GetInfoInput): Promise<SkillResult> {
  try {
    const response = await getAuthed<ApiResponse<InfoDatabaseResponse>>(
      `/databases/${encodeURIComponent(input.name)}`,
    );
    return { ok: true, data: response.data };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Unknown error' };
  }
}

async function runMigration(input: RunMigrationInput): Promise<SkillResult> {
  try {
    const body: RunMigrationsRequest = {
      files: input.files,
      dry_run: input.dry_run ?? false,
    };
    const response = await postAuthed<ApiResponse<MigrateResult>>(
      `/databases/${encodeURIComponent(input.name)}/migrations`,
      body,
    );
    return { ok: true, data: response.data };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Unknown error' };
  }
}

async function createSnapshot(input: CreateSnapshotInput): Promise<SkillResult> {
  try {
    const response = await postAuthed<ApiResponse<CreateSnapshotResponse>>(
      `/databases/${encodeURIComponent(input.name)}/snapshots`,
      {},
    );
    return { ok: true, data: response.data };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Unknown error' };
  }
}

async function restoreSnapshot(input: RestoreSnapshotInput): Promise<SkillResult> {
  try {
    const response = await postAuthed<ApiResponse<RestoreSnapshotResponse>>(
      `/databases/${encodeURIComponent(input.name)}/snapshots/${encodeURIComponent(input.snapshot_id)}/restore`,
      {},
    );
    return { ok: true, data: response.data };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Unknown error' };
  }
}

async function destroyDatabase(input: DestroyDatabaseInput): Promise<SkillResult> {
  try {
    const response = await apiRequest<ApiResponse<DestroyDatabaseResponse>>({
      method: 'DELETE',
      path: `/databases/${encodeURIComponent(input.name)}?confirm=true`,
      requiresAuth: true,
    });
    return { ok: true, data: response.data };
  } catch (err) {
    if (err instanceof ApiError) {
      return { ok: false, error: err.message };
    }
    return { ok: false, error: err instanceof Error ? err.message : 'Unknown error' };
  }
}

async function getConnstring(input: GetConnstringInput): Promise<SkillResult> {
  try {
    const response = await getAuthed<ApiResponse<InfoDatabaseResponse>>(
      `/databases/${encodeURIComponent(input.name)}`,
    );
    return {
      ok: true,
      data: {
        name: response.data.name,
        connstring: response.data.connstring,
      },
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Unknown error' };
  }
}

// ---------------------------------------------------------------------------
// Skill registry
// ---------------------------------------------------------------------------

export interface SkillDefinition {
  name: string;
  description: string;
  execute: (input: unknown) => Promise<SkillResult>;
}

export const SKILLS: SkillDefinition[] = [
  {
    name: 'create_database',
    description: 'Provision a new Postgres database. Choose a resource tier (starter/pro) for VM size. All databases are usage-billed (compute hours, storage, snapshots). Returns the connection string on success.',
    execute: (input) => createDatabase(input as CreateDatabaseInput),
  },
  {
    name: 'list_databases',
    description: 'List all databases for the authenticated user with their resource tier and status.',
    execute: (input) => listDatabases(input as ListDatabasesInput),
  },
  {
    name: 'get_info',
    description: 'Get detailed information about a database including its connection string and resource tier.',
    execute: (input) => getInfo(input as GetInfoInput),
  },
  {
    name: 'run_migration',
    description: 'Apply SQL migration files to a database. Tracks applied migrations to avoid re-runs.',
    execute: (input) => runMigration(input as RunMigrationInput),
  },
  {
    name: 'create_snapshot',
    description: 'Create a pg_dump snapshot of a database, compressed and stored in R2. Snapshots are billed per snapshot-day.',
    execute: (input) => createSnapshot(input as CreateSnapshotInput),
  },
  {
    name: 'restore_snapshot',
    description: 'Restore a database from a snapshot. This is a destructive operation.',
    execute: (input) => restoreSnapshot(input as RestoreSnapshotInput),
  },
  {
    name: 'destroy_database',
    description: 'Permanently destroy a database. Final usage is reported to billing and a safety snapshot is taken (retrievable for 24 hours).',
    execute: (input) => destroyDatabase(input as DestroyDatabaseInput),
  },
  {
    name: 'get_connstring',
    description: 'Get the bare connection string for a database.',
    execute: (input) => getConnstring(input as GetConnstringInput),
  },
];

/**
 * Look up a skill by name (case-insensitive).
 */
export function findSkill(name: string): SkillDefinition | undefined {
  return SKILLS.find((s) => s.name === name.toLowerCase());
}
