/**
 * Database dumper — creates pg_dump snapshots via Fly.io machine exec.
 *
 * Executes pg_dump on the Fly.io machine running the customer's Postgres,
 * compresses the output with gzip, and returns the raw buffer.
 *
 * Also handles restoring from a snapshot by executing pg_restore / psql
 * on the machine.
 *
 * Requires FLY_API_TOKEN environment variable. The per-database Fly app
 * name is passed explicitly (no longer uses FLY_APP_NAME env).
 */

import { gzipSync, gunzipSync } from 'node:zlib';

/** Fly.io Machines API base URL. */
const FLY_API_BASE = 'https://api.machines.dev/v1';

/** Get the Fly.io API token from environment. */
function getFlyToken(): string {
  const token = process.env['FLY_API_TOKEN'];
  if (!token) {
    throw new Error(
      'FLY_API_TOKEN environment variable is required for snapshot operations',
    );
  }
  return token;
}

/**
 * Execute a command on a Fly.io machine via the exec endpoint.
 *
 * The Fly.io Machines API exposes an exec endpoint that runs commands
 * inside running machines and returns stdout/stderr.
 *
 * @param machineId   - The Fly.io machine ID.
 * @param flyAppName  - The per-database Fly app name containing the machine.
 * @param command     - The command to execute.
 * @returns stdout output as a string.
 */
async function execOnMachine(
  machineId: string,
  flyAppName: string,
  command: string[],
): Promise<string> {
  const token = getFlyToken();
  const url = `${FLY_API_BASE}/apps/${flyAppName}/machines/${machineId}/exec`;

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      cmd: command.join(' '),
    }),
  });

  if (!response.ok) {
    let errorMessage = `Fly.io exec failed (status ${String(response.status)})`;
    try {
      const errorBody = (await response.json()) as { error?: string };
      if (errorBody.error) {
        errorMessage = `Fly.io exec: ${errorBody.error}`;
      }
    } catch {
      // Ignore JSON parse errors on error responses.
    }
    throw new Error(errorMessage);
  }

  const result = (await response.json()) as {
    stdout?: string;
    stderr?: string;
    exit_code?: number;
  };

  if (result.exit_code !== undefined && result.exit_code !== 0) {
    throw new Error(
      `pg_dump failed (exit code ${String(result.exit_code)}): ${result.stderr ?? 'unknown error'}`,
    );
  }

  return result.stdout ?? '';
}

/** Options for creating a database dump. */
export interface DumpOptions {
  /** Fly.io machine ID running the Postgres instance. */
  machineId: string;
  /** Per-database Fly app name containing the machine. */
  flyAppName: string;
  /** Database name inside Postgres. */
  dbName: string;
  /** Postgres username. */
  username: string;
}

/**
 * Create a pg_dump of the database, compressed with gzip.
 *
 * Executes pg_dump on the Fly.io machine and returns the compressed output.
 *
 * @returns Gzipped pg_dump output as a Buffer.
 */
export async function createDump(options: DumpOptions): Promise<Buffer> {
  const { machineId, flyAppName, dbName, username } = options;

  // Run pg_dump in custom format (which is already compressed) or
  // plain SQL piped through gzip. We use plain SQL format for
  // maximum compatibility and pipe-friendliness.
  const stdout = await execOnMachine(machineId, flyAppName, [
    'pg_dump',
    '-U',
    username,
    '-d',
    dbName,
    '--no-owner',
    '--no-acl',
    '--clean',
    '--if-exists',
  ]);

  // Compress with gzip.
  const compressed = gzipSync(Buffer.from(stdout, 'utf-8'));
  return compressed;
}

/** Options for restoring a database from a dump. */
export interface RestoreOptions {
  /** Fly.io machine ID running the Postgres instance. */
  machineId: string;
  /** Per-database Fly app name containing the machine. */
  flyAppName: string;
  /** Database name inside Postgres. */
  dbName: string;
  /** Postgres username. */
  username: string;
  /** Gzipped SQL dump data. */
  data: Buffer;
}

/**
 * Restore a database from a gzipped pg_dump snapshot.
 *
 * Decompresses the snapshot and executes the SQL via psql on the Fly.io machine.
 * This is a destructive operation — it drops and recreates all objects.
 */
export async function restoreDump(options: RestoreOptions): Promise<void> {
  const { machineId, flyAppName, dbName, username, data } = options;

  // Decompress.
  const sql = gunzipSync(data).toString('utf-8');

  // Execute the SQL dump via psql on the machine.
  // The dump includes --clean --if-exists so it drops objects before recreating.
  const token = getFlyToken();
  const url = `${FLY_API_BASE}/apps/${flyAppName}/machines/${machineId}/exec`;

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      cmd: `psql -U ${username} -d ${dbName}`,
      stdin: sql,
    }),
  });

  if (!response.ok) {
    let errorMessage = `Fly.io exec failed during restore (status ${String(response.status)})`;
    try {
      const errorBody = (await response.json()) as { error?: string };
      if (errorBody.error) {
        errorMessage = `Fly.io exec: ${errorBody.error}`;
      }
    } catch {
      // Ignore JSON parse errors.
    }
    throw new Error(errorMessage);
  }

  const result = (await response.json()) as {
    exit_code?: number;
    stderr?: string;
  };

  if (result.exit_code !== undefined && result.exit_code !== 0) {
    throw new Error(
      `Restore failed (exit code ${String(result.exit_code)}): ${result.stderr ?? 'unknown error'}`,
    );
  }
}
