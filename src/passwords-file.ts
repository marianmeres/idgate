/**
 * The passwords: `<configDir>/passwords.csv`, one row for each person who has one, with the
 * hash of the password.
 *
 * It is read each time it is asked for, as the people file is, so a hash that is replaced or
 * taken out counts on the next sign-in. It is a file of its own because the people file is a
 * spreadsheet's export, which is passed around and may be written by a script, and a hash of
 * what a person chose is the operator's to keep.
 *
 * A warning tells rows and reasons and never what a cell holds. The cell that is not a hash
 * may be the password itself, put there by mistake.
 *
 * @module
 */

import { join } from "node:path";
import type { CsvTable, RowProblem } from "./csv-table.ts";
import {
	cellOf,
	describeRows,
	findColumn,
	readCsvTable,
	reportOnce,
	unreadRows,
} from "./csv-table.ts";
import { isIdentityId } from "./identity.ts";
import type { IdgateLogger } from "./options.ts";
import { isPasswordHash } from "./passwords.ts";

/** The file's name inside the configuration directory. */
export const PASSWORDS_FILE = "passwords.csv";

/** Whose password a hash is of. */
export interface PasswordRow {
	/** A person's id, as the people file has it. Whether it has it is not known here. */
	id: string;
	/** As `hashPassword` makes it. */
	passwordHash: string;
	/** The row's number in a spreadsheet, for a warning. */
	row: number;
}

// What a column may be called, letter case aside.
export const ID_COLUMN = ["id"];
export const HASH_COLUMN = ["password_hash", "password-hash", "hash"];

/**
 * Every password hash in the file, read now, in file order. Never throws.
 *
 * The first row names the columns, in any order: `id` and `password_hash`. A row is skipped
 * when its id or its hash is not valid, or when an earlier row has the same id, even one
 * that was skipped itself. A quote that is not closed ends the reading, as in the people
 * file.
 *
 * It is read only where people sign in with a password, so a missing file is a warning:
 * nobody can sign in with one. What is wrong is one warning, not repeated until its text
 * changes.
 *
 * @param logger Default: a clog logger named `"idgate"`.
 */
export async function loadPasswords(
	configDir: string,
	logger?: IdgateLogger,
): Promise<PasswordRow[]> {
	const file = join(configDir, PASSWORDS_FILE);
	let passwords: PasswordRow[] = [];
	let problem: string | null;
	try {
		const table = await readCsvTable(file);
		if (table === null) problem = " does not exist";
		else ({ passwords, problem } = readPasswords(table));
	} catch (err) {
		problem = ` cannot be read: ${err instanceof Error ? err.message : String(err)}`;
	}
	const outcome = passwords.length === 0 ? "; nobody can sign in with a password" : "";
	reportOnce(
		file,
		problem === null ? null : `Passwords file ${file}${problem}${outcome}`,
		logger,
	);
	return passwords;
}

/**
 * The hashes of the table, and what is wrong with it as the end of a sentence. When that is
 * `null`, every row of the table is among them.
 */
export function readPasswords(table: CsvTable): {
	passwords: PasswordRow[];
	problem: string | null;
} {
	const idColumn = findColumn(table, ID_COLUMN);
	const hashColumn = findColumn(table, HASH_COLUMN);

	// When the reading stopped at the first row, there are no columns to miss.
	const unread = unreadRows(table);
	if (table.columns.length === 0 && unread.length > 0) {
		return { passwords: [], problem: `: ${describeRows(unread)}` };
	}

	const missing: string[] = [];
	if (idColumn === -1) missing.push('no "id" column');
	if (hashColumn === -1) missing.push('no "password_hash" column');
	if (missing.length > 0) {
		return {
			passwords: [],
			problem: ` has ${missing.join(" and ")} in its first row`,
		};
	}

	const passwords: PasswordRow[] = [];
	const problems: RowProblem[] = [];
	const ids = new Set<string>();
	for (const row of table.rows) {
		const id = cellOf(row, idColumn);
		const passwordHash = cellOf(row, hashColumn);

		let skipped: string | null = null;
		if (!isIdentityId(id)) skipped = "the id is not valid";
		else if (!isPasswordHash(passwordHash))
			skipped = "the password hash is not valid";
		else if (ids.has(id)) skipped = "an earlier row has the same id";
		// A skipped row still claims the id it names.
		ids.add(id);
		if (skipped !== null) {
			problems.push({ row: row.number, reason: `skipped: ${skipped}` });
			continue;
		}
		passwords.push({ id, passwordHash, row: row.number });
	}

	problems.push(...unread);
	// Column names alone are fine: the last password was taken out.
	return {
		passwords,
		problem: problems.length > 0 ? `: ${describeRows(problems)}` : null,
	};
}
