/**
 * Command registry — registers all subcommands on the Commander program.
 */

import type { Command } from 'commander';
import { registerCreate } from './create.js';
import { registerList } from './list.js';
import { registerInfo } from './info.js';
import { registerConnect } from './connect.js';
import { registerConnstring } from './connstring.js';
import { registerMigrate } from './migrate.js';
import { registerSnapshot } from './snapshot.js';
import { registerSnapshots } from './snapshots.js';
import { registerRestore } from './restore.js';
import { registerDestroy } from './destroy.js';
import { registerLogin } from './login.js';
import { registerSignup } from './signup.js';
import { registerLogout } from './logout.js';
import { registerWhoami } from './whoami.js';
import { registerBilling } from './billing.js';
import { registerAgent } from './agent.js';
import { registerSkill } from './skill.js';
import { registerAdmin } from './admin.js';

/** Register every subcommand on the given Commander program instance. */
export function registerAllCommands(program: Command): void {
  registerCreate(program);
  registerList(program);
  registerInfo(program);
  registerConnect(program);
  registerConnstring(program);
  registerMigrate(program);
  registerSnapshot(program);
  registerSnapshots(program);
  registerRestore(program);
  registerDestroy(program);
  registerLogin(program);
  registerSignup(program);
  registerLogout(program);
  registerWhoami(program);
  registerBilling(program);
  registerAgent(program);
  registerSkill(program);
  registerAdmin(program);
}
