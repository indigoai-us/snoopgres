#!/usr/bin/env node

/**
 * snoopgres — CLI-first managed Postgres.
 * No dashboard, no bloat, just database.
 */

import { VERSION } from '@snoopgres/shared';

function main(): void {
  const args = process.argv.slice(2);

  if (args.includes('--version') || args.includes('-v')) {
    console.log(VERSION);
    return;
  }

  if (args.includes('--help') || args.includes('-h') || args.length === 0) {
    console.log(`snoopgres v${VERSION} — CLI-first managed Postgres`);
    console.log('');
    console.log('Usage: snoopgres <command> [options]');
    console.log('');
    console.log('Commands:');
    console.log('  create <name>       Provision a new Postgres database');
    console.log('  list                List all databases');
    console.log('  info <name>         Show database details');
    console.log('  connect <name>      Open psql session');
    console.log('  connstring <name>   Print connection string');
    console.log('  migrate <name>      Run SQL migrations');
    console.log('  snapshot <name>     Create a database snapshot');
    console.log('  restore <name>      Restore from snapshot');
    console.log('  destroy <name>      Destroy a database');
    console.log('  login               Authenticate with snoopgres');
    console.log('  signup              Create a new account');
    console.log('  billing             Manage billing and usage');
    console.log('  agent               Start MCP server for AI agents');
    console.log('');
    console.log('Options:');
    console.log('  --json              Output as JSON');
    console.log('  --quiet             Suppress non-essential output');
    console.log('  --version, -v       Print version');
    console.log('  --help, -h          Show this help');
    return;
  }

  console.log(`snoopgres v${VERSION}: command "${args[0]}" not yet implemented.`);
  process.exit(1);
}

main();
