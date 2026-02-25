import type { Command } from 'commander';
import { fail } from '../output.js';

export function registerConnect(program: Command): void {
  program
    .command('connect <name>')
    .description('Open psql session')
    .action((_name: string) => {
      fail('connect is not yet implemented — coming in a later release', 1);
    });
}
