import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import type { IdgateLogger } from "../src/options.ts";
import { isPasswordHash, newPassword } from "../src/passwords.ts";
import type { PasswordRow } from "../src/passwords-file.ts";
import { loadPasswords, PASSWORDS_FILE } from "../src/passwords-file.ts";

type Recorder = IdgateLogger & { lines: string[]; warnings: string[] };

/** Keeps every line it is given, and the warnings among them once more. */
function recorder(): Recorder {
	const lines: string[] = [];
	const warnings: string[] = [];
	const keep = (...args: unknown[]) => {
		lines.push(args.map(String).join(" "));
	};
	return {
		lines,
		warnings,
		debug: keep,
		log: keep,
		warn: (...args: unknown[]) => {
			keep(...args);
			warnings.push(args.map(String).join(" "));
		},
		error: keep,
	};
}

let root: string;
let count = 0;

/** A configuration directory of its own for each call, with `csv` as its passwords file. */
async function configDir(csv?: string | Uint8Array): Promise<string> {
	const dir = join(root, `config-${count++}`);
	await mkdir(dir, { recursive: true });
	if (csv !== undefined) await writeFile(join(dir, PASSWORDS_FILE), csv);
	return dir;
}

async function passwordsOf(
	csv: string | Uint8Array,
	logger: IdgateLogger = recorder(),
): Promise<PasswordRow[]> {
	return await loadPasswords(await configDir(csv), logger);
}

/** The passwords of `csv`, which must come with one warning and no other line. */
async function warned(
	csv: string,
): Promise<{ passwords: PasswordRow[]; warning: string }> {
	const logger = recorder();
	const passwords = await passwordsOf(csv, logger);
	assert.equal(logger.warnings.length, 1, `warnings: ${logger.warnings.join("\n")}`);
	assert.deepEqual(logger.lines, logger.warnings);
	return { passwords, warning: logger.warnings[0] ?? "" };
}

/** What has the form of a hash. The file does not ask what it is a hash of. */
function madeUpHash(): string {
	const of = (bytes: number) => randomBytes(bytes).toString("base64url");
	return `scrypt:ln=15:r=8:p=3:${of(16)}:${of(32)}`;
}

const idsOf = (passwords: PasswordRow[]) => passwords.map(({ id }) => id);

const HASH_1 = madeUpHash();
const HASH_2 = madeUpHash();
const HASH_3 = madeUpHash();
const NOBODY = "; nobody can sign in with a password";

before(async () => {
	assert.ok(isPasswordHash(HASH_1));
	root = await mkdtemp(join(tmpdir(), "idgate-passwords-"));
});

after(async () => {
	await rm(root, { recursive: true, force: true });
});

describe("reading the file", () => {
	test("every hash, in file order, with its row", async () => {
		const logger = recorder();
		const passwords = await passwordsOf(
			`id,password_hash\nm-1,${HASH_1}\nm-2,${HASH_2}\n`,
			logger,
		);
		assert.deepEqual(passwords, [
			{ id: "m-1", passwordHash: HASH_1, row: 2 },
			{ id: "m-2", passwordHash: HASH_2, row: 3 },
		]);
		assert.deepEqual(logger.lines, [], "nothing is wrong with it");
	});

	test("a byte-order mark, any delimiter, stray whitespace and blank rows", async () => {
		const logger = recorder();
		const withSemicolons = await passwordsOf(
			`\ufeff\r\n Password_Hash ; ID ;note\r\n;;\r\n ${HASH_1} ; m-1 ; hers \r\n`,
			logger,
		);
		assert.deepEqual(withSemicolons, [{ id: "m-1", passwordHash: HASH_1, row: 4 }]);
		for (const delimiter of [",", ";", "\t"]) {
			const passwords = await passwordsOf(
				`id${delimiter}password_hash\nm-1${delimiter}${HASH_1}\n`,
				logger,
			);
			assert.deepEqual(idsOf(passwords), ["m-1"], JSON.stringify(delimiter));
		}
		assert.deepEqual(logger.lines, []);
	});

	test("each name of the hash's column is known, letter case aside", async () => {
		for (const column of [
			"password_hash",
			"password-hash",
			"hash",
			"PASSWORD_HASH",
			"Hash",
		]) {
			const passwords = await passwordsOf(`id\t${column}\nm-1\t${HASH_1}\n`);
			assert.deepEqual(idsOf(passwords), ["m-1"], column);
		}
	});

	test("a column that is called password is not the hash's", async () => {
		const password = newPassword();
		const { passwords, warning } = await warned(`id,password\nm-1,${password}\n`);
		assert.deepEqual(passwords, []);
		assert.match(warning, /passwords\.csv has no "password_hash" column/);
		assert.ok(!warning.includes(password), warning);
	});

	test("without an id or a hash column there are none, and it says which", async () => {
		const noHash = await warned("id,name\nm-1,Jana\n");
		assert.deepEqual(noHash.passwords, []);
		assert.match(noHash.warning, /passwords\.csv has no "password_hash" column/);
		assert.ok(noHash.warning.endsWith(NOBODY), noHash.warning);
		assert.doesNotMatch(noHash.warning, /"id"/);

		const noId = await warned(`email,password_hash\njana@example.com,${HASH_1}\n`);
		assert.deepEqual(noId.passwords, []);
		assert.match(noId.warning, /has no "id" column/);
		assert.doesNotMatch(noId.warning, /"password_hash"/);
	});

	test("a file without column names is not read by position, nor repeated", async () => {
		const { passwords, warning } = await warned(`m-1,${HASH_1}\n`);
		assert.deepEqual(passwords, []);
		assert.match(warning, /no "id" column and no "password_hash" column/);
		assert.ok(!warning.includes(HASH_1) && !warning.includes("m-1"), warning);
	});
});

describe("the rows", () => {
	test("one with the password in place of its hash is skipped, and no line holds it", async () => {
		const password = newPassword();
		const { passwords, warning } = await warned(
			`id,password_hash\nm-1,${password}\nm-2,${HASH_1}\nm-3,\n`,
		);
		assert.deepEqual(idsOf(passwords), ["m-2"]);
		assert.match(warning, /2 row\(s\) with a problem/);
		for (const row of [2, 4]) {
			const named = `${row} (skipped: the password hash is not valid)`;
			assert.ok(warning.includes(named), warning);
		}
		// `warned` has seen that the warning is the only line.
		assert.ok(!warning.includes(password), warning);
		assert.ok(!warning.includes(password.slice(0, 9)), "nor a part of it");
		assert.doesNotMatch(warning, /nobody can sign in/);
	});

	test("no cell of a row with a problem is repeated, whichever it is", async () => {
		const [first, second] = [newPassword(), newPassword()];
		const { passwords, warning } = await warned(
			`id,password_hash,note\n${first} ,${first},x\n ${second}!,${HASH_1},x\nm-1,${HASH_2},x\n`,
		);
		assert.deepEqual(idsOf(passwords), ["m-1"]);
		assert.match(warning, /3 \(skipped: the id is not valid\)/);
		for (const password of [first, second]) {
			assert.ok(!warning.includes(password), warning);
		}
	});

	test("a hash of a cost that is not taken is skipped as no hash", async () => {
		const [, salt = "", key = ""] = /:([^:]+):([^:]+)$/.exec(HASH_1) ?? [];
		const { passwords, warning } = await warned(
			[
				"id,password_hash",
				`m-1,scrypt:ln=10:r=8:p=1:${salt}:${key}`,
				`m-2,scrypt:ln=20:r=8:p=1:${salt}:${key}`,
				`m-3,${HASH_1.toUpperCase()}`,
				`m-4,${HASH_1}`,
				"",
			].join("\n"),
		);
		assert.deepEqual(idsOf(passwords), ["m-4"]);
		assert.match(warning, /3 row\(s\) with a problem/);
	});

	test("one without a valid id is skipped and named", async () => {
		const { passwords, warning } = await warned(
			`id,password_hash\n,${HASH_1}\nm 1,${HASH_2}\njana@example.com,${HASH_2}\nm-3,${HASH_3}\n`,
		);
		assert.deepEqual(passwords, [{ id: "m-3", passwordHash: HASH_3, row: 5 }]);
		for (const row of [2, 3, 4]) {
			assert.ok(warning.includes(`${row} (skipped: the id is not valid)`), warning);
		}
		assert.ok(!warning.includes("jana@example.com"), warning);
	});

	test("of two with one id, the first wins", async () => {
		const { passwords, warning } = await warned(
			`id,password_hash\nm-1,${HASH_1}\nm-1,${HASH_2}\nM-1,${HASH_3}\n`,
		);
		assert.deepEqual(passwords, [
			{ id: "m-1", passwordHash: HASH_1, row: 2 },
			{ id: "M-1", passwordHash: HASH_3, row: 4 },
		]);
		assert.match(
			warning,
			/1 row\(s\).*3 \(skipped: an earlier row has the same id\)/,
		);
	});

	test("a skipped row still claims its id", async () => {
		const { passwords, warning } = await warned(
			`id,password_hash\nm-1,oops\nm-1,${HASH_1}\n`,
		);
		assert.deepEqual(passwords, []);
		assert.match(warning, /2 row\(s\).*; nobody can sign in with a password$/);
	});

	test("two people may have one hash: it says nothing of whose it is", async () => {
		const logger = recorder();
		const passwords = await passwordsOf(
			`id,password_hash\nm-1,${HASH_1}\nm-2,${HASH_1}\n`,
			logger,
		);
		assert.deepEqual(idsOf(passwords), ["m-1", "m-2"]);
		assert.deepEqual(logger.lines, []);
	});
});

describe("a quote that is not closed", () => {
	const STOPPED = "(skipped, with every row after it: a quote is not closed)";

	test("ends the reading at its row, and the hashes before it stay", async () => {
		const { passwords, warning } = await warned(
			`id;note;password_hash\nm-1;one;${HASH_1}\nm-2;"two;${HASH_2}\nm-3;three;${HASH_3}\n`,
		);
		assert.deepEqual(idsOf(passwords), ["m-1"]);
		assert.ok(warning.endsWith(`: 1 row(s) with a problem: 3 ${STOPPED}`), warning);
		assert.ok(!warning.includes(HASH_2) && !warning.includes(HASH_3), warning);
	});
});

describe("read now, and never throwing", () => {
	test("a missing file is no passwords, with one warning that says so", async () => {
		const logger = recorder();
		const dir = await configDir();
		assert.deepEqual(await loadPasswords(dir, logger), []);
		assert.deepEqual(await loadPasswords(dir, logger), []);
		assert.deepEqual(logger.warnings, [
			`Passwords file ${join(dir, PASSWORDS_FILE)} does not exist${NOBODY}`,
		]);
		assert.deepEqual(logger.lines, logger.warnings);
	});

	test("a file that cannot be read is no passwords, with one warning", async () => {
		const logger = recorder();
		const dir = await configDir();
		await mkdir(join(dir, PASSWORDS_FILE));
		assert.deepEqual(await loadPasswords(dir, logger), []);
		assert.deepEqual(await loadPasswords(dir, logger), []);
		assert.equal(logger.warnings.length, 1);
		assert.match(
			logger.warnings[0] ?? "",
			/passwords\.csv cannot be read: .*; nobody can sign in with a password$/,
		);
	});

	test("column names alone are no passwords and no problem; an empty file is one", async () => {
		const logger = recorder();
		assert.deepEqual(await passwordsOf("id,password_hash\n", logger), []);
		assert.deepEqual(logger.lines, []);

		const { passwords, warning } = await warned("");
		assert.deepEqual(passwords, []);
		assert.match(warning, /no "id" column and no "password_hash" column/);
	});

	test("a change shows on the next call, and a warning only when its text changes", async () => {
		const logger = recorder();
		const dir = await configDir(`id,password_hash\nm-1,${HASH_1}\nm-2,oops\n`);
		const file = join(dir, PASSWORDS_FILE);
		assert.deepEqual(idsOf(await loadPasswords(dir, logger)), ["m-1"]);
		assert.deepEqual(idsOf(await loadPasswords(dir, logger)), ["m-1"]);
		assert.equal(logger.warnings.length, 1);

		await writeFile(file, `id,password_hash\nm-2,${HASH_2}\n`);
		assert.deepEqual(idsOf(await loadPasswords(dir, logger)), ["m-2"]);
		assert.equal(logger.warnings.length, 1);

		await writeFile(file, `id,password_hash\nm-1,${HASH_1}\nm-2,oops\n`);
		await loadPasswords(dir, logger);
		assert.equal(logger.warnings.length, 2, "a problem that returns is logged again");
	});
});
