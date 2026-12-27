import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import type { Identity } from "../src/kit.ts";
import type { IdgateLogger } from "../src/options.ts";
import { loadPeople, PEOPLE_FILE } from "../src/people-file.ts";

type Recorder = IdgateLogger & { warnings: string[] };

/** Keeps the warnings it is given, and nothing else. */
function recorder(): Recorder {
	const warnings: string[] = [];
	return {
		warnings,
		debug: () => {},
		log: () => {},
		warn: (...args: unknown[]) => {
			warnings.push(args.map(String).join(" "));
		},
		error: () => {},
	};
}

let root: string;
let count = 0;

/** A configuration directory of its own for each call, with `csv` as its people file. */
async function configDir(csv?: string | Uint8Array): Promise<string> {
	const dir = join(root, `config-${count++}`);
	await mkdir(dir, { recursive: true });
	if (csv !== undefined) await writeFile(join(dir, PEOPLE_FILE), csv);
	return dir;
}

async function peopleOf(
	csv: string | Uint8Array,
	logger: IdgateLogger = recorder(),
): Promise<Identity[]> {
	return await loadPeople(await configDir(csv), logger);
}

/** The people of `csv`, which must come with exactly one warning. */
async function warned(csv: string): Promise<{ people: Identity[]; warning: string }> {
	const logger = recorder();
	const people = await peopleOf(csv, logger);
	assert.equal(logger.warnings.length, 1, `warnings: ${logger.warnings.join("\n")}`);
	return { people, warning: logger.warnings[0] ?? "" };
}

const person = (
	id: string,
	email: string,
	name: string,
	groups: string[] = [],
): Identity => ({ id, kind: "person", email, name, groups });

const JANA = person("m-1", "jana@example.com", "Jana Nová", ["board"]);
const PETER = person("m-2", "peter@example.com", "Peter");

before(async () => {
	root = await mkdtemp(join(tmpdir(), "idgate-people-"));
});

after(async () => {
	await rm(root, { recursive: true, force: true });
});

describe("reading the file", () => {
	test("a byte-order mark and semicolons", async () => {
		const logger = recorder();
		const people = await peopleOf(
			"﻿id;email;name;groups\r\nm-1;jana@example.com;Jana Nová;board\r\nm-2;peter@example.com;Peter;\r\n",
			logger,
		);
		assert.deepEqual(people, [JANA, PETER]);
		assert.deepEqual(logger.warnings, [], "nothing is wrong with it");
	});

	test("commas, with quoted cells that hold a comma, a quote and a line break", async () => {
		const people = await peopleOf(
			'id,email,name,groups\nm-1,jana@example.com,"Nová, Jana","board, staff"\nm-2,peter@example.com,"Peter ""P""\nMalý",\n',
		);
		assert.deepEqual(people, [
			person("m-1", "jana@example.com", "Nová, Jana", ["board", "staff"]),
			person("m-2", "peter@example.com", 'Peter "P" Malý'),
		]);
	});

	test("tabs", async () => {
		const people = await peopleOf(
			"id\temail\tname\tgroups\nm-1\tjana@example.com\tJana Nová\tboard\nm-2\tpeter@example.com\tPeter\n",
		);
		assert.deepEqual(people, [JANA, PETER]);
	});

	test("a delimiter inside quotes does not count when it is looked for", async () => {
		const people = await peopleOf(
			'"a note, which is long, and has commas";id;email\nx;m-1;jana@example.com\n',
		);
		assert.deepEqual(people, [person("m-1", "jana@example.com", "jana")]);
	});

	test("a tie in the first line goes to the comma", async () => {
		const people = await peopleOf(
			"id,email,a;b;c\nm-1,jana@example.com,x\nm-2,peter@example.com,y\n",
		);
		assert.deepEqual(
			people.map(({ id }) => id),
			["m-1", "m-2"],
		);
	});

	test("UTF-16, when a byte-order mark says so", async () => {
		const text = "id\temail\tname\r\nm-1\tjana@example.com\tJana Šťastná\r\n";
		const expected = [person("m-1", "jana@example.com", "Jana Šťastná")];
		const little = Buffer.from(text, "utf16le");
		const big = Buffer.from(text, "utf16le").swap16();
		assert.deepEqual(await peopleOf(Buffer.from([0xff, 0xfe, ...little])), expected);
		assert.deepEqual(await peopleOf(Buffer.from([0xfe, 0xff, ...big])), expected);
	});

	test("stray whitespace, blank lines and rows without a value", async () => {
		const logger = recorder();
		const people = await peopleOf(
			"\n ; \n  ID ; email;name ; groups\n\n  m-1 ;  jana@example.com  ;  Jana   Nová ; board \n;;;\n m-2;peter@example.com ;\t;\n\n",
			logger,
		);
		assert.deepEqual(people, [JANA, person("m-2", "peter@example.com", "peter")]);
		assert.deepEqual(logger.warnings, [], "a blank row is passed over silently");
	});
});

describe("the columns", () => {
	test("any order, with others among them", async () => {
		const people = await peopleOf(
			"Note;Skupiny;Meno;E-mail;ID\nboss;board;Jana Nová;jana@example.com;m-1\n;;Peter;peter@example.com;m-2\n",
		);
		assert.deepEqual(people, [JANA, PETER]);
	});

	test("each name of a column is known, letter case aside", async () => {
		for (const [id, email, name, groups] of [
			["id", "email", "name", "groups"],
			["ID", "EMAIL", "NAME", "GROUPS"],
			["Id", "e-mail", "meno", "skupiny"],
			["iD", "Mail", "Meno", "Skupiny"],
		]) {
			const people = await peopleOf(
				`${groups},${name},${email},${id}\nboard,Jana Nová,jana@example.com,m-1\n`,
			);
			assert.deepEqual(people, [JANA], email);
		}
	});

	test("the name and the groups may be missing, and so may a row's last cells", async () => {
		const logger = recorder();
		assert.deepEqual(
			await peopleOf("id,email\nm-1,Jana.Nova@Example.com\n", logger),
			[person("m-1", "jana.nova@example.com", "Jana.Nova")],
		);
		assert.deepEqual(
			await peopleOf(
				"id,email,name,groups\nm-2,peter@example.com,Peter\nm-3,eva@example.com\n",
				logger,
			),
			[PETER, person("m-3", "eva@example.com", "eva")],
		);
		assert.deepEqual(logger.warnings, []);
	});

	test("without an id or an address column there is nobody, and it says which", async () => {
		const noId = await warned("email,name\njana@example.com,Jana\n");
		assert.deepEqual(noId.people, []);
		assert.match(noId.warning, /people\.csv has no "id" column/);
		assert.match(noId.warning, /nobody can sign in/);
		assert.doesNotMatch(noId.warning, /"email"/);

		const noEmail = await warned("id,name\nm-1,Jana\n");
		assert.deepEqual(noEmail.people, []);
		assert.match(noEmail.warning, /has no "email" column/);
		assert.doesNotMatch(noEmail.warning, /"id"/);
	});

	test("a file without column names is not read by position", async () => {
		const { people, warning } = await warned(
			"m-1;jana@example.com;Jana\nm-2;peter@example.com;Peter\n",
		);
		assert.deepEqual(people, []);
		assert.match(warning, /no "id" column and no "email" column/);
		assert.doesNotMatch(warning, /example\.com/, "no cell is repeated");
	});
});

describe("the rows", () => {
	test("one without a valid id is skipped and named", async () => {
		const { people, warning } = await warned(
			`id,email\n,eva@example.com\nm-1,jana@example.com\nm 3,ivan@example.com\n${"x".repeat(65)},ola@example.com\n`,
		);
		assert.deepEqual(people, [person("m-1", "jana@example.com", "jana")]);
		assert.match(warning, /3 row\(s\) with a problem/);
		for (const row of [2, 4, 5]) {
			assert.ok(warning.includes(`${row} (skipped: the id is not valid)`), warning);
		}
		assert.doesNotMatch(warning, /nobody/, "somebody still can sign in");
	});

	test("one without a valid address is skipped and named", async () => {
		const { people, warning } = await warned(
			"id;email\nm-3;not-an-address\nm-1;jana@example.com\n\nm-4;\nm-5;eva nova@example.com\n",
		);
		assert.deepEqual(people, [person("m-1", "jana@example.com", "jana")]);
		// The blank row is counted, as a spreadsheet counts it.
		for (const row of [2, 5, 6]) {
			assert.ok(
				warning.includes(`${row} (skipped: the address is not valid)`),
				warning,
			);
		}
	});

	test("of two with one id, the first wins", async () => {
		const { people, warning } = await warned(
			"id,email,name,groups\nm-1,jana@example.com,Jana Nová,board\nm-1,peter@example.com,Peter,\n",
		);
		assert.deepEqual(people, [JANA]);
		assert.match(
			warning,
			/1 row\(s\).*3 \(skipped: an earlier row has the same id\)/,
		);
	});

	test("of two with one address, the first wins", async () => {
		const { people, warning } = await warned(
			"id,email,name\nm-2,peter@example.com,Peter\nm-9, PETER@example.com,Petra\n",
		);
		assert.deepEqual(people, [PETER]);
		assert.match(
			warning,
			/1 row\(s\).*3 \(skipped: an earlier row has the same address\)/,
		);
	});

	test("ids that differ in letter case are two ids", async () => {
		const people = await peopleOf(
			"id,email\nab,jana@example.com\nAB,peter@example.com\n",
		);
		assert.deepEqual(
			people.map(({ id, email }) => [id, email]),
			[
				["ab", "jana@example.com"],
				["AB", "peter@example.com"],
			],
		);
	});

	test("a skipped row still claims its id and its address", async () => {
		// The first person's address is mistyped. The second row repeats the id by mistake,
		// and must not hand what belongs to the first person to the second one.
		const sameId = await warned(
			"id,email\nm-1,jana@example\nm-1,peter@example.com\n",
		);
		assert.deepEqual(sameId.people, []);
		assert.match(sameId.warning, /2 row\(s\) with a problem/);
		assert.match(sameId.warning, /nobody can sign in/);

		const sameAddress = await warned(
			"id,email\nm 1,jana@example.com\nm-2,jana@example.com\n",
		);
		assert.deepEqual(sameAddress.people, []);
	});

	test("a name loses its line breaks and control characters", async () => {
		const people = await peopleOf(
			'id,email,name\nm-1,jana@example.com,"Jana\r\nNová\u0007"\nm-2,peter@example.com,\u0007\n',
		);
		assert.deepEqual(
			people.map(({ name }) => name),
			["Jana Nová", "peter"],
		);
	});

	test("groups: split, in lower case, each once", async () => {
		const logger = recorder();
		const people = await peopleOf(
			'id,email,groups\nm-1,jana@example.com,"Board staff,ops;BOARD"\n',
			logger,
		);
		assert.deepEqual(people[0]?.groups, ["board", "staff", "ops"]);
		assert.deepEqual(logger.warnings, []);
	});

	test("a bad group name is left out and reported, and the row stays", async () => {
		const { people, warning } = await warned(
			"id,email,groups\nm-1,jana@example.com,board správa ops\n",
		);
		assert.deepEqual(people, [
			person("m-1", "jana@example.com", "jana", ["board", "ops"]),
		]);
		assert.match(warning, /2 \(a group name was left out\)/);
		assert.doesNotMatch(warning, /skipped|nobody/);
	});

	test("a warning names at most ten rows, and counts them all", async () => {
		const bad = Array.from({ length: 12 }, (_, i) => `m-${i},nobody\n`).join("");
		const { warning } = await warned(`id,email\nx,jana@example.com\n${bad}`);
		assert.match(warning, /12 row\(s\) with a problem: 3 \(/);
		assert.match(warning, /, 12 \([^)]*\), …$/);
		assert.doesNotMatch(warning, /\b13 \(/);
	});
});

describe("a quote that is not closed", () => {
	const STOPPED = "(skipped, with every row after it: a quote is not closed)";

	test("ends the reading at its row: those before it stay, those after it are nobody", async () => {
		const { people, warning } = await warned(
			'id;email;name;groups\nm-1;jana@example.com;Jana Nová;board\nm-2;peter@example.com;"Peter;staff\nm-3;eva@example.com;Eva;board\n',
		);
		assert.deepEqual(people, [JANA]);
		assert.ok(warning.endsWith(`: 1 row(s) with a problem: 3 ${STOPPED}`), warning);
		assert.doesNotMatch(warning, /peter|eva|staff/i, "a warning repeats no cell");
	});

	test("makes no row a part of somebody's name", async () => {
		// Read leniently, the first person would be named after everybody below, addresses
		// included, and would be handed to every app like that.
		const { people, warning } = await warned(
			'id;email;name\nm-1;jana@example.com;"Jana Nová\nm-2;peter@example.com;Peter\n',
		);
		assert.deepEqual(people, []);
		assert.ok(warning.endsWith(`: 2 ${STOPPED}; nobody can sign in`), warning);
	});

	test("is found on the last line, with a line break after it or without", async () => {
		for (const end of ["\n", "\r\n", ""]) {
			const { people, warning } = await warned(
				`id;email;name;groups\nm-1;jana@example.com;Jana Nová;board\nm-2;peter@example.com;"Peter;staff${end}`,
			);
			assert.deepEqual(people, [JANA], JSON.stringify(end));
			assert.ok(warning.endsWith(`: 3 ${STOPPED}`), warning);
		}
	});

	test("is found when a quote further down happens to close it", async () => {
		// The value that begins in row 3 ends at the quote of row 5, with more behind it.
		const { people, warning } = await warned(
			'id,email,name,groups\nm-1,jana@example.com,Jana Nová,board\nm-2,peter@example.com,"Peter\nm-3,eva@example.com,Eva\nm-4,ivan@example.com,"Nový, Ivan",staff\nm-5,ola@example.com,Ola\n',
		);
		assert.deepEqual(people, [JANA]);
		assert.ok(warning.endsWith(`: 3 ${STOPPED}`), warning);
	});

	test("leaves a value of several lines above it alone, as one row", async () => {
		const { people, warning } = await warned(
			'id,email,name\r\nm-1,jana@example.com,"Jana\r\nNová"\r\nm-2,peter@example.com,Peter\r\nm-3,eva@example.com,"Eva\r\nm-4,ivan@example.com,Ivan\r\n',
		);
		assert.deepEqual(people, [
			person("m-1", "jana@example.com", "Jana Nová"),
			person("m-2", "peter@example.com", "Peter"),
		]);
		// Counted as a spreadsheet counts: the first person's two lines are row 2.
		assert.ok(warning.endsWith(`: 4 ${STOPPED}`), warning);
	});

	test("in the row of the column names is said of that row, and nobody can sign in", async () => {
		const { people, warning } = await warned(
			'id;email;"name\nm-1;jana@example.com;Jana Nová\n',
		);
		assert.deepEqual(people, []);
		assert.ok(warning.endsWith(`: 1 ${STOPPED}; nobody can sign in`), warning);
		assert.doesNotMatch(warning, /column/);
	});

	test("is not what a quote inside a value of one line is", async () => {
		// Typed by hand, without the doubling that a spreadsheet would write. Each stays a
		// character of its value, and takes nothing from the value of several lines.
		const logger = recorder();
		const people = await peopleOf(
			'id;email;name\nm-1;jana@example.com;Jana "Janka" Nová\nm-2;peter@example.com;O"Brien\nm-3;eva@example.com;"Eva\nMalá"\n',
			logger,
		);
		assert.deepEqual(
			people.map(({ name }) => name),
			['Jana "Janka" Nová', 'O"Brien', "Eva Malá"],
		);
		assert.deepEqual(logger.warnings, []);
	});
});

describe("read now, and never throwing", () => {
	test("a missing file is nobody, with one warning", async () => {
		const logger = recorder();
		const dir = await configDir();
		assert.deepEqual(await loadPeople(dir, logger), []);
		assert.deepEqual(await loadPeople(dir, logger), []);
		assert.equal(logger.warnings.length, 1);
		assert.match(
			logger.warnings[0] ?? "",
			/people\.csv does not exist; nobody can sign in/,
		);
	});

	test("a file that cannot be read is nobody, with one warning", async () => {
		const logger = recorder();
		const dir = await configDir();
		await mkdir(join(dir, PEOPLE_FILE));
		assert.deepEqual(await loadPeople(dir, logger), []);
		assert.deepEqual(await loadPeople(dir, logger), []);
		assert.equal(logger.warnings.length, 1);
		assert.match(logger.warnings[0] ?? "", /cannot be read: .*; nobody can sign in/);
	});

	test("an empty file, or one with only column names, is nobody", async () => {
		for (const csv of ["", "﻿", "\n\n", ";;\n"]) {
			const { people, warning } = await warned(csv);
			assert.deepEqual(people, [], JSON.stringify(csv));
			assert.match(warning, /no "id" column and no "email" column/);
		}
		const { people, warning } = await warned("id,email\n");
		assert.deepEqual(people, []);
		assert.match(warning, /lists nobody; nobody can sign in/);
	});

	test("a change to the file shows on the next call", async () => {
		const logger = recorder();
		const dir = await configDir(
			"id,email,name,groups\nm-1,jana@example.com,Jana Nová,board\nm-2,peter@example.com,Peter,\n",
		);
		const file = join(dir, PEOPLE_FILE);
		assert.deepEqual(await loadPeople(dir, logger), [JANA, PETER]);

		await writeFile(
			file,
			"id,email,name\nm-2,p.maly@example.com,Peter\nm-3,eva@example.com,Eva\n",
		);
		assert.deepEqual(await loadPeople(dir, logger), [
			person("m-2", "p.maly@example.com", "Peter"),
			person("m-3", "eva@example.com", "Eva"),
		]);
		assert.deepEqual(logger.warnings, []);

		await rm(file);
		assert.deepEqual(await loadPeople(dir, logger), [], "taken away: nobody");
		assert.equal(logger.warnings.length, 1);
		await writeFile(file, "id,email,name\nm-2,peter@example.com,Peter\n");
		assert.deepEqual(await loadPeople(dir, logger), [PETER], "back again");
		await rm(file);
		await loadPeople(dir, logger);
		assert.equal(logger.warnings.length, 2, "a problem that returns is logged again");
	});

	test("a warning is logged again only when its text changes", async () => {
		const logger = recorder();
		const dir = await configDir("id,email\nm-1,jana@example.com\nm-2,peter\n");
		const file = join(dir, PEOPLE_FILE);
		await loadPeople(dir, logger);
		await loadPeople(dir, logger);
		assert.equal(logger.warnings.length, 1);
		await writeFile(file, "id,email\nm-1,jana@example.com\nm-2,peter\nm-3,eva\n");
		await loadPeople(dir, logger);
		assert.equal(logger.warnings.length, 2);
	});
});
