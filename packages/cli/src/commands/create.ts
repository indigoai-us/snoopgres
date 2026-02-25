import type { Command } from 'commander';
import { info, fail } from '../output.js';

export function registerCreate(program: Command): void {
  program
    .command('create <name>')
    .description('Provision a new Postgres database')
    .option('-r, --region <region>', 'Region to provision in')
    .option('-p, --plan <plan>', 'Plan (starter or pro)')
    .action((name: string, _opts: Record<string, unknown>) => {
      info(`Creating database "${name}"...`);
      fail('create is not yet implemented — coming in a later release', 1);
    });
}
