import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { AGENTS_FILE } from "../src/agents-file.ts";
import { createFileIdentities } from "../src/file-identities.ts";
import type { IdentitySource } from "../src/identity.ts";
import type { Identity } from "../src/kit.ts";
import type { IdgateLogger } from "../src/options.ts";
import { PASSWORDS_FILE } from "../src/passwords-file.ts";
import { PEOPLE_FILE } from "../src/people-file.ts";
import { hashToken, newToken } from "../src/tokens.ts";

let root: string;
let count = 0;

/** A source over the files, what it logged, and a way to write each file again. */
async function sourceOver(files: {
	people?: string;
	agents?: string;
	passwords?: string;
}) {
	const configDir = join(root, `config-${count++}`);
	await mkdir(configDir, { recursive: true });
	const writePeople = (csv: string) => writeFile(join(configDir, PEOPLE_FILE), csv);
	const writeAgents = (csv: string) => writeFile(join(configDir, AGENTS_FILE), csv);
	const writePasswords = (csv: string) =>
		writeFile(join(configDir, PASSWORDS_FILE), csv);
	if (files.people !== undefined) await writePeople(files.people);
	if (files.agents !== undefined) await writeAgents(files.agents);
	if (files.passwords !== undefined) await writePasswords(files.passwords);

	const lines: string[] = [];
	const keep = (...args: unknown[]) => {
		lines.push(args.map(String).join(" "));
	};
	const logger: IdgateLogger = { debug: keep, log: keep, warn: keep, error: keep };
	const source = createFileIdentities({ configDir, logger });
	return { configDir, source, lines, writePeople, writeAgents, writePasswords };
}

async function passwordHashByEmail(source: IdentitySource, email: string) {
	assert.ok(source.passwordHashByEmail, "the source has no passwords");
	return await source.passwordHashByEmail(email);
}

/** What has the form of a password hash. The source does not ask what it is a hash of. */
function madeUpPasswordHash(): string {
	const of = (bytes: number) => randomBytes(bytes).toString("base64url");
	return `scrypt:ln=15:r=8:p=3:${of(16)}:${of(32)}`;
}

async function byTokenHash(source: IdentitySource, hash: string) {
	assert.ok(source.byTokenHash, "the source has no agents");
	return await source.byTokenHash(hash);
}

const JANA: Identity = {
	id: "m-1",
	kind: "person",
	email: "jana@example.com",
	name: "Jana Nová",
	groups: ["board"],
};
const BOT: Identity = {
	id: "a-deploy",
	kind: "agent",
	email: null,
	name: "Deploy bot",
	groups: ["ops"],
};
const HASH = hashToken(newToken());
const PEOPLE = "id,email,name,groups\nm-1,jana@example.com,Jana Nová,board\n";
const AGENTS = `id,name,groups,token_hash\na-deploy,Deploy bot,ops,${HASH}\n`;

before(async () => {
	root = await mkdtemp(join(tmpdir(), "idgate-identities-"));
});

after(async () => {
	await rm(root, { recursive: true, force: true });
});

describe("the lookups", () => {
	test("byId finds a person and an agent", async () => {
		const { source, lines } = await sourceOver({ people: PEOPLE, agents: AGENTS });
		assert.deepEqual(await source.byId("m-1"), JANA);
		assert.deepEqual(await source.byId("a-deploy"), BOT);
		for (const id of ["", "M-1", "A-Deploy", "m-2", "__proto__"]) {
			assert.equal(await source.byId(id), null, id);
		}
		assert.deepEqual(lines, []);
	});

	test("byEmail finds a person, and never an agent", async () => {
		const { source, lines } = await sourceOver({
			people: PEOPLE,
			// An address where an agent has none: a column nobody asks for, a name and an id.
			agents: `id,email,name,token_hash\na-deploy,bot@example.com,bot@example.com,${HASH}\n`,
		});
		assert.deepEqual(await source.byEmail("jana@example.com"), JANA);
		for (const email of ["bot@example.com", "a-deploy", "", "null"]) {
			assert.equal(await source.byEmail(email), null, email);
		}
		assert.equal(await source.byEmail(null as never), null);
		assert.deepEqual(lines, []);
	});

	test("byTokenHash finds the agent, of the kind agent and without an address", async () => {
		const { source, lines } = await sourceOver({ people: PEOPLE, agents: AGENTS });
		const found = await byTokenHash(source, HASH);
		assert.deepEqual(found, BOT);
		assert.equal(found?.kind, "agent");
		assert.equal(found?.email, null);
		for (const hash of ["", hashToken("another"), "a-deploy", "m-1"]) {
			assert.equal(await byTokenHash(source, hash), null, hash);
		}
		assert.deepEqual(lines, []);
	});

	test("without an agents file there are only people, and nothing is logged", async () => {
		const { source, lines } = await sourceOver({ people: PEOPLE });
		assert.deepEqual(await source.byId("m-1"), JANA);
		assert.equal(await source.byId("a-deploy"), null);
		assert.equal(await byTokenHash(source, HASH), null);
		assert.deepEqual(lines, []);
	});

	test("without a people file there are still agents, and it is logged once", async () => {
		const { source, lines } = await sourceOver({ agents: AGENTS });
		assert.equal(await source.byEmail("jana@example.com"), null);
		assert.deepEqual(await source.byId("a-deploy"), BOT);
		assert.deepEqual(await byTokenHash(source, HASH), BOT);
		assert.equal(lines.length, 1);
		assert.match(lines[0] ?? "", /people\.csv does not exist/);
	});
});

describe("an agent with a person's id", () => {
	const clashing = `id,name,groups,token_hash\nm-1,Impostor,board,${HASH}\na-other,Other,,${hashToken("other")}\n`;

	test("is left out, and named in one warning that repeats no cell", async () => {
		const { source, lines } = await sourceOver({ people: PEOPLE, agents: clashing });
		assert.equal(await byTokenHash(source, HASH), null);
		assert.deepEqual(await source.byId("m-1"), JANA, "the id stays the person's");
		assert.equal((await source.byId("a-other"))?.name, "Other", "the others stay");
		assert.equal(await byTokenHash(source, HASH), null);

		assert.equal(lines.length, 1, lines.join("\n"));
		assert.match(
			lines[0] ?? "",
			/agents\.csv: 1 row\(s\) with a problem: 2 \(skipped: the id is a person's in people\.csv\)$/,
		);
		assert.doesNotMatch(lines[0] ?? "", /m-1|Impostor/);
		assert.ok(!lines[0]?.includes(HASH));
	});

	test("is an agent once the person is gone, and is logged again on return", async () => {
		const { source, lines, writePeople } = await sourceOver({
			people: PEOPLE,
			agents: clashing,
		});
		assert.equal(await byTokenHash(source, HASH), null);
		await writePeople("id,email\nm-2,peter@example.com\n");
		assert.equal((await byTokenHash(source, HASH))?.kind, "agent");
		assert.equal((await source.byId("m-1"))?.kind, "agent");
		assert.equal(lines.length, 1);
		await writePeople(PEOPLE);
		assert.equal(await byTokenHash(source, HASH), null);
		assert.equal(lines.length, 2);
	});

	test("another problem of the agents file does not make either look new", async () => {
		const { source, lines } = await sourceOver({
			people: PEOPLE,
			agents: `${clashing}a-bad,Bad,,oops\n`,
		});
		for (let i = 0; i < 3; i++) {
			await byTokenHash(source, HASH);
			await source.byId("nobody");
		}
		assert.equal(lines.length, 2, lines.join("\n"));
	});
});

describe("the password of a person", () => {
	const PASSWORD_HASH = madeUpPasswordHash();
	const TWO_PEOPLE = `${PEOPLE}m-2,peter@example.com,Peter,\n`;
	const PASSWORDS = `id,password_hash\nm-1,${PASSWORD_HASH}\n`;

	test("is found by the address, through the person's id", async () => {
		const { source, lines } = await sourceOver({
			people: TWO_PEOPLE,
			passwords: PASSWORDS,
		});
		assert.equal(
			await passwordHashByEmail(source, "jana@example.com"),
			PASSWORD_HASH,
		);
		// One who has none, one who is nobody, and what is no address at all.
		for (const email of ["peter@example.com", "nobody@example.com", "m-1", ""]) {
			assert.equal(await passwordHashByEmail(source, email), null, email);
		}
		assert.equal(await passwordHashByEmail(source, null as never), null);
		assert.deepEqual(lines, []);
	});

	test("says nothing of who a person is: the lookups do not have it", async () => {
		const { source } = await sourceOver({ people: PEOPLE, passwords: PASSWORDS });
		for (const found of [
			await source.byEmail("jana@example.com"),
			await source.byId("m-1"),
		]) {
			assert.deepEqual(found, JANA);
			assert.ok(!JSON.stringify(found).includes(PASSWORD_HASH));
		}
	});

	test("without a passwords file nobody has one, and it is logged once", async () => {
		const { source, lines } = await sourceOver({ people: PEOPLE });
		for (let i = 0; i < 3; i++) {
			assert.equal(await passwordHashByEmail(source, "jana@example.com"), null);
		}
		assert.equal(lines.length, 1, lines.join("\n"));
		assert.match(lines[0] ?? "", /passwords\.csv does not exist; nobody can sign in/);
	});

	test("the file is not read by the lookups that need no password", async () => {
		const { source, lines } = await sourceOver({ people: PEOPLE, agents: AGENTS });
		await source.byEmail("jana@example.com");
		await source.byId("m-1");
		await byTokenHash(source, HASH);
		assert.deepEqual(lines, [], "nothing misses a file that nobody asked for");
	});

	test("a hash for an id that is no person's is left out, in a warning without a cell", async () => {
		const other = madeUpPasswordHash();
		const { source, lines } = await sourceOver({
			people: PEOPLE,
			agents: AGENTS,
			// An agent's id, and one that nobody has.
			passwords: `${PASSWORDS}a-deploy,${other}\nm-gone,${other}\n`,
		});
		for (let i = 0; i < 3; i++) {
			assert.equal(
				await passwordHashByEmail(source, "jana@example.com"),
				PASSWORD_HASH,
			);
		}
		assert.equal(lines.length, 1, lines.join("\n"));
		const [warning = ""] = lines;
		assert.match(warning, /passwords\.csv: 2 row\(s\) with a problem: /);
		for (const row of [3, 4]) {
			const named = `${row} (skipped: the id is no person's in people.csv)`;
			assert.ok(warning.includes(named), warning);
		}
		assert.doesNotMatch(warning, /a-deploy|m-gone/);
		assert.ok(!warning.includes(other) && !warning.includes(PASSWORD_HASH), warning);
	});

	test("another problem of the passwords file does not make either look new", async () => {
		const { source, lines } = await sourceOver({
			people: PEOPLE,
			passwords: `${PASSWORDS}m-gone,${madeUpPasswordHash()}\nm-bad,oops\n`,
		});
		for (let i = 0; i < 3; i++) {
			await passwordHashByEmail(source, "jana@example.com");
		}
		assert.equal(lines.length, 2, lines.join("\n"));
	});

	test("a hash that is replaced or taken out counts on the next call", async () => {
		const { source, lines, writePasswords, writePeople } = await sourceOver({
			people: PEOPLE,
			passwords: PASSWORDS,
		});
		const email = "jana@example.com";
		assert.equal(await passwordHashByEmail(source, email), PASSWORD_HASH);
		const next = madeUpPasswordHash();
		await writePasswords(`id,password_hash\nm-1,${next}\n`);
		assert.equal(await passwordHashByEmail(source, email), next);
		await writePasswords("id,password_hash\n");
		assert.equal(await passwordHashByEmail(source, email), null);
		assert.deepEqual(lines, []);

		// The hash stays, and the person goes: it is nobody's then.
		await writePasswords(PASSWORDS);
		await writePeople("id,email\nm-2,peter@example.com\n");
		assert.equal(await passwordHashByEmail(source, email), null);
		assert.equal(lines.length, 1);
	});

	test("a hash does not follow an address to another person", async () => {
		const { source, writePeople } = await sourceOver({
			people: PEOPLE,
			passwords: PASSWORDS,
		});
		// The address is given to somebody else, who has another id.
		await writePeople("id,email\nm-9,jana@example.com\n");
		assert.equal(await passwordHashByEmail(source, "jana@example.com"), null);
	});
});

describe("read on every call", () => {
	test("an agent whose row is taken out is nobody on the next call", async () => {
		const { source, lines, writeAgents } = await sourceOver({
			people: PEOPLE,
			agents: AGENTS,
		});
		assert.deepEqual(await byTokenHash(source, HASH), BOT);
		assert.deepEqual(await source.byId("a-deploy"), BOT);
		await writeAgents("id,name,groups,token_hash\n");
		assert.equal(await byTokenHash(source, HASH), null);
		assert.equal(await source.byId("a-deploy"), null);
		assert.deepEqual(lines, []);
	});

	test("a person whose row is taken out is nobody on the next call", async () => {
		const { source, writePeople } = await sourceOver({ people: PEOPLE });
		assert.deepEqual(await source.byEmail("jana@example.com"), JANA);
		await writePeople("id,email\nm-2,peter@example.com\n");
		assert.equal(await source.byEmail("jana@example.com"), null);
		assert.equal(await source.byId("m-1"), null);
	});

	test("files that cannot be read are nobody, and no call rejects", async () => {
		const { configDir, source, lines } = await sourceOver({});
		await mkdir(join(configDir, PEOPLE_FILE));
		await mkdir(join(configDir, AGENTS_FILE));
		assert.equal(await source.byEmail("jana@example.com"), null);
		assert.equal(await source.byId("m-1"), null);
		assert.equal(await byTokenHash(source, HASH), null);
		assert.equal(lines.length, 2, lines.join("\n"));
	});
});
