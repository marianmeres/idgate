/**
 * Who exists: what idgate asks for an identity, and which addresses, ids and group names
 * are taken.
 *
 * @module
 */

import type { Identity } from "./kit.ts";

/**
 * What knows who exists. It is asked on every request that needs an identity and nothing is
 * kept, so an identity that is taken out is nobody on the next request.
 *
 * `null` is nobody. A lookup that rejects cannot answer, which is never read as nobody.
 */
export interface IdentitySource {
	/** The person with this address, which is as {@link normalizeEmail} gives it. */
	byEmail(email: string): Promise<Identity | null>;
	/** The person or the agent with this id. */
	byId(id: string): Promise<Identity | null>;
	/**
	 * The agent whose access token has this hash: SHA-256 in lower-case hexadecimal. A source
	 * is never given the token itself. One without this method has no agents.
	 */
	byTokenHash?(hash: string): Promise<Identity | null>;
	/**
	 * The hash of the password of the person with this address, as `hashPassword` makes it,
	 * or `null` when there is no such person or they have no password. A source is never
	 * given a password, and idgate does the comparing. It is asked only where `passwords` is
	 * on, and has to be there then.
	 */
	passwordHashByEmail?(email: string): Promise<string | null>;
}

/** The longest address taken. */
export const MAX_EMAIL_LENGTH = 254;

/**
 * Characters that a mail header reads as more than a part of an address: they separate
 * addresses, or set off a group, a name or a comment. A code for `ann,bob@example.com` would
 * be sent to `bob@example.com`.
 */
const HEADER_SYNTAX = /[,;:<>()"]/;

const IDENTITY_ID = /^[A-Za-z0-9._-]{1,64}$/;
const GROUP_NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const GROUP_SEPARATORS = /[\s,;]+/;

/**
 * The address trimmed and in lower case, or `null` when it is not one.
 *
 * An address has exactly one `@` with something before it, and a dot inside its domain,
 * neither first nor last. It has no whitespace, no control character and none of
 * `, ; : < > ( ) "`, and is at most {@link MAX_EMAIL_LENGTH} characters long.
 */
export function normalizeEmail(input: string): string | null {
	// What a request's body holds may be anything, whatever the type says.
	if (typeof input !== "string") return null;
	const email = input.trim().toLowerCase();
	if (email.length > MAX_EMAIL_LENGTH) return null;
	if (/[\s\p{Cc}]/u.test(email) || HEADER_SYNTAX.test(email)) return null;
	const [local, domain, ...rest] = email.split("@");
	if (!local || !domain || rest.length > 0) return null;
	if (domain.indexOf(".") < 1 || domain.endsWith(".")) return null;
	return email;
}

/** Whether `value` can be an identity's id. Ids are compared exactly, letter case included. */
export function isIdentityId(value: unknown): value is string {
	return typeof value === "string" && IDENTITY_ID.test(value);
}

/**
 * The group names of a cell that separates them by whitespace, commas or semicolons: in lower
 * case, each once, in the order given. What is not a group name is left out.
 *
 * A group name is 1 to 64 characters of `a-z 0-9 _ -`, the first a letter or a digit.
 */
export function normalizeGroups(cell: string): string[] {
	return [...new Set(groupWords(cell).filter((word) => GROUP_NAME.test(word)))];
}

/** The one group name that `value` is, in lower case, or `null` when it is anything else. */
export function normalizeGroup(value: unknown): string | null {
	const name = typeof value === "string" ? value.trim().toLowerCase() : "";
	return GROUP_NAME.test(name) ? name : null;
}

/** Whether {@link normalizeGroups} leaves something of `cell` out. */
export function hasInvalidGroup(cell: string): boolean {
	return groupWords(cell).some((word) => !GROUP_NAME.test(word));
}

function groupWords(cell: string): string[] {
	return cell
		.toLowerCase()
		.split(GROUP_SEPARATORS)
		.filter((word) => word !== "");
}
