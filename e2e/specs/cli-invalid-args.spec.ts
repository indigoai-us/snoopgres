/**
 * E2E CLI Tests — snoopgres invalid arguments and error handling.
 *
 * Journeys: J-002 (Signup), J-003 (Login), J-006 (Create), J-015 (Destroy)
 *
 * Tests that the CLI validates arguments locally before making network calls.
 * All tests use piped stdin (non-TTY) to prevent interactive prompts.
 * An unreachable API URL is set to ensure no real network calls succeed.
 *
 * Run: npx tsx e2e/specs/cli-invalid-args.spec.ts
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

import { fileURLToPath } from 'node:url';
const __filename = fileURLToPath(import.meta.url);
const __dirname = resolve(__filename, '..');
const CLI_PATH = resolve(__dirname, '../../packages/cli/dist/index.js');

/** Unreachable API to prevent real network calls. */
const MOCK_ENV = { SNOOPGRES_API_URL: 'http://127.0.0.1:1' };

interface CliResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
}

function run(args: string[], opts?: { env?: Record<string, string>; stdin?: string }): Promise<CliResult> {
  return new Promise((res) => {
    const child = spawn('node', [CLI_PATH, ...args], {
      env: { ...process.env, ...MOCK_ENV, ...opts?.env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d: Buffer) => { stdout += d.toString(); });
    child.stderr.on('data', (d: Buffer) => { stderr += d.toString(); });
    if (opts?.stdin) {
      child.stdin.write(opts.stdin);
    }
    child.stdin.end();
    child.on('close', (code) => {
      res({ stdout: stdout.trim(), stderr: stderr.trim(), exitCode: code });
    });
  });
}

// ---------------------------------------------------------------------------
// Tests: Create command validation (J-006)
// ---------------------------------------------------------------------------

describe('J-006: Create database — argument validation', () => {
  it('rejects invalid database name (uppercase)', async () => {
    const result = await run(['create', 'INVALID!']);
    assert.notEqual(result.exitCode, 0, 'Should reject invalid name');
    const output = result.stdout + result.stderr;
    assert.ok(
      output.toLowerCase().includes('invalid') || output.toLowerCase().includes('error'),
      'Should show error about invalid name',
    );
  });

  it('rejects invalid database name (too short)', async () => {
    const result = await run(['create', 'ab']);
    assert.notEqual(result.exitCode, 0, 'Should reject name shorter than 3 chars');
  });

  it('rejects invalid region', async () => {
    const result = await run(['create', 'testdb', '--region', 'mars']);
    assert.notEqual(result.exitCode, 0, 'Should reject invalid region');
    const output = result.stdout + result.stderr;
    assert.ok(
      output.includes('region') || output.includes('Region'),
      'Should mention invalid region in error',
    );
  });

  it('rejects invalid tier', async () => {
    const result = await run(['create', 'testdb', '--tier', 'mega']);
    assert.notEqual(result.exitCode, 0, 'Should reject invalid tier');
    const output = result.stdout + result.stderr;
    assert.ok(
      output.includes('tier') || output.includes('Tier'),
      'Should mention invalid tier in error',
    );
  });

  it('requires a name argument', async () => {
    const result = await run(['create']);
    assert.notEqual(result.exitCode, 0, 'Should fail without name argument');
  });
});

// ---------------------------------------------------------------------------
// Tests: Login validation (J-003)
// ---------------------------------------------------------------------------

describe('J-003: Login — argument validation', () => {
  it('fails without flags in non-interactive (piped) mode', async () => {
    // Pipe empty stdin to simulate non-TTY
    const result = await run(['login'], { stdin: '' });
    assert.notEqual(result.exitCode, 0, 'Should fail without email/password in piped mode');
    const output = result.stdout + result.stderr;
    assert.ok(
      output.includes('email') || output.includes('password') || output.includes('flag') || output.includes('Missing'),
      'Should mention missing flags',
    );
  });
});

// ---------------------------------------------------------------------------
// Tests: Signup validation (J-002)
// ---------------------------------------------------------------------------

describe('J-002: Signup — argument validation', () => {
  it('fails without flags in non-interactive (piped) mode', async () => {
    const result = await run(['signup'], { stdin: '' });
    assert.notEqual(result.exitCode, 0, 'Should fail without flags in piped mode');
  });
});

// ---------------------------------------------------------------------------
// Tests: Unknown command
// ---------------------------------------------------------------------------

describe('Unknown command handling', () => {
  it('shows error for unknown command', async () => {
    const result = await run(['foobar']);
    assert.notEqual(result.exitCode, 0, 'Unknown command should fail');
    const output = result.stdout + result.stderr;
    assert.ok(
      output.includes('unknown') || output.includes('Unknown') || output.includes('error') || output.includes('foobar'),
      'Should mention the unknown command',
    );
  });
});

// ---------------------------------------------------------------------------
// Tests: Destroy validation (J-015)
// ---------------------------------------------------------------------------

describe('J-015: Destroy — requires --confirm', () => {
  it('shows help when no db name given', async () => {
    const result = await run(['destroy']);
    // Commander will show help or error for missing required arg
    assert.notEqual(result.exitCode, 0, 'Should fail without db name');
  });
});

// ---------------------------------------------------------------------------
// Tests: Restore validation (J-013)
// ---------------------------------------------------------------------------

describe('J-013: Restore — argument validation', () => {
  it('shows help when no arguments given', async () => {
    const result = await run(['restore']);
    assert.notEqual(result.exitCode, 0, 'Should fail without arguments');
  });
});
