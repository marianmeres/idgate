#!/usr/bin/env node
/**
 * The command of the package: `npx @marianmeres/idgate <command>`. It runs one of the others
 * of this directory.
 *
 * @module
 */

import { runNewPassword } from "./new-password.ts";
import { runNewToken } from "./new-token.ts";
import { runSetPassword } from "./set-password.ts";

const USAGE = `Usage: npx @marianmeres/idgate <command>

  set-password <email|id> --config <dir>
                 gives a person of <dir>/people.csv a new password: puts its hash into
                 <dir>/passwords.csv, and prints the password, once
  new-password   prints a new password and its hash, and stores nothing
  new-token      prints a new access token and its hash, and stores nothing

With --stdin, set-password and new-password take a password that somebody chose. They read
it from the standard input and do not print it.
`;

const COMMANDS = new Map<string, (args: string[]) => number | Promise<number>>([
	["set-password", runSetPassword],
	["new-password", runNewPassword],
	["new-token", runNewToken],
]);

async function main([name = "", ...args]: string[]): Promise<number> {
	if ([name, ...args].some((arg) => arg === "--help" || arg === "-h")) {
		process.stdout.write(USAGE);
		return 0;
	}
	const run = COMMANDS.get(name);
	if (run === undefined) {
		// The argument is not repeated, as in the commands: it may be a password.
		process.stderr.write(USAGE);
		return 1;
	}
	return run(args);
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
