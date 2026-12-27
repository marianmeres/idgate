import assert from "node:assert/strict";
import { randomBytes, scryptSync } from "node:crypto";
import { describe, test } from "node:test";
import {
	createPasswordChecker,
	hashPassword,
	isPasswordHash,
	MIN_PASSWORD_LENGTH,
	newPassword,
	PasswordsBusyError,
	verifyPassword,
} from "../src/passwords.ts";

const PASSWORD = "correct horse battery staple";

/** A hash of the form, made with a cost of the test's own. It need not be one that is taken. */
function hashWith(
	password: string,
	{ ln = 14, r = 8, p = 1, saltBytes = 16, keyBytes = 32 } = {},
): string {
	const salt = randomBytes(saltBytes);
	const N = 2 ** ln;
	const key = scryptSync(password, salt, keyBytes, { N, r, p, maxmem: 256 * N * r });
	return `scrypt:ln=${ln}:r=${r}:p=${p}:${salt.toString("base64url")}:${key.toString("base64url")}`;
}

/** One that costs little to check, for the tests that are not about the cost. */
const CHEAP = hashWith(PASSWORD);

describe("a new password", () => {
	test("is four groups of four, of letters and digits nobody takes for another", () => {
		for (let n = 0; n < 200; n++) {
			assert.match(newPassword(), /^([a-hjkmnp-z2-9]{4}-){3}[a-hjkmnp-z2-9]{4}$/);
		}
	});

	test("is another one each time, and long enough for one that somebody chose", () => {
		const made = new Set(Array.from({ length: 200 }, newPassword));
		assert.equal(made.size, 200);
		assert.ok(newPassword().length >= MIN_PASSWORD_LENGTH);
	});
});

describe("a hash", () => {
	test("names how it was made, and needs no care in a CSV file or a shell", async () => {
		const hash = await hashPassword(PASSWORD);
		assert.match(hash, /^scrypt:ln=15:r=8:p=3:[A-Za-z0-9_-]{22}:[A-Za-z0-9_-]{43}$/);
		assert.doesNotMatch(hash, /[,;"'$\s\\`|]/);
		assert.ok(isPasswordHash(hash));
		assert.ok(!hash.includes(PASSWORD));
	});

	test("checks the password it was made of, and no other", async () => {
		const hash = await hashPassword(PASSWORD);
		assert.equal(await verifyPassword(PASSWORD, hash), true);
		for (const other of [
			"",
			" ",
			`${PASSWORD} `,
			` ${PASSWORD}`,
			PASSWORD.toUpperCase(),
			PASSWORD.slice(0, -1),
			hash,
		]) {
			assert.equal(await verifyPassword(other, hash), false, other);
		}
	});

	test("is another one each time, and each checks", async () => {
		const [first, second] = await Promise.all([
			hashPassword(PASSWORD),
			hashPassword(PASSWORD),
		]);
		assert.notEqual(first, second);
		assert.equal(await verifyPassword(PASSWORD, first), true);
		assert.equal(await verifyPassword(PASSWORD, second), true);
	});

	test("one made at another cost still checks", async () => {
		for (const cost of [
			{ ln: 14, p: 1 },
			{ ln: 14, p: 2 },
			{ ln: 16, p: 1 },
			{ ln: 14, saltBytes: 8, keyBytes: 16 },
			{ ln: 14, saltBytes: 64, keyBytes: 64 },
		]) {
			const hash = hashWith(PASSWORD, cost);
			assert.ok(isPasswordHash(hash), hash.slice(0, 24));
			assert.equal(await verifyPassword(PASSWORD, hash), true);
			assert.equal(await verifyPassword(`${PASSWORD}!`, hash), false);
		}
	});

	test("two ways to write one letter are one password", async () => {
		const composed = "h\u00e9slo kt\u00f3r\u00e9 nikto nevie";
		const decomposed = composed.normalize("NFD");
		assert.notEqual(composed, decomposed);
		const hash = await hashPassword(composed);
		assert.equal(await verifyPassword(decomposed, hash), true);
		// a ligature and a full-width letter, as some keyboards write them
		const plain = await hashPassword("office A");
		assert.equal(await verifyPassword("o\ufb03ce \uff21", plain), true);
	});

	test("what is no text is never the password, and is tried all the same", async () => {
		const empty = hashWith("");
		for (const guess of [undefined, null, 0, 1, true, {}, [], ["a"]]) {
			assert.equal(await verifyPassword(guess, CHEAP), false);
			assert.equal(await verifyPassword(guess, empty), false);
		}
		assert.equal(await verifyPassword("", empty), true);
	});
});

describe("what is taken for a hash", () => {
	const [, salt = "", key = ""] = /:([^:]+):([^:]+)$/.exec(CHEAP) ?? [];

	test("one too cheap to protect anything, or dear enough to hurt, is refused", () => {
		for (const [cost, isTaken] of [
			["ln=14:r=8:p=1", true],
			["ln=17:r=8:p=1", true],
			["ln=15:r=8:p=16", true],
			["ln=16:r=16:p=1", true],
			["ln=13:r=8:p=1", false],
			["ln=1:r=8:p=1", false],
			["ln=0:r=8:p=1", false],
			["ln=18:r=8:p=1", false],
			["ln=99:r=8:p=1", false],
			["ln=14:r=7:p=1", false],
			["ln=14:r=0:p=1", false],
			["ln=14:r=8:p=0", false],
			["ln=14:r=8:p=17", false],
			// more than 128 MiB for one try
			["ln=17:r=16:p=1", false],
			["ln=16:r=32:p=1", false],
		] as const) {
			assert.equal(isPasswordHash(`scrypt:${cost}:${salt}:${key}`), isTaken, cost);
		}
	});

	test("so is one with a salt or a key that is too short or too long", () => {
		const of = (bytes: number) => randomBytes(bytes).toString("base64url");
		for (const [saltBytes, keyBytes, isTaken] of [
			[8, 16, true],
			[64, 64, true],
			[7, 32, false],
			[65, 32, false],
			[16, 15, false],
			[16, 65, false],
		] as const) {
			const hash = `scrypt:ln=14:r=8:p=1:${of(saltBytes)}:${of(keyBytes)}`;
			assert.equal(isPasswordHash(hash), isTaken, `${saltBytes}, ${keyBytes}`);
		}
	});

	test("so is anything of another form", async () => {
		for (const value of [
			"",
			PASSWORD,
			newPassword(),
			"scrypt",
			`scrypt:${salt}:${key}`,
			`scrypt:ln=14:r=8:p=1:${salt}`,
			`scrypt:ln=14:r=8:p=1:${salt}:`,
			`scrypt:ln=14:r=8:p=1::${key}`,
			`scrypt:ln=14:r=8:p=1:${salt}:${key}:`,
			`scrypt:ln=14:r=8:p=1:${salt}:${key}=`,
			`scrypt:ln=14:r=8:p=1:${salt}:${key}+/`,
			`scrypt:ln=14:r=8:p=1:${salt}:${key}\n`,
			` scrypt:ln=14:r=8:p=1:${salt}:${key}`,
			`SCRYPT:ln=14:r=8:p=1:${salt}:${key}`,
			`scrypt:LN=14:r=8:p=1:${salt}:${key}`,
			`scrypt:r=8:ln=14:p=1:${salt}:${key}`,
			`scrypt:ln=14.0:r=8:p=1:${salt}:${key}`,
			`scrypt:ln=-14:r=8:p=1:${salt}:${key}`,
			`scrypt:ln=014:r=8:p=1:${salt}:${key}`,
			`argon2id:ln=14:r=8:p=1:${salt}:${key}`,
			`$scrypt$ln=14,r=8,p=1$${salt}$${key}`,
			"5e884898da28047151d0e56f8dc6292773603d0d6aabbdd62a11ef721d1542d8",
		]) {
			assert.equal(isPasswordHash(value), false, value);
			assert.equal(await verifyPassword(PASSWORD, value), false, value);
		}
		for (const value of [undefined, null, 0, {}, [CHEAP]]) {
			assert.equal(isPasswordHash(value), false);
		}
		assert.equal(isPasswordHash(CHEAP), true);
	});
});

describe("the checker of an instance", () => {
	test("says whether a password is the hash's", async () => {
		const passwords = createPasswordChecker();
		assert.equal(await passwords.check(PASSWORD, CHEAP), true);
		assert.equal(await passwords.check(`${PASSWORD}?`, CHEAP), false);
		assert.equal(await passwords.check(undefined, CHEAP), false);
		assert.equal(await passwords.check(PASSWORD, "not a hash"), false);
	});

	test("without a hash nothing is right, and the work of one is done all the same", async () => {
		const passwords = createPasswordChecker();
		// The first check of the process makes what stands in for a hash. Not timed.
		assert.equal(await passwords.check(PASSWORD, null), false);

		const full = await hashPassword(PASSWORD);
		let start = performance.now();
		assert.equal(await passwords.check(PASSWORD, full), true);
		const withHash = performance.now() - start;
		start = performance.now();
		for (const guess of [PASSWORD, "", undefined]) {
			assert.equal(await passwords.check(guess, null), false);
		}
		const withoutHash = (performance.now() - start) / 3;
		// Not a comparison of the two: only that it is nowhere near no work at all.
		assert.ok(
			withoutHash > withHash / 4,
			`${withoutHash} ms without a hash, ${withHash} ms with one`,
		);
	});

	test("does one at a time, in the order they came", async () => {
		const passwords = createPasswordChecker();
		const done: number[] = [];
		const checks = [PASSWORD, "wrong", PASSWORD, "wrong", PASSWORD].map(
			async (guess, index) => {
				const isRight = await passwords.check(guess, CHEAP);
				done.push(index);
				return isRight;
			},
		);
		assert.deepEqual(await Promise.all(checks), [true, false, true, false, true]);
		assert.deepEqual(done, [0, 1, 2, 3, 4]);
	});

	test("refuses what comes when enough wait already, before any work on it", async () => {
		const passwords = createPasswordChecker({ maxWaiting: 2 });
		const first = passwords.check(PASSWORD, CHEAP);
		const waiting = [passwords.check(PASSWORD, CHEAP), passwords.check("x", null)];
		await assert.rejects(passwords.check(PASSWORD, CHEAP), PasswordsBusyError);
		await assert.rejects(passwords.check(PASSWORD, null), (err: unknown) => {
			assert.ok(err instanceof PasswordsBusyError);
			assert.equal(err.name, "PasswordsBusyError");
			assert.ok(!err.message.includes(PASSWORD));
			return true;
		});
		// Those that were taken are answered, and then there is room again.
		assert.equal(await first, true);
		assert.deepEqual(await Promise.all(waiting), [true, false]);
		assert.equal(await passwords.check(PASSWORD, CHEAP), true);
	});

	test("with no room to wait, takes one and refuses the next", async () => {
		const passwords = createPasswordChecker({ maxWaiting: 0 });
		const first = passwords.check(PASSWORD, null);
		await assert.rejects(passwords.check(PASSWORD, CHEAP), PasswordsBusyError);
		assert.equal(await first, false);
		assert.equal(await passwords.check(PASSWORD, CHEAP), true);
	});

	test("each instance has a queue of its own", async () => {
		const [one, other] = [
			createPasswordChecker({ maxWaiting: 0 }),
			createPasswordChecker({ maxWaiting: 0 }),
		];
		const checks = [one.check(PASSWORD, CHEAP), other.check(PASSWORD, CHEAP)];
		assert.deepEqual(await Promise.all(checks), [true, true]);
	});
});
