import type { Command } from 'commander';
import { fail } from '../output.js';

export function registerLogin(program: Command): void {
  program
    .command('login')
    .description('Authenticate with snoopgres')
    .action(() => {
      fail('login is not yet implemented — coming in a later release', 1);
    });
}
