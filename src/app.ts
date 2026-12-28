/**
 * The app factory: {@link createIdgate} puts the modules together into a demino app at the
 * public URL's path.
 *
 * | Method and path | Purpose |
 * | --- | --- |
 * | `GET /health` | `{ "ok": true }` |
 * | `GET /api/boot` | What the page needs before anything else, and who is signed in |
 * | `POST /api/otp/request` | Asks for a code, in an instance that has `mail` |
 * | `POST /api/otp/verify` | Signs in with a code, in an instance that has `mail` |
 * | `POST /api/password/verify` | Signs in with a password, where `passwords` is on |
 * | `POST /api/logout`, and `OPTIONS` | Signs out in this browser, also from the site's other origins |
 * | `GET /api/whoami`, and `OPTIONS` | Tells an app whom a request belongs to |
 * | `GET /api/log` | A page of the access log, for the people of `logGroups` |
 * | `GET /theme.css` | The look of the page |
 * | `GET /`, and the files it loads | The page: see `client-assets.ts` |
 *
 * `api/whoami` is for the apps of the site, and takes an agent's token as well as a person's
 * cookie. {@link Idgate.kit} gives the same answer without HTTP. The other routes under `api/`
 * are the page's own, and they look at the cookie only: an `Authorization` header means nothing
 * to them.
 *
 * Every answer, the page's too, tells search engines to leave it out: a sign-in page is no
 * search result. Every JSON answer is `no-store`, and every error is `{ "error": "<text>" }`.
 * An error that was not raised on purpose, such as a file that cannot be written, gives the
 * text of its status and nothing more. What went wrong is in the log.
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
import type { AccessEntry, AccessRecord, SignInMethod } from "./access-log.ts";
import { createAccessLog } from "./access-log.ts";
import { formatPlace, parseLogQuery, readLogPage } from "./access-log-reader.ts";
import { LOG_PAGE_PATH, PUBLIC_DIR, registerClientRoutes } from "./client-assets.ts";
import { createFileIdentities } from "./file-identities.ts";
import type { Limiters } from "./guards.ts";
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
import { createIpCountries } from "./ip-countries.ts";
import type { Credentials, Identity, IdentityAnswer, IdentityKit } from "./kit.ts";
import { CONTRACT_VERSION, credentialsOf, IdentityUnavailableError } from "./kit.ts";
import { buildOtpMail, sendMail } from "./mail.ts";
import type { IdgateOptions, ResolvedOptions } from "./options.ts";
import { resolveOptions } from "./options.ts";
import type { OtpFailure } from "./otp.ts";
import { createOtpStore } from "./otp.ts";
import {
	createPasswordChecker,
	isPasswordHash,
	PasswordsBusyError,
} from "./passwords.ts";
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
	/**
	 * Stops the access log's timer, and the watching of the file of `ipCountryDb`. Nothing else
	 * is left running.
	 */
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
	/**
	 * What a person may sign in with here, first what the page starts with: `"code"` in an
	 * instance that has `mail`, `"password"` where `passwords` is on. Never empty.
	 */
	signInWith: SignInMethod[];
	/** Of the codes. They mean nothing where nobody signs in with one. */
	otp: { codeLength: number; resendCooldownSeconds: number };
	supportEmail: string | null;
	mainSiteUrl: string | null;
	/** Addresses relative to the page. `null` when the deployment has no logo. */
	logo: { light: string; dark: string | null } | null;
	/** The person the session belongs to, or `null`. Never an agent. */
	identity: Identity | null;
	/** The page's address with the access log, only when `identity` may read it. */
	logUrl?: string;
	/** Where to go once signed in: the `return` parameter, when it is an address to go to. */
	redirect: string | null;
}

/** What a way to sign in answers to whoever got in. */
export interface SignInAnswer {
	ok: true;
	identity: Identity;
	/** As in {@link BootPayload}: the page asked for that one before there was a session. */
	logUrl?: string;
}

/** What `GET /api/log` answers. */
export interface LogAnswer {
	/** The newest first, as they were written, but for the name and the country. */
	records: (AccessRecord & {
		/** The name that the person has now, when the record is of one there still is. */
		name?: string;
		/**
		 * The country of `ip` by the database of today, as two capital letters. Not there when
		 * it is not known, and never without `ipCountryDb`.
		 */
		country?: string;
	})[];
	/** What to send as `before` for older ones, or `null` when there are none. */
	next: string | null;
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
	const ipCountries = createIpCountries({ file: o.ipCountryDb, logger: o.logger });

	/**
	 * What the identity source answers to one lookup. A source that cannot answer fails the
	 * request with a 503, so that it is never read as nobody.
	 */
	async function askSource<T>(lookup: () => Promise<T>): Promise<T> {
		try {
			return await lookup();
		} catch (err) {
			o.logger.error(`The identity source cannot answer: ${errorMessage(err)}`);
			throw createHttpError(503, "identities_unavailable", null, err);
		}
	}

	/**
	 * The identity of one lookup, when `isExpected` takes it, and `null` for anything else.
	 *
	 * The answer is copied, because a host's source may hand over a whole row of its own, and
	 * what is not a part of an identity must not go out with it.
	 */
	async function askIdentities<T extends Identity>(
		lookup: () => Promise<Identity | null>,
		isExpected: (identity: Identity) => identity is T,
	): Promise<T | null> {
		const answer = await askSource(lookup);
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

	function personById(id: string): Promise<Person | null> {
		return askIdentities(
			() => identities.byId(id),
			(found): found is Person => isPerson(found) && found.id === id,
		);
	}

	/**
	 * What the people of `records` are called now. A record with an id is its person's,
	 * whoever has the address by now. Only one without an id is looked up by its address.
	 */
	async function namesOf(
		records: AccessRecord[],
	): Promise<(record: AccessRecord) => string | undefined> {
		const lookups = new Map<string, Promise<Person | null>>();
		const keyOf = ({ id, email }: AccessRecord) =>
			id === undefined ? `email:${normalizeEmail(email)}` : `id:${id}`;
		for (const record of records) {
			const key = keyOf(record);
			if (lookups.has(key)) continue;
			const email = normalizeEmail(record.email);
			if (record.id !== undefined) lookups.set(key, personById(record.id));
			else if (email !== null) lookups.set(key, personByEmail(email));
		}
		const names = new Map<string, string | undefined>();
		await Promise.all(
			[...lookups].map(async ([key, lookup]) => {
				names.set(key, (await lookup)?.name);
			}),
		);
		return (record) => names.get(keyOf(record));
	}

	/**
	 * What the password of the person with this address is known by, or `null` for none. A
	 * hash that cannot be checked is none too, and is said without the hash.
	 */
	async function passwordHashByEmail(email: string): Promise<string | null> {
		const hash = await askSource(
			async () => (await identities.passwordHashByEmail?.(email)) ?? null,
		);
		if (hash === null || isPasswordHash(hash)) return hash;
		o.logger.warn(
			"The identity source gave what is not a password hash for a person",
		);
		return null;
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
		const identity = await personById(session.id);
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

	/** An agent is no reader in any group: the log is for people, on the page. */
	function mayReadLog(identity: Identity | null): boolean {
		return (
			identity?.kind === "person" &&
			identity.groups.some((group) => o.logGroups.includes(group))
		);
	}

	/** The part of an answer that only a reader of the log gets. */
	function logAddress(identity: Identity | null): { logUrl?: string } {
		return mayReadLog(identity)
			? { logUrl: `${o.origin}${o.basePath}${LOG_PAGE_PATH}` }
			: {};
	}

	/** The addresses of an answer. They are for browsers, so they are public ones. */
	function addressesFor(identity: Identity | null) {
		return {
			loginUrl: o.pageUrl,
			logoutUrl: `${o.pageUrl}api/logout`,
			...logAddress(identity),
		};
	}

	const kit: IdentityKit = {
		async ask(from) {
			try {
				const { identity, setCookies } = await whoIs(credentialsOf(from));
				// A copy, as an answer over HTTP is one: `groups` may be the source's own array.
				return {
					identity: structuredClone(identity),
					...addressesFor(identity),
					setCookies,
				};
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
	 * the sign-in by now, and answers with what this gives. Only a person has a session, so
	 * anything else is an error here.
	 */
	function startSession(ctx: DeminoContext, identity: Identity): SignInAnswer {
		if (!isPerson(identity)) throw new Error("Only a person can have a session");
		ctx.headers.append("set-cookie", sessionCookie(identity, o.now()));
		return { ok: true, identity, ...logAddress(identity) };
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
		onResponse: answerHeaders,
		// The exact time an answer took would help whoever looks for a difference between an
		// address that is known and one that is not.
		noXResponseTime: true,
	});

	const signInWith: SignInMethod[] = [];
	if (o.mail !== null) signInWith.push("code");
	if (o.passwords) signInWith.push("password");
	const limiters = createLimiters(o);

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
			signInWith: [...signInWith],
			otp: {
				codeLength: o.otp.codeLength,
				resendCooldownSeconds: o.limits.otpRequestCooldownSeconds,
			},
			supportEmail: o.supportEmail,
			mainSiteUrl: o.mainSiteUrl,
			logo,
			identity: session.identity,
			...logAddress(session.identity),
			redirect: resolveReturn(o, ctx.url.searchParams.get("return")),
		};
	});

	const parts = { o, limiters, personByEmail, record, startSession };
	if (o.mail !== null) registerCodeRoutes(app, parts);
	if (o.passwords) registerPasswordRoutes(app, { ...parts, passwordHashByEmail });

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
		return { contract: CONTRACT_VERSION, identity, ...addressesFor(identity) };
	});

	// Only for the page: other origins get no CORS headers, and a token is not looked at.
	// Reading is not recorded, as asking who is calling is not.
	const { logDir } = o;
	if (o.logGroups.length > 0 && logDir !== null) {
		app.get("/api/log", async (req, _info, ctx): Promise<LogAnswer> => {
			const { identity } = await sessionIdentity(req.headers.get("cookie"), false);
			if (identity === null) throw createHttpError(401, "unauthorized");
			if (!mayReadLog(identity)) throw createHttpError(403, "forbidden");
			const query = parseLogQuery(ctx.url.searchParams);
			if (query === null) throw createHttpError(400, "invalid_query");
			const { records, next } = await readLogPage(logDir, query);
			const [nameOf, countryOf] = await Promise.all([
				namesOf(records),
				ipCountries.load(),
			]);
			return {
				records: records.map((record) => {
					const name = nameOf(record);
					const country = countryOf(record.ip);
					return {
						...record,
						...(name !== undefined && { name }),
						...(country !== null && { country }),
					};
				}),
				next: next === null ? null : formatPlace(next),
			};
		});
	}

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
			await ipCountries.close();
		},
	};
}

/** What a way to sign in needs of the instance. */
interface SignInParts {
	o: ResolvedOptions;
	limiters: Limiters;
	personByEmail(email: string): Promise<Person | null>;
	record(entry: AccessEntry): Promise<void>;
	startSession(ctx: DeminoContext, identity: Identity): SignInAnswer;
}

/** What signing in with a password needs besides. */
interface PasswordParts extends SignInParts {
	passwordHashByEmail(email: string): Promise<string | null>;
}

/**
 * Reads the address of a body into `ctx.locals.email`. It looks at how the address is
 * written, and says nothing about whose it is. The limits that count per address come after
 * it.
 */
const validEmail: DeminoHandler = (_req, _info, ctx) => {
	const email = normalizeEmail(stringField(ctx, "email") ?? "");
	if (email === null) throw createHttpError(400, "invalid_email");
	ctx.locals.email = email;
};

/**
 * Signing in with a code sent by mail. Nothing outside this function knows about codes:
 * another way to sign in is another function like it, with the same parts.
 */
function registerCodeRoutes(app: Demino, parts: SignInParts): void {
	const { o, limiters, personByEmail, record, startSession } = parts;
	const codes = createOtpStore({ ...o.otp, now: o.now });
	const ownOrigin = requireOwnOrigin(o);
	const codeCookie = o.cookieName + CODE_COOKIE_SUFFIX;
	const method = "code";

	const nonceOf = (req: Request): string | undefined =>
		parseCookies(req.headers.get("cookie"))[codeCookie];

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
					await record({ event: "login_ok", email, id: person.id, ip, method });
					removeCookie(ctx, codeCookie, codeCookieOptions(o));
					return startSession(ctx, person);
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
				method,
				reason,
			});
			ctx.status = 401;
			return { ok: false, attemptsRemaining };
		},
	);
}

/**
 * Signing in with a password. Nothing outside this function knows about passwords, but for
 * the identity source, which says what one is known by.
 */
function registerPasswordRoutes(app: Demino, parts: PasswordParts): void {
	const { o, limiters, personByEmail, passwordHashByEmail, record, startSession } =
		parts;
	const passwords = createPasswordChecker();
	const method = "password";

	// A try is counted before the password is looked at. After that the same work is done in
	// the same order for every address: both lookups, one hash and one record, whether the
	// address is a person's, and whether the person has a password. So neither the answer nor
	// its time tells.
	app.post(
		"/api/password/verify",
		requireOwnOrigin(o),
		jsonBody(),
		limiters.passwordIp,
		validEmail,
		limiters.passwordEmail,
		async (req, _info, ctx) => {
			const email = ctx.locals.email as string;
			const password = stringField(ctx, "password");
			const ip = clientIp(req, ctx, o);

			const [person, hash] = await Promise.all([
				personByEmail(email),
				passwordHashByEmail(email),
			]);
			let isRight: boolean;
			try {
				isRight = await passwords.check(password, hash);
			} catch (err) {
				if (!(err instanceof PasswordsBusyError)) throw err;
				throw createHttpError(503, "passwords_busy");
			}

			if (person !== null && hash !== null && isRight) {
				// Recorded first: there is no session without a record of it.
				await record({ event: "login_ok", email, id: person.id, ip, method });
				return startSession(ctx, person);
			}

			let reason = "mismatch";
			if (person === null) reason = "unknown";
			else if (hash === null) reason = "no_password";
			await record({ event: "login_failed", email, ip, method, reason });
			ctx.status = 401;
			return { ok: false };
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

/**
 * Sees every answer of the app, errors and redirects included. A route may have said something
 * stricter than `no-store`.
 */
const answerHeaders: DeminoResponseHook = (_req, _info, _ctx, response) => {
	response.headers.set("x-robots-tag", "noindex, nofollow");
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
