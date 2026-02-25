import type { Command } from 'commander';
import { fail } from '../output.js';

export function registerInfo(program: Command): void {
  program
    .command('info <name>')
    .description('Show database details')
    .action((_name: string) => {
      fail('info is not yet implemented — coming in a later release', 1);
    });
}
