/**
 * snoopgres agent — Start the MCP server for AI agents.
 *
 * Runs the Model Context Protocol server on stdio, exposing all
 * snoopgres tools for programmatic database management.
 *
 * Zero-interaction mode: never prompts, never prints spinners.
 * All communication happens over the MCP JSON-RPC protocol on stdin/stdout.
 */

import type { Command } from 'commander';
import { startMcpServer } from '../agent/mcp-server.js';

export function registerAgent(program: Command): void {
  program
    .command('agent')
    .description('Start MCP server for AI agents (stdio transport)')
    .action(async () => {
      await startMcpServer();
    });
}
