/**
 * The store of pending codes: the one-time codes that were asked for and not yet used.
 *
 * A code is filed under a nonce, 32 random bytes that the caller keeps in an `HttpOnly`
 * cookie. So a code belongs to the browser that asked for it: that browser alone can try it,
 * and its next request replaces it. Somebody who only knows an address can reach none of its
 * codes, neither to guess at one nor to use up its attempts.
 *
 * Whether an address is a person's is the caller's to say, as `known`. A code for any other
 * address is made, filed and counted down in the same way, so that nothing here tells the two
 * apart by the work done. It is never sent, and even the right guess at it does not sign
 * anybody in.
 *
 * Addresses are compared as they are given: the caller passes them through `normalizeEmail`
 * first, to `issue` and to `verify` alike. Everything is in memory, so a restart drops the
 * pending codes and a person asks for a new one.
 *
 * @module
 */

import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import type { OtpOptions } from "./options.ts";

/** The code's own settings, and what the store needs besides them. */
export interface OtpStoreOptions extends OtpOptions {
	/** The clock, in milliseconds since the epoch. */
	now: () => number;
	/** How many codes are held at most. One more pushes the oldest out. Default `10_000`. */
	maxEntries?: number;
	/** What makes a code of `length` digits. Default {@link randomDigits}. */
	randomCode?: (length: number) => string;
}

/**
 * Why a code was refused. It is for the caller's own log: a visitor who is told more than how
 * many attempts remain could learn from it whether an address is known.
 */
export type OtpFailure = "no_code" | "expired" | "exhausted" | "mismatch" | "unknown";

/** What comes of trying a code. */
export type OtpVerifyResult =
	{ ok: true } | { ok: false; reason: OtpFailure; attemptsRemaining: number };

/** The pending codes of one instance. */
export interface OtpStore {
	/**
	 * Makes a code for `email`, and the nonce it is filed under. The code filed under
	 * `previousNonce` is dropped, whichever address it was for. With `known: false` the code
	 * must not be sent: it is there for the work to be the same, and never verifies.
	 */
	issue(
		email: string,
		known: boolean,
		previousNonce?: string,
	): { nonce: string; code: string };
	/**
	 * Tries `code` as the one filed under `nonce` for `email`. The answer is the first of
	 * these that holds:
	 *
	 * - `no_code`: nothing is filed there, or it is for another address. Nothing changes.
	 * - `expired`: its time has run out. It is dropped.
	 * - `exhausted`: it has no attempts left, whatever the guess.
	 * - `mismatch`: the guess is wrong. This and the next one use an attempt.
	 * - `unknown`: the guess is right and the address was not a known one.
	 * - ok: the guess is right. The code is dropped, so it works once.
	 */
	verify(nonce: string, email: string, code: string): OtpVerifyResult;
	/** How many codes are held, with the expired ones that no `issue` has cleared yet. */
	readonly size: number;
}

interface PendingCode {
	email: string;
	code: string;
	known: boolean;
	/** The first millisecond in which the code is no longer taken. */
	expiresAt: number;
	attemptsLeft: number;
}

const DEFAULT_MAX_ENTRIES = 10_000;
const NONCE_BYTES = 32;
/** `randomInt` takes a range below 2^48, and 10^14 is the largest power of ten under it. */
const MAX_DIGITS_PER_DRAW = 14;

/**
 * `length` random decimal digits, every one of them as likely as any other. A leading zero
 * stays.
 *
 * @param pick Gives a random integer from `min` up to and without `max`. Only a test passes
 *   its own.
 */
export function randomDigits(
	length: number,
	pick: (min: number, max: number) => number = randomInt,
): string {
	let digits = "";
	while (digits.length < length) {
		const count = Math.min(length - digits.length, MAX_DIGITS_PER_DRAW);
		digits += String(pick(0, 10 ** count)).padStart(count, "0");
	}
	return digits;
}

/** An empty store of pending codes. */
export function createOtpStore(o: OtpStoreOptions): OtpStore {
	const { codeLength, ttlSeconds, maxAttempts, now } = o;
	const maxEntries = Math.max(1, o.maxEntries ?? DEFAULT_MAX_ENTRIES);
	const randomCode = o.randomCode ?? randomDigits;
	/** By nonce. A `Map` keeps the order of insertion, so the first one is the oldest. */
	const pending = new Map<string, PendingCode>();

	/** Drops what has expired by `nowMs`, and then the oldest until one more fits. */
	function makeRoom(nowMs: number): void {
		for (const [nonce, entry] of pending) {
			if (nowMs >= entry.expiresAt) pending.delete(nonce);
		}
		for (const oldest of pending.keys()) {
			if (pending.size < maxEntries) break;
			pending.delete(oldest);
		}
	}

	return {
		issue(email, known, previousNonce) {
			if (typeof previousNonce === "string") pending.delete(previousNonce);
			const nowMs = now();
			makeRoom(nowMs);

			const nonce = randomBytes(NONCE_BYTES).toString("base64url");
			const code = randomCode(codeLength);
			pending.set(nonce, {
				email,
				code,
				known,
				expiresAt: nowMs + ttlSeconds * 1000,
				attemptsLeft: maxAttempts,
			});
			return { nonce, code };
		},

		verify(nonce, email, code) {
			const entry = pending.get(nonce);
			if (entry === undefined || entry.email !== email) return refused("no_code");
			if (now() >= entry.expiresAt) {
				pending.delete(nonce);
				return refused("expired");
			}
			if (entry.attemptsLeft <= 0) return refused("exhausted");

			// Counted before the comparison, so that no outcome of it is a free guess.
			entry.attemptsLeft -= 1;
			if (!isSameCode(entry.code, code))
				return refused("mismatch", entry.attemptsLeft);
			if (!entry.known) return refused("unknown", entry.attemptsLeft);

			pending.delete(nonce);
			return { ok: true };
		},

		get size() {
			return pending.size;
		},
	};
}

function refused(reason: OtpFailure, attemptsRemaining = 0): OtpVerifyResult {
	return { ok: false, reason, attemptsRemaining };
}

/**
 * Whether the guess is the code, in a time that does not say where the two differ. Their
 * digests are compared, because `timingSafeEqual` takes only inputs of one length.
 */
function isSameCode(code: string, guess: unknown): boolean {
	// The guess comes from a request's body, and may be anything.
	if (typeof guess !== "string") return false;
	return timingSafeEqual(sha256(code), sha256(guess));
}

function sha256(text: string): Buffer {
	return createHash("sha256").update(text, "utf8").digest();
}
