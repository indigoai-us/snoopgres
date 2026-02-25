/**
 * whoami command — Display the currently authenticated user.
 *
 * snoopgres whoami — shows email from stored config.
 */

import type { Command } from 'commander';
import { getApiKey, getEmail } from '../config.js';
import { output, fail } from '../output.js';
import { ExitCode } from '@snoopgres/shared';

export function registerWhoami(program: Command): void {
  program
    .command('whoami')
    .description('Show current authenticated user')
    .action(() => {
      const apiKey = getApiKey();
      const email = getEmail();

      if (!apiKey || !email) {
        fail(
          'Not authenticated. Run `snoopgres login` or `snoopgres signup` first.',
          ExitCode.AUTH_ERROR,
        );
      }

      output(
        { email, authenticated: true },
        email,
      );
    });
}
