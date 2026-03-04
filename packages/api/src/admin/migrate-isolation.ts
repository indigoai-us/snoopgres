/**
 * Migration tool — moves existing databases from the shared snoopgres-db-engine
 * Fly app into individual per-database Fly apps.
 *
 * Strategy:
 * 1. Query SQLite for databases still on the old shared app.
 * 2. For each database:
 *    a. Create a new per-database Fly app (snoopgres-db-{name}).
 *    b. Provision a new Postgres machine inside the new app.
 *    c. pg_dump the data from the old machine and pg_restore into the new one.
 *    d. Update the SQLite record with the new fly_app_name, machine ID, and connstring.
 *    e. Stop (not delete) the old machine on snoopgres-db-engine for verification.
 * 3. Support --dry-run to preview without making changes.
 *
 * Rollback: If migration fails mid-way for a database, the old machine is still
 * running on snoopgres-db-engine. Delete the newly created per-database Fly app
 * and revert the SQLite record to restore the previous state.
 */

import { getDb } from '../db/sqlite.js';
import { createApp, deleteApp } from '../provisioner/fly-apps.js';
import { waitForMachine } from '../provisioner/fly.js';
import { createDump, restoreDump } from '../snapshots/dumper.js';
import { PLAN_CONFIGS } from '@snoopgres/shared';
import type { Plan } from '@snoopgres/shared';
import type { FlyMachineResponse } from '../provisioner/types.js';

/** Fly.io Machines API base URL. */
const FLY_API_BASE = 'https://api.machines.dev/v1';

/** The old shared app name that databases are being migrated from. */
const OLD_SHARED_APP = 'snoopgres-db-engine';

/** Prefix for per-database Fly app names. */
const DB_APP_PREFIX = 'snoopgres-db-';

/** Row shape for databases needing migration. */
export interface MigrationCandidate {
  id: number;
  user_id: number;
  name: string;
  region: string;
  plan: string;
  status: string;
  connstring: string | null;
  fly_machine_id: string | null;
  fly_app_name: string | null;
}

/** Result of migrating a single database. */
export interface MigrationResult {
  name: string;
  status: 'migrated' | 'skipped' | 'failed';
  oldApp: string;
  newApp: string | null;
  oldMachineId: string | null;
  newMachineId: string | null;
  error?: string;
}

/** Summary of the full migration run. */
export interface MigrationSummary {
  total: number;
  migrated: number;
  skipped: number;
  failed: number;
  results: MigrationResult[];
}

/** Options for the migration. */
export interface MigrateIsolationOptions {
  /** If true, preview what would happen without making changes. */
  dryRun: boolean;
  /** Progress callback for UI output. */
  onProgress?: (message: string) => void;
}

/** Get the Fly.io API token from environment. */
function getFlyToken(): string {
  const token = process.env['FLY_API_TOKEN'];
  if (!token) {
    throw new Error(
      'FLY_API_TOKEN environment variable is required for migration',
    );
  }
  return token;
}

/** Get the Fly.io org slug from environment. */
function getFlyOrgSlug(): string {
  const org = process.env['FLY_ORG_SLUG'];
  if (!org) {
    throw new Error(
      'FLY_ORG_SLUG environment variable is required for migration',
    );
  }
  return org;
}

/**
 * Find all databases that are still on the old shared app and need migration.
 *
 * A database needs migration if:
 * - fly_app_name is NULL (pre-isolation provisioning)
 * - fly_app_name is 'snoopgres-db-engine' (the old shared app)
 * - status is 'running' (skip errored/provisioning databases)
 */
export function findMigrationCandidates(): MigrationCandidate[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT id, user_id, name, region, plan, status, connstring, fly_machine_id, fly_app_name
       FROM databases
       WHERE status = 'running'
         AND (fly_app_name IS NULL OR fly_app_name = ?)
       ORDER BY created_at ASC`,
    )
    .all(OLD_SHARED_APP) as MigrationCandidate[];

  return rows;
}

/**
 * Stop a machine on Fly.io without deleting it.
 *
 * This sends a stop signal to the machine. The machine remains on the app
 * and can be restarted later for verification or rollback.
 */
async function stopMachine(
  machineId: string,
  appName: string,
): Promise<void> {
  const token = getFlyToken();
  const url = `${FLY_API_BASE}/apps/${appName}/machines/${machineId}/stop`;

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });

  if (!response.ok) {
    let errorMessage = `Failed to stop machine ${machineId} (status ${String(response.status)})`;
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

/** Postgres Docker image to use (matches provisioner). */
const POSTGRES_IMAGE = 'postgres:16-alpine';

/** Default Postgres port. */
const PG_PORT = 5432;

/**
 * Create a Postgres machine directly in a Fly app (bypasses provisionDatabase
 * which would also try to create the app and conflict with a 409).
 */
async function createMachineInApp(
  appName: string,
  machineName: string,
  region: string,
  plan: Plan,
  dbName: string,
  username: string,
  password: string,
): Promise<FlyMachineResponse> {
  const token = getFlyToken();
  const planConfig = PLAN_CONFIGS[plan];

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
      mounts: [],
      restart: {
        policy: 'always',
      },
    },
  };

  const url = `${FLY_API_BASE}/apps/${appName}/machines`;

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(machineConfig),
  });

  if (!response.ok) {
    let errorMessage = `Fly.io machine creation failed (${String(response.status)})`;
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

  return (await response.json()) as FlyMachineResponse;
}

/**
 * Migrate a single database from the shared app to its own per-database Fly app.
 *
 * Steps:
 * 1. pg_dump from the old machine.
 * 2. Create a new per-database Fly app.
 * 3. Create a new Postgres machine directly in the new app.
 * 4. Wait for the new machine to start.
 * 5. Restore the dump into the new machine.
 * 6. Update the SQLite record and stop the old machine.
 */
async function migrateDatabase(
  candidate: MigrationCandidate,
  onProgress?: (message: string) => void,
): Promise<MigrationResult> {
  const log = onProgress ?? (() => {});
  const oldAppName = candidate.fly_app_name ?? OLD_SHARED_APP;
  const newAppName = `${DB_APP_PREFIX}${candidate.name}`;
  const dbName = candidate.name.replace(/[^a-z0-9_]/g, '_');
  const username = 'snoopgres';

  // Extract password from existing connstring.
  let password = '';
  if (candidate.connstring) {
    try {
      const connUrl = new URL(candidate.connstring);
      password = decodeURIComponent(connUrl.password);
    } catch {
      return {
        name: candidate.name,
        status: 'failed',
        oldApp: oldAppName,
        newApp: null,
        oldMachineId: candidate.fly_machine_id,
        newMachineId: null,
        error: 'Could not parse password from existing connection string',
      };
    }
  }

  if (!candidate.fly_machine_id) {
    return {
      name: candidate.name,
      status: 'skipped',
      oldApp: oldAppName,
      newApp: null,
      oldMachineId: null,
      newMachineId: null,
      error: 'No machine ID -- database was never fully provisioned',
    };
  }

  let newMachineId: string | null = null;
  let appCreated = false;

  try {
    // Step 1: pg_dump from the old machine.
    log(`  [1/6] Dumping data from ${oldAppName}/${candidate.fly_machine_id}...`);
    const dumpData = await createDump({
      machineId: candidate.fly_machine_id,
      flyAppName: oldAppName,
      dbName,
      username,
    });
    log(`  [1/6] Dump complete (${String(Math.round(dumpData.length / 1024))} KB compressed)`);

    // Step 2: Create the new per-database Fly app.
    log(`  [2/6] Creating Fly app ${newAppName}...`);
    const orgSlug = getFlyOrgSlug();
    await createApp(newAppName, orgSlug, candidate.region);
    appCreated = true;
    log(`  [2/6] App created`);

    // Step 3: Create a new Postgres machine directly in the new app.
    // We create the machine directly (not via provisionDatabase) because
    // provisionDatabase would also try to createApp and get a 409 conflict.
    log(`  [3/6] Creating new Postgres machine in ${newAppName}...`);
    const machineName = `snoopgres-${candidate.name}`;
    const machine = await createMachineInApp(
      newAppName,
      machineName,
      candidate.region,
      candidate.plan as Plan,
      dbName,
      username,
      password,
    );
    newMachineId = machine.id;
    log(`  [3/6] Machine created (${machine.id})`);

    // Step 4: Wait for the new machine to start.
    log(`  [4/6] Waiting for machine to start...`);
    await waitForMachine(machine.id, newAppName);
    log(`  [4/6] Machine is running`);

    // Step 5: Restore the dump into the new machine.
    log(`  [5/6] Restoring data to new machine...`);
    await restoreDump({
      machineId: machine.id,
      flyAppName: newAppName,
      dbName,
      username,
      data: dumpData,
    });
    log(`  [5/6] Data restored`);

    // Step 6: Update the SQLite record and stop old machine.
    log(`  [6/6] Updating database record and stopping old machine...`);
    const now = new Date().toISOString();
    const newConnstring = `postgres://${username}:${encodeURIComponent(password)}@${newAppName}.fly.dev:${String(PG_PORT)}/${dbName}?sslmode=require`;

    const db = getDb();
    db.prepare(
      `UPDATE databases
       SET fly_app_name = ?,
           fly_machine_id = ?,
           connstring = ?,
           updated_at = ?
       WHERE id = ?`,
    ).run(newAppName, machine.id, newConnstring, now, candidate.id);

    // Stop the old machine (do not delete -- keep for verification).
    try {
      await stopMachine(candidate.fly_machine_id, oldAppName);
      log(`  [6/6] Old machine stopped (kept for verification)`);
    } catch {
      log(`  [6/6] Warning: could not stop old machine (may already be stopped)`);
    }

    return {
      name: candidate.name,
      status: 'migrated',
      oldApp: oldAppName,
      newApp: newAppName,
      oldMachineId: candidate.fly_machine_id,
      newMachineId: machine.id,
    };
  } catch (err) {
    const errorMessage =
      err instanceof Error ? err.message : 'Unknown error';

    // Best-effort cleanup: delete the new app if we created it but migration failed.
    if (appCreated && newMachineId === null) {
      try {
        await deleteApp(newAppName);
      } catch {
        // Cleanup failure is not critical.
      }
    }

    return {
      name: candidate.name,
      status: 'failed',
      oldApp: oldAppName,
      newApp: appCreated ? newAppName : null,
      oldMachineId: candidate.fly_machine_id,
      newMachineId,
      error: errorMessage,
    };
  }
}

/**
 * Run the isolation migration for all eligible databases.
 *
 * In dry-run mode, lists candidates without making changes.
 * In live mode, migrates each database sequentially with progress output.
 */
export async function runMigrateIsolation(
  options: MigrateIsolationOptions,
): Promise<MigrationSummary> {
  const { dryRun, onProgress } = options;
  const log = onProgress ?? (() => {});

  const candidates = findMigrationCandidates();

  if (candidates.length === 0) {
    log('No databases found on the shared app. Nothing to migrate.');
    return {
      total: 0,
      migrated: 0,
      skipped: 0,
      failed: 0,
      results: [],
    };
  }

  log(
    `Found ${String(candidates.length)} database(s) on the shared app (${OLD_SHARED_APP}):`,
  );
  log('');

  for (const c of candidates) {
    log(
      `  - ${c.name} (region: ${c.region}, plan: ${c.plan}, machine: ${c.fly_machine_id ?? 'none'})`,
    );
  }
  log('');

  if (dryRun) {
    log('Dry-run mode — no changes will be made.');
    log('');
    log('Each database would be migrated to its own Fly app:');
    log('');
    for (const c of candidates) {
      const newApp = `${DB_APP_PREFIX}${c.name}`;
      log(`  ${c.name}:`);
      log(`    Old: ${c.fly_app_name ?? OLD_SHARED_APP} / machine ${c.fly_machine_id ?? '(none)'}`);
      log(`    New: ${newApp} / new machine`);
      log(`    Connstring: postgres://snoopgres:***@${newApp}.fly.dev:5432/${c.name.replace(/[^a-z0-9_]/g, '_')}?sslmode=require`);
      log('');
    }

    log('Rollback: Old machines will be stopped (not deleted) on the shared app.');
    log('To restart an old machine: fly machines start <machine-id> -a snoopgres-db-engine');
    log('To delete a migrated per-database app: fly apps destroy snoopgres-db-<name>');

    return {
      total: candidates.length,
      migrated: 0,
      skipped: candidates.length,
      failed: 0,
      results: candidates.map((c) => ({
        name: c.name,
        status: 'skipped' as const,
        oldApp: c.fly_app_name ?? OLD_SHARED_APP,
        newApp: `${DB_APP_PREFIX}${c.name}`,
        oldMachineId: c.fly_machine_id,
        newMachineId: null,
      })),
    };
  }

  // Live migration.
  log('Starting migration...');
  log('');

  const results: MigrationResult[] = [];
  let migrated = 0;
  let skipped = 0;
  let failed = 0;

  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    log(`[${String(i + 1)}/${String(candidates.length)}] Migrating "${c.name}"...`);

    const result = await migrateDatabase(c, onProgress);
    results.push(result);

    switch (result.status) {
      case 'migrated':
        migrated++;
        log(`[${String(i + 1)}/${String(candidates.length)}] "${c.name}" migrated successfully`);
        break;
      case 'skipped':
        skipped++;
        log(`[${String(i + 1)}/${String(candidates.length)}] "${c.name}" skipped: ${result.error ?? 'unknown reason'}`);
        break;
      case 'failed':
        failed++;
        log(`[${String(i + 1)}/${String(candidates.length)}] "${c.name}" FAILED: ${result.error ?? 'unknown error'}`);
        break;
    }
    log('');
  }

  log('--- Migration Summary ---');
  log(`Total:    ${String(candidates.length)}`);
  log(`Migrated: ${String(migrated)}`);
  log(`Skipped:  ${String(skipped)}`);
  log(`Failed:   ${String(failed)}`);
  log('');

  if (migrated > 0) {
    log('Rollback instructions:');
    log('  Old machines are stopped (not deleted) on snoopgres-db-engine.');
    log('  To roll back a database:');
    log('    1. Restart the old machine: fly machines start <old-machine-id> -a snoopgres-db-engine');
    log('    2. Revert the SQLite record: UPDATE databases SET fly_app_name = NULL, fly_machine_id = \'<old-machine-id>\' WHERE name = \'<db-name>\'');
    log('    3. Delete the new per-database app: fly apps destroy snoopgres-db-<name>');
    log('');
  }

  return {
    total: candidates.length,
    migrated,
    skipped,
    failed,
    results,
  };
}
