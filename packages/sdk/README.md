# @snoopgres/sdk

TypeScript SDK for the [snoopgres](https://snoopgres.dev) managed Postgres platform.

Zero dependencies beyond native `fetch`. Works with Node 18+ and Bun.

## Install

```bash
npm install @snoopgres/sdk
# or
pnpm add @snoopgres/sdk
# or
bun add @snoopgres/sdk
```

## Quick Start

```typescript
import { SnoopgresClient } from '@snoopgres/sdk';

// Reads SNOOPGRES_API_KEY from environment automatically
const client = new SnoopgresClient();

// Create a database (usage-billed, choose a resource tier for VM size)
// Each database gets its own Fly app with a unique hostname and TLS
const db = await client.create('my-app-db', { region: 'ord', tier: 'starter' });
console.log(db.connstring);
// postgres://snoopgres:pass@snoopgres-db-my-app-db.fly.dev:5432/postgres?sslmode=require
console.log(db.fly_app_name);
// snoopgres-db-my-app-db

// List all databases
const { databases, count } = await client.list();
console.log(`You have ${count} databases`);

// Get connection info (parsed)
const conn = await client.connect('my-app-db');
console.log(conn.host); // snoopgres-db-my-app-db.fly.dev
console.log(conn.port); // 5432
```

## Authentication

The SDK reads your API key in this order:

1. `apiKey` option passed to the constructor
2. `SNOOPGRES_API_KEY` environment variable

```typescript
// Explicit API key
const client = new SnoopgresClient({ apiKey: 'sk_live_...' });

// Or set the env var and omit it:
// export SNOOPGRES_API_KEY=sk_live_...
const client = new SnoopgresClient();
```

You can also override the API base URL (useful for local development):

```typescript
const client = new SnoopgresClient({
  apiKey: 'sk_test_...',
  baseUrl: 'http://localhost:3001',
});
```

## API Reference

### `new SnoopgresClient(options?)`

Create a new client instance.

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `apiKey` | `string` | `process.env.SNOOPGRES_API_KEY` | API key for authentication |
| `baseUrl` | `string` | `https://snoopgres-api.fly.dev` | API base URL |

### `client.create(name, options?)`

Create a new Postgres database.

```typescript
const db = await client.create('analytics-db', {
  region: 'ams', // Amsterdam
  tier: 'pro',   // Dedicated CPU, 1GB RAM
});
// => { name, connstring, region, plan, status, fly_app_name, created_at }
```

**Regions:** `ord` (Chicago), `sea` (Seattle), `iad` (Virginia), `lax` (Los Angeles), `ams` (Amsterdam), `fra` (Frankfurt), `sin` (Singapore), `syd` (Sydney)

**Resource Tiers:** `starter` (shared CPU, 256MB RAM) | `pro` (dedicated CPU, 1GB RAM)

All databases are usage-billed regardless of tier. Tier controls VM size and resources. Free tier includes 100 compute hours, 1 GB storage, and 10 snapshots per month.

### `client.list()`

List all databases for the authenticated user.

```typescript
const { databases, count } = await client.list();
for (const db of databases) {
  console.log(`${db.name} (${db.region}) -- ${db.status}`);
}
```

### `client.info(name)`

Get detailed info for a specific database.

```typescript
const db = await client.info('my-app-db');
console.log(db.connstring);
console.log(db.status); // 'running' | 'provisioning' | 'stopped' | 'error'
```

### `client.connect(name)`

Get parsed connection info, useful for passing to database drivers.

```typescript
const conn = await client.connect('my-app-db');
// => { connstring, host, port, user, password, database }
// host: 'snoopgres-db-my-app-db.fly.dev'

// Use with pg (TLS is required):
import pg from 'pg';
const pool = new pg.Pool({
  host: conn.host,
  port: conn.port,
  user: conn.user,
  password: conn.password,
  database: conn.database,
  ssl: { rejectUnauthorized: false },
});
```

### `client.connstring(name)`

Shorthand to get just the TLS-enabled connection string.

```typescript
const connstring = await client.connstring('my-app-db');
// => 'postgres://snoopgres:pass@snoopgres-db-my-app-db.fly.dev:5432/postgres?sslmode=require'
```

### `client.migrate(name, files, options?)`

Run SQL migrations against a database.

```typescript
import { readFileSync } from 'fs';

const result = await client.migrate('my-app-db', [
  { filename: '001_create_users.sql', sql: readFileSync('./migrations/001_create_users.sql', 'utf8') },
  { filename: '002_add_emails.sql', sql: readFileSync('./migrations/002_add_emails.sql', 'utf8') },
]);

console.log(`Applied: ${result.applied.join(', ')}`);
console.log(`Skipped: ${result.skipped.join(', ')}`);

// Dry run -- see what would happen without executing
const preview = await client.migrate('my-app-db', files, { dryRun: true });
console.log(`Would apply: ${preview.pending.join(', ')}`);
```

### `client.snapshot(name)`

Create a point-in-time snapshot (backup). Snapshots are billed per snapshot-day.

```typescript
const snap = await client.snapshot('my-app-db');
console.log(`Snapshot ${snap.id} created (${snap.size_bytes} bytes)`);
```

### `client.snapshots(name)`

List all snapshots for a database.

```typescript
const { snapshots, count } = await client.snapshots('my-app-db');
for (const snap of snapshots) {
  console.log(`${snap.id} -- ${snap.created_at}`);
}
```

### `client.restore(name, snapshotId)`

Restore a database from a snapshot.

```typescript
const result = await client.restore('my-app-db', 'snap_abc123');
console.log(`Restored at ${result.restored_at}`);
```

### `client.destroy(name)`

Permanently destroy a database. Final usage is reported to billing and a safety snapshot is taken automatically (retrievable for 24 hours).

```typescript
const result = await client.destroy('old-test-db');
console.log(`Destroyed. Final snapshot: ${result.final_snapshot_id}`);
```

### `client.billing()`

Get the billing overview for your account: per-database usage breakdown, estimated costs, free tier credits, and account totals.

```typescript
const billing = await client.billing();

// Account totals
console.log(`Gross: $${(billing.account_totals.gross_cents / 100).toFixed(2)}`);
console.log(`Free tier credit: -$${(billing.account_totals.free_tier_credit_cents / 100).toFixed(2)}`);
console.log(`Net: $${(billing.account_totals.net_cents / 100).toFixed(2)}`);

// Free tier remaining
const ft = billing.free_tier_remaining;
console.log(`Free tier: ${ft.compute_hours}/100 hrs, ${ft.storage_gb}/1 GB, ${ft.snapshot_count}/10 snapshots`);

// Per-database usage
for (const db of billing.databases) {
  console.log(`${db.name}: ${db.usage.compute_hours} hrs, ${db.usage.storage_gb} GB, ${db.usage.snapshot_count} snaps`);
  console.log(`  Cost: $${(db.cost.total_cents / 100).toFixed(2)}`);
}
```

### `client.upgradeTier(name, tier)`

Change a database's resource tier (starter or pro). Tier controls VM size, not billing model. All databases remain usage-billed.

```typescript
const result = await client.upgradeTier('my-app-db', 'pro');
console.log(`${result.name}: ${result.previous_tier} -> ${result.new_tier}`);
```

### `client.billingPortal()`

Get a URL to the Stripe billing portal for managing payment methods and invoices.

```typescript
const { url } = await client.billingPortal();
console.log(`Open: ${url}`);
```

## Billing Model

Snoopgres uses **usage-based billing**. You pay only for what you consume:

| Dimension | Unit | Price | Free Tier |
|-----------|------|-------|-----------|
| Compute | per hour | $0.02/hr | 100 hrs/mo |
| Storage | per GB-month | $0.15/GB-mo | 1 GB/mo |
| Snapshots | per snapshot-day | $0.008/day | 10 snaps/mo |

Resource tiers (`starter`/`pro`) control VM size (CPU, RAM), not pricing. Pro tier databases use dedicated CPUs and have higher compute costs due to more powerful hardware.

The free tier covers light usage with no credit card required.

## Error Handling

All methods throw `SnoopgresApiError` on failure:

```typescript
import { SnoopgresClient, SnoopgresApiError } from '@snoopgres/sdk';

const client = new SnoopgresClient();

try {
  await client.create('my-db');
} catch (err) {
  if (err instanceof SnoopgresApiError) {
    console.error(`API error ${err.statusCode}: ${err.message}`);
    console.error(`Error code: ${err.code}`);
  }
}
```

Error codes include:

| Code | Description |
|------|-------------|
| `NETWORK_ERROR` | Could not reach the API |
| `INVALID_RESPONSE` | Unexpected response format |
| `UNAUTHORIZED` | Invalid or missing API key |
| `NOT_FOUND` | Database not found |
| `CONFLICT` | Database name already taken |
| `RATE_LIMITED` | Too many requests |

## TypeScript Types

All request and response types are exported for full type safety:

```typescript
import type {
  // Core types
  Plan,
  Region,
  DatabaseStatus,
  Database,
  DatabaseInfo,
  DatabaseSummary,

  // Response types
  CreateDatabaseResponse,
  ListDatabasesResponse,
  InfoDatabaseResponse,
  ConnectionInfo,
  MigrateResult,
  CreateSnapshotResponse,
  DestroyDatabaseResponse,

  // Billing types (usage-based)
  BillingOverviewResponse,
  BillingPortalResponse,
  UpgradeTierRequest,
  UpgradeTierResponse,
  UsagePricing,
  UsageCost,
  FreeTierStatus,
  FreeTierLimits,
  DatabaseBillingSummary,

  // Request/option types
  CreateOptions,
  MigrateOptions,
  MigrationFile,
  SnoopgresClientOptions,
} from '@snoopgres/sdk';
```

## Runtime Compatibility

| Runtime | Minimum Version |
|---------|----------------|
| Node.js | 18.0.0 |
| Bun | 1.0.0 |

The SDK uses only native `fetch` (available in Node 18+ and all Bun versions) and has zero runtime dependencies.

## License

MIT
