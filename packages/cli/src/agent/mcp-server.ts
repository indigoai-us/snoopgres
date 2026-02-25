/**
 * MCP Server — exposes snoopgres tools via the Model Context Protocol.
 *
 * Uses @modelcontextprotocol/sdk to run on stdio transport.
 * Each tool maps 1:1 to a snoopgres skill (and CLI command).
 *
 * Zero-interaction mode: never prompts, never prints spinners,
 * pure structured I/O over the MCP JSON-RPC protocol.
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { VERSION } from '@snoopgres/shared';

import {
  createDatabaseInput,
  listDatabasesInput,
  getInfoInput,
  runMigrationInput,
  createSnapshotInput,
  restoreSnapshotInput,
  destroyDatabaseInput,
  getConnstringInput,
  TOOL_METADATA,
} from './schemas.js';

import { findSkill } from './skills.js';

/**
 * Get the description for a tool by name from TOOL_METADATA.
 */
function toolDescription(name: string): string {
  return TOOL_METADATA.find((t) => t.name === name)?.description ?? '';
}

/**
 * Create and configure the MCP server with all snoopgres tools.
 */
export function createMcpServer(): McpServer {
  const server = new McpServer(
    {
      name: 'snoopgres',
      version: VERSION,
    },
    {
      capabilities: {
        tools: {},
      },
      instructions:
        'snoopgres MCP server — provision and manage Postgres databases. ' +
        'All tools require a valid API key configured via `snoopgres login`.',
    },
  );

  // -----------------------------------------------------------------------
  // create_database
  // -----------------------------------------------------------------------
  server.tool(
    'create_database',
    toolDescription('create_database'),
    createDatabaseInput,
    async (args) => {
      const skill = findSkill('create_database')!;
      const result = await skill.execute(args);
      return {
        content: [
          {
            type: 'text' as const,
            text: JSON.stringify(result, null, 2),
          },
        ],
        isError: !result.ok,
      };
    },
  );

  // -----------------------------------------------------------------------
  // list_databases
  // -----------------------------------------------------------------------
  server.tool(
    'list_databases',
    toolDescription('list_databases'),
    listDatabasesInput,
    async () => {
      const skill = findSkill('list_databases')!;
      const result = await skill.execute({});
      return {
        content: [
          {
            type: 'text' as const,
            text: JSON.stringify(result, null, 2),
          },
        ],
        isError: !result.ok,
      };
    },
  );

  // -----------------------------------------------------------------------
  // get_info
  // -----------------------------------------------------------------------
  server.tool(
    'get_info',
    toolDescription('get_info'),
    getInfoInput,
    async (args) => {
      const skill = findSkill('get_info')!;
      const result = await skill.execute(args);
      return {
        content: [
          {
            type: 'text' as const,
            text: JSON.stringify(result, null, 2),
          },
        ],
        isError: !result.ok,
      };
    },
  );

  // -----------------------------------------------------------------------
  // run_migration
  // -----------------------------------------------------------------------
  server.tool(
    'run_migration',
    toolDescription('run_migration'),
    runMigrationInput,
    async (args) => {
      const skill = findSkill('run_migration')!;
      const result = await skill.execute(args);
      return {
        content: [
          {
            type: 'text' as const,
            text: JSON.stringify(result, null, 2),
          },
        ],
        isError: !result.ok,
      };
    },
  );

  // -----------------------------------------------------------------------
  // create_snapshot
  // -----------------------------------------------------------------------
  server.tool(
    'create_snapshot',
    toolDescription('create_snapshot'),
    createSnapshotInput,
    async (args) => {
      const skill = findSkill('create_snapshot')!;
      const result = await skill.execute(args);
      return {
        content: [
          {
            type: 'text' as const,
            text: JSON.stringify(result, null, 2),
          },
        ],
        isError: !result.ok,
      };
    },
  );

  // -----------------------------------------------------------------------
  // restore_snapshot
  // -----------------------------------------------------------------------
  server.tool(
    'restore_snapshot',
    toolDescription('restore_snapshot'),
    restoreSnapshotInput,
    async (args) => {
      const skill = findSkill('restore_snapshot')!;
      const result = await skill.execute(args);
      return {
        content: [
          {
            type: 'text' as const,
            text: JSON.stringify(result, null, 2),
          },
        ],
        isError: !result.ok,
      };
    },
  );

  // -----------------------------------------------------------------------
  // destroy_database
  // -----------------------------------------------------------------------
  server.tool(
    'destroy_database',
    toolDescription('destroy_database'),
    destroyDatabaseInput,
    async (args) => {
      const skill = findSkill('destroy_database')!;
      const result = await skill.execute({ ...args, confirm: true });
      return {
        content: [
          {
            type: 'text' as const,
            text: JSON.stringify(result, null, 2),
          },
        ],
        isError: !result.ok,
      };
    },
  );

  // -----------------------------------------------------------------------
  // get_connstring
  // -----------------------------------------------------------------------
  server.tool(
    'get_connstring',
    toolDescription('get_connstring'),
    getConnstringInput,
    async (args) => {
      const skill = findSkill('get_connstring')!;
      const result = await skill.execute(args);
      return {
        content: [
          {
            type: 'text' as const,
            text: JSON.stringify(result, null, 2),
          },
        ],
        isError: !result.ok,
      };
    },
  );

  return server;
}

/**
 * Start the MCP server on stdio transport.
 * This is the main entry point for `snoopgres agent`.
 */
export async function startMcpServer(): Promise<void> {
  const server = createMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
