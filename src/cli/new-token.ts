/**
 * Prints a new access token and its hash. `pnpm run new-token` runs it.
 *
 * The token goes to the agent and is not seen again. The hash goes into the `token_hash`
 * column of `agents.csv`. Nothing is read and nothing is stored.
 *
 * @module
 */

import { hashToken, newToken } from "../tokens.ts";

if (import.meta.main) {
	if (process.argv.length > 2) {
		// The argument is not repeated: it may be a token that somebody wanted hashed.
		process.stderr.write("new-token takes no argument.\n");
		process.exitCode = 1;
	} else {
		const token = newToken();
		process.stdout.write(`token: ${token}\ntoken_hash: ${hashToken(token)}\n`);
	}
}
