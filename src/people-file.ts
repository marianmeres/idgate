/**
 * The people: `<configDir>/people.csv`, one row for each.
 *
 * It is read each time it is asked for, with no cache and no watcher, so a person whose row
 * is taken out is nobody on the next request. Whatever is wrong with the file, the answer is
 * fewer people, never a guess: a row in doubt lets nobody in.
 *
 * @module
 */

import { join } from "node:path";
import type { CsvTable, RowProblem } from "./csv-table.ts";
import {
	cellOf,
	cleanName,
	describeRows,
	findColumn,
	readCsvTable,
	reportOnce,
	unreadRows,
} from "./csv-table.ts";
import {
	hasInvalidGroup,
	isIdentityId,
	normalizeEmail,
	normalizeGroups,
} from "./identity.ts";
import type { Identity } from "./kit.ts";
import type { IdgateLogger } from "./options.ts";

/** The file's name inside the configuration directory. */
export const PEOPLE_FILE = "people.csv";

// What a column may be called, letter case aside.
const ID_COLUMN = ["id"];
const EMAIL_COLUMN = ["email", "e-mail", "mail"];
const NAME_COLUMN = ["name", "meno"];
const GROUPS_COLUMN = ["groups", "skupiny"];

/**
 * Every person in the file, read now, in file order. Never throws. For the file source,
 * tests and tools.
 *
 * The first row names the columns, in any order: `id` and `email` are needed, `name` and
 * `groups` are not. A row is skipped when its id or its address is not valid, or when an
 * earlier row has either of them, even one that was skipped itself: of two rows that claim
 * the same id, the second may be the wrong person. A quote that is not closed ends the
 * reading: its row and every row after it are skipped, because what they claim is not known.
 *
 * What is wrong is one warning, not repeated until its text changes.
 *
 * @param logger Default: a clog logger named `"idgate"`.
 */
export async function loadPeople(
	configDir: string,
	logger?: IdgateLogger,
): Promise<Identity[]> {
	const file = join(configDir, PEOPLE_FILE);
	let people: Identity[] = [];
	let problem: string | null;
	try {
		const table = await readCsvTable(file);
		if (table === null) problem = " does not exist";
		else ({ people, problem } = readPeople(table));
	} catch (err) {
		problem = ` cannot be read: ${err instanceof Error ? err.message : String(err)}`;
	}
	const outcome = people.length === 0 ? "; nobody can sign in" : "";
	reportOnce(
		file,
		problem === null ? null : `People file ${file}${problem}${outcome}`,
		logger,
	);
	return people;
}

/** The people of the table, and what is wrong with it as the end of a sentence. */
function readPeople(table: CsvTable): { people: Identity[]; problem: string | null } {
	const idColumn = findColumn(table, ID_COLUMN);
	const emailColumn = findColumn(table, EMAIL_COLUMN);
	const nameColumn = findColumn(table, NAME_COLUMN);
	const groupsColumn = findColumn(table, GROUPS_COLUMN);

	// When the reading stopped at the first row, there are no columns to miss.
	const unread = unreadRows(table);
	if (table.columns.length === 0 && unread.length > 0) {
		return { people: [], problem: `: ${describeRows(unread)}` };
	}

	const missing: string[] = [];
	if (idColumn === -1) missing.push('no "id" column');
	if (emailColumn === -1) missing.push('no "email" column');
	if (missing.length > 0) {
		return { people: [], problem: ` has ${missing.join(" and ")} in its first row` };
	}

	const people: Identity[] = [];
	const problems: RowProblem[] = [];
	const ids = new Set<string>();
	const emails = new Set<string>();
	for (const row of table.rows) {
		const id = cellOf(row, idColumn);
		const address = cellOf(row, emailColumn);
		const email = normalizeEmail(address);

		let skipped: string | null = null;
		if (!isIdentityId(id)) skipped = "the id is not valid";
		else if (email === null) skipped = "the address is not valid";
		else if (ids.has(id)) skipped = "an earlier row has the same id";
		else if (emails.has(email)) skipped = "an earlier row has the same address";
		// A skipped row still claims the id and the address it names.
		ids.add(id);
		if (email !== null) emails.add(email);
		if (skipped !== null || email === null) {
			problems.push({ row: row.number, reason: `skipped: ${skipped}` });
			continue;
		}

		const groups = cellOf(row, groupsColumn);
		if (hasInvalidGroup(groups)) {
			problems.push({ row: row.number, reason: "a group name was left out" });
		}
		people.push({
			id,
			kind: "person",
			email,
			// The part before the `@` as it was typed, letter case included.
			name:
				cleanName(cellOf(row, nameColumn)) ||
				address.slice(0, address.indexOf("@")),
			groups: normalizeGroups(groups),
		});
	}

	problems.push(...unread);
	if (problems.length > 0) return { people, problem: `: ${describeRows(problems)}` };
	return { people, problem: people.length === 0 ? " lists nobody" : null };
}
