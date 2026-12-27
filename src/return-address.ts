/**
 * Which address a browser may be sent back to after a sign-in.
 *
 * The address comes with the link that brought the person here, so anybody can write one. A
 * wrong answer here would make idgate a way to send people from a site they trust to any
 * other: an open redirect.
 *
 * @module
 */

import { isSiteOrigin } from "./guards.ts";
import type { ResolvedOptions } from "./options.ts";

/** The longest address taken. */
export const MAX_RETURN_LENGTH = 2000;

/**
 * Characters that URL parsers do not agree on. A tab or a line break is dropped and a
 * backslash is read as a slash, so either can turn what looks like a path into another host:
 * `/`, a tab and `/evil.example` is `//evil.example`. The check has to come before the parsing.
 */
const AMBIGUOUS = /[\p{Cc}\\]/u;

/**
 * The address to go back to, as an absolute URL with its hash, or `null` when `value` is not
 * one to go to.
 *
 * It is a path on the public origin, which starts with exactly one slash, or a whole `https:`
 * or `http:` URL whose origin is the public one or one of `allowedOrigins`. It is at most
 * {@link MAX_RETURN_LENGTH} characters long, with no control character, no backslash, no user
 * name and no password.
 *
 * Only the answer may be used, never `value` itself: the answer is what was checked.
 */
export function resolveReturn(o: ResolvedOptions, value: unknown): string | null {
	if (typeof value !== "string" || value.length > MAX_RETURN_LENGTH) return null;
	if (AMBIGUOUS.test(value)) return null;
	const isPath = value.startsWith("/") && !value.startsWith("//");
	const url = isPath ? URL.parse(value, o.origin) : URL.parse(value);
	if (url === null) return null;
	// A `blob:` URL has the origin of the page that made it, so the origin is not enough.
	if (url.protocol !== "https:" && url.protocol !== "http:") return null;
	if (url.username !== "" || url.password !== "") return null;
	return isSiteOrigin(o, url.origin) ? url.href : null;
}
