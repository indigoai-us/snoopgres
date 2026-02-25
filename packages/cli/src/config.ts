/**
 * Config module — manages ~/.snoopgres/ configuration.
 *
 * Stores API key, authenticated email, default region, and user
 * preferences in a JSON file at ~/.snoopgres/config.json.
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import type { Region } from '@snoopgres/shared';
import { DEFAULT_REGION } from '@snoopgres/shared';

/** Path to the snoopgres config directory. */
export const CONFIG_DIR = join(homedir(), '.snoopgres');

/** Path to the config file. */
export const CONFIG_FILE = join(CONFIG_DIR, 'config.json');

/** Shape of the persisted config. */
export interface SnoopgresConfig {
  /** API key for authenticating with the snoopgres API. */
  apiKey?: string;
  /** Email address of the authenticated user. */
  email?: string;
  /** Default region for database provisioning. */
  defaultRegion: Region;
  /** User preferences. */
  preferences: {
    /** Default output format. */
    outputFormat: 'human' | 'json';
  };
}

/** Returns a blank default config. */
function defaultConfig(): SnoopgresConfig {
  return {
    defaultRegion: DEFAULT_REGION,
    preferences: {
      outputFormat: 'human',
    },
  };
}

/** Ensure the config directory exists. */
export function ensureConfigDir(): void {
  if (!existsSync(CONFIG_DIR)) {
    mkdirSync(CONFIG_DIR, { recursive: true });
  }
}

/** Load config from disk (returns defaults if missing). */
export function loadConfig(): SnoopgresConfig {
  ensureConfigDir();
  if (!existsSync(CONFIG_FILE)) {
    return defaultConfig();
  }
  try {
    const raw = readFileSync(CONFIG_FILE, 'utf-8');
    return { ...defaultConfig(), ...JSON.parse(raw) as Partial<SnoopgresConfig> };
  } catch {
    return defaultConfig();
  }
}

/** Persist config to disk. */
export function saveConfig(config: SnoopgresConfig): void {
  ensureConfigDir();
  writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2) + '\n', 'utf-8');
}

/** Get the stored API key (or undefined). */
export function getApiKey(): string | undefined {
  return loadConfig().apiKey;
}

/** Get the stored email (or undefined). */
export function getEmail(): string | undefined {
  return loadConfig().email;
}

/** Set the API key and email, then persist. */
export function setAuth(key: string, email: string): void {
  const config = loadConfig();
  config.apiKey = key;
  config.email = email;
  saveConfig(config);
}

/** Set the API key and persist. */
export function setApiKey(key: string): void {
  const config = loadConfig();
  config.apiKey = key;
  saveConfig(config);
}

/** Remove API key and email (logout). */
export function clearAuth(): void {
  const config = loadConfig();
  delete config.apiKey;
  delete config.email;
  saveConfig(config);
}
