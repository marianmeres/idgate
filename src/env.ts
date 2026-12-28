/**
 * From environment variables to options, for the process that runs an instance of its own.
 *
 * Nothing here touches the environment: it is asked through the getter it is handed, of the
 * shape that send-email's `resolveSmtpOptions` takes, so the caller has one getter for both.
 * It makes no mail transport either, only says which one is wanted, if any.
 *
 * @module
 */

import type { EnvGetter } from "@marianmeres/send-email";
import type { IdgateOptions, LimitOptions, OtpOptions, RateLimit } from "./options.ts";
import { ConfigError } from "./options.ts";

/** How mail leaves: over SMTP, into memory, or into the log. */
export type MailTransportKind = "smtp" | "mock" | "log";

/** The environment, read. */
export interface EnvOptions {
	/** All but `mail`: the caller makes its transport, of the kind that `mail.kind` names. */
	options: Omit<IdgateOptions, "mail">;
	/** `null` with `MAIL_TRANSPORT=none`: there is no mail, and `options.passwords` is on. */
	mail: { kind: MailTransportKind; from: string } | null;
	/** The address and the port the server listens on. */
	listen: { host: string; port: number };
}

const ALWAYS_REQUIRED = ["PUBLIC_URL", "SESSION_SECRET", "CONFIG_DIR"] as const;
/** The last one is needed for mail, so not with `MAIL_TRANSPORT=none`. */
const REQUIRED = [...ALWAYS_REQUIRED, "SMTP_FROM"] as const;

/**
 * The name of every variable that {@link resolveEnvOptions} asks for, required ones first.
 * `SMTP_HOST` and the other settings of the mail server are send-email's to read and are
 * not here.
 */
export const ENV_VARIABLES = [
	...REQUIRED,
	"PASSWORDS",
	"LOG_DIR",
	"LOG_GROUPS",
	"IP_COUNTRY_DB",
	"LANGUAGES",
	"DEFAULT_LANGUAGE",
	"THEME",
	"MAIN_SITE_URL",
	"SUPPORT_EMAIL",
	"SESSION_DAYS",
	"COOKIE_NAME",
	"COOKIE_PATH",
	"COOKIE_DOMAIN",
	"ALLOWED_ORIGINS",
	"CLIENT_IP_HEADER",
	"OTP_TTL_MINUTES",
	"OTP_MAX_ATTEMPTS",
	"LIMIT_OTP_PER_EMAIL",
	"LIMIT_OTP_PER_IP",
	"LIMIT_VERIFY_PER_IP",
	"LIMIT_PASSWORD_PER_EMAIL",
	"LIMIT_PASSWORD_PER_IP",
	"LOG_RETENTION_MONTHS",
	"MAIL_TRANSPORT",
	"HOST",
	"PORT",
] as const;

type EnvVariable = (typeof ENV_VARIABLES)[number];

/** Without `HOST`, only this machine can connect. */
export const DEFAULT_HOST = "127.0.0.1";
/** Without `PORT`, the server's development port. */
export const DEFAULT_PORT = 21490;

const MAIL_KINDS: readonly MailTransportKind[] = ["smtp", "mock", "log"];
/** What `MAIL_TRANSPORT` says for no mail at all. */
const NO_MAIL = "none";
const HOUR = 3600;

/**
 * Asks `env` for every variable of {@link ENV_VARIABLES} and sorts the answers into options,
 * mail and the listener. A blank value is the same as none. A variable without a value adds
 * no key to `options`, which leaves the default to `resolveOptions`.
 *
 * | Variable | Sets | Without it |
 * | --- | --- | --- |
 * | `PUBLIC_URL` | `publicUrl` | refused |
 * | `SESSION_SECRET` | `sessionSecret` | refused |
 * | `CONFIG_DIR` | `configDir` | refused |
 * | `SMTP_FROM` | `mail.from` | refused, but for `MAIL_TRANSPORT=none` |
 * | `PASSWORDS` | `passwords`: `true` or `false` | `false` |
 * | `LOG_DIR` | `logDir` | no access log file |
 * | `LOG_GROUPS` | `logGroups`, between commas; it needs `LOG_DIR` | nobody reads the log on the page |
 * | `IP_COUNTRY_DB` | `ipCountryDb` | no countries beside the IP addresses there |
 * | `LANGUAGES` | `languages`, between commas | `en,sk` |
 * | `DEFAULT_LANGUAGE` | `defaultLanguage` | the first language |
 * | `THEME` | `theme` | `zinc` |
 * | `MAIN_SITE_URL` | `mainSiteUrl` | none |
 * | `SUPPORT_EMAIL` | `supportEmail` | none |
 * | `SESSION_DAYS` | `sessionDays` | `30` |
 * | `COOKIE_NAME` | `cookieName` | derived from the public URL |
 * | `COOKIE_PATH` | `cookiePath` | `/` |
 * | `COOKIE_DOMAIN` | `cookieDomain` | none |
 * | `ALLOWED_ORIGINS` | `allowedOrigins`, between commas | none |
 * | `CLIENT_IP_HEADER` | `clientIpHeader` | none |
 * | `OTP_TTL_MINUTES`, `OTP_MAX_ATTEMPTS` | `otp` | `10`, `5` |
 * | `LIMIT_OTP_PER_EMAIL`, `LIMIT_OTP_PER_IP`, `LIMIT_VERIFY_PER_IP` | `limits`, each per hour | `5`, `20`, `30` |
 * | `LIMIT_PASSWORD_PER_EMAIL`, `LIMIT_PASSWORD_PER_IP` | `limits`, each per hour | `5`, `30` |
 * | `LOG_RETENTION_MONTHS` | `logRetentionMonths` | `12` |
 * | `MAIL_TRANSPORT` | `mail.kind`: `smtp`, `mock` or `log`; `none` for no mail, which needs `PASSWORDS=true` | `smtp` |
 * | `HOST`, `PORT` | `listen` | `127.0.0.1`, `21490` |
 *
 * @throws {ConfigError} that names all the required variables without a value, or the one
 * variable whose value makes no sense.
 */
export function resolveEnvOptions(env: EnvGetter): EnvOptions {
	const get = (key: EnvVariable): string | undefined => env(key)?.trim() || undefined;

	const kindText = (get("MAIL_TRANSPORT") ?? "smtp").toLowerCase();
	const hasMail = kindText !== NO_MAIL;
	const missing = (hasMail ? REQUIRED : ALWAYS_REQUIRED).filter(
		(key) => get(key) === undefined,
	);
	if (missing.length > 0) {
		throw new ConfigError(
			`Required environment variables are not set: ${missing.join(", ")}`,
		);
	}
	const required = (key: (typeof REQUIRED)[number]): string => get(key) as string;

	const list = (key: EnvVariable): string[] | undefined => {
		const items = get(key)
			?.split(",")
			.map((item) => item.trim())
			.filter(Boolean);
		return items?.length ? items : undefined;
	};
	// Digits only: `Number` alone would also read "1e3", "0x10" and "1.0".
	const integer = (
		key: EnvVariable,
		min: number,
		max = Number.MAX_SAFE_INTEGER,
	): number | undefined => {
		const text = get(key);
		if (text === undefined) return undefined;
		const value = /^\d+$/.test(text) ? Number(text) : Number.NaN;
		if (!(value >= min && value <= max)) {
			const range =
				max === Number.MAX_SAFE_INTEGER
					? `of at least ${min}`
					: `from ${min} to ${max}`;
			throw refused(key, `must be a whole number ${range}`, text);
		}
		return value;
	};
	const perHour = (key: EnvVariable): RateLimit | undefined => {
		const max = integer(key, 1);
		return max === undefined ? undefined : { max, perSeconds: HOUR };
	};
	const yesOrNo = (key: EnvVariable): boolean | undefined => {
		const text = get(key);
		if (text === undefined) return undefined;
		const value = text.toLowerCase();
		if (value !== "true" && value !== "false") {
			throw refused(key, "must be true or false", text);
		}
		return value === "true";
	};

	const ttlMinutes = integer("OTP_TTL_MINUTES", 1);
	const otp: Partial<OtpOptions> = withoutUnset({
		ttlSeconds: ttlMinutes === undefined ? undefined : ttlMinutes * 60,
		maxAttempts: integer("OTP_MAX_ATTEMPTS", 1),
	});
	const limits: Partial<LimitOptions> = withoutUnset({
		otpRequestPerEmail: perHour("LIMIT_OTP_PER_EMAIL"),
		otpRequestPerIp: perHour("LIMIT_OTP_PER_IP"),
		otpVerifyPerIp: perHour("LIMIT_VERIFY_PER_IP"),
		passwordPerEmail: perHour("LIMIT_PASSWORD_PER_EMAIL"),
		passwordPerIp: perHour("LIMIT_PASSWORD_PER_IP"),
	});

	const options: EnvOptions["options"] = {
		publicUrl: required("PUBLIC_URL"),
		sessionSecret: required("SESSION_SECRET"),
		configDir: required("CONFIG_DIR"),
		...withoutUnset({
			passwords: yesOrNo("PASSWORDS"),
			logDir: get("LOG_DIR"),
			logGroups: list("LOG_GROUPS"),
			ipCountryDb: get("IP_COUNTRY_DB"),
			languages: list("LANGUAGES"),
			defaultLanguage: get("DEFAULT_LANGUAGE"),
			theme: get("THEME"),
			mainSiteUrl: get("MAIN_SITE_URL"),
			supportEmail: get("SUPPORT_EMAIL"),
			sessionDays: integer("SESSION_DAYS", 1),
			cookieName: get("COOKIE_NAME"),
			cookiePath: get("COOKIE_PATH"),
			cookieDomain: get("COOKIE_DOMAIN"),
			allowedOrigins: list("ALLOWED_ORIGINS"),
			clientIpHeader: get("CLIENT_IP_HEADER"),
			otp: Object.keys(otp).length > 0 ? otp : undefined,
			limits: Object.keys(limits).length > 0 ? limits : undefined,
			logRetentionMonths: integer("LOG_RETENTION_MONTHS", 0),
		}),
	};

	const kind = MAIL_KINDS.find((known) => known === kindText);
	if (hasMail && kind === undefined) {
		throw refused(
			"MAIL_TRANSPORT",
			`must be one of ${[...MAIL_KINDS, NO_MAIL].join(", ")}`,
			kindText,
		);
	}
	if (!hasMail && options.passwords !== true) {
		throw new ConfigError(
			`Environment variable MAIL_TRANSPORT is ${NO_MAIL}, which needs PASSWORDS=true: ` +
				"nobody could sign in",
		);
	}
	if (options.logGroups !== undefined && options.logDir === undefined) {
		throw new ConfigError(
			"Environment variable LOG_GROUPS needs LOG_DIR: what these groups may read are its files",
		);
	}

	return {
		options,
		mail: kind === undefined ? null : { kind, from: required("SMTP_FROM") },
		listen: {
			host: get("HOST") ?? DEFAULT_HOST,
			// 0 lets the operating system choose a free port
			port: integer("PORT", 0, 65535) ?? DEFAULT_PORT,
		},
	};
}

function refused(key: EnvVariable, rule: string, text: string): ConfigError {
	return new ConfigError(
		`Environment variable ${key} ${rule}, got ${JSON.stringify(text)}`,
	);
}

type WithoutUnset<T> = { [K in keyof T]?: Exclude<T[K], undefined> };

/** `values` without the keys that hold `undefined`. */
function withoutUnset<T extends object>(values: T): WithoutUnset<T> {
	return Object.fromEntries(
		Object.entries(values).filter(([, value]) => value !== undefined),
	) as WithoutUnset<T>;
}
