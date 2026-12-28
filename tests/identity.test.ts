import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, test } from "node:test";
import {
	hasInvalidGroup,
	isIdentityId,
	MAX_EMAIL_LENGTH,
	normalizeEmail,
	normalizeGroup,
	normalizeGroups,
} from "../src/identity.ts";

describe("normalizeEmail", () => {
	test("trims, and makes it lower case", () => {
		assert.equal(
			normalizeEmail(" \tJana.Nova@Example.COM\r\n"),
			"jana.nova@example.com",
		);
		assert.equal(normalizeEmail(" a@b.sk "), "a@b.sk", "a no-break space");
	});

	test("refuses what is not an address", () => {
		for (const input of [
			"",
			"   ",
			"@",
			"jana",
			"jana@",
			"jana@example",
			"@example.com",
			"jana@@example.com",
			"jana@peter@example.com",
			"jana nova@example.com",
			"jana@exam ple.com",
			"jana\n@example.com",
			"jana\u0000@example.com",
			"jana@example.com\u007f",
			"jana@.com",
			"jana@example.",
			"jana@.",
		]) {
			assert.equal(normalizeEmail(input), null, JSON.stringify(input));
		}
	});

	test("refuses what is not a text", () => {
		for (const input of [undefined, null, 42, {}, ["jana@example.com"]]) {
			assert.equal(normalizeEmail(input as never), null, String(input));
		}
	});

	test("refuses what a mail header reads as another address", () => {
		for (const input of [
			"jana,peter@example.com",
			"jana;peter@example.com",
			"jana:peter@example.com",
			"jana<peter@example.com",
			"jana<peter@example.com>",
			"peter(jana)@example.com",
			'"peter"jana@example.com',
			"peter@example.com,jana",
			"peter@example.com;jana",
			"peter@example.com(jana)",
		]) {
			assert.equal(normalizeEmail(input), null, JSON.stringify(input));
		}
	});

	test("takes the punctuation an address may have", () => {
		for (const input of [
			"o'brien+site@example.com",
			"jana.nova_x-y@sub.example-site.com",
			"a!#$%&*/=?^`{|}~b@example.com",
			"ján@example.com",
		]) {
			assert.equal(normalizeEmail(input), input);
		}
	});

	test("takes at most 254 characters", () => {
		const domain = "@example.com";
		const longest = "a".repeat(MAX_EMAIL_LENGTH - domain.length) + domain;
		assert.equal(longest.length, 254);
		assert.equal(normalizeEmail(longest), longest);
		assert.equal(normalizeEmail(` ${longest} `), longest, "counted once trimmed");
		assert.equal(normalizeEmail(`a${longest}`), null);
	});
});

describe("isIdentityId", () => {
	test("1 to 64 letters, digits, dots, underscores and dashes", () => {
		for (const id of [
			"1",
			"m-7k3q9x2a",
			"A.b_C-9",
			"-",
			"__proto__",
			"x".repeat(64),
		]) {
			assert.equal(isIdentityId(id), true, id);
		}
	});

	test("nothing else", () => {
		for (const value of [
			"",
			" ",
			"a b",
			" a",
			"a\n",
			"a/b",
			"a@example.com",
			"ján",
			"x".repeat(65),
			undefined,
			null,
			7,
			["a"],
		]) {
			assert.equal(isIdentityId(value), false, JSON.stringify(value));
		}
	});
});

describe("normalizeGroup", () => {
	test("is one name, in lower case, as normalizeGroups gives it", () => {
		for (const name of ["board", " Board ", "it-ops", "a_1", "7"]) {
			assert.deepEqual([normalizeGroup(name)], normalizeGroups(name));
		}
	});

	test("refuses several, and what is no name", () => {
		for (const value of ["", " ", "a b", "a,b", "výbor", "a.b", undefined, null, 7]) {
			assert.equal(normalizeGroup(value), null, JSON.stringify(value));
		}
	});
});

describe("normalizeGroups", () => {
	test("spaces, commas and semicolons separate, however many of them", () => {
		assert.deepEqual(normalizeGroups("board staff,ops;it"), [
			"board",
			"staff",
			"ops",
			"it",
		]);
		assert.deepEqual(normalizeGroups(" ,board ;; staff\t,\n ops, "), [
			"board",
			"staff",
			"ops",
		]);
		for (const cell of ["", "  ", ",", " ; , "]) {
			assert.deepEqual(normalizeGroups(cell), [], JSON.stringify(cell));
			assert.equal(hasInvalidGroup(cell), false, JSON.stringify(cell));
		}
	});

	test("lower case, each once, in the order given", () => {
		assert.deepEqual(normalizeGroups("Staff board STAFF Board ops"), [
			"staff",
			"board",
			"ops",
		]);
	});

	test("what is not a group name is left out, and the others stay", () => {
		const longest = "g".repeat(64);
		const cell = `board _x -y správa a.b a/b 2nd it_team-1 ${longest} ${longest}g`;
		assert.deepEqual(normalizeGroups(cell), ["board", "2nd", "it_team-1", longest]);
		assert.equal(hasInvalidGroup(cell), true);
		assert.equal(hasInvalidGroup(`Board 2nd it_team-1 ${longest}`), false);
		assert.deepEqual(normalizeGroups("!"), []);
		assert.equal(hasInvalidGroup("!"), true);
	});
});

test("the module an app loads depends on nothing", async () => {
	const kit = await readFile(join(import.meta.dirname, "../src/kit.ts"), "utf8");
	assert.match(kit, /export interface Identity\b/);
	assert.doesNotMatch(kit, /\bimport\b|\brequire\(|^export .* from /m);
});
