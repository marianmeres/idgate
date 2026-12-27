import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import type { AgentRow } from "../src/agents-file.ts";
import { AGENTS_FILE, loadAgents } from "../src/agents-file.ts";
import type { IdgateLogger } from "../src/options.ts";
import { hashToken, newToken } from "../src/tokens.ts";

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

/** A configuration directory of its own for each call, with `csv` as its agents file. */
async function configDir(csv?: string | Uint8Array): Promise<string> {
	const dir = join(root, `config-${count++}`);
	await mkdir(dir, { recursive: true });
	if (csv !== undefined) await writeFile(join(dir, AGENTS_FILE), csv);
	return dir;
}

async function agentsOf(
	csv: string | Uint8Array,
	logger: IdgateLogger = recorder(),
): Promise<AgentRow[]> {
	return await loadAgents(await configDir(csv), logger);
}

/** The agents of `csv`, which must come with one warning and no other line. */
async function warned(csv: string): Promise<{ agents: AgentRow[]; warning: string }> {
	const logger = recorder();
	const agents = await agentsOf(csv, logger);
	assert.equal(logger.warnings.length, 1, `warnings: ${logger.warnings.join("\n")}`);
	assert.deepEqual(logger.lines, logger.warnings);
	return { agents, warning: logger.warnings[0] ?? "" };
}

const agent = (
	row: number,
	id: string,
	tokenHash: string,
	name = id,
	groups: string[] = [],
): AgentRow => ({
	identity: { id, kind: "agent", email: null, name, groups },
	tokenHash,
	row,
});

const idsOf = (agents: AgentRow[]) => agents.map(({ identity }) => identity.id);

const HASH_1 = hashToken("made up, the first");
const HASH_2 = hashToken("made up, the second");
const HASH_3 = hashToken("made up, the third");

before(async () => {
	root = await mkdtemp(join(tmpdir(), "idgate-agents-"));
});

after(async () => {
	await rm(root, { recursive: true, force: true });
});

describe("reading the file", () => {
	test("every agent, in file order, without an address", async () => {
		const logger = recorder();
		const agents = await agentsOf(
			`id,name,groups,token_hash\na-deploy,Deploy bot,"ops, Staff",${HASH_1}\na-report,Report bot,,${HASH_2}\n`,
			logger,
		);
		assert.deepEqual(agents, [
			agent(2, "a-deploy", HASH_1, "Deploy bot", ["ops", "staff"]),
			agent(3, "a-report", HASH_2, "Report bot"),
		]);
		assert.deepEqual(logger.lines, [], "nothing is wrong with it");
	});

	test("a byte-order mark, semicolons, stray whitespace and blank rows", async () => {
		const logger = recorder();
		const agents = await agentsOf(
			`﻿\r\n Token_Hash ; ID ;name\r\n;;\r\n ${HASH_1} ; a-deploy ; Deploy   bot \r\n`,
			logger,
		);
		assert.deepEqual(agents, [agent(4, "a-deploy", HASH_1, "Deploy bot")]);
		assert.deepEqual(logger.lines, []);
	});

	test("each name of the hash's column is known, letter case aside", async () => {
		for (const column of ["token_hash", "token-hash", "hash", "TOKEN_HASH", "Hash"]) {
			const agents = await agentsOf(`id\t${column}\na-deploy\t${HASH_1}\n`);
			assert.deepEqual(agents, [agent(2, "a-deploy", HASH_1)], column);
		}
	});

	test("the name is the id when the cell is empty, or when there is none", async () => {
		const logger = recorder();
		const agents = await agentsOf(
			`id,token_hash,name\na-1,${HASH_1},\na-2,${HASH_2}, \u0007 \na-3,${HASH_3}\n`,
			logger,
		);
		assert.deepEqual(
			agents.map(({ identity }) => identity.name),
			["a-1", "a-2", "a-3"],
		);
		assert.deepEqual(logger.lines, []);
	});

	test("without an id or a hash column there are no agents, and it says which", async () => {
		const noHash = await warned("id,name\na-deploy,Deploy bot\n");
		assert.deepEqual(noHash.agents, []);
		assert.match(noHash.warning, /agents\.csv has no "token_hash" column/);
		assert.match(noHash.warning, /there are no agents/);
		assert.doesNotMatch(noHash.warning, /"id"/);

		const noId = await warned(`name,token_hash\nDeploy bot,${HASH_1}\n`);
		assert.deepEqual(noId.agents, []);
		assert.match(noId.warning, /has no "id" column/);
		assert.doesNotMatch(noId.warning, /"token_hash"/);
	});

	test("a file without column names is not read by position, nor repeated", async () => {
		const token = newToken();
		const { agents, warning } = await warned(`a-deploy,Deploy bot,ops,${token}\n`);
		assert.deepEqual(agents, []);
		assert.match(warning, /no "id" column and no "token_hash" column/);
		assert.ok(!warning.includes(token) && !warning.includes("a-deploy"), warning);
	});
});

describe("the rows", () => {
	test("a hash in upper case is found by the lower-case one", async () => {
		const token = newToken();
		const logger = recorder();
		const agents = await agentsOf(
			`id,token_hash\na-deploy,${hashToken(token).toUpperCase()}\n`,
			logger,
		);
		const found = agents.find(({ tokenHash }) => tokenHash === hashToken(token));
		assert.equal(found?.identity.id, "a-deploy");
		assert.deepEqual(logger.lines, []);
	});

	test("one with a token in place of its hash is skipped, and no line holds it", async () => {
		const token = newToken();
		const { agents, warning } = await warned(
			`id,token_hash\na-deploy,${token}\na-report,${HASH_1}\na-none,\n`,
		);
		assert.deepEqual(idsOf(agents), ["a-report"]);
		assert.match(warning, /2 row\(s\) with a problem/);
		for (const row of [2, 4]) {
			const named = `${row} (skipped: the token hash is not valid)`;
			assert.ok(warning.includes(named), warning);
		}
		// `warned` has seen that the warning is the only line.
		assert.ok(!warning.toLowerCase().includes(token.toLowerCase()), warning);
		assert.ok(!warning.includes(token.slice(4, 16)), "nor a part of it");
	});

	test("no cell of a row with a problem is repeated, whichever it is", async () => {
		const [first, second, third] = [newToken(), newToken(), newToken()];
		const { agents, warning } = await warned(
			`id,name,groups,token_hash\n${first} ,x,,${first}\n ${second}!,x,,${HASH_1}\na-1,x,${third}!,${HASH_2}\n`,
		);
		assert.deepEqual(idsOf(agents), ["a-1"]);
		assert.match(warning, /3 \(skipped: the id is not valid\)/);
		assert.match(warning, /4 \(a group name was left out\)/);
		for (const token of [first, second, third]) {
			assert.ok(!warning.toLowerCase().includes(token.toLowerCase()), warning);
		}
	});

	test("one without a valid id is skipped and named", async () => {
		const { agents, warning } = await warned(
			`id,token_hash\n,${HASH_1}\na 1,${HASH_2}\na-3,${HASH_3}\n`,
		);
		assert.deepEqual(agents, [agent(4, "a-3", HASH_3)]);
		for (const row of [2, 3]) {
			assert.ok(warning.includes(`${row} (skipped: the id is not valid)`), warning);
		}
		assert.doesNotMatch(warning, /there are no agents/);
	});

	test("of two with one hash, the first wins, letter case aside", async () => {
		const { agents, warning } = await warned(
			`id,token_hash\na-1,${HASH_1}\na-2,${HASH_1.toUpperCase()}\n`,
		);
		assert.deepEqual(agents, [agent(2, "a-1", HASH_1)]);
		assert.match(
			warning,
			/1 row\(s\).*3 \(skipped: an earlier row has the same token hash\)/,
		);
	});

	test("of two with one id, the first wins", async () => {
		const { agents, warning } = await warned(
			`id,token_hash\na-1,${HASH_1}\na-1,${HASH_2}\nA-1,${HASH_3}\n`,
		);
		assert.deepEqual(agents, [agent(2, "a-1", HASH_1), agent(4, "A-1", HASH_3)]);
		assert.match(
			warning,
			/1 row\(s\).*3 \(skipped: an earlier row has the same id\)/,
		);
	});

	test("a skipped row still claims its id and its hash", async () => {
		const sameId = await warned(`id,token_hash\na-1,oops\na-1,${HASH_1}\n`);
		assert.deepEqual(sameId.agents, []);
		assert.match(sameId.warning, /2 row\(s\).*; there are no agents$/);

		const sameHash = await warned(
			`id,token_hash\na 1,${HASH_1}\na-2,${HASH_1.toUpperCase()}\n`,
		);
		assert.deepEqual(sameHash.agents, []);
	});

	test("a bad group name is left out and reported, and the row stays", async () => {
		const { agents, warning } = await warned(
			`id,token_hash,groups\na-1,${HASH_1},ops správa Board\n`,
		);
		assert.deepEqual(agents, [agent(2, "a-1", HASH_1, "a-1", ["ops", "board"])]);
		assert.match(warning, /2 \(a group name was left out\)/);
		assert.doesNotMatch(warning, /skipped|no agents/);
	});
});

describe("a quote that is not closed", () => {
	const STOPPED = "(skipped, with every row after it: a quote is not closed)";

	test("ends the reading at its row, and the agents before it stay", async () => {
		const { agents, warning } = await warned(
			`id;name;groups;token_hash\na-1;One;ops;${HASH_1}\na-2;"Two;ops;${HASH_2}\na-3;Three;ops;${hashToken("made up, the third")}\n`,
		);
		assert.deepEqual(agents, [agent(2, "a-1", HASH_1, "One", ["ops"])]);
		assert.ok(warning.endsWith(`: 1 row(s) with a problem: 3 ${STOPPED}`), warning);
	});

	test("makes no hash of another row a part of an agent's name", async () => {
		// With the name in the last column the row itself is a whole one, and read leniently
		// its agent would be named after the rows below, their hashes included.
		const logger = recorder();
		const agents = await agentsOf(
			`id;token_hash;name\na-1;${HASH_1};"One bot\na-2;${HASH_2};Two bot\n`,
			logger,
		);
		assert.deepEqual(agents, []);
		assert.equal(logger.warnings.length, 1);
		assert.ok(
			logger.warnings[0]?.endsWith(`: 2 ${STOPPED}; there are no agents`),
			logger.warnings[0],
		);
		for (const line of logger.lines) {
			assert.equal(line.includes(HASH_1) || line.includes(HASH_2), false, line);
		}
	});
});

describe("read now, and never throwing", () => {
	test("a missing file is no agents, and nothing is logged", async () => {
		const logger = recorder();
		assert.deepEqual(await loadAgents(await configDir(), logger), []);
		assert.deepEqual(await loadAgents(join(root, "nowhere"), logger), []);
		assert.deepEqual(logger.lines, []);
	});

	test("a file that cannot be read is no agents, with one warning", async () => {
		const logger = recorder();
		const dir = await configDir();
		await mkdir(join(dir, AGENTS_FILE));
		assert.deepEqual(await loadAgents(dir, logger), []);
		assert.deepEqual(await loadAgents(dir, logger), []);
		assert.equal(logger.warnings.length, 1);
		assert.match(
			logger.warnings[0] ?? "",
			/agents\.csv cannot be read: .*; there are no agents/,
		);
	});

	test("column names alone are no agents and no problem; an empty file is one", async () => {
		const logger = recorder();
		assert.deepEqual(await agentsOf("id,name,groups,token_hash\n", logger), []);
		assert.deepEqual(logger.lines, []);

		const { agents, warning } = await warned("");
		assert.deepEqual(agents, []);
		assert.match(warning, /no "id" column and no "token_hash" column/);
	});

	test("a change shows on the next call, and a warning only when its text changes", async () => {
		const logger = recorder();
		const dir = await configDir(`id,token_hash\na-1,${HASH_1}\na-2,oops\n`);
		const file = join(dir, AGENTS_FILE);
		assert.deepEqual(idsOf(await loadAgents(dir, logger)), ["a-1"]);
		assert.deepEqual(idsOf(await loadAgents(dir, logger)), ["a-1"]);
		assert.equal(logger.warnings.length, 1);

		await writeFile(file, `id,token_hash\na-2,${HASH_2}\n`);
		assert.deepEqual(idsOf(await loadAgents(dir, logger)), ["a-2"]);
		assert.equal(logger.warnings.length, 1);

		await rm(file);
		assert.deepEqual(await loadAgents(dir, logger), []);
		assert.equal(logger.warnings.length, 1, "taking the file away is no problem");

		await writeFile(file, `id,token_hash\na-1,${HASH_1}\na-2,oops\n`);
		await loadAgents(dir, logger);
		assert.equal(logger.warnings.length, 2, "a problem that returns is logged again");
	});
});
