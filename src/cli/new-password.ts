/**
 * Prints a new password and its hash. `pnpm run new-password` runs it.
 *
 * The password goes to the person and is not seen again. The hash goes into the
 * `password_hash` column of `passwords.csv`, in a row with the person's id. Nothing is
 * stored.
 *
 * With `--stdin` it makes no password, and prints the hash of the one that it reads from the
 * standard input. That is for a password that somebody chose, who then hands over the hash
 * alone. A password is never an argument, where the shell would keep it.
 *
 * @module
 */

import { createInterface } from "node:readline";
import { text } from "node:stream/consumers";
import { hashPassword, MIN_PASSWORD_LENGTH, newPassword } from "../passwords.ts";

/**
 * What was typed or piped in, without its last line break and otherwise as it is. At a
 * keyboard the first line is all of it, since Enter ends no input there.
 */
async function readPassword(): Promise<string> {
	if (!process.stdin.isTTY) return (await text(process.stdin)).replace(/\r?\n$/, "");
	process.stderr.write("Type the password and press Enter. It shows as you type.\n");
	const lines = createInterface({ input: process.stdin });
	try {
		for await (const line of lines) return line;
		return "";
	} finally {
		lines.close();
	}
}

async function main(args: string[]): Promise<number> {
	if (args.length === 0) {
		const password = newPassword();
		const hash = await hashPassword(password);
		process.stdout.write(`password: ${password}\npassword_hash: ${hash}\n`);
		return 0;
	}
	if (args.length > 1 || args[0] !== "--stdin") {
		// The argument is not repeated: it may be a password that somebody wanted hashed.
		process.stderr.write("new-password takes no argument but --stdin.\n");
		return 1;
	}
	const password = await readPassword();
	if (/[\r\n]/.test(password)) {
		process.stderr.write("A password is one line.\n");
		return 1;
	}
	if ([...password].length < MIN_PASSWORD_LENGTH) {
		process.stderr.write(
			`A password has at least ${MIN_PASSWORD_LENGTH} characters.\n`,
		);
		return 1;
	}
	process.stdout.write(`password_hash: ${await hashPassword(password)}\n`);
	return 0;
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
