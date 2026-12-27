// The example site, over real HTTP: idgate and two apps on one origin. Every case runs against
// both apps, the one that asks idgate over HTTP and the one that asks it in the same process,
// because no app may be able to tell the difference. The browser suite is about the page.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { inspect } from "node:util";
import { createExampleApp } from "../example/app.ts";
import type { ExampleSiteOptions } from "../example/site.ts";
import { startExampleSite } from "../example/site.ts";
import { EXAMPLE_TOKEN } from "../example/token.ts";
import type { BootPayload } from "../src/app.ts";
import type { IdentityAnswer } from "../src/kit.ts";
import { createIdentityKit } from "../src/kit.ts";
import { newToken } from "../src/tokens.ts";
import type { CookieJar, TestClock } from "./helpers.ts";
import {
	CLIENT_DIR,
	codeFrom,
	createClock,
	createCookieJar,
	createTestLogger,
	createTestTransport,
	setCookies,
	sourceOf,
	TEST_LIMITS,
	waitFor,
} from "./helpers.ts";

const CONFIG_DIR = join(import.meta.dirname, "../example/config");
const DAY_MS = 24 * 3600 * 1000;

/** Two of the example's people: one in `staff`, and one who is not. */
const JANA = {
	id: "m-7k3q9x2a",
	kind: "person",
	email: "jana@example.com",
	name: "Jana Nová",
	groups: ["board"],
};
const PETER = {
	id: "m-4t8w2n6c",
	kind: "person",
	email: "peter@example.com",
	name: "Peter Horák",
	groups: ["staff"],
};
const BOT = {
	id: "a-example-bot",
	kind: "agent",
	email: null,
	name: "Example bot",
	groups: ["bots"],
};

const asBot = { authorization: `Bearer ${EXAMPLE_TOKEN}` };

interface TestSite {
	origin: string;
	clock: TestClock;
	/** Asks without following a redirect. The jar is the browser that asks. */
	visit(path: string, init?: RequestInit & { jar?: CookieJar }): Promise<Response>;
	/** Signs a person in on idgate itself, with the code of the mail. */
	signIn(email: string): Promise<CookieJar>;
}

/** Runs `body` over a site of its own, on a port that the operating system chooses. */
async function withSite(
	body: (site: TestSite) => Promise<void>,
	settings: Partial<ExampleSiteOptions> = {},
): Promise<void> {
	const logDir = await mkdtemp(join(tmpdir(), "idgate-site-"));
	const clock = createClock();
	const transport = createTestTransport();
	try {
		const { origin, close } = await startExampleSite({
			host: "127.0.0.1",
			port: 0,
			configDir: CONFIG_DIR,
			logDir,
			mail: { transport, from: "idgate@example.com" },
			limits: TEST_LIMITS,
			clientDir: CLIENT_DIR,
			now: clock.now,
			logger: createTestLogger(),
			...settings,
		});

		const visit: TestSite["visit"] = async (path, { jar, ...init } = {}) => {
			const headers = new Headers(init.headers);
			if (jar && jar.header() !== "") headers.set("cookie", jar.header());
			const res = await fetch(origin + path, {
				redirect: "manual",
				...init,
				headers,
			});
			jar?.store(res);
			return res;
		};

		async function post(path: string, body: object, jar: CookieJar): Promise<void> {
			const headers = { origin, "content-type": "application/json" };
			const init = { method: "POST", headers, body: JSON.stringify(body), jar };
			const res = await visit(path, init);
			assert.equal(res.status, 200, path);
			await res.body?.cancel();
		}

		async function signIn(email: string): Promise<CookieJar> {
			const jar = createCookieJar();
			const before = transport.sent.length;
			await post("/id/api/otp/request", { email }, jar);
			await waitFor(() => transport.sent.length > before, "the mail with the code");
			const code = codeFrom(transport.sent.at(-1));
			await post("/id/api/otp/verify", { email, code }, jar);
			return jar;
		}

		try {
			await body({ origin, clock, visit, signIn });
		} finally {
			await close();
		}
	} finally {
		await rm(logDir, { recursive: true, force: true });
	}
}

async function assertAnswer(res: Response, status: number, body: object): Promise<void> {
	assert.equal(res.status, status);
	assert.deepEqual(await res.json(), body);
}

for (const [mountPath, way] of [
	["/app", "over HTTP"],
	["/inside", "in the same process"],
] as const) {
	const otherPath = mountPath === "/app" ? "/inside" : "/app";

	describe(`the app at ${mountPath}, which asks ${way}`, () => {
		test("nobody is sent to sign in, and is to come back to the app", () =>
			withSite(async ({ origin, visit }) => {
				const res = await visit(`${mountPath}/`);
				assert.equal(res.status, 302);
				const to = new URL(res.headers.get("location") ?? "");
				assert.equal(to.origin + to.pathname, `${origin}/id/`);
				const home = `${origin}${mountPath}/`;
				assert.deepEqual([...to.searchParams], [["return", home]]);

				// idgate agrees that this is an address to go back to.
				const boot = await visit(`/id/api/boot${to.search}`);
				assert.equal(((await boot.json()) as BootPayload).redirect, home);

				await assertAnswer(await visit(`${mountPath}/api/me`), 401, {
					error: "unauthorized",
					loginUrl: `${origin}/id/`,
				});
			}));

		test("a token that is nobody's is a 401 on the page too", () =>
			withSite(async ({ origin, visit }) => {
				const headers = { authorization: `Bearer ${newToken()}` };
				for (const path of ["/", "/api/me"]) {
					await assertAnswer(await visit(mountPath + path, { headers }), 401, {
						error: "unauthorized",
						loginUrl: `${origin}/id/`,
					});
				}
			}));

		test("a person who signed in is the same one in both apps", () =>
			withSite(async ({ origin, visit, signIn }) => {
				const jar = await signIn(JANA.email);
				for (const path of [mountPath, otherPath]) {
					const res = await visit(`${path}/api/me`, { jar });
					assert.equal(res.headers.get("cache-control"), "no-store");
					await assertAnswer(res, 200, { identity: JANA });
				}

				const res = await visit(`${mountPath}/`, { jar });
				assert.equal(res.status, 200);
				assert.match(res.headers.get("content-type") ?? "", /^text\/html/);
				assert.equal(res.headers.get("cache-control"), "no-store");
				const page = await res.text();
				assert.ok(page.includes("<h1>Hello Jana Nová</h1>"));
				assert.ok(page.includes("<li>board</li>"));
				assert.ok(page.includes(`data-logout-url="${origin}/id/api/logout"`));

				// The page runs no script of its own, only the file, which is there.
				const policy = res.headers.get("content-security-policy") ?? "";
				assert.match(policy, /default-src 'self'/);
				assert.doesNotMatch(policy, /unsafe/);
				const scripts = [...page.matchAll(/<script\b[^>]*\bsrc="([^"]*)"/g)];
				assert.equal(scripts.length, page.split("<script").length - 1);
				assert.equal(scripts.length, 1);
				const script = await visit(scripts[0]?.[1] ?? "", { jar });
				assert.equal(script.status, 200);
				assert.match(script.headers.get("content-type") ?? "", /javascript/);
			}));

		test("signing out on idgate signs out of the app", () =>
			withSite(async ({ origin, visit, signIn }) => {
				const jar = await signIn(JANA.email);
				const init = { method: "POST", headers: { origin }, jar };
				assert.equal((await visit("/id/api/logout", init)).status, 200);
				assert.equal((await visit(`${mountPath}/api/me`, { jar })).status, 401);
				assert.equal((await visit(`${mountPath}/`, { jar })).status, 302);
			}));

		test("an agent is known by its token", () =>
			withSite(async ({ visit }) => {
				const res = await visit(`${mountPath}/api/me`, { headers: asBot });
				await assertAnswer(res, 200, { identity: BOT });
			}));

		test("only a person of the staff reaches what is for the staff", () =>
			withSite(async ({ visit, signIn }) => {
				const path = `${mountPath}/api/staff`;
				const forbidden = { error: "forbidden" };
				await assertAnswer(await visit(path, { headers: asBot }), 403, forbidden);
				const jana = await signIn(JANA.email);
				await assertAnswer(await visit(path, { jar: jana }), 403, forbidden);
				const peter = await signIn(PETER.email);
				await assertAnswer(await visit(path, { jar: peter }), 200, { ok: true });
			}));

		test("a session older than a day is renewed through the app", () =>
			withSite(async ({ clock, visit, signIn }) => {
				const jar = await signIn(PETER.email);
				const first = jar.header();
				const early = await visit(`${mountPath}/api/me`, { jar });
				assert.deepEqual(early.headers.getSetCookie(), []);
				await early.body?.cancel();

				clock.advance(DAY_MS + 1000);
				const res = await visit(`${mountPath}/api/me`, { jar });
				assert.equal(setCookies(res).size, 1);
				await assertAnswer(res, 200, { identity: PETER });

				// The browser holds another session now, and it is as good as the first.
				assert.notEqual(jar.header(), first);
				const again = await visit(`${mountPath}/api/me`, { jar });
				assert.deepEqual(again.headers.getSetCookie(), []);
				await assertAnswer(again, 200, { identity: PETER });
			}));
	});
}

describe("when idgate cannot answer, the app says so and sends nobody to sign in", () => {
	const unavailable = { error: "identity_unavailable" };

	test("because it cannot be reached", async () => {
		const kit = createIdentityKit({
			url: "http://127.0.0.1:1/id",
			fetch: () => Promise.reject(new TypeError("fetch failed")),
		});
		const app = createExampleApp({ mountPath: "/app", kit });
		app.logger(null);
		for (const path of ["/app/", "/app/api/me", "/app/api/staff"]) {
			const res = await app(new Request(`http://127.0.0.1${path}`));
			await assertAnswer(res, 503, unavailable);
		}
	});

	test("because its identity source does not", () => {
		const down = () => Promise.reject(new Error("the directory is down"));
		const identities = sourceOf([], { byId: down, byTokenHash: down });
		return withSite(
			async ({ visit }) => {
				for (const mountPath of ["/inside", "/app"]) {
					for (const path of ["/", "/api/me", "/api/staff"]) {
						const res = await visit(mountPath + path, { headers: asBot });
						await assertAnswer(res, 503, unavailable);
					}
				}
			},
			{ identities },
		);
	});
});

test("the page shows a name as text, whatever is in it", async () => {
	const answer: IdentityAnswer = {
		identity: { ...JANA, kind: "person", name: "<b>Jana</b>", groups: [] },
		loginUrl: "https://example.com/id/",
		logoutUrl: "https://example.com/id/api/logout",
		setCookies: [],
	};
	const app = createExampleApp({ mountPath: "/app", kit: { ask: async () => answer } });
	app.logger(null);
	const page = await (await app(new Request("https://example.com/app/"))).text();
	assert.ok(page.includes("<h1>Hello &lt;b&gt;Jana&lt;/b&gt;</h1>"));
	assert.ok(page.includes("You are in no group."));
});

test("the app prints no cookie and no token of a request, as it is written", async (t) => {
	// What reaches the console while the app answers, whichever way, in full depth: a request
	// that is printed as an object has its headers three levels down.
	const printed: string[] = [];
	for (const method of ["debug", "log", "info", "warn", "error"] as const) {
		t.mock.method(console, method, (...args: unknown[]) => {
			printed.push(inspect(args, { depth: null }));
		});
	}
	const session = "a-session-that-is-somebody";
	const headers = {
		cookie: `idgate_example=${session}`,
		authorization: `Bearer ${EXAMPLE_TOKEN}`,
	};
	const answer: IdentityAnswer = {
		identity: null,
		loginUrl: "https://example.com/id/",
		logoutUrl: "https://example.com/id/api/logout",
		setCookies: [],
	};
	const kits = [
		{ ask: async () => answer },
		{ ask: () => Promise.reject(new Error("idgate is down")) },
	];
	for (const kit of kits) {
		// No logger is set here: the one the app comes with is what a copy of it has.
		const app = createExampleApp({ mountPath: "/app", kit });
		for (const path of ["/app/", "/app/api/me", "/app/api/staff", "/app/nothing"]) {
			const res = await app(new Request(`https://example.com${path}`, { headers }));
			await res.body?.cancel();
		}
	}
	const all = printed.join("\n");
	assert.equal(all.includes(session), false, "the cookie was printed");
	assert.equal(all.includes(EXAMPLE_TOKEN), false, "the token was printed");
	assert.match(all, /idgate is down/, "an error is still printed");
});
