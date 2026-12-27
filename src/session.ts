/**
 * The session: a signed token that names a person, and the attributes of the two cookies.
 *
 * A token is `v1.<payload>.<signature>`. The payload is base64url of the JSON
 * `{ s, i, x, a }`: the person's id, when it was issued and when it expires, both in seconds,
 * and the instance's id. The signature is base64url of HMAC-SHA256 over `v1.<payload>`, keyed
 * with the session secret. The instance's id follows from the public URL, so two instances
 * with one secret still refuse each other's tokens.
 *
 * Nothing about a session is stored, so a token that verifies says only that this instance
 * issued it and that its time has not run out. Whether its id is still a person's is for the
 * caller to ask, every time.
 *
 * @module
 */

import { createHmac, timingSafeEqual } from "node:crypto";
import type { CookieOptions } from "@marianmeres/demino";
import { isIdentityId } from "./identity.ts";
import type { ResolvedOptions } from "./options.ts";

/** What a valid token says. The times are in seconds since the epoch. */
export interface SessionPayload {
	/** The person's id. */
	id: string;
	/** When the token was issued. */
	iat: number;
	/** The first second in which it is no longer valid. */
	exp: number;
}

/** The code cookie's name is the session cookie's name and this. */
export const CODE_COOKIE_SUFFIX = "_otp";

const VERSION = "v1";
const DAY_SECONDS = 24 * 3600;
/** How far ahead of this clock a token may have been issued. */
const MAX_CLOCK_SKEW_MS = 60_000;
/** The age past which a token that is used is replaced by a fresh one. */
const RENEW_AFTER_MS = DAY_SECONDS * 1000;
/** No token made here comes near it. A longer text is refused before any work is done on it. */
const MAX_SESSION_TOKEN_LENGTH = 2048;
const BASE64URL = /^[A-Za-z0-9_-]+$/;

/** A token for the person with this id, valid from `nowMs` for `sessionDays`. */
export function createSessionToken(
	o: ResolvedOptions,
	personId: string,
	nowMs: number,
): string {
	const i = Math.floor(nowMs / 1000);
	const x = i + o.sessionDays * DAY_SECONDS;
	const json = JSON.stringify({ s: personId, i, x, a: o.instanceId });
	const signed = `${VERSION}.${Buffer.from(json, "utf8").toString("base64url")}`;
	return `${signed}.${sign(o.sessionSecret, signed)}`;
}

/**
 * What `token` says, or `null` when it is not a token this instance issued and still takes at
 * `nowMs`. The token is whatever a browser sent: no value of it makes this throw.
 */
export function verifySessionToken(
	o: ResolvedOptions,
	token: string | null | undefined,
	nowMs: number,
): SessionPayload | null {
	if (typeof token !== "string" || token.length > MAX_SESSION_TOKEN_LENGTH) return null;

	const [version, payload, signature, ...rest] = token.split(".");
	if (version !== VERSION || !payload || !signature || rest.length > 0) return null;
	if (!BASE64URL.test(payload) || !BASE64URL.test(signature)) return null;

	// Nothing of the payload is read before the signature is known to be right.
	const expected = Buffer.from(sign(o.sessionSecret, `${version}.${payload}`), "utf8");
	const given = Buffer.from(signature, "utf8");
	// `timingSafeEqual` throws on two lengths. The right length is no secret.
	if (given.length !== expected.length || !timingSafeEqual(given, expected))
		return null;

	const data = parseObject(Buffer.from(payload, "base64url").toString("utf8"));
	if (data === null) return null;
	const { s, i, x, a } = data;
	if (!isIdentityId(s) || !isWholeNumber(i) || !isWholeNumber(x)) return null;
	if (a !== o.instanceId) return null;
	if (nowMs >= x * 1000) return null;
	if (i * 1000 > nowMs + MAX_CLOCK_SKEW_MS) return null;

	return { id: s, iat: i, exp: x };
}

/** Whether a valid session is due for a fresh token: its own is more than 24 hours old. */
export function shouldRenew(p: SessionPayload, nowMs: number): boolean {
	return nowMs - p.iat * 1000 > RENEW_AFTER_MS;
}

/**
 * The attributes of the session cookie, whose name is `o.cookieName`. A browser removes a
 * cookie only when told the `Path` and the `Domain` it was set with, so removing it takes
 * these as well.
 */
export function sessionCookieOptions(o: ResolvedOptions): CookieOptions {
	const options: CookieOptions = {
		httpOnly: true,
		secure: o.secureCookies,
		sameSite: "Lax",
		path: o.cookiePath,
		maxAge: o.sessionDays * DAY_SECONDS,
	};
	if (o.cookieDomain !== null) options.domain = o.cookieDomain;
	return options;
}

/**
 * The attributes of the code cookie, which ties a pending code to the browser that asked for
 * it. Only idgate reads that one, so it stays on the mount path and on the public host,
 * whatever the session cookie is set to. Removing it takes these as well.
 */
export function codeCookieOptions(o: ResolvedOptions): CookieOptions {
	return {
		httpOnly: true,
		secure: o.secureCookies,
		sameSite: "Lax",
		path: o.basePath || "/",
		maxAge: o.otp.ttlSeconds,
	};
}

/** base64url of HMAC-SHA256 over `data`. */
function sign(secret: string, data: string): string {
	return createHmac("sha256", secret).update(data, "utf8").digest("base64url");
}

/** The JSON object that `text` is, or `null` when it is anything else. */
function parseObject(text: string): Record<string, unknown> | null {
	try {
		const data: unknown = JSON.parse(text);
		if (data === null || typeof data !== "object" || Array.isArray(data)) return null;
		return data as Record<string, unknown>;
	} catch {
		return null;
	}
}

function isWholeNumber(value: unknown): value is number {
	return Number.isSafeInteger(value);
}
