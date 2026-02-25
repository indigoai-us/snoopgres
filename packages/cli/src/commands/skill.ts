/**
 * snoopgres skill — CLI interface for skills (structured tool invocations).
 *
 * Subcommands:
 *   snoopgres skill list                     — Print available skills as JSON array
 *   snoopgres skill run <name> --input '{}'  — Execute a skill with JSON input
 *
 * Skills map 1:1 to MCP tools. This command provides a simpler invocation
 * pattern for agents that prefer CLI over MCP.
 *
 * Zero-interaction mode: never prompts, never prints spinners, pure structured I/O.
 */

import type { Command } from 'commander';
import { SKILLS, findSkill } from '../agent/skills.js';
import { ExitCode } from '@snoopgres/shared';

export function registerSkill(program: Command): void {
  const skillCmd = program
    .command('skill')
    .description('Agent skill interface (structured I/O)');

  // -----------------------------------------------------------------------
  // skill list
  // -----------------------------------------------------------------------
  skillCmd
    .command('list')
    .description('Print available skills as JSON array')
    .action(() => {
      const skills = SKILLS.map((s) => ({
        name: s.name,
        description: s.description,
      }));
      console.log(JSON.stringify(skills, null, 2));
    });

  // -----------------------------------------------------------------------
  // skill run <name>
  // -----------------------------------------------------------------------
  skillCmd
    .command('run <name>')
    .description('Execute a skill with JSON input')
    .requiredOption('--input <json>', 'JSON input for the skill')
    .action(async (name: string, opts: { input: string }) => {
      const skill = findSkill(name);
      if (!skill) {
        const errorResult = {
          ok: false,
          error: `Unknown skill "${name}". Run \`snoopgres skill list\` to see available skills.`,
        };
        console.log(JSON.stringify(errorResult, null, 2));
        process.exit(ExitCode.ERROR);
        return;
      }

      let input: unknown;
      try {
        input = JSON.parse(opts.input) as unknown;
      } catch {
        const errorResult = {
          ok: false,
          error: `Invalid JSON input: ${opts.input}`,
        };
        console.log(JSON.stringify(errorResult, null, 2));
        process.exit(ExitCode.ERROR);
        return;
      }

      const result = await skill.execute(input);
      console.log(JSON.stringify(result, null, 2));

      if (!result.ok) {
        process.exit(ExitCode.ERROR);
      }
    });
}
