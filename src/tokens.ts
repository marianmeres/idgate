/**
 * The access tokens of agents: how one is made, what is kept of it, and how a request
 * shows it.
 *
 * A token is seen once, when it is made. What idgate keeps and looks for is its hash.
 *
 * @module
 */

import { createHash, randomBytes } from "node:crypto";

/** How a token made here starts. It tells people and secret scanners what the text is. */
export const TOKEN_PREFIX = "idg_";
/** The longest token taken. */
export const MAX_TOKEN_LENGTH = 512;

const RANDOM_BYTES = 32;
const TOKEN_HASH = /^[0-9a-f]{64}$/i;
const VISIBLE_ASCII = /^[!-~]+$/;
/** The scheme, and whatever follows it. */
const BEARER = /^bearer(?:\s+(.*))?$/is;

/** A new token: the prefix and 32 random bytes in base64url. */
export function newToken(): string {
	return TOKEN_PREFIX + randomBytes(RANDOM_BYTES).toString("base64url");
}

/**
 * What a token is known by: the SHA-256 of its UTF-8 bytes, in lower-case hexadecimal.
 *
 * A slow hash would add nothing. It is there for passwords, which can be guessed, and a
 * random token of this length cannot.
 */
export function hashToken(token: string): string {
	return createHash("sha256").update(token, "utf8").digest("hex");
}

/** Whether `value` can be a token's hash: 64 hexadecimal characters, in either case. */
export function isTokenHash(value: unknown): value is string {
	return typeof value === "string" && TOKEN_HASH.test(value);
}

/**
 * Whether `value` can be a token: 1 to {@link MAX_TOKEN_LENGTH} visible ASCII characters,
 * from `!` to `~`. The prefix is not asked for, so that an app's older tokens are taken too.
 */
export function isToken(value: unknown): value is string {
	return (
		typeof value === "string" &&
		value.length <= MAX_TOKEN_LENGTH &&
		VISIBLE_ASCII.test(value)
	);
}

/**
 * The token of an `Authorization: Bearer` header, the scheme's letter case aside. `null`
 * without such a header, and `""` for one without a token.
 *
 * What follows the scheme is given as it is, and may not be a token: {@link isToken} tells.
 * It is not `null` then, because a request that tried to show a token must not be taken for
 * one that showed none.
 */
export function bearerToken(header: string | null | undefined): string | null {
	const found = BEARER.exec((header ?? "").trim());
	return found ? (found[1] ?? "") : null;
}
