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

// Create a database
const db = await client.create('my-app-db', { region: 'ord', plan: 'starter' });
console.log(db.connstring);
// postgres://user:pass@my-app-db.snoopgres.dev:5432/postgres

// List all databases
const { databases, count } = await client.list();
console.log(`You have ${count} databases`);

// Get connection info (parsed)
const conn = await client.connect('my-app-db');
console.log(conn.host); // my-app-db.snoopgres.dev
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
| `baseUrl` | `string` | `https://api.snoopgres.dev` | API base URL |

### `client.create(name, options?)`

Create a new Postgres database.

```typescript
const db = await client.create('analytics-db', {
  region: 'ams', // Amsterdam
  plan: 'pro',   // 1GB RAM, dedicated CPU
});
// => { name, connstring, region, plan, status, created_at }
```

**Regions:** `ord` (Chicago), `sea` (Seattle), `iad` (Virginia), `lax` (Los Angeles), `ams` (Amsterdam), `fra` (Frankfurt), `sin` (Singapore), `syd` (Sydney)

**Plans:** `starter` ($3/mo — 256MB, shared CPU) | `pro` ($12/mo — 1GB, dedicated CPU)

### `client.list()`

List all databases for the authenticated user.

```typescript
const { databases, count } = await client.list();
for (const db of databases) {
  console.log(`${db.name} (${db.region}) — ${db.status}`);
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

// Use with pg:
import pg from 'pg';
const pool = new pg.Pool({
  host: conn.host,
  port: conn.port,
  user: conn.user,
  password: conn.password,
  database: conn.database,
});
```

### `client.connstring(name)`

Shorthand to get just the connection string.

```typescript
const connstring = await client.connstring('my-app-db');
// => 'postgres://user:pass@host:5432/postgres'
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

// Dry run — see what would happen without executing
const preview = await client.migrate('my-app-db', files, { dryRun: true });
console.log(`Would apply: ${preview.pending.join(', ')}`);
```

### `client.snapshot(name)`

Create a point-in-time snapshot (backup).

```typescript
const snap = await client.snapshot('my-app-db');
console.log(`Snapshot ${snap.id} created (${snap.size_bytes} bytes)`);
```

### `client.snapshots(name)`

List all snapshots for a database.

```typescript
const { snapshots, count } = await client.snapshots('my-app-db');
for (const snap of snapshots) {
  console.log(`${snap.id} — ${snap.created_at}`);
}
```

### `client.restore(name, snapshotId)`

Restore a database from a snapshot.

```typescript
const result = await client.restore('my-app-db', 'snap_abc123');
console.log(`Restored at ${result.restored_at}`);
```

### `client.destroy(name)`

Permanently destroy a database. A final safety snapshot is taken automatically and is retrievable for 24 hours.

```typescript
const result = await client.destroy('old-test-db');
console.log(`Destroyed. Final snapshot: ${result.final_snapshot_id}`);
```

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

  // Response types
  CreateDatabaseResponse,
  ListDatabasesResponse,
  InfoDatabaseResponse,
  ConnectionInfo,
  MigrateResult,
  CreateSnapshotResponse,
  DestroyDatabaseResponse,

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
