import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { hashToken, isToken, newToken } from "../src/tokens.ts";

const COMMAND = join(import.meta.dirname, "../src/cli/new-token.ts");

function run(...args: string[]) {
	return spawnSync(process.execPath, args, { encoding: "utf8" });
}

test("prints a new token and its hash", () => {
	const { status, stdout, stderr } = run(COMMAND);
	assert.equal(status, 0, stderr);
	assert.equal(stderr, "");
	const [, token = "", hash] =
		/^token: (idg_\S+)\ntoken_hash: ([0-9a-f]{64})\n$/.exec(stdout) ?? [];
	assert.ok(isToken(token), stdout);
	assert.equal(hashToken(token), hash);
	assert.notEqual(run(COMMAND).stdout, stdout, "another one each time");
});

test("refuses an argument, prints no token and does not repeat what it was given", () => {
	const token = newToken();
	for (const argument of [token, "--help", ""]) {
		const { status, stdout, stderr } = run(COMMAND, argument);
		assert.equal(status, 1, argument);
		assert.equal(stdout, "");
		assert.equal(stderr, "new-token takes no argument.\n");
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
