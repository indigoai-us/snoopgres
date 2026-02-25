import type { Command } from 'commander';
import { fail } from '../output.js';

export function registerDestroy(program: Command): void {
  program
    .command('destroy <name>')
    .description('Destroy a database')
    .option('-y, --yes', 'Skip confirmation prompt')
    .action((_name: string, _opts: Record<string, unknown>) => {
      fail('destroy is not yet implemented — coming in a later release', 1);
    });
}
