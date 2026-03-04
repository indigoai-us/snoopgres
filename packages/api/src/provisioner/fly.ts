/**
 * Fly.io Machines API provisioner.
 *
 * Provisions Postgres containers on Fly.io using the Machines REST API.
 * Each database gets its own Fly app (snoopgres-db-{name}) for a unique
 * hostname with reliable TCP routing on port 5432.
 *
 * Docs: https://fly.io/docs/machines/api/
 *
 * Requires FLY_API_TOKEN and FLY_ORG_SLUG environment variables.
 */

import { randomBytes } from 'node:crypto';
import type {
  ProvisionRequest,
  ProvisionResult,
  FlyMachineResponse,
} from './types.js';
import { createApp, deleteApp } from './fly-apps.js';

/** Fly.io Machines API base URL. */
const FLY_API_BASE = 'https://api.machines.dev/v1';

/** Postgres Docker image to use. */
const POSTGRES_IMAGE = 'postgres:16-alpine';

/** Default Postgres port. */
const PG_PORT = 5432;

/** Prefix for per-database Fly app names. */
const DB_APP_PREFIX = 'snoopgres-db-';

/** Get the Fly.io API token from environment. */
function getFlyToken(): string {
  const token = process.env['FLY_API_TOKEN'];
  if (!token) {
    throw new Error(
      'FLY_API_TOKEN environment variable is required for database provisioning',
    );
  }
  return token;
}

/** Get the Fly.io org slug from environment. */
function getFlyOrgSlug(): string {
  const org = process.env['FLY_ORG_SLUG'];
  if (!org) {
    throw new Error(
      'FLY_ORG_SLUG environment variable is required for database provisioning',
    );
  }
  return org;
}

/** Generate a secure random password (32 bytes, hex-encoded). */
export function generatePassword(): string {
  return randomBytes(32).toString('hex');
}

/**
 * Provision a new Postgres database on Fly.io Machines.
 *
 * Creates a dedicated Fly app (snoopgres-db-{name}) for the database,
 * then provisions a machine running postgres:16-alpine inside that app.
 * Each database gets a unique hostname (snoopgres-db-{name}.fly.dev)
 * with reliable TCP routing on port 5432.
 *
 * The machine services block uses handlers: ['tls'] for Fly's built-in
 * TLS termination, enabling SSL connections from external clients.
 */
export async function provisionDatabase(
  request: ProvisionRequest,
): Promise<ProvisionResult> {
  const token = getFlyToken();
  const orgSlug = getFlyOrgSlug();
  const { name, region, planConfig, password } = request;

  // Each database gets its own Fly app for namespace isolation.
  const flyAppName = `${DB_APP_PREFIX}${name}`;
  const machineName = `snoopgres-${name}`;
  const dbName = name.replace(/[^a-z0-9_]/g, '_');
  const username = 'snoopgres';

  // Step 1: Create a dedicated Fly app for this database.
  await createApp(flyAppName, orgSlug, region);

  // Step 2: Create the Postgres machine inside the per-database app.
  const machineConfig = {
    name: machineName,
    region,
    config: {
      image: POSTGRES_IMAGE,
      env: {
        POSTGRES_USER: username,
        POSTGRES_PASSWORD: password,
        POSTGRES_DB: dbName,
        PGDATA: '/var/lib/postgresql/data/pgdata',
      },
      guest: {
        cpu_kind: planConfig.cpuKind,
        cpus: planConfig.cpus,
        memory_mb: planConfig.memoryMb,
      },
      services: [
        {
          ports: [
            {
              port: PG_PORT,
              handlers: ['tls'],
            },
          ],
          protocol: 'tcp',
          internal_port: PG_PORT,
        },
      ],
      // Persistent volume placeholder — Fly.io auto-attaches if configured.
      mounts: [],
      restart: {
        policy: 'always',
      },
    },
  };

  const url = `${FLY_API_BASE}/apps/${flyAppName}/machines`;

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(machineConfig),
  });

  if (!response.ok) {
    // Clean up the app if machine creation fails.
    let errorMessage = `Fly.io API error (${String(response.status)})`;
    try {
      const errorBody = (await response.json()) as { error?: string };
      if (errorBody.error) {
        errorMessage = `Fly.io: ${errorBody.error}`;
      }
    } catch {
      // Ignore JSON parse errors on error responses.
    }

    // Best-effort cleanup: delete the app we just created.
    try {
      await deleteApp(flyAppName);
    } catch {
      // If cleanup fails, the orphan app can be removed manually.
    }

    throw new Error(errorMessage);
  }

  const machine = (await response.json()) as FlyMachineResponse;

  // Build the connection string using the per-database app hostname.
  // Include sslmode=require so clients use TLS via Fly's edge proxy.
  const host = `${flyAppName}.fly.dev`;
  const connstring = `postgres://${username}:${password}@${host}:${String(PG_PORT)}/${dbName}?sslmode=require`;

  return {
    machineId: machine.id,
    flyAppName,
    host,
    port: PG_PORT,
    dbName,
    username,
    connstring,
  };
}

/**
 * Destroy (delete) a Fly.io machine and optionally its parent app.
 *
 * Sends a DELETE request to the Machines API, which stops the machine
 * and removes it permanently including any attached volumes.
 * When flyAppName is provided, also deletes the per-database Fly app
 * after the machine is destroyed.
 *
 * @param machineId The Fly.io machine ID to destroy.
 * @param flyAppName The per-database Fly app name. Required for per-DB isolation.
 * @param force If true, force-stop the machine before deletion.
 */
export async function destroyMachine(
  machineId: string,
  flyAppName: string,
  force = true,
): Promise<void> {
  const token = getFlyToken();
  const url = `${FLY_API_BASE}/apps/${flyAppName}/machines/${machineId}${force ? '?force=true' : ''}`;

  const response = await fetch(url, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });

  if (!response.ok) {
    let errorMessage = `Fly.io machine deletion failed (status ${String(response.status)})`;
    try {
      const errorBody = (await response.json()) as { error?: string };
      if (errorBody.error) {
        errorMessage = `Fly.io: ${errorBody.error}`;
      }
    } catch {
      // Ignore JSON parse errors on error responses.
    }
    throw new Error(errorMessage);
  }

  // After the machine is destroyed, delete the per-database Fly app.
  await deleteApp(flyAppName);
}

/**
 * Resize a Fly.io machine by updating its guest configuration.
 *
 * Sends a PATCH request to update the machine's CPU/memory allocation.
 * The machine will be restarted by Fly.io to apply the new configuration.
 *
 * @param machineId The Fly.io machine ID to resize.
 * @param flyAppName The per-database Fly app name containing the machine.
 * @param guest The new guest configuration (cpu_kind, cpus, memory_mb).
 */
export async function resizeMachine(
  machineId: string,
  flyAppName: string,
  guest: { cpu_kind: string; cpus: number; memory_mb: number },
): Promise<void> {
  const token = getFlyToken();
  const url = `${FLY_API_BASE}/apps/${flyAppName}/machines/${machineId}`;

  // First, get the current machine config so we can merge the guest update.
  const getResponse = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });

  if (!getResponse.ok) {
    throw new Error(
      `Fly.io: failed to get machine config (status ${String(getResponse.status)})`,
    );
  }

  const machine = (await getResponse.json()) as FlyMachineResponse;

  // Update only the guest configuration, preserving everything else.
  const updatedConfig = {
    ...machine.config,
    guest,
  };

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ config: updatedConfig }),
  });

  if (!response.ok) {
    let errorMessage = `Fly.io machine resize failed (status ${String(response.status)})`;
    try {
      const errorBody = (await response.json()) as { error?: string };
      if (errorBody.error) {
        errorMessage = `Fly.io: ${errorBody.error}`;
      }
    } catch {
      // Ignore JSON parse errors on error responses.
    }
    throw new Error(errorMessage);
  }
}

/**
 * Wait for a Fly.io machine to reach "started" state.
 * Polls the machine status with exponential backoff.
 *
 * @param machineId The Fly.io machine ID to wait for.
 * @param flyAppName The per-database Fly app name containing the machine.
 * @param timeoutMs Maximum time to wait (default 60s).
 */
export async function waitForMachine(
  machineId: string,
  flyAppName: string,
  timeoutMs = 60_000,
): Promise<void> {
  const token = getFlyToken();
  const url = `${FLY_API_BASE}/apps/${flyAppName}/machines/${machineId}/wait?state=started&timeout=${String(timeoutMs / 1000)}`;

  const response = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });

  if (!response.ok) {
    let errorMessage = `Fly.io machine failed to start (status ${String(response.status)})`;
    try {
      const errorBody = (await response.json()) as { error?: string };
      if (errorBody.error) {
        errorMessage = `Fly.io: ${errorBody.error}`;
      }
    } catch {
      // Ignore JSON parse errors.
    }
    throw new Error(errorMessage);
  }
}
