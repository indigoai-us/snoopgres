/**
 * Types for the database provisioner layer.
 *
 * Abstracts the Fly.io Machines API into a clean interface
 * that the API routes consume. This lets us swap providers later.
 */

import type { Plan, Region, PlanConfig } from '@snoopgres/shared';

/** Input for provisioning a new database machine. */
export interface ProvisionRequest {
  /** User-chosen database name (used as part of machine name). */
  name: string;
  /** Fly.io region code. */
  region: Region;
  /** Plan determines resource allocation. */
  plan: Plan;
  /** Plan configuration (memory, CPU). */
  planConfig: PlanConfig;
  /** Password for the Postgres user. */
  password: string;
}

/** Result of a successful provisioning. */
export interface ProvisionResult {
  /** Fly.io machine ID. */
  machineId: string;
  /** Name of the per-database Fly app (e.g., snoopgres-db-mydb). */
  flyAppName: string;
  /** Public hostname for the machine (e.g., snoopgres-db-mydb.fly.dev). */
  host: string;
  /** Port Postgres is listening on. */
  port: number;
  /** Database name created inside Postgres. */
  dbName: string;
  /** Postgres username. */
  username: string;
  /** Full connection string. */
  connstring: string;
}

/** Fly.io Machine API response shape (subset of fields we use). */
export interface FlyMachineResponse {
  id: string;
  name: string;
  state: string;
  region: string;
  instance_id: string;
  private_ip: string;
  config: {
    image: string;
    env: Record<string, string>;
    guest: {
      cpu_kind: string;
      cpus: number;
      memory_mb: number;
    };
    services: Array<{
      ports: Array<{ port: number; handlers: string[] }>;
      protocol: string;
      internal_port: number;
    }>;
  };
  created_at: string;
}

/** Fly.io API error response. */
export interface FlyApiError {
  error: string;
  status?: number;
}
