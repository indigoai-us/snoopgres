/**
 * logout command — Remove stored authentication credentials.
 *
 * snoopgres logout — clears API key and email from config.
 */

import type { Command } from 'commander';
import { clearAuth, getApiKey } from '../config.js';
import { output, info } from '../output.js';

export function registerLogout(program: Command): void {
  program
    .command('logout')
    .description('Remove stored credentials')
    .action(() => {
      if (!getApiKey()) {
        info('Not currently logged in.');
        output({ loggedOut: false, reason: 'not_authenticated' }, 'Not currently logged in.');
        return;
      }

      clearAuth();

      output(
        { loggedOut: true },
        'Logged out successfully.',
      );
    });
}
