#!/usr/bin/env node

/**
 * snoopgres — CLI-first managed Postgres.
 * No dashboard, no bloat, just database.
 */

import { program } from 'commander';
import { VERSION } from '@snoopgres/shared';
import { registerAllCommands } from './commands/index.js';

program
  .name('snoopgres')
  .description('CLI-first managed Postgres. No dashboard, no bloat, just database.')
  .version(VERSION, '-v, --version')
  .option('--json', 'Output as JSON')
  .option('--quiet', 'Suppress non-essential output')
  .enablePositionalOptions()
  .passThroughOptions();

registerAllCommands(program);

program.parse();
