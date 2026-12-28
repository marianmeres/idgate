/**
 * Reading a password that somebody chose from the standard input, for the commands that take
 * `--stdin`. A password is never an argument, where the shell would keep it.
 *
 * @module
 */

import { createInterface } from "node:readline";
import { text } from "node:stream/consumers";
import { MIN_PASSWORD_LENGTH } from "../passwords.ts";

/** The password, or `null` when it is not one to take, which the standard error says then. */
export async function readChosenPassword(): Promise<string | null> {
	const password = await readInput();
	if (/[\r\n]/.test(password)) {
		process.stderr.write("A password is one line.\n");
		return null;
	}
	if ([...password].length < MIN_PASSWORD_LENGTH) {
		process.stderr.write(
			`A password has at least ${MIN_PASSWORD_LENGTH} characters.\n`,
		);
		return null;
	}
	return password;
}

/**
 * What was typed or piped in, without its last line break and otherwise as it is. At a
 * keyboard the first line is all of it, since Enter ends no input there.
 */
async function readInput(): Promise<string> {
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
