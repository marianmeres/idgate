import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { isPasswordHash, verifyPassword } from "../src/passwords.ts";

const COMMAND = join(import.meta.dirname, "../src/cli/new-password.ts");

function run(args: string[], input?: string) {
	return spawnSync(process.execPath, [COMMAND, ...args], { encoding: "utf8", input });
}

/** The hash of a line that says `password_hash: …`, which has to be one. */
function hashIn(stdout: string): string {
	const [, hash = ""] = /^password_hash: (\S+)$/m.exec(stdout) ?? [];
	assert.ok(isPasswordHash(hash), stdout);
	return hash;
}

test("prints a new password and its hash", async () => {
	const { status, stdout, stderr } = run([]);
	assert.equal(status, 0, stderr);
	assert.equal(stderr, "");
	const [, password = ""] =
		/^password: ((?:[a-z0-9]{4}-){3}[a-z0-9]{4})\npassword_hash: \S+\n$/.exec(
			stdout,
		) ?? [];
	assert.notEqual(password, "", stdout);
	assert.equal(await verifyPassword(password, hashIn(stdout)), true);
	assert.notEqual(run([]).stdout, stdout, "another one each time");
});

test("with --stdin, prints the hash of the line it reads, and not the line", async () => {
	const chosen = "  correct horse battery staple ";
	for (const input of [chosen, `${chosen}\n`, `${chosen}\r\n`]) {
		const { status, stdout, stderr } = run(["--stdin"], input);
		assert.equal(status, 0, stderr);
		assert.equal(stderr, "");
		assert.match(stdout, /^password_hash: \S+\n$/);
		// As it was typed, the spaces at its ends included.
		assert.equal(await verifyPassword(chosen, hashIn(stdout)), true);
		assert.equal(await verifyPassword(chosen.trim(), hashIn(stdout)), false);
	}
});

test("with --stdin, refuses a password that is short or more than one line", () => {
	for (const [input, message] of [
		["", "A password has at least 12 characters.\n"],
		["\n", "A password has at least 12 characters.\n"],
		["elevenchars", "A password has at least 12 characters.\n"],
		// eleven of them, though more than twelve bytes
		["\u{1f511}".repeat(11), "A password has at least 12 characters.\n"],
		["the first line\nthe second line\n", "A password is one line.\n"],
		["a password\r\nand one more\r\n", "A password is one line.\n"],
	] as const) {
		const { status, stdout, stderr } = run(["--stdin"], input);
		assert.equal(status, 1, JSON.stringify(input));
		assert.equal(stdout, "");
		assert.equal(stderr, message);
	}
	assert.equal(run(["--stdin"], "twelve chars").status, 0);
});

test("refuses any other argument, and does not repeat what it was given", () => {
	const password = "a password that somebody wanted hashed";
	for (const args of [[password], ["--help"], [""], ["--stdin", password]]) {
		const { status, stdout, stderr } = run(args, "");
		assert.equal(status, 1, args.join(" "));
		assert.equal(stdout, "");
		assert.equal(stderr, "new-password takes no argument but --stdin.\n");
	}
});

test("does nothing when it is imported", () => {
	const { status, stdout, stderr } = spawnSync(
		process.execPath,
		[
			"--input-type=module",
			"--eval",
			`await import(${JSON.stringify(pathToFileURL(COMMAND).href)})`,
		],
		{ encoding: "utf8" },
	);
	assert.equal(status, 0, stderr);
	assert.equal(stdout, "");
});
