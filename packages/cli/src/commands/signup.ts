import type { Command } from 'commander';
import { fail } from '../output.js';

export function registerSignup(program: Command): void {
  program
    .command('signup')
    .description('Create a new account')
    .action(() => {
      fail('signup is not yet implemented — coming in a later release', 1);
    });
}
