// The command of the package. What each of its commands does is in the tests of that one.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { verifyPassword } from "../src/passwords.ts";
import { hashToken } from "../src/tokens.ts";

const COMMAND = join(import.meta.dirname, "../src/cli/idgate.ts");

function run(...args: string[]) {
	return spawnSync(process.execPath, args, { encoding: "utf8", input: "" });
}

test("new-token and new-password print what their own files print", async () => {
	const token = run(COMMAND, "new-token");
	assert.equal(token.status, 0, token.stderr);
	const [, made = "", hash] =
		/^token: (idg_\S+)\ntoken_hash: (\S+)\n$/.exec(token.stdout) ?? [];
	assert.equal(hashToken(made), hash);

	const password = run(COMMAND, "new-password");
	assert.equal(password.status, 0, password.stderr);
	const [, printed = "", passwordHash = ""] =
		/^password: (\S+)\npassword_hash: (\S+)\n$/.exec(password.stdout) ?? [];
	assert.equal(await verifyPassword(printed, passwordHash), true);
});

test("hands the arguments on, and the exit code back", () => {
	const token = run(COMMAND, "new-token", "x");
	assert.equal(token.status, 1);
	assert.equal(token.stderr, "new-token takes no argument.\n");
	const password = run(COMMAND, "new-password", "--stdin");
	assert.equal(password.status, 1);
	assert.equal(password.stderr, "A password has at least 12 characters.\n");
});

test("shows how it is used when it is asked to, by its full name", () => {
	for (const args of [["--help"], ["-h"], ["set-password", "--help"]]) {
		const { status, stdout, stderr } = run(COMMAND, ...args);
		assert.equal(status, 0, stderr);
		assert.equal(stderr, "");
		// The bare name on npm is not this package.
		assert.match(stdout, /^Usage: npx @marianmeres\/idgate <command>\n/);
		for (const name of ["set-password", "new-password", "new-token"]) {
			assert.match(stdout, new RegExp(`^ {2}${name} `, "m"));
		}
	}
});

test("fails without a command that it knows, and does not repeat what it was given", () => {
	const password = "a password that somebody wanted hashed";
	for (const args of [[], [""], [password], ["toString"], ["set-passwort", "x"]]) {
		const { status, stdout, stderr } = run(COMMAND, ...args);
		assert.equal(status, 1);
		assert.equal(stdout, "");
		assert.match(stderr, /^Usage: /);
		assert.ok(!stderr.includes(password), stderr);
	}
});

test("does nothing when it is imported", () => {
	const { status, stdout, stderr } = run(
		"--input-type=module",
		"--eval",
		`await import(${JSON.stringify(pathToFileURL(COMMAND).href)})`,
	);
	assert.equal(status, 0, stderr);
	assert.equal(stdout, "");
});
