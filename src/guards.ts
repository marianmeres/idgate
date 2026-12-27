/**
 * The checks in front of a route that changes something: where the request comes from, whose
 * client address it has, whether its body is a small JSON object, and whether the same has
 * been asked for too often.
 *
 * Each is demino middleware that throws an HTTP error or lets the request on. None of them
 * asks who an e-mail address belongs to. A limit counts an address that is nobody's just as
 * it counts a person's, so being stopped by one says nothing about who is known.
 *
 * @module
 */

import { isIP } from "node:net";
import type { DeminoContext, DeminoHandler } from "@marianmeres/demino";
import { bodyLimit, rateLimit } from "@marianmeres/demino";
import { createHttpError } from "@marianmeres/http-utils";
import { normalizeEmail } from "./identity.ts";
import type { RateLimit, ResolvedOptions } from "./options.ts";

/** How many bytes of a body {@link jsonBody} takes unless told otherwise: 16 kB. */
export const DEFAULT_JSON_BODY_MAX_BYTES = 16 * 1024;

/** What {@link clientIp} answers when nothing gives an address. */
export const UNKNOWN_IP = "unknown";

/** Stands in for the address of a body that has no valid one. It cannot be an address. */
const NO_EMAIL_KEY = "invalid";

/** The methods that change nothing. */
const SAFE_METHODS: ReadonlySet<string> = new Set(["GET", "HEAD"]);
/** Those, and the one a browser asks for leave with, before a request to another origin. */
const SAFE_CROSS_ORIGIN_METHODS: ReadonlySet<string> = new Set([
	...SAFE_METHODS,
	"OPTIONS",
]);

/** The limits of the routes that sign in. Each keeps a count of its own, in memory. */
export interface Limiters {
	/** Codes asked for, per client address: `limits.otpRequestPerIp`. */
	otpRequestIp: DeminoHandler;
	/** The wait between two codes for one e-mail address: `limits.otpRequestCooldownSeconds`. */
	otpRequestCooldown: DeminoHandler;
	/** Codes asked for, per e-mail address: `limits.otpRequestPerEmail`. */
	otpRequestEmail: DeminoHandler;
	/** Codes tried, per client address: `limits.otpVerifyPerIp`. */
	otpVerifyIp: DeminoHandler;
	/** Passwords tried, per client address: `limits.passwordPerIp`. */
	passwordIp: DeminoHandler;
	/** Passwords tried, per e-mail address: `limits.passwordPerEmail`. */
	passwordEmail: DeminoHandler;
}

/**
 * The client's address: the header that `clientIpHeader` names, when its value is one IP
 * address, and otherwise the socket's. {@link UNKNOWN_IP} when there is neither.
 *
 * No other header is read, whatever it is called. Any client can send one, and would choose
 * its own address with it, and so its own limit.
 */
export function clientIp(req: Request, ctx: DeminoContext, o: ResolvedOptions): string {
	if (o.clientIpHeader !== null) {
		const value = req.headers.get(o.clientIpHeader)?.trim() ?? "";
		if (isIP(value) !== 0) return value;
	}
	return ctx.ip || UNKNOWN_IP;
}

/** Whether `origin` is the public origin or one of `allowedOrigins`. */
export function isSiteOrigin(o: ResolvedOptions, origin: string | null): boolean {
	return origin !== null && (origin === o.origin || o.allowedOrigins.includes(origin));
}

/**
 * Answers 403 to a request that may change something, unless its `Origin` header is the
 * public origin: it has to come from idgate's own page. A request without the header is
 * refused as well. `GET` and `HEAD` pass.
 */
export function requireOwnOrigin(o: ResolvedOptions): DeminoHandler {
	return requireOrigin(SAFE_METHODS, (origin) => origin === o.origin);
}

/**
 * {@link requireOwnOrigin} for a route that the site's other apps call too: an origin of
 * `allowedOrigins` passes as well. So does `OPTIONS`, with which a browser asks first whether
 * it may send the request at all.
 */
export function requireSiteOrigin(o: ResolvedOptions): DeminoHandler {
	return requireOrigin(SAFE_CROSS_ORIGIN_METHODS, (origin) => isSiteOrigin(o, origin));
}

/**
 * Reads the body, a JSON object, into `ctx.locals.body`.
 *
 * Answers 415 to a content type other than `application/json`, 413 to a body of more than
 * `maxBytes`, 411 to one that does not declare its length, and 400 to one that is not valid
 * UTF-8, not JSON, or JSON of something other than an object. A declared length is not
 * trusted: reading stops at the limit too.
 */
export function jsonBody(maxBytes: number = DEFAULT_JSON_BODY_MAX_BYTES): DeminoHandler {
	const checkDeclaredLength = bodyLimit({ maxSize: maxBytes });
	return async (req, info, ctx) => {
		if (!isJsonContentType(req.headers.get("content-type"))) {
			throw createHttpError(415, "Content type must be application/json");
		}
		await checkDeclaredLength(req, info, ctx);
		const bytes = await readAtMost(req, maxBytes);
		let body: unknown;
		try {
			body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
		} catch {
			throw createHttpError(400, "Request body is not valid JSON");
		}
		if (body === null || typeof body !== "object" || Array.isArray(body)) {
			throw createHttpError(400, "Request body must be a JSON object");
		}
		ctx.locals.body = body;
	};
}

/**
 * The limits as `o.limits` sets them. Over one, the answer is 429 with `Retry-After`.
 *
 * A limit of 5 an hour is a bucket of 5 that fills up again at 5 an hour: the five may come
 * at once, and the next one is free 12 minutes later. Those that count per e-mail address
 * take it from the body, so {@link jsonBody} goes before them.
 */
export function createLimiters(o: ResolvedOptions): Limiters {
	const byIp: KeyOf = (req, ctx) => clientIp(req, ctx, o);
	const byEmail: KeyOf = (_req, ctx) => bodyEmail(ctx) ?? NO_EMAIL_KEY;
	const { otpRequestPerIp, otpRequestPerEmail, otpVerifyPerIp } = o.limits;
	const { passwordPerIp, passwordPerEmail } = o.limits;
	const cooldown = o.limits.otpRequestCooldownSeconds;
	return {
		otpRequestIp: limiter(otpRequestPerIp, byIp),
		otpRequestCooldown:
			cooldown > 0 ? limiter({ max: 1, perSeconds: cooldown }, byEmail) : () => {},
		otpRequestEmail: limiter(otpRequestPerEmail, byEmail),
		otpVerifyIp: limiter(otpVerifyPerIp, byIp),
		passwordIp: limiter(passwordPerIp, byIp),
		passwordEmail: limiter(passwordPerEmail, byEmail),
	};
}

/** What a limit counts a request under. Never empty: `rateLimit` lets an empty key pass. */
type KeyOf = (req: Request, ctx: DeminoContext) => string;

function limiter({ max, perSeconds }: RateLimit, keyOf: KeyOf): DeminoHandler {
	return rateLimit((req, _info, ctx) => keyOf(req, ctx), {
		maxSize: max,
		refillSizePerSecond: max / perSeconds,
	});
}

function requireOrigin(
	exempt: ReadonlySet<string>,
	isTaken: (origin: string | null) => boolean,
): DeminoHandler {
	return (req) => {
		if (exempt.has(req.method) || isTaken(req.headers.get("origin"))) return;
		throw createHttpError(403, "Origin not allowed");
	};
}

/** The normalised address of the body that {@link jsonBody} read, if it has a valid one. */
function bodyEmail(ctx: DeminoContext): string | null {
	const body = ctx.locals.body as { email?: unknown } | undefined;
	const email = body?.email;
	return typeof email === "string" ? normalizeEmail(email) : null;
}

/** Letter case and parameters, such as `; charset=utf-8`, make no difference. */
function isJsonContentType(value: string | null): boolean {
	return value?.split(";")[0]?.trim().toLowerCase() === "application/json";
}

/** The whole body, or a 413 as soon as there is more of it than `maxBytes`. */
async function readAtMost(req: Request, maxBytes: number): Promise<Uint8Array> {
	const chunks: Uint8Array[] = [];
	let size = 0;
	// Leaving the loop by a throw cancels the stream, so the rest is not read.
	for await (const chunk of req.body ?? []) {
		size += chunk.byteLength;
		if (size > maxBytes) {
			throw createHttpError(413, `Request body too large (max ${maxBytes} bytes).`);
		}
		chunks.push(chunk);
	}
	return Buffer.concat(chunks, size);
}
