/**
 * Prints a new password and its hash: `npx @marianmeres/idgate new-password`, or this file by
 * its path, which is how it is run in the image.
 *
 * The password goes to the person and is not seen again. The hash goes into the
 * `password_hash` column of `passwords.csv`, in a row with the person's id. Nothing is
 * stored: `set-password` is the command that writes the row.
 *
 * With `--stdin` it makes no password, and prints the hash of the one that it reads from the
 * standard input. That is for a password that somebody chose, who then hands over the hash
 * alone.
 *
 * @module
 */

import { hashPassword, newPassword } from "../passwords.ts";
import { readChosenPassword } from "./chosen-password.ts";

/** Runs the command and resolves to its exit code. */
export async function runNewPassword(args: string[]): Promise<number> {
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
	const password = await readChosenPassword();
	if (password === null) return 1;
	process.stdout.write(`password_hash: ${await hashPassword(password)}\n`);
	return 0;
}

if (import.meta.main) process.exitCode = await runNewPassword(process.argv.slice(2));
