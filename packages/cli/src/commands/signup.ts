/**
 * signup command — Create a new snoopgres account.
 *
 * Non-interactive: snoopgres signup --email x --password y
 * Interactive: snoopgres signup (prompts for email and password)
 */

import type { Command } from 'commander';
import { createInterface } from 'node:readline';
import { setAuth } from '../config.js';
import { postPublic, ApiError } from '../api-client.js';
import { output, fail } from '../output.js';
import { ExitCode } from '@snoopgres/shared';

/** Response shape from POST /auth/signup. */
interface SignupResponse {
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

export function registerSignup(program: Command): void {
  program
    .command('signup')
    .description('Create a new account')
    .option('--email <email>', 'Email address')
    .option('--password <password>', 'Password (minimum 8 characters)')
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

      if (password.length < 8) {
        fail('Password must be at least 8 characters.', ExitCode.ERROR);
      }

      try {
        const result = await postPublic<SignupResponse>('/auth/signup', {
          email,
          password,
        });

        // Save credentials locally.
        setAuth(result.data.api_key, result.data.email);

        output(
          { email: result.data.email, api_key: result.data.api_key },
          `Account created. Logged in as ${result.data.email}.`,
        );
      } catch (err) {
        if (err instanceof ApiError) {
          if (err.code === 'AUTH_ACCOUNT_EXISTS') {
            fail('Account already exists', ExitCode.ERROR);
          }
          fail(err.message, err.statusCode === 401 ? ExitCode.AUTH_ERROR : ExitCode.ERROR);
        }
        fail('Unexpected error during signup', ExitCode.ERROR);
      }
    });
}
