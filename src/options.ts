/**
 * Every setting of an instance: what a host may give, what it gets when it does not, and
 * what is refused.
 *
 * {@link resolveOptions} is called once, before anything is served. A setting that cannot
 * work ends the start there, with a message that names it, so that it never shows up later
 * as people who cannot sign in. It reads no file and no environment: whether a directory
 * exists is checked by the module that uses it.
 *
 * @module
 */

import { createHash } from "node:crypto";
import { isIP } from "node:net";
import { resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { Logger } from "@marianmeres/clog";
import { createClog } from "@marianmeres/clog";
import type { EmailTransport } from "@marianmeres/send-email";
import type { AccessHook } from "./access-log.ts";
import type { IdentitySource } from "./identity.ts";
import { normalizeGroup } from "./identity.ts";

/**
 * What idgate logs through: four methods of a `@marianmeres/clog` logger, where `log` is
 * the INFO level. `console` fits too.
 */
export type IdgateLogger = Pick<Logger, "debug" | "log" | "warn" | "error">;

/** The one-time code a person signs in with. */
export interface OtpOptions {
	/** How many digits a code has. Default `6`. */
	codeLength: number;
	/** Seconds until a code expires. Default `600`. */
	ttlSeconds: number;
	/** How many wrong guesses use a code up. Default `5`. */
	maxAttempts: number;
}

/** No more than `max` requests in any `perSeconds`. */
export interface RateLimit {
	max: number;
	perSeconds: number;
}

/** How often a code may be asked for and tried, and a password tried. */
export interface LimitOptions {
	/** Codes asked for, per e-mail address. Default 5 an hour. */
	otpRequestPerEmail: RateLimit;
	/** Seconds one address waits before it may ask again. Default `30`; `0` turns it off. */
	otpRequestCooldownSeconds: number;
	/** Codes asked for, per client address. Default 20 an hour. */
	otpRequestPerIp: RateLimit;
	/** Codes tried, per client address. Default 30 an hour. */
	otpVerifyPerIp: RateLimit;
	/** Passwords tried, per e-mail address. Default 5 an hour. */
	passwordPerEmail: RateLimit;
	/** Passwords tried, per client address. Default 30 an hour. */
	passwordPerIp: RateLimit;
}

/** What sends the code mail, and the address it comes from. */
export interface MailOptions {
	transport: EmailTransport;
	from: string;
}

/**
 * What a host gives to make an instance. The first three are required, and so is a way to
 * sign in: `mail`, `passwords`, or both.
 */
export interface IdgateOptions {
	/**
	 * Where people reach idgate, e.g. `"https://example.com/id"`. Its path is the mount path.
	 * `http:` is taken only on a loopback host.
	 */
	publicUrl: string;
	/** Signs the sessions. At least 32 characters. A new one signs everybody out. */
	sessionSecret: string;
	/** The directory of the deployment's own files: identities, look and texts. */
	configDir: string;
	/**
	 * What people get their codes through. Default: none, and nobody signs in with a code,
	 * so `passwords` has to be on.
	 */
	mail?: MailOptions | null;
	/**
	 * Whether a person may sign in with a password, when they have one. Default `false`.
	 * With `mail` as well, a person chooses between the two.
	 */
	passwords?: boolean;
	/** Who exists. Default: the files of `configDir`. */
	identities?: IdentitySource;
	/** Where the access log's files go: not `configDir`, nor inside it. Default: no files. */
	logDir?: string | null;
	/**
	 * The groups whose people may read the access log on a screen of the page. It shows the
	 * files, so it needs a `logDir`. Default: none, and there is no such screen.
	 */
	logGroups?: string[];
	/**
	 * An IPinfo Lite database file (`.mmdb`). With it, that screen shows the country of an IP
	 * address. It is loaded when the log is first read. Default: none, and no countries.
	 */
	ipCountryDb?: string | null;
	/** Is handed every record of the access log, and awaited. Default: none. */
	onAccess?: AccessHook;
	/** The languages offered. Default `["en", "sk"]`. */
	languages?: string[];
	/** One of `languages`. Default: the first of them. */
	defaultLanguage?: string;
	/** A bundled colour theme by its name. Default `"zinc"`. */
	theme?: string;
	/** The site this instance is a part of; the page links to it. Default: no link. */
	mainSiteUrl?: string | null;
	/** Whom the page tells people to write to. Default: nobody. */
	supportEmail?: string | null;
	/** How many days a session lasts. Default `30`. */
	sessionDays?: number;
	/** The session cookie's name. Default: one derived from `publicUrl`. */
	cookieName?: string;
	/**
	 * The session cookie's `Path`: `/`, or a path the instance is under, such as `/docs` for
	 * one at `/docs/id`. Default `"/"`, the whole host.
	 */
	cookiePath?: string;
	/**
	 * The session cookie's `Domain`, to share a session with subdomains: the public host or a
	 * parent of it. Default: none, which keeps the cookie to the public host.
	 */
	cookieDomain?: string | null;
	/** Other origins of the site's apps, as `URL.origin` writes them. Default: none. */
	allowedOrigins?: string[];
	/**
	 * The one header a reverse proxy puts the visitor's address in, e.g. `"x-real-ip"`. The
	 * proxy must overwrite what a visitor sends. Default: the address of the socket.
	 */
	clientIpHeader?: string | null;
	otp?: Partial<OtpOptions>;
	limits?: Partial<LimitOptions>;
	/** How many months the access log's files are kept. Default `12`; `0` keeps them all. */
	logRetentionMonths?: number;
	/** The built page, a path or a `file:` URL. Default: the build in this package. */
	clientDir?: string | URL;
	/** Default: a clog logger named `"idgate"`. */
	logger?: IdgateLogger;
	/** The time in milliseconds. Default `Date.now`; tests give their own. */
	now?: () => number;
}

/** {@link IdgateOptions} without a gap, and with what follows from the public URL. */
export interface ResolvedOptions {
	/** As given. */
	publicUrl: string;
	sessionSecret: string;
	configDir: string;
	/** As given, or `null` for no codes by mail. */
	mail: MailOptions | null;
	passwords: boolean;
	/** As given, or `null` for the files of `configDir`. */
	identities: IdentitySource | null;
	/** `null` for no files. */
	logDir: string | null;
	/** In lower case, each once. Empty for no screen that shows the log. */
	logGroups: string[];
	/** As given, or `null` for none. */
	ipCountryDb: string | null;
	/** As given, or `null` for none. */
	onAccess: AccessHook | null;
	languages: string[];
	defaultLanguage: string;
	theme: string;
	/** As `URL.href` writes it, or `null` for none. */
	mainSiteUrl: string | null;
	/** Trimmed, or `null` for none. */
	supportEmail: string | null;
	sessionDays: number;
	/** The option, or `idgate_` and the first 8 characters of `instanceId`. */
	cookieName: string;
	/** The option, or `"/"`. */
	cookiePath: string;
	/** Lower case, or `null` for a cookie of the public host alone. */
	cookieDomain: string | null;
	/** Each once, and never the public origin itself. */
	allowedOrigins: string[];
	/** Lower case, or `null` for the socket's address. */
	clientIpHeader: string | null;
	otp: OtpOptions;
	limits: LimitOptions;
	logRetentionMonths: number;
	/** A path of the filesystem. */
	clientDir: string;
	logger: IdgateLogger;
	now: () => number;
	/** The public URL's origin: `"https://example.com"`. */
	origin: string;
	/** The mount path: `"/id"`, or `""` at the root. It never ends with a slash. */
	basePath: string;
	/** Where a browser opens the page: `origin`, `basePath` and a slash. */
	pageUrl: string;
	/** Whether cookies are `Secure`: always, but for `http:` on a loopback host. */
	secureCookies: boolean;
	/**
	 * Tells this instance from any other: the first 16 hexadecimal characters of SHA-256
	 * over `origin` and `basePath`.
	 */
	instanceId: string;
}

/** A setting that cannot work. Its message names the option or the variable. */
export class ConfigError extends Error {
	override name = "ConfigError";
}

const MIN_SECRET_LENGTH = 32;
const HOUR = 3600;
const DEFAULT_LANGUAGES = ["en", "sk"];
const DEFAULT_THEME = "zinc";
const DEFAULT_SESSION_DAYS = 30;
const DEFAULT_COOKIE_PATH = "/";
const DEFAULT_LOG_RETENTION_MONTHS = 12;
const DEFAULT_OTP: OtpOptions = { codeLength: 6, ttlSeconds: 600, maxAttempts: 5 };
const DEFAULT_LIMITS: LimitOptions = {
	otpRequestPerEmail: { max: 5, perSeconds: HOUR },
	otpRequestCooldownSeconds: 30,
	otpRequestPerIp: { max: 20, perSeconds: HOUR },
	otpVerifyPerIp: { max: 30, perSeconds: HOUR },
	passwordPerEmail: { max: 5, perSeconds: HOUR },
	passwordPerIp: { max: 30, perSeconds: HOUR },
};

/** A language's code, e.g. `en` or `pt-BR`. It becomes a file's name, so it holds no path. */
export const LANGUAGE_CODE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;
/** A theme's name becomes a file's name as well. */
const THEME_NAME = /^[A-Za-z0-9-]+$/;
const COOKIE_NAME = /^[A-Za-z0-9_-]{1,64}$/;
/** `/`, or segments that each start with a slash and are not empty. */
const COOKIE_PATH = /^\/$|^(\/[A-Za-z0-9._~-]+)+$/;
/** Dot-separated labels, in lower case, with no dot at either end. */
const HOST_NAME = /^[a-z0-9_-]+(\.[a-z0-9_-]+)*$/;
/** A header's name (a `token` of RFC 9110), in lower case. */
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9a-z-]+$/;
/** Enough of a check for an address that is only shown: no spaces, and an `@` inside. */
const EMAIL = /^[^\s@]+@[^\s@]+$/;
/**
 * What no mount path holds: `[`, `]`, `:` and `*` mean something to demino's router, and a
 * `;` would end the `Path` of the cookies.
 */
const NOT_IN_MOUNT_PATH = /[[\]:*;]/;

/**
 * Checks every option, fills in the defaults, and works out what follows from the public
 * URL.
 *
 * @throws {ConfigError} that names the first option that cannot work.
 */
export function resolveOptions(input: IdgateOptions): ResolvedOptions {
	if (input === null || typeof input !== "object") {
		throw new ConfigError("The options must be an object");
	}

	const { origin, hostname, basePath, secure } = resolvePublicUrl(input.publicUrl);
	const instanceId = createHash("sha256")
		.update(origin + basePath)
		.digest("hex")
		.slice(0, 16);

	const configDir = directory("configDir", input.configDir);
	const { languages, defaultLanguage } = resolveLanguages(
		input.languages,
		input.defaultLanguage,
	);
	const mail = resolveMail(input.mail);
	const passwords = resolvePasswords(input.passwords);
	if (mail === null && !passwords) {
		throw fail(
			"mail",
			'is required unless "passwords" is on, or nobody could sign in: ' +
				"{ transport, from }",
		);
	}

	const logDir = resolveLogDir(input.logDir, configDir);

	return {
		publicUrl: input.publicUrl,
		sessionSecret: resolveSessionSecret(input.sessionSecret),
		configDir,
		mail,
		passwords,
		identities: resolveIdentities(input.identities, passwords),
		logDir,
		logGroups: resolveLogGroups(input.logGroups, logDir),
		ipCountryDb: resolveIpCountryDb(input.ipCountryDb),
		onAccess: resolveOnAccess(input.onAccess),
		languages,
		defaultLanguage,
		theme: resolveTheme(input.theme),
		mainSiteUrl: resolveMainSiteUrl(input.mainSiteUrl),
		supportEmail: resolveSupportEmail(input.supportEmail),
		sessionDays: positiveInteger(
			"sessionDays",
			input.sessionDays ?? DEFAULT_SESSION_DAYS,
		),
		cookieName: resolveCookieName(input.cookieName, instanceId),
		cookiePath: resolveCookiePath(input.cookiePath, basePath),
		cookieDomain: resolveCookieDomain(input.cookieDomain, hostname),
		allowedOrigins: resolveAllowedOrigins(input.allowedOrigins, origin),
		clientIpHeader: resolveClientIpHeader(input.clientIpHeader),
		otp: resolveOtp(input.otp),
		limits: resolveLimits(input.limits),
		logRetentionMonths: integer(
			"logRetentionMonths",
			input.logRetentionMonths ?? DEFAULT_LOG_RETENTION_MONTHS,
			0,
		),
		clientDir: resolveClientDir(input.clientDir),
		logger: input.logger ?? createClog("idgate"),
		now: input.now ?? (() => Date.now()),
		origin,
		basePath,
		pageUrl: `${origin}${basePath}/`,
		secureCookies: secure,
		instanceId,
	};
}

function fail(option: string, problem: string): ConfigError {
	return new ConfigError(`Option "${option}" ${problem}`);
}

/** A refused value as a message shows it. Never called with a secret. */
function show(value: unknown): string {
	return typeof value === "string" ? JSON.stringify(value) : String(value);
}

function parseUrl(value: string): URL | null {
	return URL.canParse(value) ? new URL(value) : null;
}

function isWebUrl(url: URL): boolean {
	return url.protocol === "https:" || url.protocol === "http:";
}

/**
 * Whether a host, as `URL.hostname` writes it, is this machine itself: `localhost` and the
 * names under it, `127.0.0.0/8`, `[::1]`.
 */
function isLoopbackHost(hostname: string): boolean {
	return (
		hostname === "localhost" ||
		hostname.endsWith(".localhost") ||
		hostname === "[::1]" ||
		/^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hostname)
	);
}

function resolvePublicUrl(input: unknown): {
	origin: string;
	hostname: string;
	basePath: string;
	secure: boolean;
} {
	const name = "publicUrl";
	if (typeof input !== "string" || input.trim() === "") {
		throw fail(name, "is required");
	}
	const url = parseUrl(input);
	if (url === null) {
		throw fail(name, `is not a valid URL: ${show(input)}`);
	}
	// Before any message that repeats the value: a password must not reach a log.
	if (url.username !== "" || url.password !== "") {
		throw fail(name, "must not hold a user name or a password");
	}
	if (!isWebUrl(url)) {
		throw fail(name, `must be an https: or http: URL, got ${show(input)}`);
	}
	// An empty query or hash leaves no trace in the parsed URL, only in the text.
	if (/[?#]/.test(input)) {
		throw fail(name, `must not have a query or a hash, got ${show(input)}`);
	}
	const secure = url.protocol === "https:";
	if (!secure && !isLoopbackHost(url.hostname)) {
		throw fail(
			name,
			`must be an https: URL unless its host is a loopback one, got ${show(input)}`,
		);
	}
	const basePath = url.pathname.replace(/\/+$/, "");
	if (basePath.includes("//")) {
		throw fail(
			name,
			`must not have an empty segment in its path, got ${show(input)}`,
		);
	}
	if (NOT_IN_MOUNT_PATH.test(basePath)) {
		throw fail(
			name,
			`must not have any of "[", "]", ":", "*" and ";" in its path, got ${show(input)}`,
		);
	}
	// The parsed URL has escaped what a path cannot hold as it is: a space, a quote, a letter
	// outside ASCII. A file is served by its unescaped path, which does not start with an
	// escaped mount path, so there would be no page under one.
	if (basePath.includes("%")) {
		throw fail(
			name,
			`must not have a "%" in its path, nor a character that is written with one, such as a space or a letter with an accent, got ${show(input)}`,
		);
	}
	return { origin: url.origin, hostname: url.hostname, basePath, secure };
}

/** The messages never repeat the secret, not even a refused one. */
function resolveSessionSecret(input: unknown): string {
	const name = "sessionSecret";
	if (typeof input !== "string") {
		throw fail(name, "is required and must be a string");
	}
	if (input.length < MIN_SECRET_LENGTH) {
		throw fail(name, `must be at least ${MIN_SECRET_LENGTH} characters long`);
	}
	return input;
}

function directory(name: string, value: unknown): string {
	if (typeof value !== "string" || value.trim() === "") {
		throw fail(name, "must be the path of a directory and not empty");
	}
	return value;
}

function isSameOrInside(dir: string, parent: string): boolean {
	const inner = resolve(dir);
	const outer = resolve(parent);
	return inner === outer || inner.startsWith(outer.endsWith(sep) ? outer : outer + sep);
}

/**
 * The log stays out of the configuration directory: that one holds what a person edits, may
 * be mounted read-only, and has a part that any visitor may fetch.
 */
function resolveLogDir(input: unknown, configDir: string): string | null {
	const name = "logDir";
	if (input === undefined || input === null) return null;
	const logDir = directory(name, input);
	if (isSameOrInside(logDir, configDir)) {
		throw fail(name, 'must not be the directory of "configDir" or inside it');
	}
	return logDir;
}

/** A name that no identity could have would be a screen that opens for nobody. */
function resolveLogGroups(input: unknown, logDir: string | null): string[] {
	const name = "logGroups";
	if (input === undefined || input === null) return [];
	if (!Array.isArray(input)) {
		throw fail(name, "must be a list of group names");
	}
	const groups = new Set<string>();
	for (const value of input) {
		const group = normalizeGroup(value);
		if (group === null) {
			throw fail(name, `holds what is not the name of a group: ${show(value)}`);
		}
		groups.add(group);
	}
	if (groups.size > 0 && logDir === null) {
		throw fail(name, 'needs a "logDir": what these groups may read are its files');
	}
	return [...groups];
}

/**
 * Whether the file is there is not asked here: it may arrive later, and the log can be read
 * without it. Nor does it need `logGroups`, without which nobody looks for a country.
 */
function resolveIpCountryDb(input: unknown): string | null {
	if (input === undefined || input === null) return null;
	if (typeof input !== "string" || input.trim() === "") {
		throw fail("ipCountryDb", "must be the path of a file and not empty");
	}
	return input;
}

function resolveMail(input: unknown): MailOptions | null {
	if (input === undefined || input === null) return null;
	if (typeof input !== "object") {
		throw fail("mail", "must be { transport, from }");
	}
	const { transport, from } = input as Partial<MailOptions>;
	if (
		transport === null ||
		typeof transport !== "object" ||
		typeof transport.send !== "function"
	) {
		throw fail("mail.transport", "must be an e-mail transport with a send() method");
	}
	if (typeof from !== "string" || from.trim() === "") {
		throw fail("mail.from", "is required and must not be empty");
	}
	return { transport, from };
}

function resolvePasswords(input: unknown): boolean {
	if (input === undefined) return false;
	if (typeof input !== "boolean") {
		throw fail("passwords", `must be true or false, got ${show(input)}`);
	}
	return input;
}

/** A source that could not say what a password is known by would let nobody in with one. */
function resolveIdentities(input: unknown, passwords: boolean): IdentitySource | null {
	if (input === undefined || input === null) return null;
	const { byEmail, byId, passwordHashByEmail } = input as Record<string, unknown>;
	if (typeof byEmail !== "function" || typeof byId !== "function") {
		throw fail("identities", "must be a source with byEmail() and byId() methods");
	}
	if (passwords && typeof passwordHashByEmail !== "function") {
		throw fail(
			"identities",
			'must have a passwordHashByEmail() method when "passwords" is on',
		);
	}
	return input as IdentitySource;
}

function resolveOnAccess(input: unknown): AccessHook | null {
	if (input === undefined || input === null) return null;
	if (typeof input !== "function") {
		throw fail("onAccess", "must be a function");
	}
	return input as AccessHook;
}

function resolveLanguages(
	input: unknown,
	defaultInput: unknown,
): { languages: string[]; defaultLanguage: string } {
	const name = "languages";
	const codes = input ?? DEFAULT_LANGUAGES;
	if (!Array.isArray(codes) || codes.length === 0) {
		throw fail(name, "must be a list of at least one language code");
	}
	const languages = new Set<string>();
	for (const code of codes) {
		if (typeof code !== "string" || !LANGUAGE_CODE.test(code)) {
			throw fail(name, `holds what is not a language code: ${show(code)}`);
		}
		if (languages.has(code)) {
			throw fail(name, `holds ${show(code)} twice`);
		}
		languages.add(code);
	}
	const defaultLanguage = defaultInput ?? codes[0];
	if (typeof defaultLanguage !== "string" || !languages.has(defaultLanguage)) {
		throw fail(
			"defaultLanguage",
			`must be one of ${[...languages].join(", ")}, got ${show(defaultLanguage)}`,
		);
	}
	return { languages: [...languages], defaultLanguage };
}

function resolveTheme(input: unknown): string {
	const theme = input ?? DEFAULT_THEME;
	if (typeof theme !== "string" || !THEME_NAME.test(theme)) {
		throw fail(
			"theme",
			`must be a theme's name, of letters, digits and dashes, got ${show(input)}`,
		);
	}
	return theme;
}

/** The page makes a link of it, so a `javascript:` URL here would be a script on the page. */
function resolveMainSiteUrl(input: unknown): string | null {
	const name = "mainSiteUrl";
	if (input === undefined || input === null) return null;
	if (typeof input !== "string") {
		throw fail(name, "must be a string or null");
	}
	if (input.trim() === "") return null;
	const url = parseUrl(input.trim());
	if (url === null || !isWebUrl(url)) {
		throw fail(name, `must be a whole https: or http: URL, got ${show(input)}`);
	}
	if (url.username !== "" || url.password !== "") {
		throw fail(name, "must not hold a user name or a password");
	}
	return url.href;
}

function resolveSupportEmail(input: unknown): string | null {
	const name = "supportEmail";
	if (input === undefined || input === null) return null;
	if (typeof input !== "string") {
		throw fail(name, "must be a string or null");
	}
	const email = input.trim();
	if (email === "") return null;
	if (!EMAIL.test(email)) {
		throw fail(name, `is not an e-mail address: ${show(input)}`);
	}
	return email;
}

function resolveCookieName(input: unknown, instanceId: string): string {
	// Two instances on one host must not overwrite each other's cookie.
	const cookieName = input ?? `idgate_${instanceId.slice(0, 8)}`;
	if (typeof cookieName !== "string" || !COOKIE_NAME.test(cookieName)) {
		throw fail(
			"cookieName",
			`must be 1 to 64 letters, digits, "_" and "-", got ${show(input)}`,
		);
	}
	return cookieName;
}

/** A browser sends a cookie only to paths under its own: idgate has to be one of them. */
function resolveCookiePath(input: unknown, basePath: string): string {
	const name = "cookiePath";
	const cookiePath = input ?? DEFAULT_COOKIE_PATH;
	if (typeof cookiePath !== "string" || !COOKIE_PATH.test(cookiePath)) {
		throw fail(
			name,
			'must be "/", or a path that starts with a slash, does not end with one and has ' +
				`segments of letters, digits and any of "._~-", got ${show(input)}`,
		);
	}
	if (
		cookiePath !== "/" &&
		basePath !== cookiePath &&
		!basePath.startsWith(`${cookiePath}/`)
	) {
		throw fail(
			name,
			`must be "/" or a path that the mount path ${show(basePath || "/")} is under, ` +
				`got ${show(input)}`,
		);
	}
	return cookiePath;
}

/** A browser drops a cookie whose `Domain` is not the host it came from or a parent of it. */
function resolveCookieDomain(input: unknown, hostname: string): string | null {
	const name = "cookieDomain";
	if (input === undefined || input === null) return null;
	if (typeof input !== "string") {
		throw fail(name, "must be a string or null");
	}
	const domain = input.trim().toLowerCase();
	if (!HOST_NAME.test(domain)) {
		throw fail(name, `is not a host name: ${show(input)}`);
	}
	if (isLoopbackHost(hostname) || isIP(hostname.replace(/^\[|\]$/g, "")) !== 0) {
		throw fail(
			name,
			`cannot be used when the public host is a loopback one or an IP address (${hostname})`,
		);
	}
	if (hostname !== domain && !hostname.endsWith(`.${domain}`)) {
		throw fail(
			name,
			`must be the public host ${show(hostname)} or a parent of it, got ${show(input)}`,
		);
	}
	return domain;
}

/**
 * These are compared with a request's `Origin` header as text, so each must be written the
 * way a browser writes it. One that is not would be an app that cannot sign anybody out.
 */
function resolveAllowedOrigins(input: unknown, publicOrigin: string): string[] {
	const name = "allowedOrigins";
	if (input === undefined || input === null) return [];
	if (!Array.isArray(input)) {
		throw fail(name, "must be a list of origins");
	}
	const origins = new Set<string>();
	for (const value of input) {
		const url = typeof value === "string" ? parseUrl(value) : null;
		// `URL` takes a "*" in a host name, but no browser is ever on such an origin.
		const isOrigin =
			url !== null &&
			isWebUrl(url) &&
			url.origin === value &&
			!url.hostname.includes("*");
		if (!isOrigin) {
			throw fail(
				name,
				`holds what is not an origin such as "https://app.example.com": ${show(value)}`,
			);
		}
		if (url.protocol !== "https:" && !isLoopbackHost(url.hostname)) {
			throw fail(
				name,
				`must hold https: origins, but for loopback hosts, got ${show(value)}`,
			);
		}
		origins.add(url.origin);
	}
	origins.delete(publicOrigin);
	return [...origins];
}

function resolveClientIpHeader(input: unknown): string | null {
	const name = "clientIpHeader";
	if (input === undefined || input === null) return null;
	if (typeof input !== "string") {
		throw fail(name, "must be a string or null");
	}
	const header = input.trim().toLowerCase();
	if (!HEADER_NAME.test(header)) {
		throw fail(name, `is not a header's name: ${show(input)}`);
	}
	return header;
}

function resolveOtp(input: unknown): OtpOptions {
	const otp = merge("otp", DEFAULT_OTP, input);
	positiveInteger("otp.codeLength", otp.codeLength);
	positiveInteger("otp.ttlSeconds", otp.ttlSeconds);
	positiveInteger("otp.maxAttempts", otp.maxAttempts);
	return otp;
}

function resolveLimits(input: unknown): LimitOptions {
	const limits = merge("limits", DEFAULT_LIMITS, input);
	rateLimit("limits.otpRequestPerEmail", limits.otpRequestPerEmail);
	integer("limits.otpRequestCooldownSeconds", limits.otpRequestCooldownSeconds, 0);
	rateLimit("limits.otpRequestPerIp", limits.otpRequestPerIp);
	rateLimit("limits.otpVerifyPerIp", limits.otpVerifyPerIp);
	rateLimit("limits.passwordPerEmail", limits.passwordPerEmail);
	rateLimit("limits.passwordPerIp", limits.passwordPerIp);
	return limits;
}

function resolveClientDir(input: unknown): string {
	const name = "clientDir";
	// The build goes to `client/` in `dist/`, beside this module once it is compiled. There
	// is none beside the source, which has no page until it is told of one.
	const value = input ?? new URL("./client/", import.meta.url);
	if (value instanceof URL) {
		if (value.protocol !== "file:") {
			throw fail(name, `must be a path or a file: URL, got ${show(value.href)}`);
		}
		return fileURLToPath(value);
	}
	return directory(name, value);
}

function integer(name: string, value: unknown, min: number): number {
	if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min) {
		throw fail(name, `must be a whole number of at least ${min}, got ${show(value)}`);
	}
	return value;
}

function positiveInteger(name: string, value: unknown): number {
	return integer(name, value, 1);
}

function rateLimit(name: string, value: unknown): void {
	if (value === null || typeof value !== "object") {
		throw fail(name, "must be { max, perSeconds }");
	}
	const { max, perSeconds } = value as Partial<RateLimit>;
	positiveInteger(`${name}.max`, max);
	positiveInteger(`${name}.perSeconds`, perSeconds);
}

/**
 * `defaults` with every key that `input` sets. A key that `defaults` does not have is
 * refused: a misspelt limit would otherwise be no limit of the host's at all.
 */
function merge<T extends object>(name: string, defaults: T, input: unknown): T {
	if (input === undefined) return { ...defaults };
	if (input === null || typeof input !== "object" || Array.isArray(input)) {
		throw fail(name, "must be an object");
	}
	const merged = { ...defaults } as Record<string, unknown>;
	for (const [key, value] of Object.entries(input)) {
		if (!Object.hasOwn(defaults, key)) {
			throw fail(`${name}.${key}`, "is not an option");
		}
		if (value !== undefined) merged[key] = value;
	}
	return merged as T;
}
