import type { Command } from 'commander';
import { fail } from '../output.js';

export function registerMigrate(program: Command): void {
  program
    .command('migrate <name>')
    .description('Run SQL migrations')
    .option('-d, --dir <directory>', 'Migrations directory', './migrations')
    .action((_name: string, _opts: Record<string, unknown>) => {
      fail('migrate is not yet implemented — coming in a later release', 1);
    });
}
