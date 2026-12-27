import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Demino, DeminoHandler, DeminoServeInfo } from "@marianmeres/demino";
import { demino } from "@marianmeres/demino";
import { getErrorMessage } from "@marianmeres/http-utils";
import { createMockTransport } from "@marianmeres/send-email";
import {
	clientIp,
	createLimiters,
	DEFAULT_JSON_BODY_MAX_BYTES,
	isSiteOrigin,
	jsonBody,
	requireOwnOrigin,
	requireSiteOrigin,
	UNKNOWN_IP,
} from "../src/guards.ts";
import type { IdgateOptions, ResolvedOptions } from "../src/options.ts";
import { resolveOptions } from "../src/options.ts";

const ORIGIN = "https://example.com";
const APP_ORIGIN = "https://app.example.com";
const PEER_IP = "198.51.100.1";
/** A request without a socket, as when the app is called directly. */
const NO_PEER: DeminoServeInfo = {};
/** So long that nothing is refilled while a test runs. */
const HOUR = 3600;

function options(overrides: Partial<IdgateOptions> = {}): ResolvedOptions {
	return resolveOptions({
		publicUrl: `${ORIGIN}/id`,
		allowedOrigins: [APP_ORIGIN],
		sessionSecret: "s".repeat(32),
		configDir: "/nonexistent/idgate/config",
		mail: { transport: createMockTransport(), from: "idgate@example.com" },
		...overrides,
	});
}

function createApp(): Demino {
	return demino("", [], {
		logger: null,
		errorHandler: (_req, _info, ctx) => ({ error: getErrorMessage(ctx.error) }),
	});
}

function fromIp(hostname: string): DeminoServeInfo {
	return { remoteAddr: { hostname, port: 40000 } };
}

function call(
	app: Demino,
	path: string,
	init: RequestInit = {},
	info: DeminoServeInfo = fromIp(PEER_IP),
): Promise<Response> {
	return app(new Request(`${ORIGIN}${path}`, init), info);
}

/** What idgate's own page sends: its origin, JSON, and the body's length. */
function post(body: unknown, headers: Record<string, string> = {}): RequestInit {
	const text = typeof body === "string" ? body : JSON.stringify(body);
	return {
		method: "POST",
		body: text,
		headers: {
			origin: ORIGIN,
			"content-type": "application/json",
			"content-length": String(Buffer.byteLength(text)),
			...headers,
		},
	};
}

/** The same without one of its headers. */
function without(name: string, init: RequestInit): RequestInit {
	const headers = new Headers(init.headers);
	headers.delete(name);
	return { ...init, headers };
}

async function statusOf(res: Response | Promise<Response>): Promise<number> {
	const { status, body } = await res;
	await body?.cancel();
	return status;
}

async function statuses(times: number, send: () => Promise<Response>): Promise<number[]> {
	const out: number[] = [];
	for (let i = 0; i < times; i++) out.push(await statusOf(send()));
	return out;
}

describe("clientIp", () => {
	async function ipOf(
		o: ResolvedOptions,
		headers: Record<string, string> = {},
		info?: DeminoServeInfo,
	): Promise<string> {
		const app = createApp();
		app.get("/ip", (req, _info, ctx) => ({ ip: clientIp(req, ctx, o) }));
		const res = await call(app, "/ip", { headers }, info);
		assert.equal(res.status, 200);
		return ((await res.json()) as { ip: string }).ip;
	}

	test("the configured header gives it, trimmed", async () => {
		const o = options({ clientIpHeader: "X-Real-IP" });
		assert.equal(await ipOf(o, { "x-real-ip": " 203.0.113.7 " }), "203.0.113.7");
		assert.equal(await ipOf(o, { "x-real-ip": "2001:db8::1" }), "2001:db8::1");
	});

	test("without a configured header no header is read", async () => {
		const forged = {
			"x-forwarded-for": "203.0.113.7",
			"x-client-ip": "203.0.113.8",
			"x-real-ip": "203.0.113.9",
			forwarded: "for=203.0.113.10",
		};
		assert.equal(await ipOf(options(), forged), PEER_IP);
	});

	test("with a configured header no other one is read", async () => {
		const o = options({ clientIpHeader: "x-real-ip" });
		const forged = { "x-forwarded-for": "203.0.113.7", "x-client-ip": "203.0.113.8" };
		assert.equal(await ipOf(o, forged), PEER_IP);
	});

	test("a header that is not one IP address falls back to the socket", async () => {
		const o = options({ clientIpHeader: "x-real-ip" });
		for (const value of [
			"not-an-ip",
			"203.0.113.7, 203.0.113.8",
			"203.0.113.7:80",
			"",
		]) {
			assert.equal(await ipOf(o, { "x-real-ip": value }), PEER_IP, value);
		}
	});

	test("with neither a header nor a socket it is the unknown one", async () => {
		assert.equal(await ipOf(options(), {}, NO_PEER), UNKNOWN_IP);
		const o = options({ clientIpHeader: "x-real-ip" });
		assert.equal(await ipOf(o, { "x-real-ip": "nope" }, NO_PEER), UNKNOWN_IP);
	});
});

/** Origins that are neither the public one nor allowed. */
const FOREIGN_ORIGINS = [
	"https://evil.example",
	"http://example.com",
	"https://example.com:8443",
	"https://example.com/",
	"https://example.com/id",
	"https://other.example.com",
	"https://app.example.com.evil.example",
	"null",
	"",
];

test("isSiteOrigin takes the public origin and the allowed ones, and nothing else", () => {
	const o = options();
	assert.equal(isSiteOrigin(o, ORIGIN), true);
	assert.equal(isSiteOrigin(o, APP_ORIGIN), true);
	assert.equal(isSiteOrigin(o, null), false);
	for (const origin of FOREIGN_ORIGINS) {
		assert.equal(isSiteOrigin(o, origin), false, origin);
	}
	assert.equal(isSiteOrigin(options({ allowedOrigins: [] }), APP_ORIGIN), false);
});

describe("the origin checks", () => {
	function originApp(guard: DeminoHandler): Demino {
		const app = createApp();
		const ok = () => ({ ok: true });
		app.get("/x", guard, ok);
		app.post("/x", guard, ok);
		app.delete("/x", guard, ok);
		app.options("/x", guard, ok);
		return app;
	}

	function send(app: Demino, method: string, origin?: string): Promise<number> {
		const headers: Record<string, string> = origin === undefined ? {} : { origin };
		return statusOf(call(app, "/x", { method, headers }));
	}

	const guards = [
		{ name: "requireOwnOrigin", guard: requireOwnOrigin },
		{ name: "requireSiteOrigin", guard: requireSiteOrigin },
	];
	for (const { name, guard } of guards) {
		describe(name, () => {
			const app = originApp(guard(options()));

			test("a POST from the public origin passes", async () => {
				assert.equal(await send(app, "POST", ORIGIN), 200);
			});

			test("a POST from a foreign origin is a 403", async () => {
				for (const origin of FOREIGN_ORIGINS) {
					assert.equal(await send(app, "POST", origin), 403, origin);
				}
			});

			test("a POST without the header is a 403", async () => {
				assert.equal(await send(app, "POST"), 403);
			});

			test("another method that changes something is checked as well", async () => {
				assert.equal(await send(app, "DELETE", ORIGIN), 200);
				assert.equal(await send(app, "DELETE", "https://evil.example"), 403);
				assert.equal(await send(app, "DELETE"), 403);
			});

			test("a GET and a HEAD pass from anywhere", async () => {
				for (const method of ["GET", "HEAD"]) {
					assert.equal(await send(app, method), 200, method);
					assert.equal(await send(app, method, "https://evil.example"), 200);
				}
			});
		});
	}

	test("an allowed origin passes requireSiteOrigin, and not requireOwnOrigin", async () => {
		const o = options();
		assert.equal(
			await send(originApp(requireSiteOrigin(o)), "POST", APP_ORIGIN),
			200,
		);
		assert.equal(await send(originApp(requireOwnOrigin(o)), "POST", APP_ORIGIN), 403);
	});

	test("an OPTIONS passes requireSiteOrigin, and not requireOwnOrigin", async () => {
		const o = options();
		const foreign = "https://evil.example";
		assert.equal(await send(originApp(requireSiteOrigin(o)), "OPTIONS"), 200);
		assert.equal(
			await send(originApp(requireSiteOrigin(o)), "OPTIONS", foreign),
			200,
		);
		assert.equal(await send(originApp(requireOwnOrigin(o)), "OPTIONS", foreign), 403);
	});
});

describe("jsonBody", () => {
	function bodyApp(maxBytes?: number): Demino {
		const app = createApp();
		app.post("/x", jsonBody(maxBytes), (_req, _info, ctx) => ({
			body: ctx.locals.body,
		}));
		return app;
	}

	test("an object is read into ctx.locals.body", async () => {
		const res = await call(
			bodyApp(),
			"/x",
			post({ email: "jana@example.com", n: 1 }),
		);
		assert.equal(res.status, 200);
		assert.deepEqual(await res.json(), { body: { email: "jana@example.com", n: 1 } });
	});

	test("the content type may have parameters, and any letter case", async () => {
		const type = { "content-type": "Application/JSON; charset=utf-8" };
		assert.equal(await statusOf(call(bodyApp(), "/x", post({ a: 1 }, type))), 200);
	});

	test("another content type, or none, is a 415", async () => {
		const app = bodyApp();
		for (const type of [
			"text/plain",
			"application/x-www-form-urlencoded",
			"application/jsonx",
		]) {
			const init = post({ a: 1 }, { "content-type": type });
			assert.equal(await statusOf(call(app, "/x", init)), 415, type);
		}
		// `Request` gives a text body a content type of its own, but not a body of bytes.
		const init = without("content-type", post({ a: 1 }));
		const body = new TextEncoder().encode('{"a":1}');
		assert.equal(await statusOf(call(app, "/x", { ...init, body })), 415);
	});

	test("a body of the limit is taken, and one byte more is a 413", async () => {
		assert.equal(DEFAULT_JSON_BODY_MAX_BYTES, 16 * 1024);
		const bodyOf = (bytes: number) => JSON.stringify({ a: "x".repeat(bytes - 8) });
		for (const [app, max] of [
			[bodyApp(64), 64],
			[bodyApp(), 16 * 1024],
		] as const) {
			assert.equal(Buffer.byteLength(bodyOf(max)), max);
			assert.equal(await statusOf(call(app, "/x", post(bodyOf(max)))), 200);
			assert.equal(await statusOf(call(app, "/x", post(bodyOf(max + 1)))), 413);
		}
	});

	test("a body longer than it declares is a 413, and is not read to its end", async () => {
		let pulled = 0;
		let cancelled = false;
		const body = new ReadableStream<Uint8Array>({
			pull(controller) {
				pulled++;
				controller.enqueue(new Uint8Array(50).fill(0x20));
			},
			cancel() {
				cancelled = true;
			},
		});
		const init = { ...post("", { "content-length": "10" }), body, duplex: "half" };
		assert.equal(await statusOf(call(bodyApp(64), "/x", init as RequestInit)), 413);
		assert.ok(pulled <= 4, `${pulled} chunks were read`);
		assert.equal(cancelled, true);
	});

	test("a body that does not declare its length is a 411", async () => {
		const init = without("content-length", post({ a: 1 }));
		assert.equal(await statusOf(call(bodyApp(), "/x", init)), 411);
	});

	test("what is not JSON, or not an object, is a 400", async () => {
		const app = bodyApp();
		for (const text of [
			"{",
			"",
			"not json",
			"[]",
			"[1]",
			"null",
			"42",
			'"text"',
			"true",
		]) {
			assert.equal(await statusOf(call(app, "/x", post(text))), 400, text);
		}
		assert.equal(await statusOf(call(app, "/x", { ...post(""), body: null })), 400);
	});

	test("what is not UTF-8 is a 400", async () => {
		// {"a":"?"}, with a byte that no UTF-8 text holds.
		const body = Uint8Array.of(0x7b, 0x22, 0x61, 0x22, 0x3a, 0x22, 0xff, 0x22, 0x7d);
		const init = { ...post("", { "content-length": String(body.byteLength) }), body };
		assert.equal(await statusOf(call(bodyApp(), "/x", init)), 400);
	});
});

describe("createLimiters", () => {
	const two = { max: 2, perSeconds: HOUR };

	function limitedOptions(overrides: Partial<IdgateOptions> = {}): ResolvedOptions {
		return options({
			limits: {
				otpRequestPerIp: two,
				otpRequestPerEmail: { max: 3, perSeconds: HOUR },
				otpRequestCooldownSeconds: 0,
				otpVerifyPerIp: two,
			},
			...overrides,
		});
	}

	/** Each limit on a route of its own. */
	function limitApp(o: ResolvedOptions = limitedOptions()): Demino {
		const limits = createLimiters(o);
		const app = createApp();
		const ok = () => ({ ok: true });
		app.post("/request-ip", limits.otpRequestIp, ok);
		app.post("/cooldown", jsonBody(), limits.otpRequestCooldown, ok);
		app.post("/request-email", jsonBody(), limits.otpRequestEmail, ok);
		app.post("/verify-ip", limits.otpVerifyIp, ok);
		return app;
	}

	test("one request too many is a 429 with Retry-After", async () => {
		const app = limitApp();
		const send = () => call(app, "/request-ip", post({}));
		assert.deepEqual(await statuses(2, send), [200, 200]);
		const res = await send();
		// Two an hour: the next one is free in half of it.
		assert.equal(res.headers.get("retry-after"), "1800");
		assert.equal(await statusOf(res), 429);
	});

	test("asking for codes and trying them are counted apart", async () => {
		const app = limitApp();
		for (const path of ["/request-ip", "/verify-ip"]) {
			const send = () => call(app, path, post({}));
			assert.deepEqual(await statuses(3, send), [200, 200, 429], path);
		}
	});

	test("two client addresses are counted apart", async () => {
		const app = limitApp();
		for (const ip of ["203.0.113.1", "203.0.113.2"]) {
			const send = () => call(app, "/request-ip", post({}), fromIp(ip));
			assert.deepEqual(await statuses(3, send), [200, 200, 429], ip);
		}
	});

	test("behind a proxy the configured header tells clients apart", async () => {
		const app = limitApp(limitedOptions({ clientIpHeader: "x-real-ip" }));
		for (const ip of ["203.0.113.1", "203.0.113.2"]) {
			const send = () => call(app, "/request-ip", post({}, { "x-real-ip": ip }));
			assert.deepEqual(await statuses(3, send), [200, 200, 429], ip);
		}
	});

	test("a header that nobody configured does not get around a limit", async () => {
		const app = limitApp();
		let n = 0;
		const send = () => {
			const ip = `203.0.113.${++n}`;
			const forged = { "x-forwarded-for": ip, "x-client-ip": ip, "x-real-ip": ip };
			return call(app, "/request-ip", post({}, forged));
		};
		assert.deepEqual(await statuses(3, send), [200, 200, 429]);
	});

	test("requests without any client address are counted together", async () => {
		const app = limitApp();
		const send = () => call(app, "/request-ip", post({}), NO_PEER);
		assert.deepEqual(await statuses(3, send), [200, 200, 429]);
	});

	test("an e-mail address is counted however it is written", async () => {
		const app = limitApp();
		const ask = (email: string) =>
			statusOf(call(app, "/request-email", post({ email })));
		assert.equal(await ask("jana@example.com"), 200);
		assert.equal(await ask(" Jana@Example.COM "), 200);
		assert.equal(await ask("JANA@example.com"), 200);
		assert.equal(await ask("jana@example.com"), 429);
		assert.equal(await ask("peter@example.com"), 200);
	});

	test("an e-mail address is counted across client addresses", async () => {
		const app = limitApp();
		let n = 0;
		const send = () => {
			const info = fromIp(`203.0.113.${++n}`);
			return call(app, "/request-email", post({ email: "jana@example.com" }), info);
		};
		assert.deepEqual(await statuses(4, send), [200, 200, 200, 429]);
	});

	test("bodies without a valid e-mail address are counted together", async () => {
		const app = limitApp();
		const out: number[] = [];
		for (const body of [{}, { email: "nope" }, { email: 42 }, { email: "" }]) {
			out.push(await statusOf(call(app, "/request-email", post(body))));
		}
		assert.deepEqual(out, [200, 200, 200, 429]);
	});

	test("one e-mail address waits between two codes, and others do not", async () => {
		const limits = { otpRequestCooldownSeconds: 30 };
		const app = limitApp(limitedOptions({ limits }));
		const send = (email: string) => call(app, "/cooldown", post({ email }));
		assert.equal(await statusOf(send("jana@example.com")), 200);
		const second = await send("jana@example.com");
		assert.equal(second.headers.get("retry-after"), "30");
		assert.equal(await statusOf(second), 429);
		assert.equal(await statusOf(send("peter@example.com")), 200);
	});

	test("a wait of 0 seconds is none", async () => {
		const app = limitApp();
		const send = () => call(app, "/cooldown", post({ email: "jana@example.com" }));
		assert.deepEqual(await statuses(20, send), Array(20).fill(200));
	});

	test("the defaults are 20 codes, 5 for one e-mail address, and 30 tries", async () => {
		const app = limitApp(options());
		for (const [path, max] of [
			["/request-ip", 20],
			["/request-email", 5],
			["/verify-ip", 30],
			["/cooldown", 1],
		] as const) {
			const send = () => call(app, path, post({ email: "jana@example.com" }));
			const expected = [...Array(max).fill(200), 429];
			assert.deepEqual(await statuses(max + 1, send), expected, path);
		}
	});
});
