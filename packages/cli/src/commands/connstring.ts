import type { Command } from 'commander';
import { fail } from '../output.js';

export function registerConnstring(program: Command): void {
  program
    .command('connstring <name>')
    .description('Print connection string')
    .action((_name: string) => {
      fail('connstring is not yet implemented — coming in a later release', 1);
    });
}
