/**
 * The passwords of people: how one is made, what is kept of it, and how a guess is checked.
 *
 * What idgate keeps is a hash that is slow to make, with a salt of its own. A password is
 * something a person may have chosen, so whoever gets the hashes can try words against them,
 * and the work that one try takes is all that stands in the way.
 *
 * @module
 */

import { randomBytes, randomInt, scrypt, timingSafeEqual } from "node:crypto";

/** The fewest characters of a password that somebody chose. */
export const MIN_PASSWORD_LENGTH = 12;

/**
 * What a new hash costs: scrypt with N = 2^15, r = 8 and p = 3. One try takes 32 MiB and, on
 * a small server, a few tenths of a second.
 */
const COST = { ln: 15, r: 8, p: 3 } as const;
const SALT_BYTES = 16;
const KEY_BYTES = 32;

// The hashes that are taken: none so cheap that it protects nothing, and none so dear that
// one try could take the server down.
const MIN_LN = 14;
const MAX_LN = 17;
const MIN_R = 8;
const MAX_P = 16;
/** The memory of one try, `128 * N * r` bytes, is at most this. */
const MAX_MEMORY = 128 * 1024 * 1024;
const MIN_SALT_BYTES = 8;
const MIN_KEY_BYTES = 16;
const MAX_BYTES = 64;

/** `scrypt:ln=15:r=8:p=3:<salt>:<key>`, the last two in base64url. */
const PASSWORD_HASH =
	/^scrypt:ln=(\d{1,2}):r=(\d{1,2}):p=(\d{1,2}):([A-Za-z0-9_-]+):([A-Za-z0-9_-]+)$/;

/** Letters and digits that are not taken for one another: no `l`, `1`, `i`, `o` or `0`. */
const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
const GROUPS = 4;
const GROUP_LENGTH = 4;

/** How many guesses wait for their turn at most. One more is refused. */
const DEFAULT_MAX_WAITING = 16;

interface ParsedHash {
	N: number;
	r: number;
	p: number;
	salt: Buffer;
	key: Buffer;
}

/**
 * A new password: four groups of four letters and digits, with dashes between them, as in
 * `k7mq-x2vd-9hbn-w4cz`. It holds 79 random bits, so nobody finds it by trying, and a person
 * can still type it.
 */
export function newPassword(): string {
	const groups: string[] = [];
	for (let group = 0; group < GROUPS; group++) {
		let text = "";
		for (let n = 0; n < GROUP_LENGTH; n++) {
			text += ALPHABET.charAt(randomInt(ALPHABET.length));
		}
		groups.push(text);
	}
	return groups.join("-");
}

/**
 * What a password is known by: `scrypt:ln=15:r=8:p=3:<salt>:<key>`. It names how it was
 * made, so that a hash of today still checks when the cost of a new one is raised. It has no
 * comma, no semicolon, no quote and no `$`, and so needs no care in a CSV file or a shell.
 *
 * The password is first put into one Unicode form (NFKC), because two keyboards may write
 * the same letter in two ways. Each call takes a new salt, so two hashes of one password
 * differ.
 */
export async function hashPassword(password: string): Promise<string> {
	const { ln, r, p } = COST;
	const salt = randomBytes(SALT_BYTES);
	const key = await derive(password, { N: 2 ** ln, r, p, salt }, KEY_BYTES);
	return `scrypt:ln=${ln}:r=${r}:p=${p}:${salt.toString("base64url")}:${key.toString("base64url")}`;
}

/**
 * Whether `value` is a hash that {@link verifyPassword} can check: of the form above, and of
 * a cost that is neither too low nor too high.
 */
export function isPasswordHash(value: unknown): value is string {
	return typeof value === "string" && parseHash(value) !== null;
}

/**
 * Whether `password` is the one `hash` was made of. `false` for a hash that is not one. The
 * work is that of the hash, whatever the password is, and the comparison takes the same time
 * wherever the two differ.
 */
export async function verifyPassword(password: unknown, hash: string): Promise<boolean> {
	const parsed = parseHash(hash);
	if (parsed === null) return false;
	// The guess comes from a request's body, and may be anything. It is tried all the same.
	const guess = typeof password === "string" ? password : "";
	const key = await derive(guess, parsed, parsed.key.length);
	return typeof password === "string" && timingSafeEqual(key, parsed.key);
}

/** Too many guesses wait to be checked. It is thrown before any work is done on this one. */
export class PasswordsBusyError extends Error {
	override name = "PasswordsBusyError";
}

/** Checks guesses for one instance, one at a time. */
export interface PasswordChecker {
	/**
	 * Whether `password` is the one `hash` was made of. With `null` for a hash there is none
	 * to check against: the same work is done on a hash of nothing, and the answer is `false`.
	 * So the time does not tell an address with a password from one without.
	 *
	 * @throws {PasswordsBusyError} when too many guesses wait already.
	 */
	check(password: unknown, hash: string | null): Promise<boolean>;
}

/**
 * A checker of guesses. It does one at a time: a hash takes a thread and 32 MiB, and the
 * threads are also what reads the files for every request of the apps. What comes while one
 * is checked waits its turn, and what comes when `maxWaiting` wait already is refused.
 *
 * @param o.maxWaiting Default `16`.
 */
export function createPasswordChecker(o: { maxWaiting?: number } = {}): PasswordChecker {
	const maxWaiting = Math.max(0, o.maxWaiting ?? DEFAULT_MAX_WAITING);
	let last: Promise<unknown> = Promise.resolve();
	/** The guesses that are here: the one that is checked, and those that wait. */
	let pending = 0;

	/** Runs `work` once everything before it is done, however that ended. */
	function inTurn<T>(work: () => Promise<T>): Promise<T> {
		const done = last.then(work);
		last = done.catch(() => {});
		return done;
	}

	return {
		async check(password, hash) {
			if (pending > maxWaiting)
				throw new PasswordsBusyError("Too many guesses wait");
			pending++;
			try {
				return await inTurn(async () => {
					// Awaited whatever the guess is of, so that not even the first guess of
					// all, which makes it, tells by its time.
					const noHash = await standInHash();
					const isRight = await verifyPassword(password, hash ?? noHash);
					return isRight && hash !== null;
				});
			} finally {
				pending--;
			}
		},
	};
}

let standIn: Promise<string> | undefined;

/**
 * Stands in for the hash of an address that has none: the hash of random bytes that nobody
 * keeps. It is made once, when the first guess comes.
 */
function standInHash(): Promise<string> {
	standIn ??= hashPassword(randomBytes(KEY_BYTES).toString("base64url")).catch(
		(err: unknown) => {
			// The next guess makes it anew.
			standIn = undefined;
			throw err;
		},
	);
	return standIn;
}

/** What `text` says of how it was made, or `null` when it is no hash that is taken. */
function parseHash(text: string): ParsedHash | null {
	const found = PASSWORD_HASH.exec(text);
	if (found === null) return null;
	const [, lnText = "", rText = "", pText = "", saltText = "", keyText = ""] = found;
	const [ln, r, p] = [Number(lnText), Number(rText), Number(pText)];
	if (ln < MIN_LN || ln > MAX_LN || r < MIN_R || p < 1 || p > MAX_P) return null;
	const N = 2 ** ln;
	if (128 * N * r > MAX_MEMORY) return null;
	const salt = Buffer.from(saltText, "base64url");
	const key = Buffer.from(keyText, "base64url");
	if (salt.length < MIN_SALT_BYTES || salt.length > MAX_BYTES) return null;
	if (key.length < MIN_KEY_BYTES || key.length > MAX_BYTES) return null;
	return { N, r, p, salt, key };
}

/** The key that scrypt makes of a password, off the thread that answers requests. */
function derive(
	password: string,
	{ N, r, p, salt }: Omit<ParsedHash, "key">,
	length: number,
): Promise<Buffer> {
	// Node's own limit is 32 MiB, which is what N = 2^15 with r = 8 needs, and not a byte more.
	const options = { N, r, p, maxmem: 256 * N * r };
	return new Promise((resolve, reject) => {
		scrypt(password.normalize("NFKC"), salt, length, options, (err, key) => {
			if (err) reject(err);
			else resolve(key);
		});
	});
}
