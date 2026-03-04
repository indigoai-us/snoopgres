/**
 * SQLite database connection and initialization for API metadata.
 *
 * Uses better-sqlite3 for synchronous, fast embedded database.
 * Stores users, API keys, and database provisioning records.
 */

import Database from 'better-sqlite3';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

let db: Database.Database | null = null;

/** Get or create the singleton SQLite database connection. */
export function getDb(): Database.Database {
  if (db) return db;

  const dbPath = process.env['SNOOPGRES_DB_PATH'] ?? resolve(__dirname, '../../snoopgres.db');

  db = new Database(dbPath);

  // Enable WAL mode for better concurrent read performance.
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  // Run schema migration.
  const schemaPath = resolve(__dirname, 'schema.sql');
  let schema: string;
  try {
    schema = readFileSync(schemaPath, 'utf-8');
  } catch {
    // In production (dist/), schema.sql is copied alongside .js files.
    // Fall back to inline schema if file not found.
    schema = getInlineSchema();
  }
  db.exec(schema);

  return db;
}

/** Close the database connection (for graceful shutdown). */
export function closeDb(): void {
  if (db) {
    db.close();
    db = null;
  }
}

/**
 * Inline schema fallback when schema.sql cannot be read from disk.
 * Kept in sync with schema.sql.
 */
function getInlineSchema(): string {
  return `
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL,
      stripe_customer_id TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS api_keys (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      key_hash TEXT NOT NULL UNIQUE,
      key_prefix TEXT NOT NULL,
      label TEXT NOT NULL DEFAULT 'default',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      last_used_at TEXT
    );

    CREATE TABLE IF NOT EXISTS databases (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      region TEXT NOT NULL DEFAULT 'ord',
      plan TEXT NOT NULL DEFAULT 'starter',
      status TEXT NOT NULL DEFAULT 'provisioning',
      connstring TEXT,
      fly_machine_id TEXT,
      fly_app_name TEXT,
      stripe_subscription_item_id TEXT,
      compute_hours_item_id TEXT,
      storage_gb_item_id TEXT,
      snapshot_count_item_id TEXT,
      last_usage_reported_at TEXT,
      destroyed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(user_id, name)
    );

    CREATE TABLE IF NOT EXISTS snapshots (
      id TEXT PRIMARY KEY,
      database_id INTEGER NOT NULL REFERENCES databases(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      size_bytes INTEGER NOT NULL DEFAULT 0,
      compressed INTEGER NOT NULL DEFAULT 1,
      r2_key TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      expires_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_api_keys_key_hash ON api_keys(key_hash);
    CREATE INDEX IF NOT EXISTS idx_api_keys_user_id ON api_keys(user_id);
    CREATE INDEX IF NOT EXISTS idx_databases_user_id ON databases(user_id);
    CREATE INDEX IF NOT EXISTS idx_snapshots_database_id ON snapshots(database_id);
    CREATE INDEX IF NOT EXISTS idx_snapshots_user_id ON snapshots(user_id);
  `;
}
