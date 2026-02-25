import type { Command } from 'commander';
import { fail } from '../output.js';

export function registerAgent(program: Command): void {
  program
    .command('agent')
    .description('Start MCP server for AI agents')
    .action(() => {
      fail('agent is not yet implemented — coming in a later release', 1);
    });
}
