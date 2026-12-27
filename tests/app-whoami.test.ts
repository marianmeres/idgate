import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { AGENTS_FILE } from "../src/agents-file.ts";
import type { IdentitySource } from "../src/identity.ts";
import type { Credentials, Identity, IdentityAnswer } from "../src/kit.ts";
import { CONTRACT_VERSION, credentialsOf, IdentityUnavailableError } from "../src/kit.ts";
import { PEOPLE_FILE } from "../src/people-file.ts";
import { createSessionToken } from "../src/session.ts";
import { hashToken, newToken } from "../src/tokens.ts";
import type { CookieJar, TestIdgate } from "./helpers.ts";
import {
	agentsFile,
	BOT,
	createCookieJar,
	JANA,
	PETER,
	parseSetCookie,
	START_MS,
	signInAs,
	sourceOf,
	withTestIdgate,
} from "./helpers.ts";

const APP_ORIGIN = "https://app.example.com";
const FOREIGN_ORIGIN = "https://evil.example";
const HOUR_MS = 3600 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** What every answer says beside the identity. */
const ADDRESSES = {
	loginUrl: "https://example.com/id/",
	logoutUrl: "https://example.com/id/api/logout",
};
const NOBODY: IdentityAnswer = { identity: null, ...ADDRESSES, setCookies: [] };

const bearer = (token: string) => `Bearer ${token}`;

/** Only the headers that there are. */
function headersOf({ cookie, authorization }: Credentials): Headers {
	const headers = new Headers();
	if (cookie) headers.set("cookie", cookie);
	if (authorization) headers.set("authorization", authorization);
	return headers;
}

/**
 * Asks with `credentials` over HTTP and in the same process, and gives the one answer: the
 * two have to agree, whatever a test asks.
 */
async function whoami(
	t: TestIdgate,
	credentials: Credentials = {},
): Promise<IdentityAnswer> {
	const res = await t.fetch("/api/whoami", { headers: headersOf(credentials) });
	assert.equal(res.status, 200);
	assert.equal(res.headers.get("content-type"), "application/json");
	assert.equal(res.headers.get("cache-control"), "private, no-store");
	const { contract, ...body } = (await res.json()) as Record<string, unknown>;
	assert.equal(contract, 1);
	const answer = { ...body, setCookies: res.headers.getSetCookie() };
	assert.deepEqual(await t.idgate.kit.ask(credentials), answer);
	return answer as IdentityAnswer;
}

/** The `Cookie` header of a browser that holds `token` as its session. */
function sessionHeader(t: TestIdgate, token: string): string {
	const jar = createCookieJar();
	jar.set(t.idgate.options.cookieName, token);
	return jar.header();
}

/** The session token that a browser holds. */
function sessionOf(t: TestIdgate, jar: CookieJar): string {
	return jar.get(t.idgate.options.cookieName) ?? "";
}

describe("the cookie", () => {
	test("without one, it is nobody, and the answer says where to sign in", () =>
		withTestIdgate({}, async (t) => {
			assert.deepEqual(await whoami(t), NOBODY);
			assert.deepEqual(await whoami(t, { cookie: "theme=dark" }), NOBODY);
		}));

	test("the two addresses are the public ones, at the root too", () =>
		withTestIdgate({ publicUrl: "https://id.example.com" }, async (t) => {
			const { loginUrl, logoutUrl } = await whoami(t);
			assert.equal(loginUrl, "https://id.example.com/");
			assert.equal(logoutUrl, "https://id.example.com/api/logout");
		}));

	test("a valid one is its person, with the kind and the groups", () =>
		withTestIdgate({}, async (t) => {
			const cookie = (await signInAs(t, JANA.email)).header();
			const answer = await whoami(t, { cookie });
			assert.deepEqual(answer, { ...NOBODY, identity: JANA });
			assert.equal(answer.identity?.kind, "person");
			assert.deepEqual(answer.identity?.groups, ["board"]);
			// It comes among the cookies of the site's other apps.
			const among = await whoami(t, { cookie: `a=1; ${cookie}; b=2` });
			assert.deepEqual(among.identity, JANA);
		}));

	test("a forged one is nobody", () =>
		withTestIdgate({}, async (t) => {
			const good = sessionOf(t, await signInAs(t, JANA.email));
			const { options } = t.idgate;
			const otherSecret = { ...options, sessionSecret: "x".repeat(32) };
			const otherInstance = { ...options, instanceId: "0".repeat(16) };
			for (const token of [
				"x",
				`${good.slice(0, -4)}AAAA`,
				createSessionToken(otherSecret, JANA.id, START_MS),
				createSessionToken(otherInstance, JANA.id, START_MS),
			]) {
				const cookie = sessionHeader(t, token);
				assert.deepEqual(await whoami(t, { cookie }), NOBODY, token);
			}
		}));

	test("an expired one is nobody", () =>
		withTestIdgate({ options: { sessionDays: 3 } }, async (t) => {
			const cookie = (await signInAs(t, JANA.email)).header();
			t.clock.advance(3 * DAY_MS);
			assert.deepEqual(await whoami(t, { cookie }), NOBODY);
		}));

	test("one of a person who was taken out is nobody", () =>
		withTestIdgate({}, async (t) => {
			const cookie = (await signInAs(t, JANA.email)).header();
			await t.writeConfig(PEOPLE_FILE, "id;email\nm-peter;peter@example.com\n");
			assert.deepEqual(await whoami(t, { cookie }), NOBODY);
		}));

	test("one of an id that is an agent's by now is nobody", () =>
		withTestIdgate({}, async (t) => {
			const token = createSessionToken(t.idgate.options, BOT.id, START_MS);
			await t.writeConfig(AGENTS_FILE, agentsFile(newToken()));
			assert.deepEqual(await t.idgate.identities.byId(BOT.id), BOT);
			assert.deepEqual(
				await whoami(t, { cookie: sessionHeader(t, token) }),
				NOBODY,
			);
		}));

	test("one more than a day old is renewed, and the fresh one is good", () =>
		withTestIdgate({}, async (t) => {
			const jar = await signInAs(t, JANA.email);
			const first = sessionOf(t, jar);
			t.clock.advance(23 * HOUR_MS);
			assert.deepEqual((await whoami(t, { cookie: jar.header() })).setCookies, []);

			t.clock.advance(2 * HOUR_MS);
			const { identity, setCookies } = await whoami(t, { cookie: jar.header() });
			assert.deepEqual(identity, JANA);
			assert.equal(setCookies.length, 1);
			const fresh = parseSetCookie(setCookies[0] ?? "");
			assert.equal(fresh.name, t.idgate.options.cookieName);
			assert.notEqual(fresh.value, first);
			assert.equal(fresh.attributes.path, "/");
			assert.equal(fresh.attributes["max-age"], String(30 * 24 * 3600));

			// It outlives the first.
			t.clock.advance(29 * DAY_MS + 12 * HOUR_MS);
			assert.deepEqual(await whoami(t, { cookie: jar.header() }), NOBODY);
			const cookie = sessionHeader(t, fresh.value);
			assert.deepEqual((await whoami(t, { cookie })).identity, JANA);
		}));
});

describe("the token", () => {
	test("a known one is its agent, with the kind and the groups", () => {
		const token = newToken();
		return withTestIdgate({ agents: agentsFile(token) }, async (t) => {
			const known = { ...NOBODY, identity: BOT };
			for (const scheme of ["Bearer", "bearer", "BEARER"]) {
				const authorization = `${scheme} ${token}`;
				assert.deepEqual(await whoami(t, { authorization }), known, scheme);
			}
			const { identity } = await whoami(t, { authorization: bearer(token) });
			assert.equal(identity?.kind, "agent");
			assert.equal(identity?.email, null);
			assert.deepEqual(identity?.groups, ["ops"]);
		});
	});

	test("one that nobody has is nobody, and so is what is no token", () => {
		const token = newToken();
		return withTestIdgate({ agents: agentsFile(token) }, async (t) => {
			for (const authorization of [
				bearer(newToken()),
				bearer(token.slice(0, -1)),
				bearer(token.toUpperCase()),
				// The hash is no secret to whoever reads the file, and must not open anything.
				bearer(hashToken(token)),
				bearer(`${token} ${token}`),
				bearer(`${token}, Bearer ${token}`),
				"Bearer",
				"Bearer ",
			]) {
				assert.deepEqual(
					await whoami(t, { authorization }),
					NOBODY,
					authorization,
				);
			}
		});
	});

	test("one that cannot be a token is not asked about", async () => {
		const asked: string[] = [];
		const identities = sourceOf([], {
			byTokenHash: async (hash) => {
				asked.push(hash);
				return BOT;
			},
		});
		await withTestIdgate({ options: { identities } }, async (t) => {
			for (const token of ["x".repeat(513), "", "two words"]) {
				const answer = await whoami(t, { authorization: bearer(token) });
				assert.deepEqual(answer, NOBODY);
			}
			assert.deepEqual(asked, []);
			const longest = await whoami(t, { authorization: bearer("x".repeat(512)) });
			assert.deepEqual(longest.identity, BOT);
		});
	});

	test("one whose row was taken out is nobody on the next request", () => {
		const authorization = bearer("an-older-token-of-an-app");
		const agents = agentsFile("an-older-token-of-an-app");
		return withTestIdgate({ agents }, async (t) => {
			assert.deepEqual((await whoami(t, { authorization })).identity, BOT);
			await t.writeConfig(AGENTS_FILE, "id;token_hash\n");
			assert.deepEqual(await whoami(t, { authorization }), NOBODY);
		});
	});
});

describe("the token goes first", () => {
	test("one that nobody has is not taken for the person whose cookie came with it", () =>
		withTestIdgate({}, async (t) => {
			const cookie = (await signInAs(t, JANA.email)).header();
			assert.deepEqual((await whoami(t, { cookie })).identity, JANA);
			for (const authorization of [bearer(newToken()), "Bearer", "bearer a b"]) {
				const answer = await whoami(t, { cookie, authorization });
				assert.deepEqual(answer, NOBODY, authorization);
			}
		}));

	test("a known one is the agent, and the person's session is not renewed", () => {
		const token = newToken();
		return withTestIdgate({ agents: agentsFile(token) }, async (t) => {
			const cookie = (await signInAs(t, JANA.email)).header();
			t.clock.advance(2 * DAY_MS);
			assert.equal((await whoami(t, { cookie })).setCookies.length, 1);
			for (const [authorization, identity] of [
				[bearer(token), BOT],
				[bearer(newToken()), null],
			] as const) {
				const answer = await whoami(t, { cookie, authorization });
				assert.deepEqual(answer, { ...NOBODY, identity });
			}
		});
	});

	test("another scheme is no token, and leaves the cookie to say", () =>
		withTestIdgate({}, async (t) => {
			const cookie = (await signInAs(t, JANA.email)).header();
			for (const authorization of ["Basic x", "Bearerx y", "Digest a=b"]) {
				const answer = await whoami(t, { cookie, authorization });
				assert.deepEqual(answer.identity, JANA, authorization);
				assert.deepEqual(await whoami(t, { authorization }), NOBODY);
			}
		}));
});

describe("what an identity source answers", () => {
	const authorization = bearer(newToken());

	test("a token is only ever an agent's", async () => {
		for (const answer of [
			JANA,
			{ ...BOT, kind: "person" },
			{ ...BOT, kind: "robot" },
			{ ...BOT, email: "bot@example.com" },
			{ ...BOT, id: "not an id" },
			undefined,
		] as unknown as Identity[]) {
			const identities = sourceOf([JANA], { byTokenHash: async () => answer });
			await withTestIdgate({ options: { identities } }, async (t) => {
				assert.deepEqual(await whoami(t, { authorization }), NOBODY);
			});
		}
	});

	test("a source without agents knows no token", async () => {
		const identities = sourceOf([JANA, BOT]);
		assert.equal(identities.byTokenHash, undefined);
		await withTestIdgate({ options: { identities } }, async (t) => {
			assert.deepEqual(await whoami(t, { authorization }), NOBODY);
		});
	});

	test("it is asked with the hash, and never with the token", async () => {
		const token = newToken();
		/** A class, whose method needs its `this`. */
		class Source implements IdentitySource {
			readonly asked: unknown[][] = [];
			async byEmail() {
				return null;
			}
			async byId() {
				return null;
			}
			async byTokenHash(...args: unknown[]) {
				this.asked.push(args);
				return BOT;
			}
		}
		const identities = new Source();
		await withTestIdgate({ options: { identities } }, async (t) => {
			const answer = await whoami(t, { authorization: bearer(token) });
			assert.deepEqual(answer.identity, BOT);
			assert.ok(identities.asked.length > 0);
			for (const args of identities.asked) {
				assert.deepEqual(args, [hashToken(token)]);
				assert.match(String(args[0]), /^[0-9a-f]{64}$/);
			}
		});
	});

	test("what is not a part of an identity does not go out", async () => {
		const row = { ...BOT, tokenHash: "secret", owner: JANA.id } as Identity;
		const identities = sourceOf([], { byTokenHash: async () => row });
		await withTestIdgate({ options: { identities } }, async (t) => {
			assert.deepEqual((await whoami(t, { authorization })).identity, BOT);
		});
	});
});

describe("the answer over HTTP", () => {
	const input = { options: { allowedOrigins: [APP_ORIGIN] } };

	test("holds what the contract says and nothing else", () =>
		withTestIdgate({}, async (t) => {
			const jar = await signInAs(t, JANA.email);
			const res = await t.fetch("/api/whoami", { jar });
			assert.deepEqual(await res.json(), {
				contract: CONTRACT_VERSION,
				identity: JANA,
				...ADDRESSES,
			});
		}));

	test("may be read by a page of the site's origins, and by no other", () =>
		withTestIdgate(input, async (t) => {
			const jar = await signInAs(t, JANA.email);
			for (const origin of [APP_ORIGIN, t.origin]) {
				const res = await t.fetch("/api/whoami", { jar, headers: { origin } });
				assert.equal(res.status, 200);
				assert.equal(res.headers.get("access-control-allow-origin"), origin);
				assert.equal(res.headers.get("access-control-allow-credentials"), "true");
				assert.match(res.headers.get("vary") ?? "", /origin/i);
			}
			for (const headers of [
				{ origin: FOREIGN_ORIGIN },
				{ origin: "null" },
				{ origin: "http://app.example.com" },
				undefined,
			]) {
				const res = await t.fetch("/api/whoami", { jar, headers });
				assert.equal(res.headers.get("access-control-allow-origin"), null);
				assert.match(res.headers.get("vary") ?? "", /origin/i);
			}
		}));

	test("a browser that asks first is told that it may not send a token", () =>
		withTestIdgate(input, async (t) => {
			const ask = (origin: string) =>
				t.fetch("/api/whoami", {
					method: "OPTIONS",
					headers: {
						origin,
						"access-control-request-method": "GET",
						"access-control-request-headers": "authorization",
					},
				});
			const allowed = await ask(APP_ORIGIN);
			assert.equal(allowed.status, 204);
			const header = (name: string) =>
				allowed.headers.get(`access-control-allow-${name}`);
			assert.equal(header("origin"), APP_ORIGIN);
			assert.equal(header("credentials"), "true");
			assert.equal(header("methods"), "GET");
			assert.equal(header("headers"), "Content-Type");
			const foreign = await ask(FOREIGN_ORIGIN);
			assert.equal(foreign.headers.get("access-control-allow-origin"), null);
		}));

	test("nothing but a GET is answered", () =>
		withTestIdgate({}, async (t) => {
			const res = await t.post("/api/whoami", {});
			assert.equal(res.status, 405);
			assert.equal(res.headers.get("cache-control"), "no-store");
		}));

	test("no limit stops it, and it leaves no record", () => {
		const authorization = bearer(newToken());
		return withTestIdgate({}, async (t) => {
			const cookie = (await signInAs(t, JANA.email)).header();
			const before = await t.log();
			for (let index = 0; index < 50; index++) await whoami(t, { authorization });
			await whoami(t, { cookie });
			assert.deepEqual(await t.log(), before);
		});
	});
});

describe("a source that cannot answer", () => {
	const down = new Error("the directory service is down");
	/** Its own status and cause change nothing. */
	const gone = Object.assign(new Error("gone", { cause: "a move" }), { status: 404 });
	const failures = [
		() => {
			throw down;
		},
		() => Promise.reject(gone),
	];
	const errors = [down, gone];

	for (const [index, fail] of failures.entries()) {
		test(`is a 503 on either lookup, and never nobody (${index + 1})`, () => {
			const identities = sourceOf([JANA]);
			const options = { identities, allowedOrigins: [APP_ORIGIN] };
			return withTestIdgate({ options }, async (t) => {
				const cookie = (await signInAs(t, JANA.email)).header();
				const authorization = bearer(newToken());
				identities.byId = fail;
				identities.byTokenHash = fail;

				for (const credentials of [{ cookie }, { authorization }]) {
					const headers = headersOf(credentials);
					headers.set("origin", APP_ORIGIN);
					const res = await t.fetch("/api/whoami", { headers });
					assert.equal(res.status, 503);
					assert.equal(res.headers.get("cache-control"), "private, no-store");
					assert.equal(
						res.headers.get("access-control-allow-origin"),
						APP_ORIGIN,
					);
					assert.deepEqual(res.headers.getSetCookie(), []);
					assert.deepEqual(await res.json(), {
						error: "identities_unavailable",
					});

					await assert.rejects(t.idgate.kit.ask(credentials), (err) => {
						assert.ok(err instanceof IdentityUnavailableError);
						assert.equal(err.name, "IdentityUnavailableError");
						assert.equal(err.cause, errors[index]);
						return true;
					});
				}
				// There is nothing to ask it about.
				assert.deepEqual(await whoami(t), NOBODY);
			});
		});
	}
});

describe("the kit in the same process", () => {
	test("takes a request, its headers, the two values, and nothing", () => {
		const token = newToken();
		return withTestIdgate({ agents: agentsFile(token) }, async (t) => {
			const { kit } = t.idgate;
			const cookie = (await signInAs(t, PETER.email)).header();
			t.clock.advance(2 * DAY_MS);
			for (const [credentials, identity] of [
				[{ cookie }, PETER],
				[{ authorization: bearer(token) }, BOT],
				[{ cookie, authorization: bearer(token) }, BOT],
				[{}, null],
			] as const) {
				const expected = await whoami(t, credentials);
				assert.deepEqual(expected.identity, identity);
				const headers = headersOf(credentials);
				headers.set("x-other", "1");
				const request = new Request("https://example.com/docs/", { headers });
				for (const from of [
					request,
					headers,
					credentials,
					{ cookie: null, authorization: null, ...credentials },
				]) {
					assert.deepEqual(await kit.ask(from), expected);
				}
			}
			assert.deepEqual(await kit.ask(null), NOBODY);
			assert.deepEqual(await kit.ask(undefined), NOBODY);
		});
	});

	test("rejects with one kind of error, whatever it was given", () =>
		withTestIdgate({}, async (t) => {
			const from = { authorization: 42 } as unknown as Credentials;
			await assert.rejects(t.idgate.kit.ask(from), (err) => {
				assert.ok(err instanceof IdentityUnavailableError);
				assert.ok(err.cause instanceof TypeError);
				return true;
			});
		}));

	test("gives an identity that is the app's to change", async () => {
		const bot = { ...BOT, groups: [...BOT.groups] };
		const identities = sourceOf([], { byTokenHash: async () => bot });
		await withTestIdgate({ options: { identities } }, async (t) => {
			const from = { authorization: bearer(newToken()) };
			(await t.idgate.kit.ask(from)).identity?.groups.push("admins");
			assert.deepEqual(bot, BOT);
			assert.deepEqual((await t.idgate.kit.ask(from)).identity, BOT);
		});
	});
});

describe("credentialsOf", () => {
	const both = { cookie: "a=1; b=2", authorization: "Bearer x" };

	test("finds the two values and takes nothing else", () => {
		const headers = new Headers({ ...both, "x-other": "1" });
		const request = new Request("https://example.com/", { headers });
		for (const from of [request, headers, { ...both, "x-other": "1" }]) {
			assert.deepEqual(credentialsOf(from), both);
		}
		assert.deepEqual(credentialsOf(null), {});
		assert.deepEqual(credentialsOf(undefined), {});
		const { cookie, authorization } = credentialsOf(new Headers());
		assert.equal(cookie ?? null, null);
		assert.equal(authorization ?? null, null);
	});

	test("reads a request that is not an instance of the global class", () => {
		const get = (name: string) => both[name as keyof typeof both] ?? null;
		const request = { url: "https://example.com/", headers: { get } };
		assert.ok(!(request instanceof Request));
		assert.deepEqual(credentialsOf(request as unknown as Request), both);
	});
});

test("no line of the log holds a token", async () => {
	const known = newToken();
	const lost = newToken();
	const tokens = [known, lost, `${lost} ${lost}`, `${lost}${"x".repeat(512)}`];
	const failing = sourceOf([], {
		byTokenHash: async (hash) => {
			throw new Error(`no answer about ${hash}`);
		},
	});

	/** Asks with every token, both ways, and gives the texts that were logged. */
	async function logged(t: TestIdgate): Promise<string[]> {
		for (const token of tokens) {
			const authorization = bearer(token);
			await t.fetch("/api/whoami", { headers: { authorization } });
			await t.idgate.kit.ask({ authorization }).catch((err: Error) => {
				assert.ok(!`${err.stack} ${err.cause}`.includes(token));
			});
		}
		const texts = t.logger.lines.map(({ text }) => text);
		for (const text of texts) {
			assert.ok(!text.includes(known) && !text.includes(lost), text);
		}
		return texts;
	}

	await withTestIdgate({ agents: agentsFile(known) }, async (t) => {
		const texts = await logged(t);
		assert.ok(texts.some((text) => /bearer token that is nobody's/.test(text)));
	});
	await withTestIdgate({ options: { identities: failing } }, async (t) => {
		const texts = await logged(t);
		assert.ok(texts.some((text) => /identity source cannot answer/.test(text)));
	});
});
