import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Demino, DeminoHandler, DeminoServeHandler } from "@marianmeres/demino";
import { demino, deminoCompose } from "@marianmeres/demino";
import type { BootPayload } from "../src/app.ts";
import {
	identify,
	identityAnswerOf,
	identityOf,
	requireIdentity,
} from "../src/demino.ts";
import type { Identity, IdentityAnswer, IdentityKit } from "../src/kit.ts";
import { createIdentityKit, IdentityUnavailableError } from "../src/kit.ts";
import { newToken } from "../src/tokens.ts";
import type { CookieJar, TestIdgate, TestLogger } from "./helpers.ts";
import {
	agentsFile,
	BOT,
	codeFrom,
	createCookieJar,
	createTestLogger,
	JANA,
	PETER,
	setCookies,
	signInAs,
	TEST_IP,
	waitFor,
	withTestIdgate,
} from "./helpers.ts";

const DAY_MS = 24 * 3600 * 1000;
const ORIGIN = "https://example.com";
const INFO = { remoteAddr: { hostname: TEST_IP, port: 40000 } };
const ADDRESSES = {
	loginUrl: `${ORIGIN}/id/`,
	logoutUrl: `${ORIGIN}/id/api/logout`,
};
/** In the group the app asks for, where {@link JANA} is not. */
const STAFF: Identity & { email: string } = { ...PETER, groups: ["office", "staff"] };
const PEOPLE = `id;email;name;groups
m-jana;jana@example.com;Jana Nová;board
m-peter;peter@example.com;Peter;office staff
`;

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

/** The two ways an app gets a kit. Nothing else about the app differs. */
const KITS: [name: string, kitOf: (t: TestIdgate) => IdentityKit][] = [
	["in the same process", (t) => t.idgate.kit],
	[
		"over HTTP",
		(t) =>
			createIdentityKit({
				url: "http://127.0.0.1:21499/id",
				fetch: async (input, init) =>
					t.idgate.app(new Request(input, init), INFO),
			}),
	],
];

/** A kit that gives the same answer every time, and counts how often it is asked. */
function kitWith(answer: Partial<IdentityAnswer>): IdentityKit & { asked: number } {
	const kit = {
		asked: 0,
		async ask() {
			kit.asked++;
			return { identity: null, ...ADDRESSES, setCookies: [], ...answer };
		},
	};
	return kit;
}

interface TestApp {
	app: Demino;
	logger: TestLogger;
	/** The routes that were reached, in order. */
	reached: string[];
	get(path: string, headers?: Record<string, string>): Promise<Response>;
}

/** An app at `/docs`, with an error handler of its own that gives errors another shape. */
function createApp(...middlewares: DeminoHandler[]): TestApp {
	const logger = createTestLogger();
	const reached: string[] = [];
	const app = demino("/docs", middlewares, {
		logger,
		errorHandler: (_req, _info, ctx) => ({ failure: ctx.error?.message }),
	});
	const me: DeminoHandler = (_req, _info, ctx) => {
		reached.push(ctx.route);
		return { identity: identityOf(ctx) };
	};
	app.get("/open", me);
	app.get("/api/me", requireIdentity(), me);
	app.get("/people", requireIdentity({ kind: "person" }), me);
	app.get("/agents", requireIdentity({ kind: "agent" }), me);
	app.get("/staff", requireIdentity({ groups: ["staff"] }), me);
	app.get("/staff-or-ops", requireIdentity({ groups: ["staff", "ops"] }), me);
	app.get("/staff-agents", requireIdentity({ kind: "agent", groups: ["staff"] }), me);
	app.get("/closed", requireIdentity({ groups: [] }), me);
	return {
		app,
		logger,
		reached,
		get: (path, headers) =>
			app(new Request(`${ORIGIN}/docs${path}`, { headers }), INFO),
	};
}

/** Expects one of the middleware's own answers, whole. */
async function assertRefused(
	res: Response,
	status: number,
	body: Record<string, string>,
): Promise<void> {
	assert.equal(res.status, status);
	assert.equal(res.headers.get("content-type"), "application/json");
	assert.equal(res.headers.get("cache-control"), "no-store");
	assert.deepEqual(await res.json(), body);
}

const UNAUTHORIZED = { error: "unauthorized", loginUrl: ADDRESSES.loginUrl };
const FORBIDDEN = { error: "forbidden" };
const UNAVAILABLE = { error: "identity_unavailable" };

async function assertReached(res: Response, identity: Identity | null): Promise<void> {
	assert.equal(res.status, 200);
	assert.deepEqual(await res.json(), { identity });
}

for (const [name, kitOf] of KITS) {
	describe(`an app that asks ${name}`, () => {
		/** Runs `body` over an app and an instance that knows two people and an agent. */
		async function withApp(
			body: (app: TestApp, t: TestIdgate, token: string) => Promise<void>,
		): Promise<void> {
			const token = newToken();
			const input = { people: PEOPLE, agents: agentsFile(token) };
			await withTestIdgate(input, (t) =>
				body(createApp(identify(kitOf(t))), t, token),
			);
		}

		test("nobody is told where to sign in, and does not reach the route", () =>
			withApp(async ({ get, reached }, t) => {
				for (const path of ["/api/me", "/people", "/staff", "/closed"]) {
					await assertRefused(await get(path), 401, UNAUTHORIZED);
				}
				// A token that is nobody's gets no further than none, whoever's cookie is there.
				const cookie = (await signInAs(t, JANA.email)).header();
				const headers = { cookie, ...bearer(newToken()) };
				await assertRefused(await get("/api/me", headers), 401, UNAUTHORIZED);
				assert.deepEqual(reached, []);
			}));

		test("a route that requires nobody is reached by nobody", () =>
			withApp(async ({ get }, t) => {
				await assertReached(await get("/open"), null);
				const cookie = (await signInAs(t, JANA.email)).header();
				await assertReached(await get("/open", { cookie }), JANA);
			}));

		test("a person and an agent reach the route, which knows who they are", () =>
			withApp(async ({ get }, t, token) => {
				const cookie = (await signInAs(t, JANA.email)).header();
				await assertReached(await get("/api/me", { cookie }), JANA);
				await assertReached(await get("/api/me", bearer(token)), BOT);
			}));

		test("only the kind a route asks for passes", () =>
			withApp(async ({ get, reached }, t, token) => {
				const cookie = (await signInAs(t, JANA.email)).header();
				await assertRefused(await get("/people", bearer(token)), 403, FORBIDDEN);
				await assertRefused(await get("/agents", { cookie }), 403, FORBIDDEN);
				assert.deepEqual(reached, []);
				await assertReached(await get("/people", { cookie }), JANA);
				await assertReached(await get("/agents", bearer(token)), BOT);
			}));

		test("only somebody in one of the groups a route asks for passes", () =>
			withApp(async ({ get, reached }, t, token) => {
				const outside = { cookie: (await signInAs(t, JANA.email)).header() };
				const inside = { cookie: (await signInAs(t, STAFF.email)).header() };
				await assertRefused(await get("/staff", outside), 403, FORBIDDEN);
				await assertRefused(await get("/staff-or-ops", outside), 403, FORBIDDEN);
				// The group is right and the kind is not, and the other way round.
				await assertRefused(await get("/staff-agents", inside), 403, FORBIDDEN);
				await assertRefused(
					await get("/staff-agents", bearer(token)),
					403,
					FORBIDDEN,
				);
				// An empty list has no group that anybody could be in.
				await assertRefused(await get("/closed", inside), 403, FORBIDDEN);
				assert.deepEqual(reached, []);
				await assertReached(await get("/staff", inside), STAFF);
				await assertReached(await get("/staff-or-ops", inside), STAFF);
				await assertReached(await get("/staff-or-ops", bearer(token)), BOT);
			}));

		test("a renewed session goes out with the route's answer, and with a refusal", () =>
			withApp(async ({ get }, t) => {
				const { cookieName } = t.idgate.options;
				const jar = await signInAs(t, JANA.email);
				const first = jar.get(cookieName);
				assert.deepEqual(
					(
						await get("/api/me", { cookie: jar.header() })
					).headers.getSetCookie(),
					[],
				);

				t.clock.advance(2 * DAY_MS);
				for (const [path, status] of [
					["/api/me", 200],
					["/open", 200],
					["/staff", 403],
				] as const) {
					const res = await get(path, { cookie: jar.header() });
					assert.equal(res.status, status);
					const cookies = setCookies(res);
					assert.deepEqual([...cookies.keys()], [cookieName]);
					const fresh = cookies.get(cookieName)?.value ?? "";
					assert.notEqual(fresh, first);
					const again = createCookieJar();
					again.set(cookieName, fresh);
					await assertReached(
						await get("/api/me", { cookie: again.header() }),
						JANA,
					);
				}
			}));

		test("a source that cannot answer is a 503, and never a 401", () => {
			const down = async () => {
				throw new Error("the directory service is down");
			};
			const identities = { byEmail: down, byId: down, byTokenHash: down };
			return withTestIdgate({ options: { identities } }, async (t) => {
				const { get, reached } = createApp(identify(kitOf(t)));
				const headers = bearer(newToken());
				for (const path of ["/open", "/api/me", "/staff"]) {
					await assertRefused(await get(path, headers), 503, UNAVAILABLE);
				}
				assert.deepEqual(reached, []);
			});
		});
	});
}

describe("identify", () => {
	test("asks once for a request, however often the answer is read", async () => {
		const kit = kitWith({ identity: JANA });
		const { app, get } = createApp(identify(kit));
		app.get("/twice", requireIdentity(), requireIdentity(), (_req, _info, ctx) => {
			return { identity: identityOf(ctx), again: identityOf(ctx) };
		});
		assert.equal((await get("/twice")).status, 200);
		assert.equal(kit.asked, 1);
		await get("/twice");
		assert.equal(kit.asked, 2);
	});

	test("leaves the whole answer for the route", async () => {
		const { app, get } = createApp(identify(kitWith({ identity: JANA })));
		app.get("/answer", (_req, _info, ctx) => identityAnswerOf(ctx));
		assert.deepEqual(await (await get("/answer")).json(), {
			identity: JANA,
			...ADDRESSES,
			setCookies: [],
		});
	});

	test("every cookie goes out as one of its own, whatever the app answers", async () => {
		const cookies = ["a=1; Expires=Wed, 30 Dec 2026 10:00:00 GMT; Path=/", "b=2"];
		const { app, get } = createApp(identify(kitWith({ setCookies: cookies })));
		app.get("/own", () => new Response("own", { headers: { "set-cookie": "c=3" } }));
		app.get("/away", () => Response.redirect(`${ORIGIN}/docs/open`));
		app.get("/broken", () => {
			throw new Error("broken");
		});
		for (const [path, status, expected] of [
			["/open", 200, cookies],
			["/own", 200, ["c=3", ...cookies]],
			["/away", 302, cookies],
			["/api/me", 401, cookies],
			["/broken", 500, cookies],
		] as const) {
			const res = await get(path);
			assert.equal(res.status, status);
			assert.deepEqual(res.headers.getSetCookie(), expected, path);
		}
	});

	test("logs why the kit rejected, down to the last cause, and no credential", async () => {
		const token = newToken();
		const refused = new Error("connect ECONNREFUSED 127.0.0.1:21499");
		const kit = createIdentityKit({
			url: "http://127.0.0.1:21499/id",
			fetch: () =>
				Promise.reject(new TypeError("fetch failed", { cause: refused })),
		});
		const { get, logger } = createApp(identify(kit));
		await assertRefused(
			await get("/open", { cookie: "a=secret", ...bearer(token) }),
			503,
			UNAVAILABLE,
		);
		const [line, ...rest] = logger.lines.filter(({ level }) => level === "error");
		assert.deepEqual(rest, []);
		assert.match(line?.text ?? "", /fetch failed: connect ECONNREFUSED/);
		const texts = logger.lines.map(({ text }) => text).join("\n");
		assert.ok(!texts.includes(token) && !texts.includes("secret"));
	});

	test("whatever a kit fails with is a 503, in an app without a logger too", async () => {
		const failures: IdentityKit["ask"][] = [
			() => Promise.reject(new IdentityUnavailableError("down")),
			() => Promise.reject("down"),
			() => Promise.reject(undefined),
			() => {
				throw new TypeError("down");
			},
		];
		for (const ask of failures) {
			const { app, get, logger } = createApp(identify({ ask }));
			await assertRefused(await get("/api/me"), 503, UNAVAILABLE);
			assert.equal(logger.lines.filter(({ level }) => level === "error").length, 1);
			app.logger(null);
			await assertRefused(await get("/api/me"), 503, UNAVAILABLE);
		}
	});
});

describe("without identify", () => {
	test("a route that requires somebody fails, and lets nobody through", async () => {
		const { get, reached } = createApp();
		for (const path of ["/api/me", "/people", "/staff", "/closed"]) {
			const res = await get(path, bearer(newToken()));
			assert.equal(res.status, 500);
			assert.deepEqual(await res.json(), { failure: "Internal Server Error" });
		}
		assert.deepEqual(reached, []);
	});

	test("so does one where it comes too late", async () => {
		const { app, get } = createApp();
		app.get(
			"/late",
			requireIdentity(),
			identify(kitWith({ identity: JANA })),
			() => "in",
		);
		assert.equal((await get("/late")).status, 500);
	});

	test("reading who it is throws, and does not say nobody", async () => {
		const { app, get, reached } = createApp();
		app.get("/answer", (_req, _info, ctx) => identityAnswerOf(ctx));
		assert.equal((await get("/open")).status, 500);
		assert.equal((await get("/answer")).status, 500);
		assert.equal(reached.length, 1);
	});
});

describe("an app that runs idgate inside itself", () => {
	/** A browser's request to the one handler of the app and its instance. */
	async function visit(
		site: DeminoServeHandler,
		path: string,
		jar: CookieJar,
		body?: object,
	): Promise<Response> {
		const headers = new Headers();
		if (jar.header() !== "") headers.set("cookie", jar.header());
		const init: RequestInit = { headers };
		if (body !== undefined) {
			init.method = "POST";
			init.body = JSON.stringify(body);
			headers.set("origin", ORIGIN);
			headers.set("content-type", "application/json");
			headers.set("content-length", String(Buffer.byteLength(init.body)));
		}
		const res = await site(new Request(`${ORIGIN}${path}`, init), INFO);
		jar.store(res);
		return res;
	}

	test("one sign-in is good for both, and its cookie stays with the app", () =>
		withTestIdgate(
			{
				publicUrl: `${ORIGIN}/docs/id`,
				options: { cookiePath: "/docs" },
			},
			async (t) => {
				const { app } = createApp(identify(t.idgate.kit));
				const site = deminoCompose([app, t.idgate.app]);
				const jar = createCookieJar();
				const loginUrl = `${ORIGIN}/docs/id/`;
				await assertRefused(await visit(site, "/docs/api/me", jar), 401, {
					error: "unauthorized",
					loginUrl,
				});

				const { email } = JANA;
				const asked = await visit(site, "/docs/id/api/otp/request", jar, {
					email,
				});
				assert.equal(asked.status, 200);
				await waitFor(
					() => t.transport.sent.length > 0,
					"the mail with the code",
				);
				const code = codeFrom(t.transport.sent.at(-1));
				const signedIn = await visit(site, "/docs/id/api/otp/verify", jar, {
					email,
					code,
				});
				assert.equal(signedIn.status, 200);
				const session = setCookies(signedIn).get(t.idgate.options.cookieName);
				assert.equal(session?.attributes.path, "/docs");

				await assertReached(await visit(site, "/docs/api/me", jar), JANA);
				const boot = await visit(site, "/docs/id/api/boot", jar);
				assert.deepEqual(((await boot.json()) as BootPayload).identity, JANA);

				await assertRefused(
					await visit(site, "/docs/api/me", createCookieJar()),
					401,
					{ error: "unauthorized", loginUrl },
				);
			},
		));
});
