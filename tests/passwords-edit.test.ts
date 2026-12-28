import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import {
	chmod,
	lstat,
	mkdir,
	mkdtemp,
	readdir,
	readFile,
	rm,
	stat,
	symlink,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { setPasswordHash } from "../src/passwords-edit.ts";
import { loadPasswords, PASSWORDS_FILE } from "../src/passwords-file.ts";
import { createTestLogger } from "./helpers.ts";

/** What has the form of a hash. The file does not ask what it is a hash of. */
function madeUpHash(): string {
	const of = (bytes: number) => randomBytes(bytes).toString("base64url");
	return `scrypt:ln=15:r=8:p=3:${of(16)}:${of(32)}`;
}

const [OLD, OTHER, NEW] = [madeUpHash(), madeUpHash(), madeUpHash()];

/** Neither root nor Windows is kept out by a mode. */
const HAS_MODES = process.platform !== "win32" && process.getuid?.() !== 0;

let root: string;
let count = 0;

before(async () => {
	root = await mkdtemp(join(tmpdir(), "idgate-passwords-edit-"));
});

after(async () => {
	await rm(root, { recursive: true, force: true });
});

/** A configuration directory of its own for each call, with `content` as its passwords. */
async function configDir(content?: string | Uint8Array): Promise<string> {
	const dir = join(root, `config-${count++}`);
	await mkdir(dir);
	if (content !== undefined) await writeFile(join(dir, PASSWORDS_FILE), content);
	return dir;
}

const bytesIn = (dir: string): Promise<Buffer> => readFile(join(dir, PASSWORDS_FILE));

/** Sets the hash of `m-1` to {@link NEW} in a file, and returns what it is then. */
async function edited(content: string): Promise<string> {
	const dir = await configDir(content);
	await setPasswordHash(dir, "m-1", NEW);
	assert.deepEqual(await readdir(dir), [PASSWORDS_FILE], "nothing is left beside it");
	// The server reads the same out of it: the hash, and nothing to warn of.
	const logger = createTestLogger();
	const passwords = await loadPasswords(dir, logger);
	assert.equal(passwords.find(({ id }) => id === "m-1")?.passwordHash, NEW);
	assert.deepEqual(logger.lines, []);
	return (await bytesIn(dir)).toString("utf8");
}

describe("the person's row", () => {
	test("is replaced where it is, and no other one is touched", async () => {
		const dir = await configDir(
			`id;password_hash\nm-0;${OTHER}\nm-1;${OLD}\nm-10;${OLD}\n`,
		);
		assert.equal(await setPasswordHash(dir, "m-1", NEW), "replaced");
		assert.equal(
			(await bytesIn(dir)).toString(),
			`id;password_hash\nm-0;${OTHER}\nm-1;${NEW}\nm-10;${OLD}\n`,
		);
	});

	test("is added at the end, when there is none", async () => {
		const dir = await configDir(`id;password_hash\nm-0;${OTHER}\n`);
		assert.equal(await setPasswordHash(dir, "m-1", NEW), "added");
		assert.equal(
			(await bytesIn(dir)).toString(),
			`id;password_hash\nm-0;${OTHER}\nm-1;${NEW}\n`,
		);
	});

	test("ids are compared exactly, letter case included", async () => {
		assert.equal(
			await edited(`id;password_hash\nM-1;${OLD}\n`),
			`id;password_hash\nM-1;${OLD}\nm-1;${NEW}\n`,
		);
	});

	test("keeps its other cells, quoted where they have to be", async () => {
		assert.equal(
			await edited(
				`note,id,hash\n"a ""b"", c\nd",m-1,${OLD},more\nx,m-2,${OTHER}\n`,
			),
			`note,id,hash\n"a ""b"", c\nd",m-1,${NEW},more\nx,m-2,${OTHER}\n`,
		);
		assert.equal(
			await edited(`id;hash;note\n m-1 ; ${OLD} ;5" wide, "so"\n`),
			`id;hash;note\n m-1 ;${NEW};"5"" wide, ""so"""\n`,
		);
	});

	test("the same text in another cell is not the hash", async () => {
		assert.equal(
			await edited(`before;id;hash\n${OLD};m-1;${OLD}\nm-1;m-2;${OLD}\n`),
			`before;id;hash\n${OLD};m-1;${NEW}\nm-1;m-2;${OLD}\n`,
		);
	});
});

describe("the rest of the file stays as it is", () => {
	for (const delimiter of [",", ";", "\t"]) {
		test(`the delimiter ${JSON.stringify(delimiter)}, and the names and the order of the columns`, async () => {
			const row = (...cells: string[]) => `${cells.join(delimiter)}\n`;
			const top = row("Password-Hash", "since", " ID ") + row(OTHER, "2026", "m-0");
			assert.equal(await edited(top), top + row(NEW, "", "m-1"));
			assert.equal(
				await edited(top + row(OLD, "2025", "m-1")),
				top + row(NEW, "2025", "m-1"),
			);
		});
	}

	test("the line breaks, whichever they are, and the blank rows", async () => {
		for (const n of ["\n", "\r\n", "\r"]) {
			const top = `${n}id;hash${n}${n};;${n}`;
			const other = `m-0;"${OTHER}"${n}`;
			assert.equal(
				await edited(`${top}m-1;${OLD}${n}${other}${n}`),
				`${top}m-1;${NEW}${n}${other}${n}`,
			);
			assert.equal(await edited(top + other), `${top}${other}m-1;${NEW}${n}`);
			// Without one at the end, a new row gets it and a replaced one does not.
			assert.equal(await edited(`id;hash${n}m-1;${OLD}`), `id;hash${n}m-1;${NEW}`);
			assert.equal(
				await edited(`id;hash${n}m-0;${OTHER}`),
				`id;hash${n}m-0;${OTHER}${n}m-1;${NEW}${n}`,
			);
		}
		assert.equal(await edited("id;hash"), `id;hash\nm-1;${NEW}\n`);
	});

	test("a row over several lines, before the person's and after it", async () => {
		const [first, last] = [`m-0;${OTHER};"a\r\nb\nc"\n`, `m-2;${OTHER};"d\n\ne"\n`];
		assert.equal(
			await edited(`id;hash;note\n${first}m-1;${OLD};"x\ny"\n${last}`),
			`id;hash;note\n${first}m-1;${NEW};"x\ny"\n${last}`,
		);
	});

	test("the encoding, with its byte-order mark", async () => {
		const text = (hash: string) =>
			`\uFEFFid;note;hash\r\nm-0;Žofia;${OTHER}\r\nm-1;Ján 🔑;${hash}\r\n`;
		const encodings = {
			"UTF-8": (s: string) => Buffer.from(s, "utf8"),
			"UTF-16 LE": (s: string) => Buffer.from(s, "utf16le"),
			"UTF-16 BE": (s: string) => Buffer.from(s, "utf16le").swap16(),
		};
		for (const [name, encode] of Object.entries(encodings)) {
			const dir = await configDir(encode(text(OLD)));
			assert.equal(await setPasswordHash(dir, "m-1", NEW), "replaced", name);
			assert.deepEqual(await bytesIn(dir), encode(text(NEW)), name);
		}
	});
});

describe("a file that is not there, or that nobody has begun", () => {
	test("gets the names of the columns, and only its owner reads a new one", async () => {
		const dir = await configDir();
		assert.equal(await setPasswordHash(dir, "m-1", NEW), "created");
		assert.equal((await bytesIn(dir)).toString(), `id;password_hash\nm-1;${NEW}\n`);
		if (process.platform !== "win32") {
			const { mode } = await stat(join(dir, PASSWORDS_FILE));
			assert.equal(mode & 0o777, 0o600);
		}
	});

	test("an empty one, and one of blank lines", async () => {
		const row = `m-1;${NEW}`;
		assert.equal(await edited(""), `id;password_hash\n${row}\n`);
		assert.equal(await edited("\uFEFF"), `\uFEFFid;password_hash\n${row}\n`);
		assert.equal(await edited("\r\n  "), `\r\n  \r\nid;password_hash\r\n${row}\r\n`);
	});
});

describe("nothing is written", () => {
	/** Tries to set a hash, which must fail and change nothing. Returns the message. */
	async function refused(content: string | Uint8Array): Promise<string> {
		const dir = await configDir(content);
		const was = await bytesIn(dir);
		let message = "";
		await assert.rejects(setPasswordHash(dir, "m-1", NEW), (err: Error) => {
			message = err.message;
			return true;
		});
		assert.deepEqual(await bytesIn(dir), was);
		assert.deepEqual(await readdir(dir), [PASSWORDS_FILE]);
		assert.ok(message.includes(join(dir, PASSWORDS_FILE)), message);
		return message;
	}

	test("when a row cannot be read, be it the person's own, and no cell is repeated", async () => {
		const secret = "a password by mistake";
		for (const [rows, reason] of [
			[
				`m-1;${OLD}\nm-2;${secret}\n`,
				/3 \(skipped: the password hash is not valid/,
			],
			[`m-1;${secret}\n`, /2 \(skipped: the password hash is not valid/],
			[`${secret};${OLD}\n`, /2 \(skipped: the id is not valid/],
			[`m-1;${OLD}\nm-1;${OTHER}\n`, /3 \(skipped: an earlier row has the same id/],
			[`m-1;${OLD}\n"${secret};${OTHER}\nm-3;${OTHER}\n`, /3 \(.*a quote is not/],
		] as const) {
			const message = await refused(`id;password_hash\n${rows}`);
			assert.match(message, reason);
			assert.ok(!message.includes(secret), message);
		}
	});

	test("when a column is missing, or the first row cannot be read", async () => {
		assert.match(await refused(`id;password\nm-1;x\n`), /no "password_hash" column/);
		assert.match(await refused(`m-1;${OLD}\n`), /no "id" column and no/);
		assert.match(await refused(`"id;password_hash\n`), /1 \(.*a quote is not closed/);
	});

	test("when the bytes are no text that could be written back", async () => {
		const windows1250 = Buffer.from(`id;hash;note\nm-1;${OLD};\x8eofia\n`, "latin1");
		assert.match(await refused(windows1250), /is neither UTF-8 nor UTF-16/);
		const half = Buffer.from(`\uFEFFid;hash\nm-1;${OLD}\n`, "utf16le").subarray(
			0,
			-1,
		);
		assert.match(await refused(half), /is neither UTF-8 nor UTF-16/);
	});

	test("when the file cannot be read, or there is no directory", async () => {
		const dir = await configDir();
		await mkdir(join(dir, PASSWORDS_FILE));
		await assert.rejects(
			setPasswordHash(dir, "m-1", NEW),
			/passwords\.csv cannot be/,
		);
		const none = join(root, "none");
		await assert.rejects(
			setPasswordHash(none, "m-1", NEW),
			/cannot be written: ENOENT/,
		);
	});

	test("when the directory is read-only", { skip: !HAS_MODES }, async () => {
		const dir = await configDir(`id;hash\nm-1;${OLD}\n`);
		await chmod(dir, 0o500);
		try {
			await assert.rejects(
				setPasswordHash(dir, "m-1", NEW),
				/cannot be written: EACCES/,
			);
			assert.equal((await bytesIn(dir)).toString(), `id;hash\nm-1;${OLD}\n`);
		} finally {
			await chmod(dir, 0o700);
		}
	});
});

describe("the file itself", { skip: process.platform === "win32" }, () => {
	test("is another one with the old one's mode, so a reader never sees a part", async () => {
		for (const mode of [0o644, 0o640, 0o600]) {
			const dir = await configDir(`id;hash\nm-1;${OLD}\n`);
			const file = join(dir, PASSWORDS_FILE);
			await chmod(file, mode);
			const was = await stat(file);
			await setPasswordHash(dir, "m-1", NEW);
			const is = await stat(file);
			assert.equal(is.mode & 0o777, mode);
			assert.deepEqual([is.uid, is.gid], [was.uid, was.gid]);
			assert.notEqual(is.ino, was.ino);
		}
	});

	test("a link stays a link, and what it leads to is replaced", async () => {
		const [dir, elsewhere] = [await configDir(), await configDir("id;hash\n")];
		const link = join(dir, PASSWORDS_FILE);
		await symlink(join(elsewhere, PASSWORDS_FILE), link);
		await setPasswordHash(dir, "m-1", NEW);
		assert.ok((await lstat(link)).isSymbolicLink());
		assert.equal((await bytesIn(elsewhere)).toString(), `id;hash\nm-1;${NEW}\n`);
	});
});

test("only a command loads this module: the server writes nothing there", async () => {
	const src = join(import.meta.dirname, "../src");
	const loaders: string[] = [];
	for (const file of await readdir(src, { recursive: true })) {
		if (!file.endsWith(".ts")) continue;
		const code = await readFile(join(src, file), "utf8");
		if (/from "\.{1,2}\/passwords-edit\.ts"/.test(code)) loaders.push(file);
	}
	assert.deepEqual(loaders, [join("cli", "set-password.ts")]);
});
