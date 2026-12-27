import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { describe, test } from "node:test";
import { serializeCookie } from "@marianmeres/demino";
import { createMockTransport } from "@marianmeres/send-email";
import type { IdgateOptions, ResolvedOptions } from "../src/options.ts";
import { resolveOptions } from "../src/options.ts";
import type { SessionPayload } from "../src/session.ts";
import {
	CODE_COOKIE_SUFFIX,
	codeCookieOptions,
	createSessionToken,
	sessionCookieOptions,
	shouldRenew,
	verifySessionToken,
} from "../src/session.ts";

const SECRET = "s".repeat(32);
const OTHER_SECRET = "t".repeat(32);
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const MONTH_SECONDS = 30 * 24 * 3600;
/** A whole second, so that a token's times are exactly this. */
const NOW = Date.UTC(2026, 11, 27, 9, 0, 0);
const ID = "jana.nova-7";

function options(overrides: Partial<IdgateOptions> = {}): ResolvedOptions {
	return resolveOptions({
		publicUrl: "https://example.com/id",
		sessionSecret: SECRET,
		configDir: "/nonexistent/idgate/config",
		mail: { transport: createMockTransport(), from: "idgate@example.com" },
		...overrides,
	});
}

const b64 = (text: string) => Buffer.from(text, "utf8").toString("base64url");

/** A rightly signed token around any payload and version. */
function forge(payload: string, secret = SECRET, version = "v1"): string {
	const signed = `${version}.${b64(payload)}`;
	const signature = createHmac("sha256", secret).update(signed).digest("base64url");
	return `${signed}.${signature}`;
}

function payloadOf(token: string): Record<string, unknown> {
	const payload = token.split(".")[1] ?? "";
	return JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
}

describe("the session token", () => {
	const o = options();
	/** The payload of a good token, to be spoilt one key at a time. */
	const good = { s: ID, i: NOW / 1000, x: NOW / 1000 + 60, a: o.instanceId };

	test("a round trip gives the id, and the times in seconds", () => {
		const token = createSessionToken(o, ID, NOW);
		assert.match(token, /^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
		assert.deepEqual(verifySessionToken(o, token, NOW), {
			id: ID,
			iat: NOW / 1000,
			exp: NOW / 1000 + MONTH_SECONDS,
		});
	});

	test("the payload is { s, i, x, a }, with this instance's id", () => {
		assert.deepEqual(payloadOf(createSessionToken(o, ID, NOW + 999)), {
			s: ID,
			i: NOW / 1000,
			x: NOW / 1000 + MONTH_SECONDS,
			a: o.instanceId,
		});
	});

	test("it lasts for sessionDays", () => {
		const short = options({ sessionDays: 2 });
		const p = verifySessionToken(short, createSessionToken(short, ID, NOW), NOW);
		assert.equal(p?.exp, NOW / 1000 + 2 * 24 * 3600);
	});

	test("a changed payload is refused", () => {
		const token = createSessionToken(o, ID, NOW);
		const [version, payload, signature] = token.split(".");
		const data = payloadOf(token);
		const withPayload = (changes: object) =>
			`${version}.${b64(JSON.stringify({ ...data, ...changes }))}.${signature}`;
		assert.equal(withPayload({}), `${version}.${payload}.${signature}`);
		for (const changes of [
			{ s: "mallory" },
			{ i: Number(data.i) + 1 },
			{ x: Number(data.x) + 365 * 24 * 3600 },
			{ a: "0".repeat(16) },
		]) {
			assert.equal(
				verifySessionToken(o, withPayload(changes), NOW),
				null,
				JSON.stringify(changes),
			);
		}
	});

	test("a changed signature is refused", () => {
		const token = createSessionToken(o, ID, NOW);
		const first = token.lastIndexOf(".") + 1;
		const swap = (at: number) =>
			token.slice(0, at) + (token[at] === "A" ? "B" : "A") + token.slice(at + 1);
		for (const changed of [
			swap(first),
			swap(token.length - 1),
			token.slice(0, -1),
			token.slice(0, first),
			`${token}A`,
			`${token}=`,
		]) {
			assert.equal(verifySessionToken(o, changed, NOW), null, changed);
		}
	});

	test("a token signed with another secret is refused", () => {
		const other = options({ sessionSecret: OTHER_SECRET });
		assert.equal(other.instanceId, o.instanceId);
		const token = createSessionToken(other, ID, NOW);
		assert.notEqual(verifySessionToken(other, token, NOW), null);
		assert.equal(verifySessionToken(o, token, NOW), null);

		const payload = JSON.stringify(good);
		assert.notEqual(verifySessionToken(o, forge(payload), NOW), null);
		assert.equal(verifySessionToken(o, forge(payload, OTHER_SECRET), NOW), null);
	});

	test("it is taken until the millisecond before its expiry, and not at it", () => {
		const token = createSessionToken(o, ID, NOW);
		const end = NOW + 30 * DAY;
		assert.notEqual(verifySessionToken(o, token, end - 1), null);
		assert.equal(verifySessionToken(o, token, end), null);
		assert.equal(verifySessionToken(o, token, end + 1), null);
	});

	test("one issued more than 60 seconds ahead of this clock is refused", () => {
		const token = createSessionToken(o, ID, NOW);
		assert.notEqual(verifySessionToken(o, token, NOW - 60_000), null);
		assert.equal(verifySessionToken(o, token, NOW - 60_001), null);
	});

	test("one made under another public URL is refused, with the same secret too", () => {
		const instances = [
			"https://example.com",
			"https://example.com/id",
			"https://example.com/docs/id",
			"https://other.example.com/id",
		].map((publicUrl) => options({ publicUrl }));
		for (const issuer of instances) {
			const token = createSessionToken(issuer, ID, NOW);
			for (const reader of instances) {
				assert.equal(
					verifySessionToken(reader, token, NOW) !== null,
					reader === issuer,
					`${issuer.publicUrl} read by ${reader.publicUrl}`,
				);
			}
		}
	});

	test("another version is refused, rightly signed or not", () => {
		const payload = JSON.stringify(good);
		assert.notEqual(verifySessionToken(o, forge(payload), NOW), null);
		for (const version of ["v2", "V1", "v0", ""]) {
			const token = forge(payload, SECRET, version);
			assert.equal(verifySessionToken(o, token, NOW), null, version);
		}
	});

	test("what is no token gives null and never throws", () => {
		for (const token of [
			undefined,
			null,
			42 as never,
			"",
			".",
			"..",
			"...",
			"v1",
			"v1.",
			"v1..",
			"v1.a.b",
			"v1.a.b.c",
			"not a token",
			"v1.%%%.###",
			"v1.\u0000.\u0000",
			"v1.ééé.ééé",
			// as many characters as a signature has, and more bytes
			`v1.${b64(JSON.stringify(good))}.${"é".repeat(43)}`,
			`${createSessionToken(o, ID, NOW)}.x`,
			createSessionToken(o, ID, NOW).split(".").reverse().join("."),
		]) {
			assert.equal(verifySessionToken(o, token, NOW), null, String(token));
		}
	});

	test("one longer than 2048 characters is refused, rightly signed or not", () => {
		const padded = (length: number) => forge(JSON.stringify(good).padEnd(length));
		const taken = padded(1400);
		assert.ok(taken.length > 1900 && taken.length <= 2048);
		assert.notEqual(verifySessionToken(o, taken, NOW), null);
		const tooLong = padded(1600);
		assert.ok(tooLong.length > 2048);
		assert.equal(verifySessionToken(o, tooLong, NOW), null);
	});

	test("a rightly signed payload of another shape is refused", () => {
		for (const payload of ["not json", "", "null", "42", '"text"', "[]", "{}"]) {
			assert.equal(verifySessionToken(o, forge(payload), NOW), null, payload);
		}
		assert.equal(
			verifySessionToken(o, forge(JSON.stringify(Object.values(good))), NOW),
			null,
		);
		for (const changes of [
			{ i: undefined },
			{ i: String(good.i) },
			{ i: good.i + 0.5 },
			{ x: undefined },
			{ x: String(good.x) },
			{ x: null },
			{ a: undefined },
			{ a: "" },
			{ a: 1 },
		]) {
			const payload = JSON.stringify({ ...good, ...changes });
			assert.equal(verifySessionToken(o, forge(payload), NOW), null, payload);
		}
	});

	test("a rightly signed payload whose s is not an id is refused", () => {
		const read = (s: unknown) =>
			verifySessionToken(o, forge(JSON.stringify({ ...good, s })), NOW);
		for (const id of ["7", "A.b_c-9", "x".repeat(64)]) {
			assert.equal(read(id)?.id, id);
		}
		for (const s of [
			undefined,
			null,
			42,
			{},
			[ID],
			"",
			"x".repeat(65),
			"jana nova",
			`${ID}\n`,
			"jana@example.com",
		]) {
			assert.equal(read(s), null, JSON.stringify(s));
		}
	});
});

describe("renewal", () => {
	const p: SessionPayload = {
		id: ID,
		iat: NOW / 1000,
		exp: NOW / 1000 + MONTH_SECONDS,
	};

	test("not within the first 24 hours", () => {
		for (const age of [0, 23 * HOUR, DAY]) {
			assert.equal(shouldRenew(p, NOW + age), false, String(age));
		}
	});

	test("once the token is more than 24 hours old", () => {
		for (const age of [DAY + 1, 25 * HOUR, 29 * DAY]) {
			assert.equal(shouldRenew(p, NOW + age), true, String(age));
		}
	});

	test("the fresh token has the whole length before it, and is not due itself", () => {
		const o = options();
		const later = NOW + 25 * HOUR;
		const first = verifySessionToken(o, createSessionToken(o, ID, NOW), later);
		assert.ok(first);
		assert.equal(shouldRenew(first, later), true);
		const fresh = verifySessionToken(
			o,
			createSessionToken(o, first.id, later),
			later,
		);
		assert.ok(fresh);
		assert.equal(fresh.id, ID);
		assert.equal(fresh.exp, later / 1000 + MONTH_SECONDS);
		assert.equal(shouldRenew(fresh, later), false);
	});
});

/** An instance inside an app at `/docs`, which keeps the session to its own path. */
const embedded = (overrides: Partial<IdgateOptions> = {}) =>
	options({
		publicUrl: "https://example.com/docs/id",
		cookiePath: "/docs",
		...overrides,
	});

const LOOPBACK_URLS = ["http://localhost:8080/id", "http://127.0.0.1:8080/id"];

describe("the session cookie", () => {
	test("goes to the whole host, wherever the instance is mounted", () => {
		for (const publicUrl of [
			"https://example.com",
			"https://example.com/id",
			"https://example.com/docs/id/",
		]) {
			assert.deepEqual(sessionCookieOptions(options({ publicUrl })), {
				httpOnly: true,
				secure: true,
				sameSite: "Lax",
				path: "/",
				maxAge: MONTH_SECONDS,
			});
		}
	});

	test("goes to cookiePath alone when that is set", () => {
		assert.deepEqual(sessionCookieOptions(embedded()), {
			httpOnly: true,
			secure: true,
			sameSite: "Lax",
			path: "/docs",
			maxAge: MONTH_SECONDS,
		});
	});

	test("has a domain exactly when cookieDomain is set", () => {
		const publicUrl = "https://id.example.com";
		assert.equal("domain" in sessionCookieOptions(options({ publicUrl })), false);
		const shared = options({ publicUrl, cookieDomain: "example.com" });
		assert.equal(sessionCookieOptions(shared).domain, "example.com");
	});

	test("lasts as long as the session", () => {
		const o = options({ sessionDays: 7 });
		assert.equal(sessionCookieOptions(o).maxAge, 7 * 24 * 3600);
	});

	test("is not Secure only under an http: loopback URL", () => {
		for (const publicUrl of LOOPBACK_URLS) {
			const c = sessionCookieOptions(options({ publicUrl }));
			assert.equal(c.secure, false, publicUrl);
			assert.equal(c.httpOnly, true, publicUrl);
			assert.equal(c.sameSite, "Lax", publicUrl);
		}
		const overTls = options({ publicUrl: "https://localhost:8443/id" });
		assert.equal(sessionCookieOptions(overTls).secure, true);
	});

	test("is written by demino as it is meant, the token unchanged", () => {
		const o = embedded({ cookieDomain: "example.com" });
		const token = createSessionToken(o, ID, NOW);
		assert.equal(
			serializeCookie(o.cookieName, token, sessionCookieOptions(o)),
			`${o.cookieName}=${token}; Max-Age=${MONTH_SECONDS}; Path=/docs; ` +
				"Domain=example.com; Secure; HttpOnly; SameSite=Lax",
		);
	});
});

describe("the code cookie", () => {
	test("stays on the mount path, whatever the session cookie's path is", () => {
		for (const [o, path] of [
			[options({ publicUrl: "https://example.com" }), "/"],
			[options(), "/id"],
			[embedded(), "/docs/id"],
		] as const) {
			assert.deepEqual(codeCookieOptions(o), {
				httpOnly: true,
				secure: true,
				sameSite: "Lax",
				path,
				maxAge: 600,
			});
		}
	});

	test("never has a domain", () => {
		const o = options({ cookieDomain: "example.com" });
		assert.equal(sessionCookieOptions(o).domain, "example.com");
		assert.equal("domain" in codeCookieOptions(o), false);
	});

	test("lasts as long as a code", () => {
		const o = options({ otp: { ttlSeconds: 120 } });
		assert.equal(codeCookieOptions(o).maxAge, 120);
	});

	test("is not Secure only under an http: loopback URL", () => {
		for (const publicUrl of LOOPBACK_URLS) {
			assert.equal(codeCookieOptions(options({ publicUrl })).secure, false);
		}
	});

	test("has a name of its own, which demino writes unchanged", () => {
		const o = options();
		const name = o.cookieName + CODE_COOKIE_SUFFIX;
		assert.match(name, /^idgate_[0-9a-f]{8}_otp$/);
		assert.equal(
			serializeCookie(name, "nonce", codeCookieOptions(o)),
			`${name}=nonce; Max-Age=600; Path=/id; Secure; HttpOnly; SameSite=Lax`,
		);
	});
});
