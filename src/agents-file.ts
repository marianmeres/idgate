/**
 * The agents: `<configDir>/agents.csv`, one row for each, with the hash of its access token.
 *
 * It is read each time it is asked for, as the people file is, so taking a row out takes the
 * token back on the next request. Unlike the people file it may be missing: an instance
 * without agents is an ordinary one.
 *
 * A warning tells rows and reasons and never what a cell holds. The cell that is not a hash
 * may be the token itself, put there by mistake.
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
import { hasInvalidGroup, isIdentityId, normalizeGroups } from "./identity.ts";
import type { Identity } from "./kit.ts";
import type { IdgateLogger } from "./options.ts";
import { isTokenHash } from "./tokens.ts";

/** The file's name inside the configuration directory. */
export const AGENTS_FILE = "agents.csv";

/** An agent, and what its token is known by. */
export interface AgentRow {
	/** Of the kind `agent`, so without an address. */
	identity: Identity;
	/** In lower case, whatever it is in the file. */
	tokenHash: string;
	/** The row's number in a spreadsheet, for a warning: it may not tell the id. */
	row: number;
}

// What a column may be called, letter case aside.
const ID_COLUMN = ["id"];
const NAME_COLUMN = ["name"];
const GROUPS_COLUMN = ["groups"];
const HASH_COLUMN = ["token_hash", "token-hash", "hash"];

/**
 * Every agent in the file, read now, in file order. Never throws.
 *
 * The first row names the columns, in any order: `id` and `token_hash` are needed, `name`
 * and `groups` are not. A row is skipped when its id or its hash is not valid, or when an
 * earlier row has either of them, even one that was skipped itself: of two rows that claim
 * the same token, the second may be the wrong agent. A quote that is not closed ends the
 * reading, as in the people file.
 *
 * A missing file is no agents and nothing to log. What is wrong with one that is there is one
 * warning, not repeated until its text changes. Whether an id is also a person's is not
 * known here: the file source looks at both files.
 *
 * @param logger Default: a clog logger named `"idgate"`.
 */
export async function loadAgents(
	configDir: string,
	logger?: IdgateLogger,
): Promise<AgentRow[]> {
	const file = join(configDir, AGENTS_FILE);
	let agents: AgentRow[] = [];
	let problem: string | null = null;
	try {
		const table = await readCsvTable(file);
		if (table !== null) ({ agents, problem } = readAgents(table));
	} catch (err) {
		problem = ` cannot be read: ${err instanceof Error ? err.message : String(err)}`;
	}
	const outcome = agents.length === 0 ? "; there are no agents" : "";
	reportOnce(
		file,
		problem === null ? null : `Agents file ${file}${problem}${outcome}`,
		logger,
	);
	return agents;
}

/** The agents of the table, and what is wrong with it as the end of a sentence. */
function readAgents(table: CsvTable): { agents: AgentRow[]; problem: string | null } {
	const idColumn = findColumn(table, ID_COLUMN);
	const nameColumn = findColumn(table, NAME_COLUMN);
	const groupsColumn = findColumn(table, GROUPS_COLUMN);
	const hashColumn = findColumn(table, HASH_COLUMN);

	// When the reading stopped at the first row, there are no columns to miss.
	const unread = unreadRows(table);
	if (table.columns.length === 0 && unread.length > 0) {
		return { agents: [], problem: `: ${describeRows(unread)}` };
	}

	const missing: string[] = [];
	if (idColumn === -1) missing.push('no "id" column');
	if (hashColumn === -1) missing.push('no "token_hash" column');
	if (missing.length > 0) {
		return { agents: [], problem: ` has ${missing.join(" and ")} in its first row` };
	}

	const agents: AgentRow[] = [];
	const problems: RowProblem[] = [];
	const ids = new Set<string>();
	const hashes = new Set<string>();
	for (const row of table.rows) {
		const id = cellOf(row, idColumn);
		const hashCell = cellOf(row, hashColumn);
		const tokenHash = isTokenHash(hashCell) ? hashCell.toLowerCase() : null;

		let skipped: string | null = null;
		if (!isIdentityId(id)) skipped = "the id is not valid";
		else if (tokenHash === null) skipped = "the token hash is not valid";
		else if (ids.has(id)) skipped = "an earlier row has the same id";
		else if (hashes.has(tokenHash))
			skipped = "an earlier row has the same token hash";
		// A skipped row still claims the id and the hash it names.
		ids.add(id);
		if (tokenHash !== null) hashes.add(tokenHash);
		if (skipped !== null || tokenHash === null) {
			problems.push({ row: row.number, reason: `skipped: ${skipped}` });
			continue;
		}

		const groups = cellOf(row, groupsColumn);
		if (hasInvalidGroup(groups)) {
			problems.push({ row: row.number, reason: "a group name was left out" });
		}
		agents.push({
			identity: {
				id,
				kind: "agent",
				email: null,
				name: cleanName(cellOf(row, nameColumn)) || id,
				groups: normalizeGroups(groups),
			},
			tokenHash,
			row: row.number,
		});
	}

	problems.push(...unread);
	// Column names alone are fine: the last agent was taken out.
	return {
		agents,
		problem: problems.length > 0 ? `: ${describeRows(problems)}` : null,
	};
}
