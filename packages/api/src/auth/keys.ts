/**
 * API key generation, hashing, and validation utilities.
 *
 * API keys use the format: snpg_{random_hex}
 * Keys are stored hashed (SHA-256) in the database.
 * A prefix (first 8 chars) is stored in plaintext for identification.
 */

import { randomBytes, createHash } from 'node:crypto';
import { getDb } from '../db/sqlite.js';

/** Generate a new API key. Returns the plaintext key (shown once to user). */
export function generateApiKey(): string {
  const random = randomBytes(32).toString('hex');
  return `snpg_${random}`;
}

/** Hash an API key for storage. Uses SHA-256 (fast, suitable for random tokens). */
export function hashApiKey(key: string): string {
  return createHash('sha256').update(key).digest('hex');
}

/** Extract the display prefix from an API key. */
export function getKeyPrefix(key: string): string {
  return key.slice(0, 12);
}

/**
 * Create and store a new API key for a user.
 * Returns the plaintext key (only time it's available).
 */
export function createApiKey(userId: number, label = 'default'): string {
  const db = getDb();
  const key = generateApiKey();
  const keyHash = hashApiKey(key);
  const keyPrefix = getKeyPrefix(key);

  db.prepare(
    'INSERT INTO api_keys (user_id, key_hash, key_prefix, label) VALUES (?, ?, ?, ?)',
  ).run(userId, keyHash, keyPrefix, label);

  return key;
}

/**
 * Validate an API key and return the associated user ID.
 * Returns null if the key is invalid or not found.
 * Updates last_used_at on successful validation.
 */
export function validateApiKey(key: string): { userId: number; email: string } | null {
  const db = getDb();
  const keyHash = hashApiKey(key);

  const row = db
    .prepare(
      `SELECT ak.user_id, u.email
       FROM api_keys ak
       JOIN users u ON u.id = ak.user_id
       WHERE ak.key_hash = ?`,
    )
    .get(keyHash) as { user_id: number; email: string } | undefined;

  if (!row) return null;

  // Update last_used_at timestamp.
  db.prepare('UPDATE api_keys SET last_used_at = datetime(\'now\') WHERE key_hash = ?').run(
    keyHash,
  );

  return { userId: row.user_id, email: row.email };
}
