import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { DeminoServeHandler } from "@marianmeres/demino";
import type { ServeHandle } from "@marianmeres/demino/node";
import { serve } from "@marianmeres/demino/node";
import type { BootPayload } from "../src/app.ts";
import type { Credentials, IdentityAnswer, IdentityKitOptions } from "../src/kit.ts";
import {
	createIdentityKit,
	IdentityUnavailableError,
	loginAddress,
	passCookies,
	signOut,
} from "../src/kit.ts";
import { newToken } from "../src/tokens.ts";
import type { TestIdgate } from "./helpers.ts";
import {
	agentsFile,
	BOT,
	JANA,
	PETER,
	parseSetCookie,
	signInAs,
	TEST_IP,
	withTestIdgate,
} from "./helpers.ts";

/** How an app's server reaches the instance: not the public address, but the same path. */
const IDENTITY_URL = "http://127.0.0.1:21499/id";
const DAY_MS = 24 * 3600 * 1000;
const ADDRESSES = {
	loginUrl: "https://example.com/id/",
	logoutUrl: "https://example.com/id/api/logout",
};
const NOBODY: IdentityAnswer = { identity: null, ...ADDRESSES, setCookies: [] };

const bearer = (token: string) => `Bearer ${token}`;

/** A `fetch` that calls the instance in this process, and keeps every request it was given. */
function fetchOver(t: TestIdgate) {
	const requests: Request[] = [];
	const fetchFn: typeof fetch = async (input, init) => {
		const request = new Request(input, init);
		requests.push(request);
		return t.idgate.app(request, { remoteAddr: { hostname: TEST_IP, port: 40000 } });
	};
	return { fetch: fetchFn, requests };
}

/** A kit whose every request gets what `respond` makes. */
function kitOver(respond: () => unknown, options: Partial<IdentityKitOptions> = {}) {
	const fetchFn = async () => respond() as Response;
	return createIdentityKit({ url: IDENTITY_URL, fetch: fetchFn, ...options });
}

/** Expects the one error that a kit rejects with, and gives its cause as text. */
async function unavailable(asked: Promise<unknown>): Promise<string> {
	let cause: unknown;
	await assert.rejects(asked, (err) => {
		assert.ok(err instanceof IdentityUnavailableError);
		assert.equal(err.name, "IdentityUnavailableError");
		cause = err.cause;
		return true;
	});
	assert.ok(cause instanceof Error, "it does not say why");
	return `${cause}`;
}

describe("asking over HTTP", () => {
	test("a cookie is its person, and a token its agent", () => {
		const token = newToken();
		return withTestIdgate({ agents: agentsFile(token) }, async (t) => {
			const kit = createIdentityKit({ url: IDENTITY_URL, ...fetchOver(t) });
			const cookie = (await signInAs(t, JANA.email)).header();
			assert.deepEqual(await kit.ask({ cookie }), { ...NOBODY, identity: JANA });
			const authorization = bearer(token);
			assert.deepEqual(await kit.ask({ authorization }), {
				...NOBODY,
				identity: BOT,
			});
			assert.deepEqual(await kit.ask({}), NOBODY);
		});
	});

	test("a renewed session is among the cookies to pass on", () =>
		withTestIdgate({}, async (t) => {
			const kit = createIdentityKit({ url: IDENTITY_URL, ...fetchOver(t) });
			const cookie = (await signInAs(t, JANA.email)).header();
			t.clock.advance(2 * DAY_MS);
			const { identity, setCookies } = await kit.ask({ cookie });
			assert.deepEqual(identity, JANA);
			assert.equal(setCookies.length, 1);
			const fresh = parseSetCookie(setCookies[0] ?? "");
			assert.equal(fresh.name, t.idgate.options.cookieName);
			assert.ok(!cookie.includes(fresh.value));
		}));

	test("each cookie of an answer is one of its own", async () => {
		const cookies = ["a=1; Expires=Wed, 30 Dec 2026 10:00:00 GMT; Path=/", "b=2"];
		const kit = kitOver(() => {
			const res = Response.json({ contract: 1, ...NOBODY });
			for (const cookie of cookies) res.headers.append("set-cookie", cookie);
			return res;
		});
		assert.deepEqual((await kit.ask(null)).setCookies, cookies);
	});

	test("the two credentials go out, and nothing else of the request", () =>
		withTestIdgate({}, async (t) => {
			const { fetch, requests } = fetchOver(t);
			const kit = createIdentityKit({ url: IDENTITY_URL, fetch });
			const credentials = { cookie: "a=1; b=2", authorization: "Basic x" };
			const accept = "application/json";
			const from = new Request("https://example.com/docs/secret?q=1", {
				method: "POST",
				body: "a letter",
				headers: {
					...credentials,
					accept: "text/html",
					origin: "https://example.com",
					referer: "https://example.com/docs/",
					"user-agent": "a browser",
					"x-forwarded-for": TEST_IP,
				},
			});
			await kit.ask(from);
			const [request] = requests;
			assert.ok(request);
			assert.equal(request.method, "GET");
			assert.equal(request.url, `${IDENTITY_URL}/api/whoami`);
			assert.equal(request.body, null);
			const sent = Object.fromEntries(request.headers);
			assert.deepEqual(sent, { ...credentials, accept });
			// The app can still read its request.
			assert.equal(await from.text(), "a letter");

			// A credential that is not there is not sent as an empty one.
			await kit.ask({ cookie: credentials.cookie, authorization: null });
			await kit.ask({ cookie: "", authorization: credentials.authorization });
			await kit.ask(null);
			assert.deepEqual(
				requests.slice(1).map(({ headers }) => Object.fromEntries(headers)),
				[
					{ accept, cookie: credentials.cookie },
					{ accept, authorization: credentials.authorization },
					{ accept },
				],
			);
		}));

	test("the address may end with a slash, and may have no path", async () => {
		for (const [url, expected] of [
			["http://127.0.0.1:21499/id/", "http://127.0.0.1:21499/id/api/whoami"],
			["http://127.0.0.1:21499", "http://127.0.0.1:21499/api/whoami"],
			["http://127.0.0.1:21499/", "http://127.0.0.1:21499/api/whoami"],
		] as const) {
			const urls: unknown[] = [];
			const fetchFn: typeof fetch = async (input) => {
				urls.push(input);
				return Response.json({ contract: 1, ...NOBODY });
			};
			await createIdentityKit({ url, fetch: fetchFn }).ask(null);
			assert.deepEqual(urls, [expected]);
		}
	});

	test("only what the contract has is given", async () => {
		const kit = kitOver(() =>
			Response.json({
				contract: 1,
				...ADDRESSES,
				identity: { ...JANA, phone: "1" },
				more: true,
			}),
		);
		assert.deepEqual(await kit.ask(null), { ...NOBODY, identity: JANA });
	});

	test("the address of the log is given when there is one, and is not needed", async () => {
		const logUrl = "https://example.com/id/log";
		for (const [sent, given] of [
			[{ logUrl }, { logUrl }],
			[{}, {}],
			[{ logUrl: null }, {}],
			[{ logUrl: 7 }, {}],
		]) {
			const body = { contract: 1, ...ADDRESSES, identity: JANA, ...sent };
			const kit = kitOver(() => Response.json(body));
			assert.deepEqual(await kit.ask(null), {
				...NOBODY,
				identity: JANA,
				...given,
			});
		}
	});
});

describe("over HTTP and in the same process", () => {
	test("whoever may read the log gets its address, and nobody else does", () =>
		withTestIdgate({ options: { logGroups: ["board"] } }, async (t) => {
			const kit = createIdentityKit({ url: IDENTITY_URL, ...fetchOver(t) });
			for (const [person, logUrl] of [
				[JANA, "https://example.com/id/log"],
				[PETER, undefined],
			] as const) {
				const cookie = (await signInAs(t, person.email)).header();
				const answer = await kit.ask({ cookie });
				assert.deepEqual(answer.identity, person);
				assert.equal(answer.logUrl, logUrl);
				assert.deepEqual(await t.idgate.kit.ask({ cookie }), answer);
			}
			assert.deepEqual(await kit.ask({}), NOBODY);
		}));

	test("the same credentials get the same answer", () => {
		const token = newToken();
		return withTestIdgate({ agents: agentsFile(token) }, async (t) => {
			const kit = createIdentityKit({ url: IDENTITY_URL, ...fetchOver(t) });
			const cookie = (await signInAs(t, JANA.email)).header();
			// So that the cookie's answer has something to pass on.
			t.clock.advance(2 * DAY_MS);
			const authorization = bearer(token);
			const cases: [Credentials, IdentityAnswer["identity"]][] = [
				[{ cookie }, JANA],
				[{ authorization }, BOT],
				[{ cookie, authorization }, BOT],
				[{ cookie, authorization: bearer(newToken()) }, null],
				[{ cookie, authorization: "Basic x" }, JANA],
				[{ cookie: "theme=dark" }, null],
				[{ cookie: "", authorization: "" }, null],
				[{}, null],
			];
			for (const [credentials, identity] of cases) {
				const expected = await t.idgate.kit.ask(credentials);
				assert.deepEqual(expected.identity, identity);

				const headers = new Headers({ "x-other": "1" });
				for (const [name, value] of Object.entries(credentials)) {
					headers.set(name, value);
				}
				const request = new Request("https://example.com/docs/", { headers });
				for (const from of [request, headers, credentials]) {
					assert.deepEqual(await kit.ask(from), expected);
				}
			}
			for (const nothing of [null, undefined]) {
				assert.deepEqual(await kit.ask(nothing), NOBODY);
				assert.deepEqual(await t.idgate.kit.ask(nothing), NOBODY);
			}
		});
	});

	test("a source that cannot answer is the same error", () => {
		const down = async () => {
			throw new Error("the directory service is down");
		};
		const identities = { byEmail: down, byId: down, byTokenHash: down };
		return withTestIdgate({ options: { identities } }, async (t) => {
			const kit = createIdentityKit({ url: IDENTITY_URL, ...fetchOver(t) });
			const from = { authorization: bearer(newToken()) };
			assert.match(await unavailable(kit.ask(from)), /503/);
			assert.match(await unavailable(t.idgate.kit.ask(from)), /directory service/);
		});
	});
});

describe("what is not an answer is never nobody", () => {
	test("a fetch that rejects", async () => {
		const refused = new TypeError("fetch failed");
		const kit = kitOver(() => Promise.reject(refused));
		assert.equal(await unavailable(kit.ask(null)), String(refused));
	});

	test("one that never answers, and does not listen to the signal", async () => {
		const kit = kitOver(() => new Promise(() => {}), { timeoutMs: 20 });
		assert.match(await unavailable(kit.ask(null)), /within 20 ms/);
	});

	test("one that starts to answer and does not end", async () => {
		const start = (controller: ReadableStreamDefaultController) =>
			controller.enqueue(new TextEncoder().encode('{"contract":1,'));
		const kit = kitOver(() => new Response(new ReadableStream({ start })), {
			timeoutMs: 20,
		});
		assert.match(await unavailable(kit.ask(null)), /within 20 ms/);
	});

	test("another status, whatever its body says", async () => {
		for (const status of [201, 302, 401, 404, 429, 500, 502, 503]) {
			const kit = kitOver(() =>
				Response.json({ contract: 1, ...NOBODY }, { status }),
			);
			assert.match(await unavailable(kit.ask(null)), new RegExp(`${status}`));
		}
	});

	test("a body that is not JSON", async () => {
		for (const body of ["<!doctype html><title>Hello</title>", "", "{"]) {
			const headers = { "content-type": "text/html" };
			const kit = kitOver(() => new Response(body, { headers }));
			assert.match(await unavailable(kit.ask(null)), /SyntaxError/);
		}
	});

	test("JSON of another shape", async () => {
		const good = { contract: 1, identity: JANA, ...ADDRESSES };
		await kitOver(() => Response.json(good)).ask(null);

		const { identity: _identity, ...withoutIdentity } = good;
		const { id: _id, ...withoutId } = JANA;
		const bodies: Record<string, unknown> = {
			"another contract": { ...good, contract: 2 },
			"a contract in text": { ...good, contract: "1" },
			"no contract": { ...good, contract: undefined },
			"no object": null,
			"a list": [good],
			"no identity at all": withoutIdentity,
			"an identity that is false": { ...good, identity: false },
			"an identity that is a list": { ...good, identity: [] },
			"no id": { ...good, identity: withoutId },
			"no loginUrl": { ...good, loginUrl: undefined },
			"a logoutUrl that is null": { ...good, logoutUrl: null },
		};
		for (const [key, value] of [
			["id", 7],
			["kind", "robot"],
			["kind", undefined],
			["email", undefined],
			["email", 7],
			["name", null],
			["groups", undefined],
			["groups", "board"],
			["groups", ["board", 7]],
		] as const) {
			const identity = { ...JANA, [key]: value };
			bodies[`${key}: ${JSON.stringify(value)}`] = { ...good, identity };
		}
		for (const [what, body] of Object.entries(bodies)) {
			const asked = kitOver(() => Response.json(body)).ask(null);
			await assert.rejects(asked, IdentityUnavailableError, what);
		}
	});

	test("an address that cannot be asked shows when it is asked", async () => {
		for (const url of ["", "/id", undefined as unknown as string]) {
			await unavailable(createIdentityKit({ url }).ask(null));
		}
	});

	test("a credential that cannot be sent is not quoted in the error", async () => {
		const kit = kitOver(() => assert.fail("it was sent"));
		const token = newToken();
		for (const from of [
			{ authorization: `Bearer ${token}\n${token}` },
			{ cookie: `session=${token}\u0000` },
		]) {
			const err: Error = await kit.ask(from).then(
				() => assert.fail("it was answered"),
				(err) => err,
			);
			assert.ok(err instanceof IdentityUnavailableError);
			assert.match(`${err.cause}`, /no header can/);
			const { stack } = err.cause as Error;
			assert.ok(!`${err.stack} ${stack}`.includes(token));
		}
	});
});

describe("over a connection, with the global fetch", () => {
	/** Listens on a port of the system's choice while `body` runs. */
	async function listening(
		handler: DeminoServeHandler,
		body: (server: ServeHandle) => Promise<void>,
	): Promise<void> {
		const server = await serve(handler, {
			port: 0,
			hostname: "127.0.0.1",
			onListen: () => {},
			webSockets: false,
		});
		try {
			await body(server);
		} finally {
			await server.shutdown();
		}
	}

	test("the answer is the one of the same process", () => {
		const token = newToken();
		return withTestIdgate({ agents: agentsFile(token) }, async (t) => {
			const cookie = (await signInAs(t, JANA.email)).header();
			t.clock.advance(2 * DAY_MS);
			let url = "";
			await listening(t.idgate.app, async (server) => {
				url = `${server.url}id`;
				const kit = createIdentityKit({ url });
				for (const from of [{ cookie }, { authorization: bearer(token) }, null]) {
					const expected = await t.idgate.kit.ask(from);
					assert.deepEqual(await kit.ask(from), expected);
				}
			});
			// Nobody listens there any more.
			await unavailable(createIdentityKit({ url }).ask({ cookie }));
		});
	});

	test("a redirect is not followed, since the credentials would be lost on the way", () =>
		withTestIdgate({}, async (t) => {
			const cookie = (await signInAs(t, JANA.email)).header();
			await listening(t.idgate.app, (target) =>
				listening(
					(req) => {
						const { pathname } = new URL(req.url);
						return Response.redirect(new URL(pathname, target.url), 302);
					},
					async ({ url }) => {
						const kit = createIdentityKit({ url: `${url}id` });
						assert.match(await unavailable(kit.ask({ cookie })), /302/);
					},
				),
			);
		}));

	test("a server that is silent is given up", () =>
		listening(
			() => new Promise(() => {}),
			async ({ url }) => {
				const kit = createIdentityKit({ url, timeoutMs: 50 });
				assert.match(await unavailable(kit.ask(null)), /within 50 ms/);
			},
		));
});

test("passCookies appends one header for each cookie, beside those that are there", () => {
	const headers = new Headers({ "set-cookie": "own=1" });
	passCookies({ setCookies: ["a=1; Path=/", "b=2; Path=/"] }, headers);
	assert.deepEqual(headers.getSetCookie(), ["own=1", "a=1; Path=/", "b=2; Path=/"]);
	passCookies({ setCookies: [] }, headers);
	assert.equal(headers.getSetCookie().length, 3);
});

describe("loginAddress", () => {
	test("takes the address to come back to whole, with its query and its hash", () => {
		const returnTo = "https://example.com/docs/?q=a b&x=1#/notes/7?tab=ž";
		const url = new URL(loginAddress(ADDRESSES.loginUrl, returnTo));
		assert.equal(url.origin + url.pathname, ADDRESSES.loginUrl);
		assert.equal(url.hash, "");
		assert.deepEqual([...url.searchParams], [["return", returnTo]]);
	});

	test("adds to a query, and replaces an older return", () => {
		const address = loginAddress(
			"https://example.com/id/?lang=sk&return=x",
			"/docs/",
		);
		assert.deepEqual(
			[...new URL(address).searchParams],
			[
				["lang", "sk"],
				["return", "/docs/"],
			],
		);
	});

	test("gives what idgate comes back to", () =>
		withTestIdgate({}, async (t) => {
			const returnTo = "https://example.com/docs/#/notes/7";
			const { loginUrl } = await t.idgate.kit.ask(null);
			const { search } = new URL(loginAddress(loginUrl, returnTo));
			const res = await t.fetch(`/api/boot${search}`);
			const { redirect } = (await res.json()) as BootPayload;
			assert.equal(redirect, returnTo);
		}));
});

describe("signOut", () => {
	test("makes one POST with the browser's credentials, and says whether it worked", async () => {
		for (const [respond, expected] of [
			[async () => Response.json({ ok: true }), true],
			[async () => Response.json({ error: "Forbidden" }, { status: 403 }), false],
			[async () => Promise.reject(new TypeError("Failed to fetch")), false],
		] as const) {
			const calls: Parameters<typeof fetch>[] = [];
			const result = await signOut(ADDRESSES.logoutUrl, (...args) => {
				calls.push(args);
				return respond();
			});
			assert.equal(result, expected);
			assert.deepEqual(calls, [
				[ADDRESSES.logoutUrl, { method: "POST", credentials: "include" }],
			]);
		}
	});

	test("signs a person out from a page of the site, and from no other", () => {
		const app = "https://app.example.com";
		return withTestIdgate({ options: { allowedOrigins: [app] } }, async (t) => {
			const jar = await signInAs(t, JANA.email);
			const { logoutUrl } = await t.idgate.kit.ask({ cookie: jar.header() });
			/** What a browser adds to the request of a page of `origin`. */
			const browserAt =
				(origin: string): typeof fetch =>
				async (input, init) => {
					const request = new Request(input, init);
					request.headers.set("origin", origin);
					request.headers.set("cookie", jar.header());
					const res = await t.idgate.app(request);
					jar.store(res);
					return res;
				};
			assert.equal(
				await signOut(logoutUrl, browserAt("https://evil.example")),
				false,
			);
			assert.notEqual(jar.header(), "");
			assert.equal(await signOut(logoutUrl, browserAt(app)), true);
			assert.equal(jar.header(), "");
		});
	});
});
