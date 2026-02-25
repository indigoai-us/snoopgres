/**
 * Output module — handles --json vs human-friendly formatting.
 *
 * All CLI commands use this module to produce output, ensuring
 * consistent behavior with the global --json and --quiet flags.
 */

import { program } from 'commander';

/** Global output options set by Commander on the root program. */
interface GlobalOpts {
  json?: boolean;
  quiet?: boolean;
}

function globals(): GlobalOpts {
  return program.opts<GlobalOpts>();
}

/** Returns true when --json flag is active. */
export function isJsonMode(): boolean {
  return globals().json === true;
}

/** Returns true when --quiet flag is active. */
export function isQuietMode(): boolean {
  return globals().quiet === true;
}

/**
 * Print structured output.
 * - In --json mode: prints JSON to stdout.
 * - In human mode: prints the human-friendly string.
 */
export function output(data: unknown, humanText: string): void {
  if (isJsonMode()) {
    console.log(JSON.stringify(data, null, 2));
  } else {
    console.log(humanText);
  }
}

/**
 * Print an informational message (suppressed by --quiet and --json).
 */
export function info(message: string): void {
  if (!isQuietMode() && !isJsonMode()) {
    console.log(message);
  }
}

/**
 * Print a success message (suppressed by --quiet in human mode).
 * In --json mode, wraps the data in { ok: true, data }.
 */
export function success(data: unknown, humanText: string): void {
  if (isJsonMode()) {
    console.log(JSON.stringify({ ok: true, ...( typeof data === 'object' && data !== null ? data : { data }) }, null, 2));
  } else if (!isQuietMode()) {
    console.log(humanText);
  }
}

/**
 * Print an error message and exit with the given code.
 * In --json mode, outputs { ok: false, error }.
 */
export function fail(message: string, exitCode = 1): never {
  if (isJsonMode()) {
    console.error(JSON.stringify({ ok: false, error: message }));
  } else {
    console.error(`Error: ${message}`);
  }
  process.exit(exitCode);
}
