/**
 * E2E CLI Tests — snoopgres help and version output.
 *
 * Journey: J-001 (Show help and version)
 *
 * These tests spawn the snoopgres CLI as a subprocess and assert on
 * stdout/stderr/exit code. No network calls are made — these test the
 * CLI's local argument parsing and help display.
 *
 * Run: npx tsx e2e/specs/cli-help.spec.ts
 * Or:  node --import tsx e2e/specs/cli-help.spec.ts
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

interface CliResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
}

function run(args: string[], env?: Record<string, string>): Promise<CliResult> {
  return new Promise((res) => {
    const child = spawn('node', [CLI_PATH, ...args], {
      env: { ...process.env, ...env },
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
// Tests
// ---------------------------------------------------------------------------

describe('J-001: Show help and version', () => {
  it('shows help text when run with --help', async () => {
    const result = await run(['--help']);
    assert.equal(result.exitCode, 0, `Expected exit 0, got ${result.exitCode}`);
    assert.ok(result.stdout.includes('snoopgres'), 'Should mention snoopgres in help');
    assert.ok(
      result.stdout.includes('create') && result.stdout.includes('list'),
      'Help should list core commands (create, list)',
    );
  });

  it('shows help text when run with -h', async () => {
    const result = await run(['-h']);
    assert.equal(result.exitCode, 0);
    assert.ok(result.stdout.includes('snoopgres'));
  });

  it('shows version when run with --version', async () => {
    const result = await run(['--version']);
    assert.equal(result.exitCode, 0, `Expected exit 0, got ${result.exitCode}`);
    // Version should be a semver-like string
    assert.match(result.stdout, /\d+\.\d+\.\d+/, 'Should print a version string');
  });

  it('shows version when run with -v', async () => {
    const result = await run(['-v']);
    assert.equal(result.exitCode, 0);
    assert.match(result.stdout, /\d+\.\d+\.\d+/);
  });

  it('shows help or usage info when run with no arguments', async () => {
    const result = await run([]);
    // Commander may exit 0 or 1 when no subcommand given — either is acceptable
    // as long as help/usage info is shown
    const output = result.stdout + result.stderr;
    assert.ok(
      output.includes('snoopgres') || output.includes('Usage') || output.includes('help'),
      'Should show help or usage info when no arguments provided',
    );
  });
});

describe('J-001: Help for subcommands', () => {
  const subcommands = [
    'create',
    'list',
    'info',
    'connect',
    'connstring',
    'migrate',
    'snapshot',
    'snapshots',
    'restore',
    'destroy',
    'login',
    'signup',
    'logout',
    'whoami',
    'billing',
    'agent',
    'skill',
  ];

  for (const cmd of subcommands) {
    it(`shows help for "${cmd}" subcommand`, async () => {
      const result = await run([cmd, '--help']);
      assert.equal(result.exitCode, 0, `"${cmd} --help" should exit 0, got ${result.exitCode}`);
      assert.ok(
        result.stdout.length > 10,
        `"${cmd} --help" should produce meaningful output (got ${result.stdout.length} chars)`,
      );
    });
  }
});
