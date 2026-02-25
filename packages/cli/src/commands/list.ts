import type { Command } from 'commander';
import { fail } from '../output.js';

export function registerList(program: Command): void {
  program
    .command('list')
    .description('List all databases')
    .action(() => {
      fail('list is not yet implemented — coming in a later release', 1);
    });
}
