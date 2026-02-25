/**
 * login command — Authenticate with an existing snoopgres account.
 *
 * Non-interactive: snoopgres login --email x --password y
 * Interactive: snoopgres login (prompts for email and password)
 */

import type { Command } from 'commander';
import { createInterface } from 'node:readline';
import { setAuth } from '../config.js';
import { postPublic, ApiError } from '../api-client.js';
import { output, fail } from '../output.js';
import { ExitCode } from '@snoopgres/shared';

/** Response shape from POST /auth/login. */
interface LoginResponse {
  data: {
    api_key: string;
    email: string;
  };
}

/** Read a line from stdin (for interactive prompts). */
function prompt(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

export function registerLogin(program: Command): void {
  program
    .command('login')
    .description('Authenticate with snoopgres')
    .option('--email <email>', 'Email address')
    .option('--password <password>', 'Password')
    .action(async (opts: { email?: string; password?: string }) => {
      let { email, password } = opts;

      // Interactive mode: prompt for missing values if stdin is a TTY.
      if (!email || !password) {
        if (!process.stdin.isTTY) {
          fail(
            'Missing --email and --password flags. In non-interactive mode, all flags are required.',
            ExitCode.ERROR,
          );
        }

        if (!email) {
          email = await prompt('Email: ');
        }
        if (!password) {
          password = await prompt('Password: ');
        }
      }

      if (!email || !password) {
        fail('Email and password are required.', ExitCode.ERROR);
      }

      try {
        const result = await postPublic<LoginResponse>('/auth/login', {
          email,
          password,
        });

        // Save credentials locally.
        setAuth(result.data.api_key, result.data.email);

        output(
          { email: result.data.email },
          `Logged in as ${result.data.email}.`,
        );
      } catch (err) {
        if (err instanceof ApiError) {
          if (err.statusCode === 401) {
            fail('Invalid credentials', ExitCode.AUTH_ERROR);
          }
          fail(err.message, ExitCode.ERROR);
        }
        fail('Unexpected error during login', ExitCode.ERROR);
      }
    });
}
