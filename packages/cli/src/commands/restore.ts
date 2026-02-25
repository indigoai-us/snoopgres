import type { Command } from 'commander';
import { fail } from '../output.js';

export function registerRestore(program: Command): void {
  program
    .command('restore <name>')
    .description('Restore from snapshot')
    .option('-s, --snapshot <id>', 'Snapshot ID to restore')
    .action((_name: string, _opts: Record<string, unknown>) => {
      fail('restore is not yet implemented — coming in a later release', 1);
    });
}
