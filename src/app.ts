/**
 * The app factory: {@link createIdgate} puts the modules together into a demino app at the
 * public URL's path.
 *
 * | Method and path | Purpose |
 * | --- | --- |
 * | `GET /health` | `{ "ok": true }` |
 * | `GET /api/boot` | What the page needs before anything else, and who is signed in |
 * | `POST /api/otp/request` | Asks for a code |
 * | `POST /api/otp/verify` | Signs in with a code |
 * | `POST /api/logout`, and `OPTIONS` | Signs out in this browser, also from the site's other origins |
 * | `GET /api/whoami`, and `OPTIONS` | Tells an app whom a request belongs to |
 * | `GET /theme.css` | The look of the page |
 * | `GET /`, and the files it loads | The page: see `client-assets.ts` |
 *
 * `api/whoami` is for the apps of the site, and takes an agent's token as well as a person's
 * cookie. {@link Idgate.kit} gives the same answer without HTTP. The routes above it are the
 * page's own, and they look at the cookie only: an `Authorization` header means nothing to
 * them.
 *
 * Every JSON answer is `no-store`, and every error is `{ "error": "<text>" }`. An error that
 * was not raised on purpose, such as a file that cannot be written, gives the text of its
 * status and nothing more. What went wrong is in the log.
 *
 * @module
 */

import { stat } from "node:fs/promises";
import { join } from "node:path";
import type {
	CookieOptions,
	Demino,
	DeminoContext,
	DeminoHandler,
	DeminoLogger,
	DeminoResponseHook,
} from "@marianmeres/demino";
import { cors, demino, parseCookies, serializeCookie } from "@marianmeres/demino";
import { createHttpError, getErrorMessage, HTTP_ERROR } from "@marianmeres/http-utils";
import type { SendOptions } from "@marianmeres/send-email";
import type { AccessEntry } from "./access-log.ts";
import { createAccessLog } from "./access-log.ts";
import { PUBLIC_DIR, registerClientRoutes } from "./client-assets.ts";
import { createFileIdentities } from "./file-identities.ts";
import {
	clientIp,
	createLimiters,
	isSiteOrigin,
	jsonBody,
	requireOwnOrigin,
	requireSiteOrigin,
} from "./guards.ts";
import { loadAllCustomMessages } from "./i18n/load.ts";
import type { IdentitySource } from "./identity.ts";
import { isIdentityId, MAX_EMAIL_LENGTH, normalizeEmail } from "./identity.ts";
import type { Credentials, Identity, IdentityAnswer, IdentityKit } from "./kit.ts";
import { CONTRACT_VERSION, credentialsOf, IdentityUnavailableError } from "./kit.ts";
import { buildOtpMail, sendMail } from "./mail.ts";
import type { IdgateOptions, ResolvedOptions } from "./options.ts";
import { resolveOptions } from "./options.ts";
import type { OtpFailure } from "./otp.ts";
import { createOtpStore } from "./otp.ts";
import { resolveReturn } from "./return-address.ts";
import {
	CODE_COOKIE_SUFFIX,
	codeCookieOptions,
	createSessionToken,
	sessionCookieOptions,
	shouldRenew,
	verifySessionToken,
} from "./session.ts";
import { readBundledTheme, registerThemeRoute } from "./theme.ts";
import { bearerToken, hashToken, isToken } from "./tokens.ts";
import { VERSION } from "./version.ts";

/** One instance, as {@link createIdgate} makes it. */
export interface Idgate {
	/** Answers a request: `(req, info?) => Promise<Response>`, mounted at `options.basePath`. */
	app: Demino;
	options: ResolvedOptions;
	/** The option, or the source over the files of `configDir`. */
	identities: IdentitySource;
	/**
	 * Tells an app in the same process whom a request belongs to, as `GET /api/whoami` tells
	 * one that asks over HTTP. It makes no request, and works whether or not `app` is served.
	 */
	kit: IdentityKit;
	/**
	 * Creates `logDir` when it is missing, and checks that the access log can be written in
	 * it. Does nothing without a `logDir`. Call it before the app is served: with a log that
	 * cannot be written nobody can sign in.
	 *
	 * @throws {ConfigError} that names `logDir`.
	 */
	checkWritable(): Promise<void>;
	/** Stops the access log's timer. Nothing else is left running. */
	close(): Promise<void>;
}

/** What `GET /api/boot` answers. */
export interface BootPayload {
	/** This package's version. */
	version: string;
	languages: string[];
	defaultLanguage: string;
	/** The deployment's own texts by language: `{}` for a language it has none for. */
	messages: Record<string, Record<string, string>>;
	otp: { codeLength: number; resendCooldownSeconds: number };
	supportEmail: string | null;
	mainSiteUrl: string | null;
	/** Addresses relative to the page. `null` when the deployment has no logo. */
	logo: { light: string; dark: string | null } | null;
	/** The person the session belongs to, or `null`. Never an agent. */
	identity: Identity | null;
	/** Where to go once signed in: the `return` parameter, when it is an address to go to. */
	redirect: string | null;
}

/** The one kind of identity that signs in and has a session. */
interface Person extends Identity {
	kind: "person";
	email: string;
}

/** The kind that shows an access token, and has no session. */
interface Agent extends Identity {
	kind: "agent";
	email: null;
}

/** Whom a `Cookie` header belongs to, and the `Set-Cookie` values its answer has to carry. */
interface SessionAnswer {
	identity: Person | null;
	setCookies: string[];
}

/** The deployment's logo, inside the public part of `configDir`. */
const LOGO_FILE = "logo.svg";
const DARK_LOGO_FILE = "logo-dark.svg";

/**
 * Makes an instance out of `options`. It listens nowhere: serve its `app`, once
 * {@link Idgate.checkWritable} has passed. The files of `configDir` are read when a request
 * needs them. With a `logDir`, the access log starts to remove its old files, and goes on
 * until {@link Idgate.close}.
 *
 * @throws {ConfigError} that names the option that cannot work.
 */
export function createIdgate(options: IdgateOptions): Idgate {
	const o = resolveOptions(options);
	const bundledTheme = readBundledTheme(o.theme);
	const identities =
		o.identities ??
		createFileIdentities({ configDir: o.configDir, logger: o.logger });
	const accessLog = createAccessLog({
		logDir: o.logDir,
		onAccess: o.onAccess,
		retentionMonths: o.logRetentionMonths,
		now: o.now,
		logger: o.logger,
	});

	/**
	 * What the identity source answers to one lookup, when `isExpected` takes it, and `null`
	 * for anything else. A source that cannot answer fails the request with a 503, so that it
	 * is never read as nobody.
	 *
	 * The answer is copied, because a host's source may hand over a whole row of its own, and
	 * what is not a part of an identity must not go out with it.
	 */
	async function askIdentities<T extends Identity>(
		lookup: () => Promise<Identity | null>,
		isExpected: (identity: Identity) => identity is T,
	): Promise<T | null> {
		let answer: Identity | null;
		try {
			answer = await lookup();
		} catch (err) {
			o.logger.error(`The identity source cannot answer: ${errorMessage(err)}`);
			throw createHttpError(503, "identities_unavailable", null, err);
		}
		if (!answer) return null;
		const { id, kind, email, name, groups } = answer;
		const identity: Identity = { id, kind, email, name, groups };
		return isExpected(identity) ? identity : null;
	}

	/** The person with this address, which is as `normalizeEmail` gives it. */
	function personByEmail(email: string): Promise<Person | null> {
		return askIdentities(
			() => identities.byEmail(email),
			(found): found is Person => isPerson(found) && found.email === email,
		);
	}

	/** The session cookie with a fresh token for `person`, as `Set-Cookie` text. */
	function sessionCookie(person: Person, nowMs: number): string {
		const token = createSessionToken(o, person.id, nowMs);
		return serializeCookie(o.cookieName, token, sessionCookieOptions(o));
	}

	/**
	 * The person whose session a request's `Cookie` header holds. The token has to verify, and
	 * its id has to be a person's still: that is asked every time.
	 *
	 * @param renew Whether a token more than a day old is replaced. The fresh one is in the
	 *   answer's `setCookies`.
	 */
	async function sessionIdentity(
		cookieHeader: string | null | undefined,
		renew: boolean,
	): Promise<SessionAnswer> {
		const token = parseCookies(cookieHeader ?? null)[o.cookieName];
		const nowMs = o.now();
		const session = verifySessionToken(o, token, nowMs);
		if (session === null) return { identity: null, setCookies: [] };
		const identity = await askIdentities(
			() => identities.byId(session.id),
			(found): found is Person => isPerson(found) && found.id === session.id,
		);
		const isDue = identity !== null && renew && shouldRenew(session, nowMs);
		return { identity, setCookies: isDue ? [sessionCookie(identity, nowMs)] : [] };
	}

	/** The agent whose access token this is. The source is asked with its hash only. */
	function agentByToken(token: string): Promise<Agent | null> {
		return askIdentities(
			async () => (await identities.byTokenHash?.(hashToken(token))) ?? null,
			isAgent,
		);
	}

	/**
	 * Whom a request with these credentials belongs to. Both `api/whoami` and the kit answer
	 * with this and add nothing of their own, so they cannot come to differ.
	 *
	 * A bearer token goes first, and alone decides. When it is nobody's the cookie is not
	 * looked at, so that a request which shows a token is never taken for the person whose
	 * cookie came with it, and never renews that person's session.
	 */
	async function whoIs(
		credentials: Credentials,
	): Promise<Pick<IdentityAnswer, "identity" | "setCookies">> {
		const token = bearerToken(credentials.authorization);
		if (token === null) return await sessionIdentity(credentials.cookie, true);
		const identity = isToken(token) ? await agentByToken(token) : null;
		// Without the token, which may be a good one that was cut short or mistyped.
		if (identity === null)
			o.logger.debug("A request has a bearer token that is nobody's");
		return { identity, setCookies: [] };
	}

	/** The two addresses of every answer. They are for browsers, so they are public ones. */
	const addresses = { loginUrl: o.pageUrl, logoutUrl: `${o.pageUrl}api/logout` };

	const kit: IdentityKit = {
		async ask(from) {
			try {
				const { identity, setCookies } = await whoIs(credentialsOf(from));
				// A copy, as an answer over HTTP is one: `groups` may be the source's own array.
				return { identity: structuredClone(identity), ...addresses, setCookies };
			} catch (err) {
				// The 503 is `askIdentities` speaking. What the source threw is its cause.
				const cause =
					err instanceof HTTP_ERROR.ServiceUnavailable ? err.cause : err;
				throw new IdentityUnavailableError("idgate cannot tell who is calling", {
					cause,
				});
			}
		},
	};

	/**
	 * Starts a session for a person, however they proved who they are. The caller has recorded
	 * the sign-in by now. Only a person has a session, so anything else is an error here.
	 */
	function startSession(ctx: DeminoContext, identity: Identity): void {
		if (!isPerson(identity)) throw new Error("Only a person can have a session");
		ctx.headers.append("set-cookie", sessionCookie(identity, o.now()));
	}

	/**
	 * Writes to the access log, or fails the request with a 500. That is said here, because
	 * the error may be the host's own, with a status that means something else.
	 */
	async function record(entry: AccessEntry): Promise<void> {
		try {
			await accessLog.write(entry);
		} catch (err) {
			throw createHttpError(500, null, null, err);
		}
	}

	const app = demino(o.basePath, [], {
		logger: deminoLogger(o),
		errorHandler: (_req, _info, ctx) => ({ error: errorText(ctx.error) }),
		onResponse: noStoreJson,
		// The exact time an answer took would help whoever looks for a difference between an
		// address that is known and one that is not.
		noXResponseTime: true,
	});

	app.get("/health", () => ({ ok: true }));

	app.get("/api/boot", async (req, _info, ctx): Promise<BootPayload> => {
		const [messages, logo, session] = await Promise.all([
			loadAllCustomMessages(o.configDir, o.languages, o.logger),
			findLogo(o.configDir),
			sessionIdentity(req.headers.get("cookie"), true),
		]);
		for (const cookie of session.setCookies) ctx.headers.append("set-cookie", cookie);
		return {
			version: VERSION,
			languages: [...o.languages],
			defaultLanguage: o.defaultLanguage,
			messages,
			otp: {
				codeLength: o.otp.codeLength,
				resendCooldownSeconds: o.limits.otpRequestCooldownSeconds,
			},
			supportEmail: o.supportEmail,
			mainSiteUrl: o.mainSiteUrl,
			logo,
			identity: session.identity,
			redirect: resolveReturn(o, ctx.url.searchParams.get("return")),
		};
	});

	registerCodeRoutes(app, { o, personByEmail, record, startSession });

	// The site's other apps sign people out here too. There is no route for `GET`, which makes
	// it a 405: following a link signs nobody out.
	const logoutCors = siteCors(o, "POST");
	app.options("/api/logout", logoutCors);
	app.post("/api/logout", logoutCors, requireSiteOrigin(o), async (req, _info, ctx) => {
		// Not renewed: a fresh session must not go out beside the removal.
		const { identity } = await sessionIdentity(req.headers.get("cookie"), false);
		if (identity !== null) {
			// The log has said why it failed. Whoever wants to leave is not kept in for it.
			await accessLog
				.write({
					event: "logout",
					email: identity.email,
					id: identity.id,
					ip: clientIp(req, ctx, o),
				})
				.catch(() => {});
		}
		removeCookie(ctx, o.cookieName, sessionCookieOptions(o));
		return { ok: true };
	});

	// Not recorded and not limited: an app asks on every request of its own.
	const whoamiCors = siteCors(o, "GET");
	app.options("/api/whoami", whoamiCors);
	app.get("/api/whoami", whoamiCors, async (req, _info, ctx) => {
		// Set before anything can fail, so that an error's answer has it too.
		ctx.headers.set("cache-control", "private, no-store");
		const { identity, setCookies } = await whoIs(credentialsOf(req));
		for (const cookie of setCookies) ctx.headers.append("set-cookie", cookie);
		return { contract: CONTRACT_VERSION, identity, ...addresses };
	});

	registerThemeRoute(app, o, bundledTheme);
	// Last, because the first route that matches a path answers it.
	registerClientRoutes(app, o);

	accessLog.start();

	return {
		app,
		options: o,
		identities,
		kit,
		checkWritable: () => accessLog.checkWritable(),
		async close() {
			accessLog.stop();
		},
	};
}

/** What signing in with a code needs of the instance. */
interface CodeParts {
	o: ResolvedOptions;
	personByEmail(email: string): Promise<Person | null>;
	record(entry: AccessEntry): Promise<void>;
	startSession(ctx: DeminoContext, identity: Identity): void;
}

/**
 * Signing in with a code sent by mail. Nothing outside this function knows about codes, so
 * another way to sign in would be another function like it, with the same parts.
 */
function registerCodeRoutes(app: Demino, parts: CodeParts): void {
	const { o, personByEmail, record, startSession } = parts;
	const codes = createOtpStore({ ...o.otp, now: o.now });
	const limiters = createLimiters(o);
	const ownOrigin = requireOwnOrigin(o);
	const codeCookie = o.cookieName + CODE_COOKIE_SUFFIX;

	const nonceOf = (req: Request): string | undefined =>
		parseCookies(req.headers.get("cookie"))[codeCookie];

	// It looks at how the address is written, and says nothing about whose it is. The limits
	// that count per address come after it.
	const validEmail: DeminoHandler = (_req, _info, ctx) => {
		const email = normalizeEmail(stringField(ctx, "email") ?? "");
		if (email === null) throw createHttpError(400, "invalid_email");
		ctx.locals.email = email;
	};

	// The same work is done in the same order for every address, and nothing that is awaited
	// depends on whether the address is a person's. So neither the answer nor its time tells.
	app.post(
		"/api/otp/request",
		ownOrigin,
		jsonBody(),
		limiters.otpRequestIp,
		validEmail,
		limiters.otpRequestCooldown,
		limiters.otpRequestEmail,
		async (req, _info, ctx) => {
			const email = ctx.locals.email as string;
			const lang = stringField(ctx, "lang") ?? o.defaultLanguage;
			const person = await personByEmail(email);
			const known = person !== null;
			const { nonce, code } = codes.issue(email, known, nonceOf(req));
			await record({
				event: "otp_requested",
				email,
				ip: clientIp(req, ctx, o),
				known,
			});
			ctx.headers.append(
				"set-cookie",
				serializeCookie(codeCookie, nonce, codeCookieOptions(o)),
			);
			// Started and not awaited: the answer does not wait for the mail.
			if (person !== null) void sendCodeMail(o, person, code, lang);
			return { ok: true };
		},
	);

	app.post(
		"/api/otp/verify",
		ownOrigin,
		jsonBody(),
		limiters.otpVerifyIp,
		async (req, _info, ctx) => {
			const typed = stringField(ctx, "email") ?? "";
			const email = normalizeEmail(typed) ?? "";
			const code = (stringField(ctx, "code") ?? "").trim();
			const ip = clientIp(req, ctx, o);

			const result = codes.verify(nonceOf(req) ?? "", email, code);
			let reason: OtpFailure;
			let attemptsRemaining = 0;
			if (result.ok) {
				const person = await personByEmail(email);
				if (person !== null) {
					// Recorded first: there is no session without a record of it.
					await record({ event: "login_ok", email, id: person.id, ip });
					startSession(ctx, person);
					removeCookie(ctx, codeCookie, codeCookieOptions(o));
					return { ok: true, identity: person };
				}
				// Taken out of the source since the code was sent.
				reason = "unknown";
			} else {
				({ reason, attemptsRemaining } = result);
			}

			await record({
				event: "login_failed",
				email: typed.slice(0, MAX_EMAIL_LENGTH),
				ip,
				reason,
			});
			ctx.status = 401;
			return { ok: false, attemptsRemaining };
		},
	);
}

/**
 * Writes and sends the mail with a code. It never rejects, since nobody waits for it: a mail
 * that cannot be written or sent is logged, and the person gets no code.
 */
async function sendCodeMail(
	o: ResolvedOptions,
	person: Person,
	code: string,
	lang: string,
): Promise<void> {
	let message: SendOptions;
	try {
		const custom = await loadAllCustomMessages(o.configDir, o.languages, o.logger);
		message = buildOtpMail(
			{ o, custom },
			{ to: person.email, name: person.name, code, lang },
		);
	} catch (err) {
		o.logger.error(`The mail with a code was not written: ${errorMessage(err)}`);
		return;
	}
	// `sendMail` logs its own failure.
	await sendMail(o, message).catch(() => {});
}

function isPerson(identity: Identity): identity is Person {
	return (
		identity.kind === "person" &&
		typeof identity.email === "string" &&
		isIdentityId(identity.id)
	);
}

function isAgent(identity: Identity): identity is Agent {
	return (
		identity.kind === "agent" && identity.email === null && isIdentityId(identity.id)
	);
}

/** The deployment's logo as the page asks for it. A dark one alone is no logo. */
async function findLogo(configDir: string): Promise<BootPayload["logo"]> {
	const [light, dark] = await Promise.all(
		[LOGO_FILE, DARK_LOGO_FILE].map(async (name) => {
			const stats = await stat(join(configDir, PUBLIC_DIR, name)).catch(() => null);
			return stats?.isFile() ? `${PUBLIC_DIR}/${name}` : null;
		}),
	);
	return light ? { light, dark: dark ?? null } : null;
}

/**
 * Lets the pages of the site's origins call a route with the browser's credentials and read
 * its answer. `Authorization` is not among the headers they may send: a token is not for a
 * page.
 */
function siteCors(o: ResolvedOptions, method: "GET" | "POST"): DeminoHandler {
	return cors({
		allowOrigin: (origin) => (isSiteOrigin(o, origin) ? origin : ""),
		allowCredentials: true,
		allowMethods: method,
		allowHeaders: "Content-Type",
	});
}

/** Removes a cookie. `options` are those it was set with, or the browser would keep it. */
function removeCookie(ctx: DeminoContext, name: string, options: CookieOptions): void {
	ctx.headers.append(
		"set-cookie",
		serializeCookie(name, "", { ...options, maxAge: 0 }),
	);
}

/** A string of the body that `jsonBody` read, or `null`. */
function stringField(ctx: DeminoContext, key: string): string | null {
	const value = (ctx.locals.body as Record<string, unknown> | undefined)?.[key];
	return typeof value === "string" ? value : null;
}

/**
 * The text of an error's answer. demino hands over an HTTP error, with what was thrown as its
 * cause. An HTTP error that was thrown on purpose speaks for itself, and of anything else only
 * the status is told.
 */
function errorText(error: Error | null): string {
	const cause = error?.cause as { status?: unknown } | null | undefined;
	if (cause === undefined || typeof cause?.status === "number") {
		return getErrorMessage(error);
	}
	return error?.message || "Error";
}

/** Sees every answer of the app, errors included. A route may have said something stricter. */
const noStoreJson: DeminoResponseHook = (_req, _info, _ctx, response) => {
	const type = response.headers.get("content-type")?.toLowerCase() ?? "";
	if (type.startsWith("application/json") && !response.headers.has("cache-control")) {
		response.headers.set("cache-control", "no-store");
	}
};

/** The options' logger as demino takes it, without a line for every request. */
function deminoLogger(o: ResolvedOptions): DeminoLogger {
	const { logger } = o;
	return {
		debug: (...args) => logger.debug(...args),
		log: (...args) => logger.log(...args),
		warn: (...args) => logger.warn(...args),
		error: (...args) => logger.error(...args),
	};
}

function errorMessage(err: unknown): string {
	return err instanceof Error ? err.message : String(err);
}
