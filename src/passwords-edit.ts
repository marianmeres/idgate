/**
 * Putting the hash of a person's password into `<configDir>/passwords.csv`.
 *
 * It is for the operator's command alone. The server only reads the configuration directory,
 * and no module of it imports this one.
 *
 * What is not the person's row stays as it is, byte for byte: the other rows and columns, the
 * names of the columns, the delimiter, the line breaks and the encoding.
 *
 * @module
 */

import { randomBytes } from "node:crypto";
import type { Stats } from "node:fs";
import { open, readFile, realpath, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import type { CsvEncoding, CsvTable } from "./csv-table.ts";
import { cellOf, decodeCsv, findColumn, parseCsvTable } from "./csv-table.ts";
import {
	HASH_COLUMN,
	ID_COLUMN,
	PASSWORDS_FILE,
	readPasswords,
} from "./passwords-file.ts";

/** The first row of a file that has none yet. */
const COLUMNS = "id;password_hash";
/** Of a file that is new: its owner reads it, and nobody else. */
const NEW_FILE_MODE = 0o600;

/** What became of the file. */
export type PasswordEdit =
	/** There was no file, and now there is one. */
	| "created"
	/** The person had no row. */
	| "added"
	/** The person had a row, which has the new hash now. */
	| "replaced";

/**
 * Gives `id` the hash, in the row it has or in a new one at the end.
 *
 * The file is replaced as a whole, so whoever reads it meanwhile gets the old one or the new
 * one, and never a part.
 *
 * @throws When a row of the file cannot be read, or the file cannot be written. It is as it
 * was then. The message names the file, and repeats no cell of it.
 */
export async function setPasswordHash(
	configDir: string,
	id: string,
	passwordHash: string,
): Promise<PasswordEdit> {
	const file = join(configDir, PASSWORDS_FILE);
	const before = await orNull(readFile(file)).catch((err: unknown) => {
		throw new Error(`Passwords file ${file} cannot be read: ${reasonOf(err)}`);
	});
	const { text, encoding } = decodeCsv(before ?? new Uint8Array());
	// What the decoder could not read would be lost for good.
	if (before !== null && !encodeCsv(text, encoding).equals(before)) {
		throw new Error(
			`Passwords file ${file} is neither UTF-8 nor UTF-16 with a byte-order mark`,
		);
	}
	const edited = editText(text, id, passwordHash);
	if ("problem" in edited) {
		throw new Error(`Passwords file ${file}${edited.problem}`);
	}
	try {
		await replaceFile(file, encodeCsv(edited.text, encoding));
	} catch (err) {
		throw new Error(`Passwords file ${file} cannot be written: ${reasonOf(err)}`);
	}
	if (before === null) return "created";
	return edited.hadRow ? "replaced" : "added";
}

/** The text with the hash in it, or what is wrong with it as the end of a sentence. */
function editText(
	text: string,
	id: string,
	passwordHash: string,
): { text: string; hadRow: boolean } | { problem: string } {
	// The lines, and between each two of them the line break that is there.
	const pieces = text.split(/(\r\n|\r|\n)/);
	const lineBreak = pieces[1] ?? "\n";
	/** `to` with one more line. Its last one may have no line break yet. */
	const withLine = (to: string, line: string): string =>
		(/(?:^\uFEFF?|[\r\n])$/.test(to) ? to : to + lineBreak) + line + lineBreak;

	let table = parseCsvTable(text);
	if (table.columns.length === 0 && table.stoppedAt === null) {
		// Nothing but blank lines, if that: a file that nobody has begun.
		text = withLine(text, COLUMNS);
		table = parseCsvTable(text);
	}
	const { problem } = readPasswords(table);
	if (problem !== null) return { problem };

	const idColumn = findColumn(table, ID_COLUMN);
	const row = table.rows.find((row) => cellOf(row, idColumn) === id);
	const cells = row ? [...row.cells] : table.columns.map(() => "");
	cells[idColumn] = row?.cells[idColumn] ?? id;
	cells[findColumn(table, HASH_COLUMN)] = passwordHash;
	const line = rowText(cells, table);
	if (row === undefined) return { text: withLine(text, line), hadRow: false };
	pieces.splice(2 * row.line, 2 * row.lines - 1, line);
	return { text: pieces.join(""), hadRow: true };
}

/** A row as the file has it, with quotes around the values that need them. */
function rowText(cells: readonly string[], { delimiter }: CsvTable): string {
	return cells
		.map((cell) =>
			/["\r\n]/.test(cell) || cell.includes(delimiter)
				? `"${cell.replaceAll('"', '""')}"`
				: cell,
		)
		.join(delimiter);
}

/** The other way round than `decodeCsv`. A byte-order mark is a character of the text. */
function encodeCsv(text: string, encoding: CsvEncoding): Buffer {
	if (encoding === "utf-8") return Buffer.from(text, "utf8");
	const bytes = Buffer.from(text, "utf16le");
	return encoding === "utf-16be" ? bytes.swap16() : bytes;
}

/**
 * Writes a file beside `file` and renames it to that. A file that was there keeps its mode and
 * its owner, and where `file` is a link, what it leads to is replaced.
 */
async function replaceFile(file: string, bytes: Uint8Array): Promise<void> {
	const target = (await orNull(realpath(file))) ?? file;
	const old = await orNull(stat(target));
	const beside = `${target}.${randomBytes(6).toString("hex")}.tmp`;
	const handle = await open(beside, "wx", NEW_FILE_MODE);
	try {
		try {
			await handle.writeFile(bytes);
			if (old !== null) await takeOver(old);
			await handle.sync();
		} finally {
			await handle.close();
		}
		await rename(beside, target);
	} catch (err) {
		await rm(beside, { force: true });
		throw err;
	}

	/** Or the server, which may be another user, could not read the file any more. */
	async function takeOver({ uid, gid, mode }: Stats): Promise<void> {
		const own = await handle.stat();
		if (own.uid !== uid || own.gid !== gid) await handle.chown(uid, gid);
		await handle.chmod(mode & 0o777);
	}
}

/** `null` when there is no such file. */
async function orNull<T>(asked: Promise<T>): Promise<T | null> {
	try {
		return await asked;
	} catch (err) {
		if ((err as NodeJS.ErrnoException)?.code === "ENOENT") return null;
		throw err;
	}
}

function reasonOf(err: unknown): string {
	return err instanceof Error ? err.message : String(err);
}
