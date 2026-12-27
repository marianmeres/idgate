import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
	bearerToken,
	hashToken,
	isToken,
	isTokenHash,
	MAX_TOKEN_LENGTH,
	newToken,
	TOKEN_PREFIX,
} from "../src/tokens.ts";

describe("newToken", () => {
	test("the prefix and 32 bytes in base64url, never the same twice", () => {
		const token = newToken();
		assert.equal(TOKEN_PREFIX, "idg_");
		assert.match(token, /^idg_[A-Za-z0-9_-]{43}$/);
		assert.equal(token.length, 47);
		assert.notEqual(newToken(), token);
	});

	test("it is a token, and its hash is a hash", () => {
		const token = newToken();
		assert.equal(isToken(token), true);
		assert.equal(isTokenHash(hashToken(token)), true);
		assert.equal(isTokenHash(token), false);
	});
});

describe("hashToken", () => {
	test("SHA-256 in lower-case hexadecimal", () => {
		assert.equal(
			hashToken("abc"),
			"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
		);
	});
});

describe("isTokenHash", () => {
	test("64 hexadecimal characters, in either case", () => {
		const hash = hashToken("abc");
		assert.equal(isTokenHash(hash), true);
		assert.equal(isTokenHash(hash.toUpperCase()), true);
	});

	test("nothing else", () => {
		const hash = hashToken("abc");
		for (const value of [
			"",
			hash.slice(1),
			`${hash}0`,
			`${hash}\n`,
			` ${hash}`,
			`g${hash.slice(1)}`,
			undefined,
			null,
			64,
			[hash],
		]) {
			assert.equal(isTokenHash(value), false, JSON.stringify(value));
		}
	});
});

describe("isToken", () => {
	test("1 to 512 visible ASCII characters, whatever the prefix", () => {
		for (const token of ["x", "!", "~", "abc_123", 'a,b;c="d"/+', "x".repeat(512)]) {
			assert.equal(isToken(token), true, token);
		}
		assert.equal(MAX_TOKEN_LENGTH, 512);
	});

	test("nothing else", () => {
		for (const value of [
			"",
			" ",
			"a b",
			" a",
			"a\tb",
			"a\n",
			"a\u0000",
			"a\u007f",
			"tokén",
			"x".repeat(513),
			undefined,
			null,
			42,
			["a"],
		]) {
			assert.equal(isToken(value), false, JSON.stringify(value));
		}
	});
});

describe("bearerToken", () => {
	test("the token, the scheme's letter case aside", () => {
		for (const header of ["Bearer x", "bearer x", "BEARER  x", " Bearer\tx "]) {
			assert.equal(bearerToken(header), "x", JSON.stringify(header));
		}
		const token = newToken();
		assert.equal(bearerToken(`Bearer ${token}`), token);
	});

	test("empty, when the header has the scheme and no token", () => {
		for (const header of ["Bearer", "bearer ", " BEARER  "]) {
			assert.equal(bearerToken(header), "", JSON.stringify(header));
		}
	});

	test("null, when there is no such header", () => {
		for (const header of [
			"Basic x",
			"Basic Bearer x",
			"Bearerx",
			"x",
			"",
			" ",
			null,
			undefined,
		]) {
			assert.equal(bearerToken(header), null, JSON.stringify(header));
		}
	});

	test("what is no token is still shown, and not read as no header", () => {
		for (const [header, shown] of [
			["Bearer a b", "a b"],
			["Bearer a\nb", "a\nb"],
			// two headers, as they arrive joined
			["Bearer a, Bearer b", "a, Bearer b"],
		] as const) {
			assert.equal(bearerToken(header), shown);
			assert.equal(isToken(shown), false, shown);
		}
	});
});
