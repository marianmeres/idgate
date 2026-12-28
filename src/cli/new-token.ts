/**
 * Prints a new access token and its hash: `npx @marianmeres/idgate new-token`, or this file by
 * its path, which is how it is run in the image.
 *
 * The token goes to the agent and is not seen again. The hash goes into the `token_hash`
 * column of `agents.csv`. Nothing is read and nothing is stored.
 *
 * @module
 */

import { hashToken, newToken } from "../tokens.ts";

/** Runs the command and returns its exit code. */
export function runNewToken(args: string[]): number {
	if (args.length > 0) {
		// The argument is not repeated: it may be a token that somebody wanted hashed.
		process.stderr.write("new-token takes no argument.\n");
		return 1;
	}
	const token = newToken();
	process.stdout.write(`token: ${token}\ntoken_hash: ${hashToken(token)}\n`);
	return 0;
}

if (import.meta.main) process.exitCode = runNewToken(process.argv.slice(2));
