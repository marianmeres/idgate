import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { OtpFailure, OtpStoreOptions, OtpVerifyResult } from "../src/otp.ts";
import { createOtpStore, randomDigits } from "../src/otp.ts";

const EMAIL = "jana@example.com";
const OTHER = "peter@example.com";
const STRANGER = "nobody@example.com";
const TTL_SECONDS = 600;
const TTL = TTL_SECONDS * 1000;
const START = Date.UTC(2026, 11, 27, 9, 0, 0);
const NONCE = /^[A-Za-z0-9_-]{43}$/;

/** A store with the default numbers, and the clock it reads. */
function setup(overrides: Partial<OtpStoreOptions> = {}) {
	const clock = { ms: START };
	const store = createOtpStore({
		codeLength: 6,
		ttlSeconds: TTL_SECONDS,
		maxAttempts: 5,
		now: () => clock.ms,
		...overrides,
	});
	return { store, clock };
}

/** Six digits that are not `code`. */
const wrong = (code: string) => (code === "000000" ? "111111" : "000000");

const refused = (reason: OtpFailure, attemptsRemaining = 0): OtpVerifyResult => ({
	ok: false,
	reason,
	attemptsRemaining,
});
const OK: OtpVerifyResult = { ok: true };

describe("a pending code", () => {
	test("verifies under its nonce and for its address", () => {
		const { store } = setup();
		const { nonce, code } = store.issue(EMAIL, true);
		assert.match(nonce, NONCE);
		assert.match(code, /^\d{6}$/);
		assert.equal(store.size, 1);

		assert.deepEqual(store.verify(nonce, EMAIL, code), OK);
		assert.equal(store.size, 0);
	});

	test("works once", () => {
		const { store } = setup();
		const { nonce, code } = store.issue(EMAIL, true);
		assert.deepEqual(store.verify(nonce, EMAIL, code), OK);
		assert.deepEqual(store.verify(nonce, EMAIL, code), refused("no_code"));
	});

	test("still works after a wrong guess", () => {
		const { store } = setup();
		const { nonce, code } = store.issue(EMAIL, true);
		assert.deepEqual(store.verify(nonce, EMAIL, wrong(code)), refused("mismatch", 4));
		assert.deepEqual(store.verify(nonce, EMAIL, code), OK);
	});

	test("under a nonce the store does not hold is no_code, and uses no attempt", () => {
		const { store } = setup();
		const { nonce, code } = store.issue(EMAIL, true);
		// A browser without the cookie has no nonce at all.
		const none = undefined as unknown as string;
		for (const bad of ["", "x", `${nonce}x`, nonce.slice(1), none]) {
			assert.deepEqual(store.verify(bad, EMAIL, code), refused("no_code"));
		}
		assert.deepEqual(store.verify(nonce, EMAIL, wrong(code)), refused("mismatch", 4));
	});

	test("for another address is no_code, and uses no attempt", () => {
		const { store } = setup();
		const { nonce, code } = store.issue(EMAIL, true);
		for (let i = 0; i < 10; i++) {
			assert.deepEqual(store.verify(nonce, OTHER, code), refused("no_code"));
		}
		assert.deepEqual(store.verify(nonce, EMAIL, code), OK);
	});
});

describe("the lifetime of a code", () => {
	test("its last millisecond still counts", () => {
		const { store, clock } = setup();
		const { nonce, code } = store.issue(EMAIL, true);
		clock.ms = START + TTL - 1;
		assert.deepEqual(store.verify(nonce, EMAIL, code), OK);
	});

	test("at exactly its expiry the code is expired, and is dropped", () => {
		const { store, clock } = setup();
		const { nonce, code } = store.issue(EMAIL, true);
		clock.ms = START + TTL;
		assert.deepEqual(store.verify(nonce, EMAIL, code), refused("expired"));
		assert.equal(store.size, 0);
		assert.deepEqual(store.verify(nonce, EMAIL, code), refused("no_code"));
	});

	test("a guess does not make it longer", () => {
		const { store, clock } = setup();
		const { nonce, code } = store.issue(EMAIL, true);
		clock.ms = START + TTL - 1;
		assert.deepEqual(store.verify(nonce, EMAIL, wrong(code)), refused("mismatch", 4));
		clock.ms = START + TTL;
		assert.deepEqual(store.verify(nonce, EMAIL, code), refused("expired"));
	});

	test("follows ttlSeconds", () => {
		const { store, clock } = setup({ ttlSeconds: 60 });
		const { nonce, code } = store.issue(EMAIL, true);
		clock.ms = START + 60_000;
		assert.deepEqual(store.verify(nonce, EMAIL, code), refused("expired"));
	});
});

describe("the attempts of a code", () => {
	test("five wrong guesses count down, and the sixth is exhausted even when right", () => {
		const { store } = setup();
		const { nonce, code } = store.issue(EMAIL, true);
		for (const left of [4, 3, 2, 1, 0]) {
			assert.deepEqual(
				store.verify(nonce, EMAIL, wrong(code)),
				refused("mismatch", left),
			);
		}
		assert.deepEqual(store.verify(nonce, EMAIL, code), refused("exhausted"));
		assert.deepEqual(store.verify(nonce, EMAIL, code), refused("exhausted"));
	});

	test("the fifth guess still counts when it is right", () => {
		const { store } = setup();
		const { nonce, code } = store.issue(EMAIL, true);
		for (let i = 0; i < 4; i++) store.verify(nonce, EMAIL, wrong(code));
		assert.deepEqual(store.verify(nonce, EMAIL, code), OK);
	});

	test("follow maxAttempts", () => {
		const { store } = setup({ maxAttempts: 2 });
		const { nonce, code } = store.issue(EMAIL, true);
		assert.deepEqual(store.verify(nonce, EMAIL, wrong(code)), refused("mismatch", 1));
		assert.deepEqual(store.verify(nonce, EMAIL, wrong(code)), refused("mismatch", 0));
		assert.deepEqual(store.verify(nonce, EMAIL, code), refused("exhausted"));
	});

	test("a guess of another length uses one, and so does one that is not a string", () => {
		const { store } = setup({ randomCode: () => "123456" });
		const { nonce } = store.issue(EMAIL, true);
		const guesses: unknown[] = ["", "1", "1234567", " 123456", 123456];
		for (const [i, guess] of guesses.entries()) {
			assert.deepEqual(
				store.verify(nonce, EMAIL, guess as string),
				refused("mismatch", 4 - i),
			);
		}
	});
});

describe("an address that is not known", () => {
	test("gets a code and a nonce like any other", () => {
		const { store } = setup();
		const { nonce, code } = store.issue(STRANGER, false);
		assert.match(nonce, NONCE);
		assert.match(code, /^\d{6}$/);
		assert.equal(store.size, 1);
	});

	test("gets its code from the same generator", () => {
		const lengths: number[] = [];
		const { store } = setup({
			randomCode: (length) => {
				lengths.push(length);
				return "123456";
			},
		});
		assert.equal(store.issue(EMAIL, true).code, "123456");
		assert.equal(store.issue(STRANGER, false).code, "123456");
		assert.deepEqual(lengths, [6, 6]);
	});

	test("the right code gives unknown and uses an attempt", () => {
		const { store } = setup();
		const { nonce, code } = store.issue(STRANGER, false);
		for (const left of [4, 3, 2, 1, 0]) {
			assert.deepEqual(
				store.verify(nonce, STRANGER, code),
				refused("unknown", left),
			);
		}
		assert.deepEqual(store.verify(nonce, STRANGER, code), refused("exhausted"));
	});

	test("wrong guesses are answered as they are for a known one", () => {
		const { store } = setup();
		const answers = (email: string, known: boolean) => {
			const { nonce, code } = store.issue(email, known);
			const guesses = [...Array<string>(5).fill(wrong(code)), code];
			return guesses.map((guess) => store.verify(nonce, email, guess));
		};
		const known = answers(EMAIL, true);
		assert.deepEqual(answers(STRANGER, false), known);
		assert.deepEqual(known.at(-1), refused("exhausted"));
	});
});

describe("issuing a code", () => {
	test("every code has a nonce of its own", () => {
		const { store } = setup();
		const first = store.issue(EMAIL, true);
		const second = store.issue(EMAIL, true);
		assert.notEqual(first.nonce, second.nonce);
		assert.equal(store.size, 2);
	});

	test("a second issue with the first nonce makes the first code no_code", () => {
		const { store } = setup();
		const first = store.issue(EMAIL, true);
		const second = store.issue(EMAIL, true, first.nonce);
		assert.equal(store.size, 1);
		assert.deepEqual(
			store.verify(first.nonce, EMAIL, first.code),
			refused("no_code"),
		);
		assert.deepEqual(store.verify(second.nonce, EMAIL, second.code), OK);
	});

	test("the previous code goes whichever address it was for", () => {
		const { store } = setup();
		const first = store.issue(EMAIL, true);
		const second = store.issue(OTHER, true, first.nonce);
		assert.equal(store.size, 1);
		assert.deepEqual(
			store.verify(first.nonce, EMAIL, first.code),
			refused("no_code"),
		);
		assert.deepEqual(store.verify(second.nonce, OTHER, second.code), OK);
	});

	test("without the nonce, another browser's code for the address stays", () => {
		const { store } = setup();
		const theirs = store.issue(EMAIL, true);
		store.issue(EMAIL, true);
		store.issue(EMAIL, true, "not-a-nonce-of-this-store");
		assert.deepEqual(store.verify(theirs.nonce, EMAIL, theirs.code), OK);
	});

	test("codeLength is what the generator is asked for", () => {
		const lengths: number[] = [];
		const { store } = setup({
			codeLength: 8,
			randomCode: (length) => {
				lengths.push(length);
				return "00000042";
			},
		});
		const { nonce, code } = store.issue(EMAIL, true);
		assert.equal(code, "00000042");
		assert.deepEqual(lengths, [8]);
		// A code is text: its leading zeros are a part of it.
		assert.deepEqual(store.verify(nonce, EMAIL, "42"), refused("mismatch", 4));
		assert.deepEqual(store.verify(nonce, EMAIL, "00000042"), OK);
	});
});

describe("what the store holds", () => {
	test("an issue clears the codes that have expired, and no other", () => {
		const { store, clock } = setup();
		store.issue(EMAIL, true);
		store.issue(STRANGER, false);
		clock.ms = START + 60_000;
		const later = store.issue(EMAIL, true);
		assert.equal(store.size, 3);

		clock.ms = START + TTL;
		store.issue(OTHER, true);
		assert.equal(store.size, 2);
		assert.deepEqual(store.verify(later.nonce, EMAIL, later.code), OK);
	});

	test("when it is full, one more pushes out the oldest", () => {
		const { store, clock } = setup({ maxEntries: 3 });
		const issued = [0, 1, 2, 3].map((i) => {
			clock.ms = START + i * 1000;
			const email = `person${i}@example.com`;
			return { email, ...store.issue(email, true) };
		});
		assert.equal(store.size, 3);
		assert.deepEqual(
			issued.map(({ nonce, email, code }) => store.verify(nonce, email, code)),
			[refused("no_code"), OK, OK, OK],
		);
	});

	test("it is full at 10 000 unless told otherwise", () => {
		const { store } = setup();
		for (let i = 0; i < 10_001; i++) {
			store.issue(`person${i}@example.com`, i % 2 === 0);
		}
		assert.equal(store.size, 10_000);
	});
});

describe("randomDigits", () => {
	test("keeps leading zeros", () => {
		const six = (n: number) => randomDigits(6, () => n);
		assert.equal(six(0), "000000");
		assert.equal(six(42), "000042");
		assert.equal(six(999_999), "999999");
	});

	test("draws once, from the whole range of the length", () => {
		const draws: Array<[number, number]> = [];
		randomDigits(6, (min, max) => {
			draws.push([min, max]);
			return 7;
		});
		assert.deepEqual(draws, [[0, 1_000_000]]);
	});

	test("puts a long code together from parts, each with its own zeros", () => {
		const draws: Array<[number, number]> = [];
		const digits = randomDigits(20, (min, max) => {
			draws.push([min, max]);
			return 5;
		});
		assert.equal(digits, "00000000000005" + "000005");
		assert.deepEqual(draws, [
			[0, 10 ** 14],
			[0, 10 ** 6],
		]);
		// The real source takes a range that wide.
		assert.match(randomDigits(40), /^\d{40}$/);
	});

	test("gives six digits that differ from one call to the next", () => {
		const codes = Array.from({ length: 2000 }, () => randomDigits(6));
		assert.ok(codes.every((code) => /^\d{6}$/.test(code)));
		// One in ten begins with a zero. None among 2000 means that they are lost.
		assert.ok(codes.some((code) => code.startsWith("0")));
		assert.ok(new Set(codes).size > 1900);
	});
});
