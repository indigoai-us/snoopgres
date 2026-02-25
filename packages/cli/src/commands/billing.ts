import type { Command } from 'commander';
import { fail } from '../output.js';

export function registerBilling(program: Command): void {
  program
    .command('billing')
    .description('Manage billing and usage')
    .action(() => {
      fail('billing is not yet implemented — coming in a later release', 1);
    });
}
