import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createMockTransport } from "@marianmeres/send-email";
import type { EnvOptions } from "../src/env.ts";
import {
	DEFAULT_HOST,
	DEFAULT_PORT,
	ENV_VARIABLES,
	resolveEnvOptions,
} from "../src/env.ts";
import { ConfigError, resolveOptions } from "../src/options.ts";

type Variables = Record<string, string | undefined>;

const REQUIRED = {
	PUBLIC_URL: "https://example.com/id",
	SESSION_SECRET: "s".repeat(32),
	CONFIG_DIR: "/srv/idgate/config",
	SMTP_FROM: "idgate@example.com",
};

/** The environment of the required variables, changed by `more`. */
const read = (more: Variables = {}): EnvOptions => {
	const variables: Variables = { ...REQUIRED, ...more };
	return resolveEnvOptions((key) => variables[key]);
};

/** What the boot wrapper does with the answer, over a transport that sends nothing. */
const resolve = ({ options, mail }: EnvOptions) =>
	resolveOptions({
		...options,
		mail: mail && { transport: createMockTransport(), from: mail.from },
	});

/** Asserts a `ConfigError` that names `variable`. */
function refuses(more: Variables, variable: string) {
	assert.throws(
		() => read(more),
		(err: unknown) => {
			assert.ok(err instanceof ConfigError, `not a ConfigError: ${err}`);
			assert.match(err.message, new RegExp(`\\b${variable}\\b`));
			return true;
		},
		`taken: ${JSON.stringify(more)}`,
	);
}

describe("the required variables", () => {
	test("are enough, and nothing else is set", () => {
		const { options, mail, listen } = read();
		assert.deepEqual(options, {
			publicUrl: "https://example.com/id",
			sessionSecret: "s".repeat(32),
			configDir: "/srv/idgate/config",
		});
		assert.deepEqual(mail, { kind: "smtp", from: "idgate@example.com" });
		assert.deepEqual(listen, { host: "127.0.0.1", port: 21490 });
		assert.deepEqual(listen, { host: DEFAULT_HOST, port: DEFAULT_PORT });
	});

	test("each is named when it is missing, empty or blank", () => {
		for (const key of Object.keys(REQUIRED)) {
			for (const none of [undefined, "", "   "]) refuses({ [key]: none }, key);
		}
	});

	test("all that are missing are named at once", () => {
		assert.throws(
			() => resolveEnvOptions(() => undefined),
			(err: unknown) => {
				assert.ok(err instanceof ConfigError);
				for (const key of Object.keys(REQUIRED)) {
					assert.match(err.message, new RegExp(`\\b${key}\\b`));
				}
				return true;
			},
		);
	});
});

describe("the optional variables", () => {
	const ALL = {
		LOG_DIR: "/srv/idgate/log",
		LOG_GROUPS: " board, ,it-ops ",
		IP_COUNTRY_DB: " /srv/ipinfo/ipinfo_lite.mmdb ",
		LANGUAGES: " sk, en ,,de ",
		DEFAULT_LANGUAGE: "en",
		THEME: "blue",
		MAIN_SITE_URL: " https://example.com ",
		SUPPORT_EMAIL: "help@example.com",
		SESSION_DAYS: "7",
		COOKIE_NAME: "site_session",
		COOKIE_PATH: "/id",
		COOKIE_DOMAIN: "example.com",
		ALLOWED_ORIGINS: " https://app.example.com, ,http://localhost:3000 ",
		CLIENT_IP_HEADER: "X-Real-IP",
		OTP_TTL_MINUTES: "15",
		OTP_MAX_ATTEMPTS: "3",
		LIMIT_OTP_PER_EMAIL: "4",
		LIMIT_OTP_PER_IP: "40",
		LIMIT_VERIFY_PER_IP: "50",
		LIMIT_PASSWORD_PER_EMAIL: "6",
		LIMIT_PASSWORD_PER_IP: "60",
		LOG_RETENTION_MONTHS: "0",
		PASSWORDS: "True",
		MAIL_TRANSPORT: "Mock",
		HOST: "0.0.0.0",
		PORT: "8080",
	};

	test("each sets its option", () => {
		const { options, mail, listen } = read(ALL);
		assert.deepEqual(options, {
			publicUrl: "https://example.com/id",
			sessionSecret: "s".repeat(32),
			configDir: "/srv/idgate/config",
			passwords: true,
			logDir: "/srv/idgate/log",
			logGroups: ["board", "it-ops"],
			ipCountryDb: "/srv/ipinfo/ipinfo_lite.mmdb",
			languages: ["sk", "en", "de"],
			defaultLanguage: "en",
			theme: "blue",
			mainSiteUrl: "https://example.com",
			supportEmail: "help@example.com",
			sessionDays: 7,
			cookieName: "site_session",
			cookiePath: "/id",
			cookieDomain: "example.com",
			allowedOrigins: ["https://app.example.com", "http://localhost:3000"],
			clientIpHeader: "X-Real-IP",
			otp: { ttlSeconds: 900, maxAttempts: 3 },
			limits: {
				otpRequestPerEmail: { max: 4, perSeconds: 3600 },
				otpRequestPerIp: { max: 40, perSeconds: 3600 },
				otpVerifyPerIp: { max: 50, perSeconds: 3600 },
				passwordPerEmail: { max: 6, perSeconds: 3600 },
				passwordPerIp: { max: 60, perSeconds: 3600 },
			},
			logRetentionMonths: 0,
		});
		assert.deepEqual(mail, { kind: "mock", from: "idgate@example.com" });
		assert.deepEqual(listen, { host: "0.0.0.0", port: 8080 });
	});

	test("the options they set are ones that resolveOptions takes", () => {
		const o = resolve(read(ALL));
		assert.equal(o.cookiePath, "/id");
		assert.equal(o.clientIpHeader, "x-real-ip");
		assert.deepEqual(o.otp, { codeLength: 6, ttlSeconds: 900, maxAttempts: 3 });
		assert.equal(o.limits.otpRequestCooldownSeconds, 30);
		assert.equal(o.passwords, true);
	});

	test("a blank one is the same as none", () => {
		const blank = Object.fromEntries(Object.keys(ALL).map((key) => [key, "  "]));
		assert.deepEqual(read(blank), read());
		// a list of nothing but commas has nothing in it either
		const commas = { LANGUAGES: " , ", ALLOWED_ORIGINS: ",", LOG_GROUPS: " ,, " };
		assert.deepEqual(read(commas), read());
	});

	test("without them the documented defaults hold", () => {
		const o = resolve(read());
		assert.equal(o.logDir, null);
		assert.deepEqual(o.logGroups, []);
		assert.equal(o.ipCountryDb, null);
		assert.deepEqual(o.languages, ["en", "sk"]);
		assert.equal(o.defaultLanguage, "en");
		assert.equal(o.theme, "zinc");
		assert.equal(o.mainSiteUrl, null);
		assert.equal(o.supportEmail, null);
		assert.equal(o.sessionDays, 30);
		assert.match(o.cookieName, /^idgate_[0-9a-f]{8}$/);
		assert.equal(o.cookiePath, "/");
		assert.equal(o.cookieDomain, null);
		assert.deepEqual(o.allowedOrigins, []);
		assert.equal(o.clientIpHeader, null);
		assert.equal(o.otp.ttlSeconds, 600);
		assert.equal(o.otp.maxAttempts, 5);
		assert.equal(o.limits.otpRequestPerEmail.max, 5);
		assert.equal(o.limits.otpRequestPerIp.max, 20);
		assert.equal(o.limits.otpVerifyPerIp.max, 30);
		assert.equal(o.limits.passwordPerEmail.max, 5);
		assert.equal(o.limits.passwordPerIp.max, 30);
		assert.equal(o.logRetentionMonths, 12);
		assert.equal(o.passwords, false);
	});

	test("the mail transport is one of three, letter case aside", () => {
		for (const kind of ["smtp", "mock", "log"]) {
			assert.equal(read({ MAIL_TRANSPORT: kind }).mail?.kind, kind);
			assert.equal(read({ MAIL_TRANSPORT: kind.toUpperCase() }).mail?.kind, kind);
		}
		refuses({ MAIL_TRANSPORT: "sendgrid" }, "MAIL_TRANSPORT");
	});

	test("passwords are on with true and off with false, letter case aside", () => {
		for (const [text, passwords] of [
			["true", true],
			["TRUE", true],
			["false", false],
			["False", false],
		] as const) {
			assert.equal(read({ PASSWORDS: text }).options.passwords, passwords);
		}
		assert.equal("passwords" in read().options, false);
		for (const bad of ["1", "0", "yes", "on", "truthy"]) {
			refuses({ PASSWORDS: bad }, "PASSWORDS");
		}
	});
});

test("groups that read the log need a log to read, and both are named", () => {
	for (const LOG_DIR of [undefined, "", "  "]) {
		refuses({ LOG_GROUPS: "board", LOG_DIR }, "LOG_GROUPS");
		refuses({ LOG_GROUPS: "board", LOG_DIR }, "LOG_DIR");
	}
});

describe("without mail", () => {
	const NO_MAIL = { MAIL_TRANSPORT: "none", PASSWORDS: "true" };

	test("there is no mail to make, and the sender's address is not asked for", () => {
		for (const kind of ["none", "None", " NONE "]) {
			const { options, mail } = read({
				...NO_MAIL,
				MAIL_TRANSPORT: kind,
				SMTP_FROM: undefined,
			});
			assert.equal(mail, null);
			assert.equal(options.passwords, true);
		}
		// an address that is set all the same is left alone
		assert.equal(read(NO_MAIL).mail, null);
	});

	test("the options are ones that resolveOptions takes", () => {
		const o = resolve(read({ ...NO_MAIL, SMTP_FROM: undefined }));
		assert.equal(o.mail, null);
		assert.equal(o.passwords, true);
	});

	test("the other required variables are still required", () => {
		for (const key of ["PUBLIC_URL", "SESSION_SECRET", "CONFIG_DIR"]) {
			refuses({ ...NO_MAIL, [key]: undefined }, key);
		}
	});

	test("it is refused without passwords, for nobody could sign in", () => {
		for (const passwords of [undefined, "", "false"]) {
			assert.throws(
				() => read({ MAIL_TRANSPORT: "none", PASSWORDS: passwords }),
				(err: unknown) => {
					assert.ok(err instanceof ConfigError, `not a ConfigError: ${err}`);
					assert.match(err.message, /\bMAIL_TRANSPORT\b.*\bPASSWORDS=true\b/);
					return true;
				},
			);
		}
	});
});

describe("numbers", () => {
	test("only digits are a number", () => {
		for (const key of [
			"SESSION_DAYS",
			"OTP_TTL_MINUTES",
			"OTP_MAX_ATTEMPTS",
			"LIMIT_OTP_PER_EMAIL",
			"LIMIT_OTP_PER_IP",
			"LIMIT_VERIFY_PER_IP",
			"LIMIT_PASSWORD_PER_EMAIL",
			"LIMIT_PASSWORD_PER_IP",
			"LOG_RETENTION_MONTHS",
			"PORT",
		]) {
			for (const bad of ["abc", "1.5", "-1", "1e3", "0x10", "12 days"]) {
				refuses({ [key]: bad }, key);
			}
			refuses({ [key]: "99999999999999999999" }, key);
		}
	});

	test("zero is refused where it would mean nothing", () => {
		for (const key of [
			"SESSION_DAYS",
			"OTP_TTL_MINUTES",
			"OTP_MAX_ATTEMPTS",
			"LIMIT_OTP_PER_EMAIL",
			"LIMIT_OTP_PER_IP",
			"LIMIT_VERIFY_PER_IP",
			"LIMIT_PASSWORD_PER_EMAIL",
			"LIMIT_PASSWORD_PER_IP",
		]) {
			refuses({ [key]: "0" }, key);
		}
		assert.equal(read({ LOG_RETENTION_MONTHS: "0" }).options.logRetentionMonths, 0);
	});

	test("a port is 0 to 65535, and 0 leaves the choice to the system", () => {
		assert.equal(read({ PORT: "0" }).listen.port, 0);
		assert.equal(read({ PORT: "65535" }).listen.port, 65535);
		refuses({ PORT: "65536" }, "PORT");
	});
});

test("exactly the variables of ENV_VARIABLES are asked for", () => {
	const asked = new Set<string>();
	resolveEnvOptions((key) => {
		asked.add(key);
		return (REQUIRED as Variables)[key];
	});
	assert.deepEqual([...asked].sort(), [...ENV_VARIABLES].sort());
	assert.equal(new Set(ENV_VARIABLES).size, ENV_VARIABLES.length);
});
