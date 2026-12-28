import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createMockTransport } from "@marianmeres/send-email";
import type { IdgateOptions, ResolvedOptions } from "../src/options.ts";
import { ConfigError, resolveOptions } from "../src/options.ts";

// No such directories: `resolveOptions` must not look for them.
const CONFIG_DIR = "/nonexistent/idgate/config";

const base = (overrides: Partial<IdgateOptions> = {}): IdgateOptions => ({
	publicUrl: "https://example.com/id",
	sessionSecret: "s".repeat(32),
	configDir: CONFIG_DIR,
	mail: { transport: createMockTransport(), from: "idgate@example.com" },
	...overrides,
});

const resolved = (overrides: Partial<IdgateOptions> = {}): ResolvedOptions =>
	resolveOptions(base(overrides));

/** Asserts a `ConfigError` whose message names `option`, and returns the message. */
function refuses(overrides: Partial<IdgateOptions>, option: string): string {
	let message = "";
	assert.throws(
		() => resolved(overrides),
		(err: unknown) => {
			assert.ok(err instanceof ConfigError, `not a ConfigError: ${err}`);
			assert.equal(err.name, "ConfigError");
			assert.ok(
				err.message.startsWith(`Option "${option}" `),
				`does not name "${option}": ${err.message}`,
			);
			message = err.message;
			return true;
		},
		`"${option}" was taken: ${JSON.stringify(overrides)}`,
	);
	return message;
}

describe("the public URL", () => {
	test("at the root the mount path is empty", () => {
		for (const publicUrl of ["https://example.com", "https://example.com/"]) {
			const o = resolved({ publicUrl });
			assert.equal(o.origin, "https://example.com");
			assert.equal(o.basePath, "");
			assert.equal(o.pageUrl, "https://example.com/");
			assert.equal(o.secureCookies, true);
		}
	});

	test("its path is the mount path, without the slash at the end", () => {
		for (const [publicUrl, basePath] of [
			["https://example.com/id", "/id"],
			["https://example.com/id/", "/id"],
			["https://example.com/id//", "/id"],
			["https://example.com/docs/id/", "/docs/id"],
		] as const) {
			const o = resolved({ publicUrl });
			assert.equal(o.origin, "https://example.com");
			assert.equal(o.basePath, basePath);
			assert.equal(o.pageUrl, `https://example.com${basePath}/`);
			assert.equal(o.publicUrl, publicUrl);
		}
	});

	test("the origin is as URL writes it, and the path keeps its letter case", () => {
		const o = resolved({ publicUrl: "https://Example.COM:443/Id" });
		assert.equal(o.origin, "https://example.com");
		assert.equal(o.basePath, "/Id");
		assert.equal(
			resolved({ publicUrl: "https://example.com:8443/id" }).origin,
			"https://example.com:8443",
		);
	});

	test("a query or a hash is refused, an empty one too", () => {
		for (const end of ["?a=1", "?", "#top", "#"]) {
			refuses({ publicUrl: `https://example.com/id${end}` }, "publicUrl");
		}
	});

	test("http: is refused off loopback", () => {
		refuses({ publicUrl: "http://example.com/id" }, "publicUrl");
		refuses({ publicUrl: "http://10.0.0.5/id" }, "publicUrl");
		refuses({ publicUrl: "http://localhost.example.com/" }, "publicUrl");
	});

	test("http: is taken on loopback, and the cookies are not Secure there", () => {
		for (const publicUrl of [
			"http://localhost:8080/id",
			"http://127.0.0.1:8080",
			"http://127.1.2.3/",
			"http://[::1]:8080/id",
			"http://app.localhost/",
		]) {
			assert.equal(resolved({ publicUrl }).secureCookies, false, publicUrl);
		}
		assert.equal(resolved({ publicUrl: "https://localhost/id" }).secureCookies, true);
	});

	test("what is no web address, or no mount path, is refused", () => {
		for (const publicUrl of [
			"",
			"example.com/id",
			"ftp://example.com/id",
			"https://example.com/a//b",
			"https://example.com/a:b",
			"https://example.com/a*",
			"https://example.com/[a]",
			"https://example.com/a;b",
			"https://example.com/a%20b",
			"https://example.com/a%b",
			"https://example.com/a b",
			"https://example.com/prihlásenie",
		]) {
			refuses({ publicUrl }, "publicUrl");
		}
		refuses({ publicUrl: undefined as never }, "publicUrl");
	});

	test("a user name or a password is refused, and never repeated", () => {
		for (const publicUrl of [
			"https://jana:hunter2@example.com/id",
			"https://jana:hunter2@example.com/id?a=1",
			"http://jana:hunter2@example.com/id",
		]) {
			assert.doesNotMatch(refuses({ publicUrl }, "publicUrl"), /hunter2/);
		}
	});
});

describe("the instance", () => {
	test("its id is the start of SHA-256 over the origin and the mount path", () => {
		const o = resolved({ publicUrl: "https://example.com/id/" });
		const expected = createHash("sha256")
			.update("https://example.com/id")
			.digest("hex")
			.slice(0, 16);
		assert.equal(o.instanceId, expected);
		assert.equal(o.cookieName, `idgate_${expected.slice(0, 8)}`);
	});

	test("one address written in two ways is one instance", () => {
		const a = resolved({ publicUrl: "https://example.com/id" });
		const b = resolved({ publicUrl: "https://EXAMPLE.com:443/id/" });
		assert.equal(a.instanceId, b.instanceId);
		assert.equal(a.cookieName, b.cookieName);
	});

	test("another address is another instance, with another cookie", () => {
		const names = [
			"https://example.com",
			"https://example.com/id",
			"https://example.com/other",
			"https://id.example.com",
		].map((publicUrl) => resolved({ publicUrl }).cookieName);
		assert.equal(new Set(names).size, names.length);
	});
});

describe("defaults", () => {
	test("every option that is not given gets its default", () => {
		const o = resolved();
		assert.equal(o.identities, null);
		assert.equal(o.logDir, null);
		assert.deepEqual(o.logGroups, []);
		assert.equal(o.ipCountryDb, null);
		assert.equal(o.onAccess, null);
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
		assert.deepEqual(o.otp, { codeLength: 6, ttlSeconds: 600, maxAttempts: 5 });
		assert.deepEqual(o.limits, {
			otpRequestPerEmail: { max: 5, perSeconds: 3600 },
			otpRequestCooldownSeconds: 30,
			otpRequestPerIp: { max: 20, perSeconds: 3600 },
			otpVerifyPerIp: { max: 30, perSeconds: 3600 },
			passwordPerEmail: { max: 5, perSeconds: 3600 },
			passwordPerIp: { max: 30, perSeconds: 3600 },
		});
		assert.equal(o.passwords, false);
		assert.equal(o.logRetentionMonths, 12);
		assert.equal(
			o.clientDir,
			fileURLToPath(new URL("../src/client/", import.meta.url)),
		);
		for (const method of ["debug", "log", "warn", "error"] as const) {
			assert.equal(typeof o.logger[method], "function");
		}
		const before = Date.now();
		const now = o.now();
		assert.ok(now >= before && now <= Date.now());
	});

	test("what is given is used", () => {
		const identities = { byEmail: async () => null, byId: async () => null };
		const onAccess = () => {};
		const logger = { debug() {}, log() {}, warn() {}, error() {} };
		const input = base({
			identities,
			logDir: "/nonexistent/idgate/log",
			logGroups: ["Board", " it-ops ", "board"],
			ipCountryDb: "/nonexistent/ipinfo_lite.mmdb",
			onAccess,
			languages: ["sk", "en"],
			defaultLanguage: "en",
			theme: "Blue-2",
			supportEmail: " help@example.com ",
			sessionDays: 7,
			cookieName: "site_session-2",
			clientIpHeader: "X-Real-IP",
			logRetentionMonths: 0,
			clientDir: "/srv/client",
			logger,
			now: () => 1_700_000_000_000,
		});
		const o = resolveOptions(input);
		assert.equal(o.publicUrl, input.publicUrl);
		assert.equal(o.sessionSecret, input.sessionSecret);
		assert.equal(o.configDir, CONFIG_DIR);
		assert.ok(o.mail && input.mail);
		assert.equal(o.mail.transport, input.mail.transport);
		assert.equal(o.mail.from, "idgate@example.com");
		assert.equal(o.identities, identities);
		assert.equal(o.logDir, "/nonexistent/idgate/log");
		assert.deepEqual(o.logGroups, ["board", "it-ops"]);
		assert.equal(o.ipCountryDb, "/nonexistent/ipinfo_lite.mmdb");
		assert.equal(o.onAccess, onAccess);
		assert.deepEqual(o.languages, ["sk", "en"]);
		assert.equal(o.defaultLanguage, "en");
		assert.equal(o.theme, "Blue-2");
		assert.equal(o.supportEmail, "help@example.com");
		assert.equal(o.sessionDays, 7);
		assert.equal(o.cookieName, "site_session-2");
		assert.equal(o.clientIpHeader, "x-real-ip");
		assert.equal(o.logRetentionMonths, 0);
		assert.equal(o.clientDir, "/srv/client");
		assert.equal(o.logger, logger);
		assert.equal(o.now(), 1_700_000_000_000);
	});

	test("the first language is the default one", () => {
		const o = resolved({ languages: ["sk", "en", "pt-BR"] });
		assert.equal(o.defaultLanguage, "sk");
		assert.deepEqual(o.languages, ["sk", "en", "pt-BR"]);
	});

	test("a part of otp or limits leaves the rest at its defaults", () => {
		const o = resolved({
			otp: { ttlSeconds: 300, maxAttempts: undefined },
			limits: {
				otpRequestCooldownSeconds: 0,
				otpVerifyPerIp: { max: 2, perSeconds: 60 },
			},
		});
		assert.deepEqual(o.otp, { codeLength: 6, ttlSeconds: 300, maxAttempts: 5 });
		assert.deepEqual(o.limits, {
			otpRequestPerEmail: { max: 5, perSeconds: 3600 },
			otpRequestCooldownSeconds: 0,
			otpRequestPerIp: { max: 20, perSeconds: 3600 },
			otpVerifyPerIp: { max: 2, perSeconds: 60 },
			passwordPerEmail: { max: 5, perSeconds: 3600 },
			passwordPerIp: { max: 30, perSeconds: 3600 },
		});
		// and the next instance does not inherit them
		assert.equal(resolved().limits.otpRequestCooldownSeconds, 30);
	});

	test("null or a blank text means none, where none is possible", () => {
		for (const none of [null, "", "  "]) {
			assert.equal(resolved({ supportEmail: none }).supportEmail, null);
			assert.equal(resolved({ mainSiteUrl: none }).mainSiteUrl, null);
		}
		assert.equal(resolved({ logDir: null }).logDir, null);
		assert.deepEqual(resolved({ logGroups: null as never }).logGroups, []);
		assert.deepEqual(resolved({ logGroups: [], logDir: null }).logGroups, []);
		assert.equal(resolved({ ipCountryDb: null }).ipCountryDb, null);
		assert.equal(resolved({ cookieDomain: null }).cookieDomain, null);
		assert.equal(resolved({ clientIpHeader: null }).clientIpHeader, null);
		assert.equal(resolved({ onAccess: null as never }).onAccess, null);
		assert.equal(resolved({ identities: null as never }).identities, null);
	});

	test("the main site is a web address, as URL writes it", () => {
		const of = (mainSiteUrl: string) => resolved({ mainSiteUrl }).mainSiteUrl;
		assert.equal(of(" https://example.com "), "https://example.com/");
		assert.equal(of("https://www.example.com/sk/"), "https://www.example.com/sk/");
		assert.equal(of("https://example.com/a?b=c#d"), "https://example.com/a?b=c#d");
		assert.equal(of("http://intranet.example.org"), "http://intranet.example.org/");
	});

	test("a file: URL of the built page becomes a path", () => {
		const url = new URL("file:///srv/client/");
		assert.equal(resolved({ clientDir: url }).clientDir, fileURLToPath(url));
	});
});

describe("the ways to sign in", () => {
	test("passwords may be on beside mail, or without it", () => {
		const both = resolved({ passwords: true });
		assert.equal(both.passwords, true);
		assert.notEqual(both.mail, null);
		for (const mail of [undefined, null]) {
			const o = resolved({ mail, passwords: true });
			assert.equal(o.mail, null);
			assert.equal(o.passwords, true);
		}
	});

	test("with neither nobody could sign in, which is refused", () => {
		for (const mail of [undefined, null]) {
			for (const passwords of [undefined, false]) {
				assert.match(refuses({ mail, passwords }, "mail"), /"passwords"/);
			}
		}
	});

	test("passwords that are neither true nor false are refused", () => {
		for (const passwords of ["true", "false", 1, 0, null, {}]) {
			refuses({ passwords: passwords as never }, "passwords");
		}
	});

	test("a source of the host's own has to say what a password is known by", () => {
		const identities = { byEmail: async () => null, byId: async () => null };
		const message = refuses({ identities, passwords: true }, "identities");
		assert.match(message, /passwordHashByEmail\(\)/);
		refuses(
			{
				identities: { ...identities, passwordHashByEmail: "none" as never },
				passwords: true,
			},
			"identities",
		);
		// It is not asked for where nobody signs in with a password.
		assert.equal(resolved({ identities }).identities, identities);
		const withHashes = { ...identities, passwordHashByEmail: async () => null };
		assert.equal(
			resolved({ identities: withHashes, passwords: true }).identities,
			withHashes,
		);
	});
});

describe("the session cookie", () => {
	const publicUrl = "https://example.com/docs/id";

	test("its path is the whole host, or a path the instance is under", () => {
		assert.equal(resolved({ publicUrl }).cookiePath, "/");
		for (const cookiePath of ["/", "/docs", "/docs/id"]) {
			assert.equal(resolved({ publicUrl, cookiePath }).cookiePath, cookiePath);
		}
		const root = "https://example.com";
		assert.equal(resolved({ publicUrl: root, cookiePath: "/" }).cookiePath, "/");
	});

	test("a path the instance is not under is refused", () => {
		for (const cookiePath of ["/other", "/docs/id/x", "/doc", "/Docs", "/docs/i"]) {
			refuses({ publicUrl, cookiePath }, "cookiePath");
		}
		refuses({ publicUrl: "https://example.com", cookiePath: "/id" }, "cookiePath");
	});

	test("a path that is not written as one is refused", () => {
		for (const cookiePath of [
			"",
			"docs",
			"/docs/",
			"//",
			"/docs//id",
			"/docs/id/..",
			"/docs; Domain=example.org",
			"/docs id",
			"/docs%20",
			"/docs\n",
			7,
		]) {
			refuses({ publicUrl, cookiePath: cookiePath as string }, "cookiePath");
		}
	});

	test("its name is 1 to 64 letters, digits, dashes and underscores", () => {
		const longest = "n".repeat(64);
		assert.equal(resolved({ cookieName: longest }).cookieName, longest);
		for (const cookieName of ["", `${longest}n`, "a b", "a;b", "a=b", "náš", "a\n"]) {
			refuses({ cookieName }, "cookieName");
		}
	});

	test("its domain is the public host or a parent of it", () => {
		const of = (cookieDomain: string) =>
			resolved({ publicUrl: "https://id.club.example.com/", cookieDomain })
				.cookieDomain;
		assert.equal(of("id.club.example.com"), "id.club.example.com");
		assert.equal(of("club.example.com"), "club.example.com");
		assert.equal(of(" Example.COM "), "example.com");
	});

	test("a domain the public host is not under is refused", () => {
		for (const cookieDomain of [
			"example.org",
			"ample.com",
			"other.example.com",
			"id.example.com",
			// not host names
			"",
			".example.com",
			"example.com.",
			"https://example.com",
			"example.com:443",
			"example.com; Path=/",
		]) {
			refuses({ cookieDomain }, "cookieDomain");
		}
	});

	test("a domain is refused on a loopback host and on an IP address", () => {
		for (const [url, cookieDomain] of [
			["http://localhost:8080/id", "localhost"],
			["http://app.localhost/id", "localhost"],
			["http://127.0.0.1/id", "127.0.0.1"],
			["https://192.168.1.10/id", "192.168.1.10"],
			["https://192.168.1.10/id", "1.10"],
			["https://[2001:db8::1]/id", "example.com"],
		] as const) {
			refuses({ publicUrl: url, cookieDomain }, "cookieDomain");
		}
	});
});

describe("the allowed origins", () => {
	test("each is kept once, and the public one is left out", () => {
		const o = resolved({
			allowedOrigins: [
				"https://app.example.com",
				"https://example.com",
				"https://example.com:8443",
				"http://localhost:3000",
				"http://127.0.0.1:3000",
				"https://app.example.com",
			],
		});
		assert.deepEqual(o.allowedOrigins, [
			"https://app.example.com",
			"https://example.com:8443",
			"http://localhost:3000",
			"http://127.0.0.1:3000",
		]);
	});

	test("what URL would not write as an origin is refused", () => {
		for (const origin of [
			"https://app.example.com/path",
			"https://app.example.com/",
			"https://app.example.com:443",
			"https://APP.example.com",
			"https://*.example.com",
			"app.example.com",
			"ftp://app.example.com",
			"null",
			"*",
			"",
			7,
		]) {
			refuses({ allowedOrigins: [origin as string] }, "allowedOrigins");
		}
		refuses({ allowedOrigins: "https://app.example.com" as never }, "allowedOrigins");
	});

	test("http: is refused off loopback", () => {
		refuses({ allowedOrigins: ["http://app.example.com"] }, "allowedOrigins");
	});
});

describe("refused settings", () => {
	test("options that are not an object", () => {
		for (const input of [null, undefined, "x"]) {
			assert.throws(() => resolveOptions(input as never), ConfigError);
		}
	});

	test("a secret under 32 characters, which the message does not repeat", () => {
		const short = "x".repeat(31);
		assert.ok(!refuses({ sessionSecret: short }, "sessionSecret").includes(short));
		refuses({ sessionSecret: undefined as never }, "sessionSecret");
		assert.equal(resolved({ sessionSecret: `${short}x` }).sessionSecret.length, 32);
	});

	test("an empty directory", () => {
		refuses({ configDir: "" }, "configDir");
		refuses({ configDir: undefined as never }, "configDir");
		refuses({ logDir: "  " }, "logDir");
		refuses({ clientDir: "" }, "clientDir");
		refuses({ clientDir: new URL("https://example.com/client/") }, "clientDir");
	});

	test("a log directory that is the configuration directory or inside it", () => {
		refuses({ logDir: CONFIG_DIR }, "logDir");
		refuses({ logDir: `${CONFIG_DIR}/` }, "logDir");
		refuses({ logDir: join(CONFIG_DIR, "a", "log") }, "logDir");
		refuses({ configDir: "config", logDir: "./config/log" }, "logDir");
		// beside it, with a name that starts the same way
		const beside = `${CONFIG_DIR}-log`;
		assert.equal(resolved({ logDir: beside }).logDir, beside);
	});

	test("groups that read the log, when there are no files to read", () => {
		const logGroups = ["board"];
		for (const logDir of [undefined, null]) {
			assert.match(refuses({ logGroups, logDir }, "logGroups"), /"logDir"/);
		}
	});

	test("a group that nobody could be in", () => {
		const logDir = `${CONFIG_DIR}-log`;
		for (const group of ["", " ", "a board", "board,staff", "výbor", null, 7]) {
			refuses({ logDir, logGroups: ["board", group as string] }, "logGroups");
		}
		refuses({ logDir, logGroups: "board" as never }, "logGroups");
	});

	test("a database of the countries that is no path, but not one without a log", () => {
		for (const bad of ["", "  ", 7, true]) {
			refuses({ ipCountryDb: bad as string }, "ipCountryDb");
		}
		const ipCountryDb = "/srv/ipinfo/ipinfo_lite.mmdb";
		const o = resolved({ ipCountryDb });
		assert.deepEqual([o.ipCountryDb, o.logDir], [ipCountryDb, null]);
	});

	test("a theme's name that is a path, or not a name", () => {
		for (const theme of ["../x", "a/b", "a.css", "", "a b", "zinc\n", 7]) {
			refuses({ theme: theme as string }, "theme");
		}
	});

	test("an access hook that is not a function", () => {
		refuses({ onAccess: "log" as never }, "onAccess");
		refuses({ onAccess: {} as never }, "onAccess");
	});

	test("an identity source without its two lookups", () => {
		refuses({ identities: "people.csv" as never }, "identities");
		refuses({ identities: { byId: async () => null } as never }, "identities");
	});

	test("a list of languages that is empty, or holds a wrong or a repeated code", () => {
		for (const languages of [
			[],
			["en", "EN"],
			["en", "../etc"],
			["english"],
			["en", "en"],
		]) {
			refuses({ languages }, "languages");
		}
		const languages = ["en", "sk", "de-AT", "zh-Hant-TW"];
		assert.deepEqual(resolved({ languages }).languages, languages);
	});

	test("a default language that is not offered", () => {
		refuses({ languages: ["en", "sk"], defaultLanguage: "de" }, "defaultLanguage");
	});

	test("a number that is not a whole one, or is too small", () => {
		for (const bad of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, "5"]) {
			const n = bad as number;
			refuses({ sessionDays: n }, "sessionDays");
			refuses({ otp: { codeLength: n } }, "otp.codeLength");
			refuses({ otp: { ttlSeconds: n } }, "otp.ttlSeconds");
			refuses({ otp: { maxAttempts: n } }, "otp.maxAttempts");
			for (const limit of [
				"otpRequestPerEmail",
				"otpRequestPerIp",
				"otpVerifyPerIp",
				"passwordPerEmail",
				"passwordPerIp",
			]) {
				refuses(
					{ limits: { [limit]: { max: n, perSeconds: 60 } } },
					`limits.${limit}.max`,
				);
				refuses(
					{ limits: { [limit]: { max: 3, perSeconds: n } } },
					`limits.${limit}.perSeconds`,
				);
			}
		}
		// zero has a meaning in these two
		for (const bad of [-1, 1.5]) {
			refuses({ logRetentionMonths: bad }, "logRetentionMonths");
			refuses(
				{ limits: { otpRequestCooldownSeconds: bad } },
				"limits.otpRequestCooldownSeconds",
			);
		}
	});

	test("otp or limits of another shape, or with a key they do not have", () => {
		refuses({ otp: { length: 6 } as never }, "otp.length");
		refuses({ limits: { perIp: 3 } as never }, "limits.perIp");
		refuses({ limits: { otpRequestPerIp: 3 as never } }, "limits.otpRequestPerIp");
		refuses({ otp: [] as never }, "otp");
		refuses({ limits: null as never }, "limits");
	});

	test("a main site that is not a whole web address", () => {
		// It becomes a link: a script in it would run on the sign-in page.
		for (const mainSiteUrl of [
			"example.com",
			"/",
			"localhost:3000",
			"javascript:alert(1)",
			" JavaScript:alert(1)",
			"data:text/html,<script>alert(1)</script>",
			"mailto:jana@example.com",
			"ftp://example.com/",
			"https://jana:hunter2@example.com/",
			1,
		]) {
			refuses({ mainSiteUrl: mainSiteUrl as string }, "mainSiteUrl");
		}
	});

	test("a support address, a header or mail that cannot work", () => {
		refuses({ supportEmail: "help at example.com" }, "supportEmail");
		refuses({ supportEmail: 1 as never }, "supportEmail");
		refuses({ clientIpHeader: "" }, "clientIpHeader");
		refuses({ clientIpHeader: "x real ip" }, "clientIpHeader");
		refuses({ mail: "smtp" as never }, "mail");
		refuses(
			{ mail: { transport: {} as never, from: "idgate@example.com" } },
			"mail.transport",
		);
		refuses({ mail: { transport: createMockTransport(), from: "" } }, "mail.from");
	});
});
