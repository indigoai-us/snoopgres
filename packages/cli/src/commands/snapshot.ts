import type { Command } from 'commander';
import { fail } from '../output.js';

export function registerSnapshot(program: Command): void {
  program
    .command('snapshot <name>')
    .description('Create a database snapshot')
    .action((_name: string) => {
      fail('snapshot is not yet implemented — coming in a later release', 1);
    });
}
