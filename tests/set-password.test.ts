import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { verifyPassword } from "../src/passwords.ts";
import { loadPasswords, PASSWORDS_FILE } from "../src/passwords-file.ts";
import { PEOPLE_FILE } from "../src/people-file.ts";
import {
	createTestLogger,
	DEFAULT_PEOPLE,
	JANA,
	JANA_PASSWORD,
	PETER,
	passwordsFile,
} from "./helpers.ts";

const COMMAND = join(import.meta.dirname, "../src/cli/idgate.ts");

let root: string;
let count = 0;

before(async () => {
	root = await mkdtemp(join(tmpdir(), "idgate-set-password-"));
});

after(async () => {
	await rm(root, { recursive: true, force: true });
});

/** A configuration directory of its own for each call. */
async function configDir(
	files: { people?: string | null; passwords?: string } = {},
): Promise<string> {
	const dir = join(root, `config-${count++}`);
	await mkdir(dir);
	const { people = DEFAULT_PEOPLE, passwords } = files;
	if (people !== null) await writeFile(join(dir, PEOPLE_FILE), people);
	if (passwords !== undefined) await writeFile(join(dir, PASSWORDS_FILE), passwords);
	return dir;
}

function run(args: string[], input = "") {
	return spawnSync(process.execPath, [COMMAND, "set-password", ...args], {
		encoding: "utf8",
		cwd: root,
		input,
	});
}

/** The hash that the server finds for an id, which has nothing to warn of. */
async function hashOf(dir: string, id: string): Promise<string> {
	const logger = createTestLogger();
	const passwords = await loadPasswords(dir, logger);
	assert.deepEqual(logger.lines, []);
	return passwords.find((row) => row.id === id)?.passwordHash ?? "";
}

/** Runs a command that has to refuse, and to leave the directory as it is. */
async function refused(dir: string, args: string[], input?: string): Promise<string> {
	const read = async () => {
		const names = (await readdir(dir)).sort();
		return Promise.all(names.map(async (n) => [n, await readFile(join(dir, n))]));
	};
	const was = await read();
	const { status, stdout, stderr } = run(args, input);
	assert.equal(status, 1, stderr);
	assert.equal(stdout, "");
	assert.deepEqual(await read(), was);
	return stderr;
}

test("gives a person a password that works, by the address or by the id", async () => {
	const dir = await configDir();
	const printed: string[] = [];
	for (const [who, { id, name }, said] of [
		["Jana@Example.com", JANA, /has a password now\.\npasswords\.csv is new, /],
		[PETER.id, PETER, /has a password now\.\n$/],
		[JANA.id, JANA, /has a new password, and the old one is refused/],
	] as const) {
		const { status, stdout, stderr } = run([who, "--config", dir]);
		assert.equal(status, 0, stderr);
		const [, password = ""] =
			/^password: ((?:[a-z0-9]{4}-){3}[a-z0-9]{4})\n$/.exec(stdout) ?? [];
		assert.notEqual(password, "", stdout);
		assert.equal(await verifyPassword(password, await hashOf(dir, id)), true, who);
		assert.match(stderr, said);
		assert.ok(stderr.startsWith(`${name} (${id}, `), stderr);
		assert.ok(!stderr.includes(password), "it is printed once");
		printed.push(password);
	}
	assert.equal(new Set(printed).size, 3);
	const rows = (await readFile(join(dir, PASSWORDS_FILE), "utf8")).split("\n");
	assert.equal(rows.length, 4, "the names, a row for each of the two, and the end");
});

test("with --stdin, takes the line that it reads, and does not print it", async () => {
	// The row of somebody who has left is one that can be read, and stays.
	const passwords = await passwordsFile({ "m-gone": JANA_PASSWORD });
	const dir = await configDir({ passwords });
	const chosen = "  correct horse battery staple ";
	// The directory is taken from where the command runs, and the order is free.
	const relative = dir.slice(root.length + 1);
	const { status, stdout, stderr } = run(
		["--stdin", `--config=${relative}`, JANA.email],
		`${chosen}\n`,
	);
	assert.equal(status, 0, stderr);
	assert.equal(stdout, "");
	assert.ok(!stderr.includes(chosen.trim()), stderr);
	const hash = await hashOf(dir, JANA.id);
	assert.equal(await verifyPassword(chosen, hash), true);
	assert.equal(await verifyPassword(chosen.trim(), hash), false);
	assert.equal(
		await readFile(join(dir, PASSWORDS_FILE), "utf8"),
		`${passwords}${JANA.id};${hash}\n`,
	);
});

test("with --stdin, refuses what new-password refuses", async () => {
	const dir = await configDir();
	const args = [JANA.id, "--config", dir, "--stdin"];
	assert.match(await refused(dir, args, "short\n"), /at least 12 characters/);
	assert.match(await refused(dir, args, "one long line\nand another\n"), /is one line/);
});

test("refuses somebody who is not in people.csv, and does not repeat who", async () => {
	const dir = await configDir({ passwords: await passwordsFile({ "a-bot": "x" }) });
	for (const [who, what] of [
		["nobody@example.com", "address"],
		["no address@", "address"],
		["m-nobody", "id"],
		["M-JANA", "id"],
		[JANA.name, "id"],
		// It has a row among the passwords, and is no person all the same.
		["a-bot", "id"],
	] as const) {
		const stderr = await refused(dir, [who, "--config", dir]);
		assert.equal(
			stderr,
			`People file ${join(dir, PEOPLE_FILE)} has nobody with this ${what}. Nothing was written.\n`,
		);
	}
});

test("refuses while a row of people.csv cannot be read, be it another person's", async () => {
	for (const [people, reason] of [
		[
			`${DEFAULT_PEOPLE}m-x;no address;X;\n`,
			/4 \(skipped: the address is not valid\)/,
		],
		[`${DEFAULT_PEOPLE}m-jana;j@example.com;J;\n`, /4 \(skipped: an earlier row has/],
		[`${DEFAULT_PEOPLE}m-x;x@example.com;"X;\n`, /4 \(.*a quote is not closed\)/],
		["email;name\njana@example.com;Jana\n", /has no "id" column/],
		[null, /people\.csv does not exist/],
	] as const) {
		const dir = await configDir({ people });
		const stderr = await refused(dir, [JANA.id, "--config", dir]);
		assert.match(stderr, reason);
		assert.match(stderr, /\. Nothing was written\.\n$/);
	}
});

test("a group name that is not valid is no reason to refuse: the row is read", async () => {
	const dir = await configDir({ people: `${DEFAULT_PEOPLE}m-x;x@example.com;X;a!\n` });
	assert.equal(run([JANA.id, "--config", dir]).status, 0);
	assert.notEqual(await hashOf(dir, JANA.id), "");
});

test("refuses while a row of passwords.csv cannot be read, and prints no password", async () => {
	const passwords = `${await passwordsFile({ [JANA.id]: JANA_PASSWORD })}m-peter;oops\n`;
	const dir = await configDir({ passwords });
	const stderr = await refused(dir, [JANA.id, "--config", dir]);
	assert.match(stderr, /passwords\.csv: .* 3 \(skipped: the password hash is not/);
	assert.match(stderr, /\. Nothing was written\.\n$/);
});

test("refuses any other arguments, and does not repeat what it was given", async () => {
	const dir = await configDir();
	const password = "a password that somebody wanted set";
	for (const args of [
		[],
		[JANA.id],
		["--config", dir],
		["", "--config", dir],
		[JANA.id, "--config", ""],
		[JANA.id, "--config"],
		[JANA.id, password, "--config", dir],
		[JANA.id, "--config", dir, `--password=${password}`],
		[JANA.id, "--config", dir, `--stdin=${password}`],
	]) {
		const stderr = await refused(dir, args);
		assert.match(stderr, /^set-password takes the email address or the id/);
		assert.match(stderr, /A password is never an argument\.\n$/);
		assert.ok(!stderr.includes(password), stderr);
	}
});
