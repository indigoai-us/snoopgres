/**
 * E2E CLI Tests — snoopgres auth-gated commands (whoami, list, info, etc).
 *
 * Journeys: J-004 (Whoami), J-007 (List), J-008 (Info), J-009 (Connstring)
 *
 * These tests verify that commands requiring authentication fail gracefully
 * when no credentials are configured. They use a temp HOME dir with no
 * config file to simulate an unauthenticated state.
 *
 * Run: npx tsx e2e/specs/cli-auth-commands.spec.ts
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { resolve, join } from 'node:path';
import { mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

import { fileURLToPath } from 'node:url';
const __filename = fileURLToPath(import.meta.url);
const __dirname = resolve(__filename, '..');
const CLI_PATH = resolve(__dirname, '../../packages/cli/dist/index.js');

/** Unreachable API to prevent real network calls. */
const MOCK_API_URL = 'http://127.0.0.1:1';

interface CliResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
}

let tempHome: string;

before(() => {
  tempHome = join(tmpdir(), `snoopgres-e2e-${randomBytes(4).toString('hex')}`);
  mkdirSync(tempHome, { recursive: true });
});

after(() => {
  try {
    rmSync(tempHome, { recursive: true, force: true });
  } catch {
    // Best effort cleanup
  }
});

function run(args: string[]): Promise<CliResult> {
  return new Promise((res) => {
    const child = spawn('node', [CLI_PATH, ...args], {
      env: {
        ...process.env,
        SNOOPGRES_API_URL: MOCK_API_URL,
        // Override HOME so config is not found (unauthenticated)
        HOME: tempHome,
        USERPROFILE: tempHome,
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d: Buffer) => { stdout += d.toString(); });
    child.stderr.on('data', (d: Buffer) => { stderr += d.toString(); });
    child.stdin.end();
    child.on('close', (code) => {
      res({ stdout: stdout.trim(), stderr: stderr.trim(), exitCode: code });
    });
  });
}

// ---------------------------------------------------------------------------
// Tests: Whoami without auth (J-004)
// ---------------------------------------------------------------------------

describe('J-004: Whoami — unauthenticated', () => {
  it('fails when not authenticated', async () => {
    const result = await run(['whoami']);
    assert.notEqual(result.exitCode, 0, 'Should fail when no auth configured');
    const output = result.stdout + result.stderr;
    assert.ok(
      output.toLowerCase().includes('not') || output.toLowerCase().includes('auth') || output.toLowerCase().includes('login'),
      'Should indicate user is not authenticated',
    );
  });
});

// ---------------------------------------------------------------------------
// Tests: List without auth (J-007)
// ---------------------------------------------------------------------------

describe('J-007: List databases — unauthenticated', () => {
  it('fails when not authenticated', async () => {
    const result = await run(['list']);
    assert.notEqual(result.exitCode, 0, 'list should fail without auth');
    const output = result.stdout + result.stderr;
    assert.ok(
      output.toLowerCase().includes('auth') || output.toLowerCase().includes('login') || output.toLowerCase().includes('not'),
      'Should indicate authentication required',
    );
  });

  it('ls alias works the same as list', async () => {
    const result = await run(['ls']);
    assert.notEqual(result.exitCode, 0, 'ls alias should also fail without auth');
  });
});

// ---------------------------------------------------------------------------
// Tests: Info without auth (J-008)
// ---------------------------------------------------------------------------

describe('J-008: Database info — unauthenticated', () => {
  it('fails when not authenticated', async () => {
    const result = await run(['info', 'testdb']);
    assert.notEqual(result.exitCode, 0, 'info should fail without auth');
  });

  it('requires a database name', async () => {
    const result = await run(['info']);
    assert.notEqual(result.exitCode, 0, 'Should fail without db name');
  });
});

// ---------------------------------------------------------------------------
// Tests: Connstring without auth (J-009)
// ---------------------------------------------------------------------------

describe('J-009: Connection string — unauthenticated', () => {
  it('fails when not authenticated', async () => {
    const result = await run(['connstring', 'testdb']);
    assert.notEqual(result.exitCode, 0, 'connstring should fail without auth');
  });

  it('requires a database name', async () => {
    const result = await run(['connstring']);
    assert.notEqual(result.exitCode, 0, 'Should fail without db name');
  });
});

// ---------------------------------------------------------------------------
// Tests: Snapshot without auth (J-011)
// ---------------------------------------------------------------------------

describe('J-011: Snapshot — unauthenticated', () => {
  it('fails when not authenticated', async () => {
    const result = await run(['snapshot', 'testdb']);
    assert.notEqual(result.exitCode, 0, 'snapshot should fail without auth');
  });
});

// ---------------------------------------------------------------------------
// Tests: Billing without auth (J-016)
// ---------------------------------------------------------------------------

describe('J-016: Billing — unauthenticated', () => {
  it('fails when not authenticated', async () => {
    const result = await run(['billing']);
    assert.notEqual(result.exitCode, 0, 'billing should fail without auth');
  });
});
