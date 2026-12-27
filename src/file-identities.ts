/**
 * The identity source of an instance that was given none: the people file, the agents file
 * and the passwords file of its configuration directory.
 *
 * @module
 */

import { join } from "node:path";
import type { AgentRow } from "./agents-file.ts";
import { AGENTS_FILE, loadAgents } from "./agents-file.ts";
import { describeRows, reportOnce } from "./csv-table.ts";
import type { IdentitySource } from "./identity.ts";
import type { Identity } from "./kit.ts";
import type { IdgateLogger } from "./options.ts";
import { loadPasswords, PASSWORDS_FILE } from "./passwords-file.ts";
import { loadPeople, PEOPLE_FILE } from "./people-file.ts";

/**
 * The default source: `people.csv`, `agents.csv` and `passwords.csv` of `configDir`, read on
 * every call.
 *
 * People and agents share one set of ids, and a person comes first: an agent whose id is a
 * person's is nobody, or it would be handed what that person owns. A password belongs to a
 * person, by the id: a hash for any other id is left out, and named in a warning.
 *
 * It never rejects. A file that cannot be read holds nobody, and is logged.
 *
 * @param o.logger Default: a clog logger named `"idgate"`.
 */
export function createFileIdentities(o: {
	configDir: string;
	logger?: IdgateLogger;
}): IdentitySource {
	const { configDir, logger } = o;
	const agentsFile = join(configDir, AGENTS_FILE);
	// This warning is about the two files together. It is remembered apart from what is
	// wrong with the agents file alone, or each would make the other look new every time.
	const bothFiles = `${agentsFile} and ${PEOPLE_FILE}`;
	const passwordsFile = join(configDir, PASSWORDS_FILE);
	const passwordsAndPeople = `${passwordsFile} and ${PEOPLE_FILE}`;

	/** The agents that `people` leave: those with an id of their own. */
	async function agentsBeside(people: readonly Identity[]): Promise<AgentRow[]> {
		const taken = new Set(people.map(({ id }) => id));
		const agents: AgentRow[] = [];
		const clashes: AgentRow[] = [];
		for (const agent of await loadAgents(configDir, logger)) {
			(taken.has(agent.identity.id) ? clashes : agents).push(agent);
		}
		const problems = clashes.map(({ row }) => ({
			row,
			reason: `skipped: the id is a person's in ${PEOPLE_FILE}`,
		}));
		reportOnce(
			bothFiles,
			problems.length === 0
				? null
				: `Agents file ${agentsFile}: ${describeRows(problems)}`,
			logger,
		);
		return agents;
	}

	/** The password hashes of `people`, by id. A hash for any other id is reported. */
	async function passwordsOf(
		people: readonly Identity[],
	): Promise<Map<string, string>> {
		const ids = new Set(people.map(({ id }) => id));
		const hashes = new Map<string, string>();
		const problems: { row: number; reason: string }[] = [];
		for (const { id, passwordHash, row } of await loadPasswords(configDir, logger)) {
			if (ids.has(id)) hashes.set(id, passwordHash);
			else
				problems.push({
					row,
					reason: `skipped: the id is no person's in ${PEOPLE_FILE}`,
				});
		}
		reportOnce(
			passwordsAndPeople,
			problems.length === 0
				? null
				: `Passwords file ${passwordsFile}: ${describeRows(problems)}`,
			logger,
		);
		return hashes;
	}

	return {
		async byEmail(email) {
			const people = await loadPeople(configDir, logger);
			return people.find((person) => person.email === email) ?? null;
		},
		async byId(id) {
			const people = await loadPeople(configDir, logger);
			const person = people.find((person) => person.id === id);
			if (person) return person;
			const agents = await agentsBeside(people);
			return agents.find(({ identity }) => identity.id === id)?.identity ?? null;
		},
		async byTokenHash(hash) {
			const agents = await agentsBeside(await loadPeople(configDir, logger));
			return agents.find(({ tokenHash }) => tokenHash === hash)?.identity ?? null;
		},
		// Both files are read for every address, so the work does not tell whose it is.
		async passwordHashByEmail(email) {
			const people = await loadPeople(configDir, logger);
			const hashes = await passwordsOf(people);
			const person = people.find((person) => person.email === email);
			return (person && hashes.get(person.id)) ?? null;
		},
	};
}
