import assert from "node:assert/strict";
import { readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, test } from "node:test";
import type { AccessRecord } from "../src/access-log.ts";
import { AGENTS_FILE } from "../src/agents-file.ts";
import type { BootPayload } from "../src/app.ts";
import type { Identity } from "../src/kit.ts";
import { ConfigError } from "../src/options.ts";
import { PEOPLE_FILE } from "../src/people-file.ts";
import { CODE_COOKIE_SUFFIX, createSessionToken } from "../src/session.ts";
import { hashToken, newToken } from "../src/tokens.ts";
import { VERSION } from "../src/version.ts";
import type { CookieJar, TestIdgate } from "./helpers.ts";
import {
	codeFrom,
	createCookieJar,
	createTestIdgate,
	DEFAULT_PEOPLE,
	JANA,
	PETER,
	requestCode,
	START_MS,
	setCookies,
	signInAs,
	sourceOf,
	TEST_IP,
	waitFor,
	withTestIdgate,
} from "./helpers.ts";

const STRANGER = "nobody@example.com";
const APP_ORIGIN = "https://app.example.com";
const HOUR_MS = 3600 * 1000;
const DAY_MS = 24 * HOUR_MS;
const DAY_S = 24 * 3600;
const POST_ROUTES = ["/api/otp/request", "/api/otp/verify", "/api/logout"];
/** The people file once Jana's row is taken out. */
const WITHOUT_JANA = "id;email\nm-peter;peter@example.com\n";

/** The status and the JSON of an answer, which must not be one that may be stored. */
async function read(res: Response): Promise<{ status: number; body: unknown }> {
	assert.equal(res.headers.get("content-type"), "application/json");
	assert.equal(res.headers.get("cache-control"), "no-store");
	return { status: res.status, body: await res.json() };
}

async function assertAnswer(res: Response, status: number, body: unknown): Promise<void> {
	assert.deepEqual(await read(res), { status, body });
}

async function boot(t: TestIdgate, jar?: CookieJar, query = ""): Promise<BootPayload> {
	const { status, body } = await read(await t.fetch(`/api/boot${query}`, { jar }));
	assert.equal(status, 200);
	return body as BootPayload;
}

function verify(t: TestIdgate, jar: CookieJar, code: string, email: string = JANA.email) {
	return t.post("/api/otp/verify", { email, code }, { jar });
}

/** Another code of the same length. */
function wrong(code: string): string {
	return code.replace(/\d$/, (digit) => String((Number(digit) + 1) % 10));
}

/** The cookies' names in one instance. */
function cookieNames(t: TestIdgate): { session: string; code: string } {
	const session = t.idgate.options.cookieName;
	return { session, code: session + CODE_COOKIE_SUFFIX };
}

/** What a session token says, without checking it. */
function tokenPayload(token = ""): { s: string; i: number; x: number; a: string } {
	const payload = token.split(".")[1] ?? "";
	return JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
}

/** Records without their time, which is the clock's. */
function untimed(records: AccessRecord[]): Omit<AccessRecord, "time">[] {
	return records.map(({ time, ...entry }) => {
		assert.equal(time, new Date(START_MS).toISOString());
		return entry;
	});
}

function fails(): never {
	throw new Error("the directory service is down");
}

for (const publicUrl of ["https://example.com", "https://example.com/id"]) {
	describe(`the app at ${publicUrl}`, () => {
		const mountPath = new URL(publicUrl).pathname;

		test("health answers ok", () =>
			withTestIdgate({ publicUrl }, async (t) => {
				await assertAnswer(await t.fetch("/health"), 200, { ok: true });
			}));

		test("boot says what the page needs, and that nobody is signed in", () =>
			withTestIdgate({ publicUrl }, async (t) => {
				assert.deepEqual(await boot(t), {
					version: VERSION,
					languages: ["en", "sk"],
					defaultLanguage: "en",
					messages: { en: {}, sk: {} },
					signInWith: ["code"],
					otp: { codeLength: 6, resendCooldownSeconds: 0 },
					supportEmail: null,
					mainSiteUrl: null,
					logo: null,
					identity: null,
					redirect: null,
				});
			}));

		test("a person asks for a code, signs in with it, and signs out", () =>
			withTestIdgate({ publicUrl }, async (t) => {
				const names = cookieNames(t);
				const jar = createCookieJar();

				const asked = await t.post(
					"/api/otp/request",
					{ email: " Jana@Example.com ", lang: "sk" },
					{ jar },
				);
				const codeCookie = setCookies(asked).get(names.code);
				assert.ok(codeCookie?.value);
				assert.deepEqual(codeCookie.attributes, {
					"max-age": "600",
					path: mountPath,
					secure: "",
					httponly: "",
					samesite: "Lax",
				});
				await assertAnswer(asked, 200, { ok: true });

				await waitFor(() => t.transport.sent.length === 1, "the mail");
				const mail = t.transport.sent[0];
				assert.equal(mail?.to, JANA.email);
				assert.match(mail?.text ?? "", /Jana Nová/);
				assert.match(mail?.text ?? "", /prihlas/);
				assert.ok(mail?.text?.includes(t.idgate.options.pageUrl));
				const code = codeFrom(mail);
				assert.equal(code.length, 6);

				const signedIn = await verify(t, jar, code);
				const cookies = setCookies(signedIn);
				const session = cookies.get(names.session);
				assert.ok(session?.value);
				assert.deepEqual(session.attributes, {
					"max-age": String(30 * DAY_S),
					path: "/",
					secure: "",
					httponly: "",
					samesite: "Lax",
				});
				assert.deepEqual(tokenPayload(session.value), {
					s: JANA.id,
					i: START_MS / 1000,
					x: START_MS / 1000 + 30 * DAY_S,
					a: t.idgate.options.instanceId,
				});
				assert.equal(cookies.get(names.code)?.attributes["max-age"], "0");
				assert.equal(cookies.get(names.code)?.attributes.path, mountPath);
				await assertAnswer(signedIn, 200, { ok: true, identity: JANA });
				assert.deepEqual((await boot(t, jar)).identity, JANA);

				const signedOut = await t.post("/api/logout", {}, { jar });
				const removed = setCookies(signedOut).get(names.session);
				assert.equal(removed?.value, "");
				assert.equal(removed?.attributes["max-age"], "0");
				assert.equal(removed?.attributes.path, "/");
				await assertAnswer(signedOut, 200, { ok: true });
				assert.equal(jar.header(), "");
				assert.equal((await boot(t, jar)).identity, null);
			}));
	});
}

describe("boot", () => {
	test("gives the settings the page needs", () =>
		withTestIdgate(
			{
				limits: { otpRequestCooldownSeconds: 45 },
				options: {
					languages: ["sk", "de"],
					defaultLanguage: "de",
					supportEmail: "help@example.com",
					mainSiteUrl: "https://www.example.com",
					otp: { codeLength: 8 },
				},
			},
			async (t) => {
				const payload = await boot(t);
				assert.deepEqual(payload.languages, ["sk", "de"]);
				assert.equal(payload.defaultLanguage, "de");
				assert.deepEqual(payload.messages, { sk: {}, de: {} });
				assert.equal(payload.supportEmail, "help@example.com");
				assert.equal(payload.mainSiteUrl, "https://www.example.com/");
				assert.deepEqual(payload.otp, {
					codeLength: 8,
					resendCooldownSeconds: 45,
				});
			},
		));

	test("the version is the one of package.json", async () => {
		const manifest = await readFile(
			join(import.meta.dirname, "../package.json"),
			"utf8",
		);
		assert.equal(VERSION, JSON.parse(manifest).version);
	});

	test("reads the deployment's texts and looks for its logo each time", () =>
		withTestIdgate({}, async (t) => {
			await t.writeConfig("lang/sk.json", '{"app.title":"Klub"}');
			// Without a logo for the light scheme there is none.
			await t.writeConfig("public/logo-dark.svg", "<svg/>");
			let payload = await boot(t);
			assert.deepEqual(payload.messages, { en: {}, sk: { "app.title": "Klub" } });
			assert.equal(payload.logo, null);

			await t.writeConfig("lang/sk.json", '{"app.title":"Spolok"}');
			await t.writeConfig("public/logo.svg", "<svg/>");
			payload = await boot(t);
			assert.deepEqual(payload.messages.sk, { "app.title": "Spolok" });
			assert.deepEqual(payload.logo, {
				light: "public/logo.svg",
				dark: "public/logo-dark.svg",
			});

			await rm(join(t.dirs.config, "public/logo-dark.svg"));
			assert.deepEqual((await boot(t)).logo, {
				light: "public/logo.svg",
				dark: null,
			});
		}));

	test("says where to go back to, when that is the site's own address", () =>
		withTestIdgate({ options: { allowedOrigins: [APP_ORIGIN] } }, async (t) => {
			const redirect = async (query: string) =>
				(await boot(t, undefined, query)).redirect;
			assert.equal(await redirect("?return=/docs/"), `${t.origin}/docs/`);
			const deep = `${APP_ORIGIN}/a?b=1#/c`;
			assert.equal(await redirect(`?return=${encodeURIComponent(deep)}`), deep);
			assert.equal(await redirect("?return=https://evil.example/"), null);
			assert.equal(await redirect("?return=//evil.example/"), null);
			assert.equal(await redirect("?return="), null);
		}));

	test("a bearer token means nothing to it", async () => {
		const token = newToken();
		const asked: string[] = [];
		const bot: Identity = {
			id: "a-bot",
			kind: "agent",
			email: null,
			name: "Bot",
			groups: [],
		};
		const identities = sourceOf([JANA, bot], {
			byTokenHash: async (hash) => {
				asked.push(hash);
				return hash === hashToken(token) ? bot : null;
			},
		});
		await withTestIdgate({ options: { identities } }, async (t) => {
			const headers = { authorization: `Bearer ${token}` };
			const without = await read(await t.fetch("/api/boot", { headers }));
			assert.equal((without.body as BootPayload).identity, null);

			// Nor does it take the place of the cookie.
			const jar = await signInAs(t, JANA.email);
			const beside = await read(await t.fetch("/api/boot", { headers, jar }));
			assert.deepEqual((beside.body as BootPayload).identity, JANA);
			assert.deepEqual(asked, []);
		});
	});
});

describe("asking for a code does not tell who is known", () => {
	test("a person and a stranger get the same answer, and only the person a mail", () =>
		withTestIdgate({}, async (t) => {
			// The mail is held, so an answer that waited for it would never come.
			t.transport.hold();
			const [person, stranger] = [
				await t.post("/api/otp/request", { email: JANA.email }),
				await t.post("/api/otp/request", { email: STRANGER }),
			];
			assert.equal(person.status, 200);
			assert.equal(stranger.status, 200);
			assert.equal(await person.text(), await stranger.text());

			const looks = (res: Response) => ({
				headers: [...res.headers.keys()].sort(),
				cookies: [...setCookies(res).values()].map((cookie) => [
					cookie.name,
					cookie.value.length,
					cookie.attributes,
				]),
			});
			assert.deepEqual(looks(person), looks(stranger));
			assert.deepEqual([...setCookies(person).keys()], [cookieNames(t).code]);
			// What the server measured would be a better clock than the caller's own.
			assert.equal(person.headers.get("x-response-time"), null);

			await waitFor(() => t.transport.sent.length === 1, "the person's mail");
			assert.equal(t.transport.settled, 0);
			t.transport.release();
			await waitFor(() => t.transport.settled === 1, "the mail to be sent");
			assert.deepEqual(
				t.transport.sent.map((mail) => mail.to),
				[JANA.email],
			);
			assert.deepEqual(
				(await t.log()).map(({ event, email, known }) => [event, email, known]),
				[
					["otp_requested", JANA.email, true],
					["otp_requested", STRANGER, false],
				],
			);
		}));

	test("a stranger's code does not verify, whatever is guessed", () =>
		withTestIdgate(
			// One digit, so that ten guesses hold the right one.
			{ options: { otp: { codeLength: 1, maxAttempts: 10 } } },
			async (t) => {
				const jar = createCookieJar();
				await t.post("/api/otp/request", { email: STRANGER }, { jar });
				for (let digit = 0; digit < 10; digit++) {
					await assertAnswer(
						await verify(t, jar, String(digit), STRANGER),
						401,
						{ ok: false, attemptsRemaining: 9 - digit },
					);
				}
			},
		));

	test("what is not an address is refused, and leaves no record", () =>
		withTestIdgate({}, async (t) => {
			for (const body of [
				{ email: "jana" },
				{ email: "jana,peter@example.com" },
				{ email: 42 },
				{},
			]) {
				const res = await t.post("/api/otp/request", body);
				assert.equal(setCookies(res).size, 0);
				await assertAnswer(res, 400, { error: "invalid_email" });
			}
			assert.deepEqual(await t.log(), []);
		}));

	test("a mail that cannot be sent is logged, and changes nothing in the answer", () =>
		withTestIdgate({}, async (t) => {
			t.transport.failing = true;
			const res = await t.post("/api/otp/request", { email: JANA.email });
			await assertAnswer(res, 200, { ok: true });
			await waitFor(
				() => t.logger.lines.some(({ level }) => level === "error"),
				"the error in the log",
			);
			const code = codeFrom(t.transport.sent[0]);
			assert.ok(t.logger.lines.every(({ text }) => !text.includes(code)));
		}));
});

describe("a code belongs to the browser that asked for it", () => {
	test("the right code from another browser is refused, and is not used up", () =>
		withTestIdgate({}, async (t) => {
			const jar = createCookieJar();
			const code = await requestCode(t, jar, JANA.email);

			const other = createCookieJar();
			const refused = await verify(t, other, code);
			assert.equal(setCookies(refused).size, 0);
			await assertAnswer(refused, 401, { ok: false, attemptsRemaining: 0 });

			const taken = await verify(t, jar, code);
			assert.equal(
				setCookies(taken).get(cookieNames(t).session)?.attributes.path,
				"/",
			);
			await assertAnswer(taken, 200, { ok: true, identity: JANA });
			assert.equal(JANA.kind, "person");
		}));

	test("the right code for another address is refused", () =>
		withTestIdgate({}, async (t) => {
			const jar = createCookieJar();
			const code = await requestCode(t, jar, JANA.email);
			await assertAnswer(await verify(t, jar, code, PETER.email), 401, {
				ok: false,
				attemptsRemaining: 0,
			});
			assert.equal((await verify(t, jar, code)).status, 200);
		}));

	test("a new code replaces the one before it", () =>
		withTestIdgate({ options: { otp: { codeLength: 12 } } }, async (t) => {
			const jar = createCookieJar();
			const first = await requestCode(t, jar, JANA.email);
			const firstCookie = jar.get(cookieNames(t).code) ?? "";
			const second = await requestCode(t, jar, JANA.email);
			assert.notEqual(jar.get(cookieNames(t).code), firstCookie);

			const stale = createCookieJar();
			stale.set(cookieNames(t).code, firstCookie);
			assert.equal((await verify(t, stale, first)).status, 401);
			await assertAnswer(await verify(t, jar, first), 401, {
				ok: false,
				attemptsRemaining: 4,
			});
			assert.equal((await verify(t, jar, second)).status, 200);
		}));

	test("a code works once", () =>
		withTestIdgate({}, async (t) => {
			const jar = createCookieJar();
			const code = await requestCode(t, jar, JANA.email);
			const copy = createCookieJar();
			copy.set(cookieNames(t).code, jar.get(cookieNames(t).code) ?? "");
			assert.equal((await verify(t, jar, code)).status, 200);
			assert.equal((await verify(t, copy, code)).status, 401);
		}));

	test("after the last wrong guess the right code is refused too", () =>
		withTestIdgate({}, async (t) => {
			const jar = createCookieJar();
			const code = await requestCode(t, jar, JANA.email);
			for (const attemptsRemaining of [4, 3, 2, 1, 0]) {
				await assertAnswer(await verify(t, jar, wrong(code)), 401, {
					ok: false,
					attemptsRemaining,
				});
			}
			await assertAnswer(await verify(t, jar, code), 401, {
				ok: false,
				attemptsRemaining: 0,
			});
		}));

	test("a code that has expired is refused", () =>
		withTestIdgate({}, async (t) => {
			const jar = createCookieJar();
			const code = await requestCode(t, jar, JANA.email);
			t.clock.advance(10 * 60 * 1000);
			assert.equal((await verify(t, jar, code)).status, 401);
		}));

	test("a person taken out since the code was sent does not get in", () =>
		withTestIdgate({}, async (t) => {
			const jar = createCookieJar();
			const code = await requestCode(t, jar, JANA.email);
			await t.writeConfig(PEOPLE_FILE, WITHOUT_JANA);
			const res = await verify(t, jar, code);
			assert.equal(setCookies(res).size, 0);
			await assertAnswer(res, 401, { ok: false, attemptsRemaining: 0 });
			const failed = (await t.log()).at(-1);
			assert.equal(failed?.event, "login_failed");
			assert.equal(failed?.reason, "unknown");
		}));
});

describe("the session", () => {
	test("ends when its person is taken out, and only then", () =>
		withTestIdgate({}, async (t) => {
			const jar = await signInAs(t, JANA.email);
			await t.writeConfig(PEOPLE_FILE, WITHOUT_JANA);
			assert.equal((await boot(t, jar)).identity, null);

			// Nothing was stored, so the same cookie is good again. The id is what counts.
			await t.writeConfig(PEOPLE_FILE, "id;email\nm-jana;jana.new@example.com\n");
			const { identity } = await boot(t, jar);
			assert.equal(identity?.id, JANA.id);
			assert.equal(identity?.email, "jana.new@example.com");
		}));

	test("is nobody's once its id is an agent's", () =>
		withTestIdgate({}, async (t) => {
			const jar = await signInAs(t, JANA.email);
			await t.writeConfig(PEOPLE_FILE, WITHOUT_JANA);
			await t.writeConfig(
				AGENTS_FILE,
				`id,token_hash\n${JANA.id},${hashToken(newToken())}\n`,
			);
			assert.equal((await t.idgate.identities.byId(JANA.id))?.kind, "agent");
			assert.equal((await boot(t, jar)).identity, null);
		}));

	test("needs a token that this instance made", () =>
		withTestIdgate({}, async (t) => {
			const name = cookieNames(t).session;
			const good = (await signInAs(t, JANA.email)).get(name) ?? "";
			const foreign = createSessionToken(
				{ ...t.idgate.options, instanceId: "0".repeat(16) },
				JANA.id,
				START_MS,
			);
			for (const token of ["", "x", `${good.slice(0, -4)}AAAA`, foreign]) {
				const jar = createCookieJar();
				jar.set(name, token);
				assert.equal((await boot(t, jar)).identity, null, token);
			}
		}));

	test("gets a fresh cookie once it is more than a day old", () =>
		withTestIdgate({}, async (t) => {
			const name = cookieNames(t).session;
			const jar = await signInAs(t, JANA.email);

			t.clock.advance(23 * HOUR_MS);
			assert.equal(setCookies(await t.fetch("/api/boot", { jar })).size, 0);

			t.clock.advance(2 * HOUR_MS);
			const cookie = setCookies(await t.fetch("/api/boot", { jar })).get(name);
			assert.equal(cookie?.attributes["max-age"], String(30 * DAY_S));
			assert.equal(cookie?.attributes.path, "/");
			const { s, i, x } = tokenPayload(cookie?.value);
			assert.equal(s, JANA.id);
			assert.equal(i, (START_MS + 25 * HOUR_MS) / 1000);
			assert.equal(x, i + 30 * DAY_S);

			// The fresh one outlives the first.
			t.clock.advance(29 * DAY_MS + 12 * HOUR_MS);
			assert.deepEqual((await boot(t, jar)).identity, JANA);
		}));

	test("ends after sessionDays without use", () =>
		withTestIdgate({ options: { sessionDays: 3 } }, async (t) => {
			const jar = await signInAs(t, JANA.email);
			t.clock.advance(3 * DAY_MS);
			const res = await t.fetch("/api/boot", { jar });
			assert.equal(setCookies(res).size, 0);
			assert.equal(((await res.json()) as BootPayload).identity, null);
		}));

	test("keeps to cookiePath, and the code cookie to the mount path", () =>
		withTestIdgate(
			{
				publicUrl: "https://example.com/docs/id",
				options: { cookiePath: "/docs" },
			},
			async (t) => {
				const names = cookieNames(t);
				const jar = createCookieJar();
				const asked = await t.post(
					"/api/otp/request",
					{ email: JANA.email },
					{ jar },
				);
				assert.equal(
					setCookies(asked).get(names.code)?.attributes.path,
					"/docs/id",
				);
				await waitFor(() => t.transport.sent.length === 1, "the mail");

				const signedIn = await verify(t, jar, codeFrom(t.transport.sent[0]));
				const cookies = setCookies(signedIn);
				assert.equal(cookies.get(names.session)?.attributes.path, "/docs");
				assert.equal(cookies.get(names.code)?.attributes["max-age"], "0");
				assert.equal(cookies.get(names.code)?.attributes.path, "/docs/id");

				const signedOut = await t.post("/api/logout", {}, { jar });
				const removed = setCookies(signedOut).get(names.session);
				assert.equal(removed?.attributes["max-age"], "0");
				assert.equal(removed?.attributes.path, "/docs");
			},
		));

	test("is shared with the domain, and removed from it", () =>
		withTestIdgate(
			{
				publicUrl: "https://id.example.com",
				options: { cookieDomain: "example.com" },
			},
			async (t) => {
				const names = cookieNames(t);
				const jar = createCookieJar();
				const code = await requestCode(t, jar, JANA.email);
				const cookies = setCookies(await verify(t, jar, code));
				assert.equal(
					cookies.get(names.session)?.attributes.domain,
					"example.com",
				);
				assert.equal(cookies.get(names.code)?.attributes.domain, undefined);
				const signedOut = await t.post("/api/logout", {}, { jar });
				const removed = setCookies(signedOut).get(names.session);
				assert.equal(removed?.attributes["max-age"], "0");
				assert.equal(removed?.attributes.domain, "example.com");
			},
		));
});

describe("signing out", () => {
	test("does not renew the session it ends", () =>
		withTestIdgate({}, async (t) => {
			const jar = await signInAs(t, JANA.email);
			t.clock.advance(2 * DAY_MS);
			// `setCookies` refuses an answer that sets one cookie twice.
			const cookies = setCookies(await t.post("/api/logout", {}, { jar }));
			assert.deepEqual([...cookies.keys()], [cookieNames(t).session]);
			assert.equal(cookies.get(cookieNames(t).session)?.value, "");
		}));

	test("without a session removes the cookie and leaves no record", () =>
		withTestIdgate({}, async (t) => {
			const res = await t.post("/api/logout", {});
			assert.equal(
				setCookies(res).get(cookieNames(t).session)?.attributes["max-age"],
				"0",
			);
			await assertAnswer(res, 200, { ok: true });
			assert.deepEqual(await t.log(), []);
		}));

	test("a link signs nobody out", () =>
		withTestIdgate({}, async (t) => {
			const jar = await signInAs(t, JANA.email);
			const res = await t.fetch("/api/logout", { jar });
			assert.equal(res.headers.get("allow"), "OPTIONS, POST");
			assert.equal(setCookies(res).size, 0);
			await assertAnswer(res, 405, { error: "Method Not Allowed" });
			assert.deepEqual((await boot(t, jar)).identity, JANA);
		}));
});

describe("where a request may come from", () => {
	const input = { options: { allowedOrigins: [APP_ORIGIN] } };

	for (const path of POST_ROUTES) {
		test(`${path} takes none from a foreign page`, () =>
			withTestIdgate(input, async (t) => {
				const body = { email: JANA.email, code: "000000" };
				for (const origin of [
					"https://evil.example",
					"http://example.com",
					"null",
				]) {
					const res = await t.post(path, body, { headers: { origin } });
					assert.equal(res.headers.get("access-control-allow-origin"), null);
					assert.equal(setCookies(res).size, 0);
					await assertAnswer(res, 403, { error: "Origin not allowed" });
				}
				const without = await t.fetch(path, {
					method: "POST",
					body: "{}",
					headers: {
						"content-type": "application/json",
						"content-length": "2",
					},
				});
				await assertAnswer(without, 403, { error: "Origin not allowed" });
				assert.deepEqual(await t.log(), []);
				assert.equal(t.transport.sent.length, 0);
			}));
	}

	test("the site's other origins may sign a person out, and do nothing else", () =>
		withTestIdgate(input, async (t) => {
			const headers = { origin: APP_ORIGIN };
			for (const path of ["/api/otp/request", "/api/otp/verify"]) {
				const res = await t.post(path, { email: JANA.email }, { headers });
				assert.equal(res.status, 403, path);
			}

			const jar = await signInAs(t, JANA.email);
			const res = await t.post("/api/logout", {}, { jar, headers });
			assert.equal(res.headers.get("access-control-allow-origin"), APP_ORIGIN);
			assert.equal(res.headers.get("access-control-allow-credentials"), "true");
			assert.match(res.headers.get("vary") ?? "", /origin/i);
			await assertAnswer(res, 200, { ok: true });
			assert.equal(jar.get(cookieNames(t).session), undefined);
		}));

	test("a browser that asks first is told who may sign out", () =>
		withTestIdgate(input, async (t) => {
			const ask = (origin: string) =>
				t.fetch("/api/logout", {
					method: "OPTIONS",
					headers: { origin, "access-control-request-method": "POST" },
				});
			const allowed = await ask(APP_ORIGIN);
			assert.equal(allowed.status, 204);
			assert.equal(allowed.headers.get("access-control-allow-origin"), APP_ORIGIN);
			assert.equal(allowed.headers.get("access-control-allow-credentials"), "true");
			assert.equal(allowed.headers.get("access-control-allow-methods"), "POST");
			assert.equal(
				allowed.headers.get("access-control-allow-headers"),
				"Content-Type",
			);
			const foreign = await ask("https://evil.example");
			assert.equal(foreign.headers.get("access-control-allow-origin"), null);
		}));
});

describe("the limits", () => {
	/** The statuses of `times` requests. The last one has to be over the limit. */
	async function untilLimited(
		times: number,
		send: (index: number) => Promise<Response>,
	): Promise<void> {
		for (let index = 0; index < times; index++) {
			const res = await send(index);
			const isLast = index === times - 1;
			assert.equal(res.status === 429, isLast, `request ${index}: ${res.status}`);
			if (!isLast) continue;
			assert.ok(Number(res.headers.get("retry-after")) >= 1);
			assert.equal(setCookies(res).size, 0);
			await assertAnswer(res, 429, { error: "Too Many Requests" });
		}
	}

	test("an address gets five codes an hour, known or not", () =>
		withTestIdgate(
			{ limits: { otpRequestPerEmail: undefined, otpRequestPerIp: undefined } },
			async (t) => {
				assert.equal(t.idgate.options.limits.otpRequestPerEmail.max, 5);
				for (const email of [JANA.email, STRANGER]) {
					await untilLimited(6, (index) =>
						t.post(
							"/api/otp/request",
							{ email: index % 2 ? email.toUpperCase() : email },
							{ ip: `203.0.113.${index}` },
						),
					);
				}
			},
		));

	test("an address waits between two codes, known or not", () =>
		withTestIdgate({ limits: { otpRequestCooldownSeconds: 30 } }, async (t) => {
			for (const email of [JANA.email, STRANGER]) {
				await untilLimited(2, () => t.post("/api/otp/request", { email }));
			}
		}));

	test("a client address gets so many codes, whoever they are for", () =>
		withTestIdgate(
			{ limits: { otpRequestPerIp: { max: 2, perSeconds: 3600 } } },
			async (t) => {
				const emails = [JANA.email, STRANGER, PETER.email];
				await untilLimited(3, (index) =>
					t.post("/api/otp/request", { email: emails[index] }),
				);
				const other = await t.post(
					"/api/otp/request",
					{ email: PETER.email },
					{ ip: "203.0.113.5" },
				);
				assert.equal(other.status, 200);
			},
		));

	test("a client address tries so many codes, and then not even the right one", () =>
		withTestIdgate(
			{ limits: { otpVerifyPerIp: { max: 2, perSeconds: 3600 } } },
			async (t) => {
				const jar = createCookieJar();
				const code = await requestCode(t, jar, JANA.email);
				await untilLimited(3, (index) =>
					verify(t, jar, index < 2 ? wrong(code) : code),
				);
			},
		));

	// By chance they log a line of their own, which no test may depend on.
	test("the test logger keeps every line but the one of their cleanup", async (ctx) => {
		const random = ctx.mock.method(Math, "random", () => 0);
		await withTestIdgate({}, async (t) => {
			await t.post("/api/otp/request", { email: JANA.email });
			assert.ok(random.mock.callCount() > 0, "no limit left its cleanup to chance");
			await waitFor(() => t.logger.lines.length > 0, "the line about the mail");
			t.logger.debug("[rateLimit] Cleaned up: 1 of", JANA.email);
			t.logger.warn("[rateLimit] Cleaned up: 1");
			assert.deepEqual(t.logger.lines, [
				{ level: "debug", text: "Mail sent through test (test-1)" },
				{ level: "debug", text: `[rateLimit] Cleaned up: 1 of ${JANA.email}` },
				{ level: "warn", text: "[rateLimit] Cleaned up: 1" },
			]);
		});
	});
});

describe("the access log", () => {
	/** Does everything that is recorded, and gives the records that has to leave. */
	async function useEverything(t: TestIdgate): Promise<Omit<AccessRecord, "time">[]> {
		const ip = TEST_IP;
		const { id, email } = JANA;
		const method = "code";
		const jar = createCookieJar();
		await t.post("/api/otp/request", { email: STRANGER });
		const code = await requestCode(t, jar, email);
		assert.equal((await verify(t, jar, wrong(code), ` ${email}`)).status, 401);
		assert.equal((await verify(t, jar, code)).status, 200);
		assert.deepEqual((await boot(t, jar)).identity, JANA);
		assert.equal((await t.post("/api/logout", {}, { jar })).status, 200);
		assert.equal(jar.header(), "");
		return [
			{ event: "otp_requested", email: STRANGER, ip, known: false },
			{ event: "otp_requested", email, ip, known: true },
			// As it was typed.
			{ event: "login_failed", email: ` ${email}`, ip, method, reason: "mismatch" },
			{ event: "login_ok", email, ip, id, method },
			{ event: "logout", email, ip, id },
		];
	}

	test("with logDir, a file holds every event", () =>
		withTestIdgate({}, async (t) => {
			const expected = await useEverything(t);
			assert.deepEqual(untimed(await t.log()), expected);
			assert.deepEqual(await readdir(t.dirs.log), ["access-2026-12.jsonl"]);
		}));

	test("with onAccess alone, the host gets every event and there is no file", async () => {
		const records: AccessRecord[] = [];
		const onAccess = (record: AccessRecord) => {
			records.push(record);
		};
		await withTestIdgate({ options: { logDir: null, onAccess } }, async (t) => {
			const expected = await useEverything(t);
			assert.deepEqual(untimed(records), expected);
			assert.deepEqual(await readdir(t.dirs.log), []);
		});
	});

	test("with neither, nothing is recorded and everything works", () =>
		withTestIdgate({ options: { logDir: null } }, async (t) => {
			await useEverything(t);
			await t.idgate.checkWritable();
			assert.deepEqual(await readdir(t.dirs.log), []);
		}));

	test("has the address from the header of the proxy, and cuts what was typed", () =>
		withTestIdgate({ options: { clientIpHeader: "x-real-ip" } }, async (t) => {
			const email = "x".repeat(300);
			await t.post(
				"/api/otp/verify",
				{ email, code: "1" },
				{ headers: { "x-real-ip": "203.0.113.77" } },
			);
			assert.deepEqual(untimed(await t.log()), [
				{
					event: "login_failed",
					email: "x".repeat(254),
					ip: "203.0.113.77",
					method: "code",
					reason: "no_code",
				},
			]);
		}));

	/** Makes `logDir` a file, which keeps out even who runs as root. */
	async function breakLog(t: TestIdgate): Promise<void> {
		await rm(t.dirs.log, { recursive: true });
		await writeFile(t.dirs.log, "");
	}

	test("a sign-in that cannot be recorded does not happen", () =>
		withTestIdgate({}, async (t) => {
			const jar = createCookieJar();
			const code = await requestCode(t, jar, JANA.email);
			await breakLog(t);
			const res = await verify(t, jar, code);
			assert.equal(setCookies(res).size, 0);
			// The path of the log is the operator's to know.
			await assertAnswer(res, 500, { error: "Internal Server Error" });

			const asked = await t.post("/api/otp/request", { email: JANA.email });
			assert.equal(asked.status, 500);
			assert.equal(t.transport.sent.length, 1);
		}));

	test("nor one that the host's function does not take, whatever it throws", async () => {
		for (const error of [
			new Error("no"),
			// demino would answer with the status an error has.
			Object.assign(new Error("host says no"), { status: 403 }),
		]) {
			const onAccess = async ({ event }: AccessRecord) => {
				if (event === "login_ok") throw error;
			};
			await withTestIdgate({ options: { logDir: null, onAccess } }, async (t) => {
				const jar = createCookieJar();
				const code = await requestCode(t, jar, JANA.email);
				const res = await verify(t, jar, code);
				assert.equal(setCookies(res).size, 0);
				await assertAnswer(res, 500, { error: "Internal Server Error" });
			});
		}
	});

	test("signing out happens whether or not it can be recorded", () =>
		withTestIdgate({}, async (t) => {
			const jar = await signInAs(t, JANA.email);
			await breakLog(t);
			await assertAnswer(await t.post("/api/logout", {}, { jar }), 200, {
				ok: true,
			});
			assert.equal(jar.get(cookieNames(t).session), undefined);
		}));

	test("checkWritable refuses a directory that is not one", async () => {
		const t = await createTestIdgate();
		try {
			await t.idgate.checkWritable();
			await breakLog(t);
			await assert.rejects(
				() => t.idgate.checkWritable(),
				(err) => err instanceof ConfigError && /"logDir"/.test(err.message),
			);
		} finally {
			await t.dispose();
		}
	});
});

describe("an identity source of the host", () => {
	test("that cannot answer is a 503, and nobody is signed in or out by it", async () => {
		for (const failure of [
			fails,
			async () => fails(),
			// A status of its own changes nothing.
			() => {
				throw Object.assign(new Error("gone"), { status: 404 });
			},
		]) {
			const identities = sourceOf([JANA]);
			const { byEmail, byId } = identities;
			await withTestIdgate({ options: { identities } }, async (t) => {
				const unavailable = { error: "identities_unavailable" };
				const jar = await signInAs(t, JANA.email);

				identities.byEmail = failure;
				const asked = await t.post("/api/otp/request", { email: JANA.email });
				assert.equal(setCookies(asked).size, 0);
				await assertAnswer(asked, 503, unavailable);
				assert.ok(
					t.logger.lines.some(
						({ level, text }) =>
							level === "error" && /identity source/.test(text),
					),
				);

				identities.byEmail = byEmail;
				const other = createCookieJar();
				const code = await requestCode(t, other, JANA.email);
				identities.byEmail = failure;
				const tried = await verify(t, other, code);
				assert.equal(setCookies(tried).size, 0);
				await assertAnswer(tried, 503, unavailable);

				identities.byId = failure;
				await assertAnswer(await t.fetch("/api/boot", { jar }), 503, unavailable);
				const left = await t.post("/api/logout", {}, { jar });
				assert.equal(setCookies(left).size, 0);
				await assertAnswer(left, 503, unavailable);
				// Without a session there is nothing to ask it.
				assert.equal((await boot(t)).identity, null);

				identities.byId = byId;
				assert.deepEqual((await boot(t, jar)).identity, JANA);
			});
		}
	});

	test("that answers with somebody else is read as knowing nobody", async () => {
		for (const answer of [
			{ ...JANA, kind: "agent" },
			{ ...JANA, kind: "agent", email: null },
			{ ...JANA, email: PETER.email },
			{ ...JANA, id: "not an id" },
			undefined,
		] as unknown as Identity[]) {
			const identities = sourceOf([], { byEmail: async () => answer });
			await withTestIdgate({ options: { identities } }, async (t) => {
				const res = await t.post("/api/otp/request", { email: JANA.email });
				await assertAnswer(res, 200, { ok: true });
				assert.deepEqual(
					(await t.log()).map(({ known }) => known),
					[false],
				);
				// Long enough for a mail that had been started.
				await new Promise((resolve) => setTimeout(resolve, 20));
				assert.equal(t.transport.sent.length, 0);
			});
		}
	});

	test("gives out no more than an identity holds", async () => {
		const identities = sourceOf([{ ...JANA, phone: "555 0100" } as Identity]);
		await withTestIdgate({ options: { identities } }, async (t) => {
			const jar = createCookieJar();
			const code = await requestCode(t, jar, JANA.email);
			await assertAnswer(await verify(t, jar, code), 200, {
				ok: true,
				identity: JANA,
			});
			assert.deepEqual((await boot(t, jar)).identity, JANA);
		});
	});

	test("is the one of the instance, and the files are when there is none", async () => {
		const identities = sourceOf([]);
		await withTestIdgate({ options: { identities } }, async (t) => {
			assert.equal(t.idgate.identities, identities);
		});
		await withTestIdgate({ people: DEFAULT_PEOPLE }, async (t) => {
			assert.deepEqual(await t.idgate.identities.byId(PETER.id), PETER);
		});
	});
});

describe("every JSON answer", () => {
	test("is no-store, errors included", () =>
		withTestIdgate(
			{ limits: { otpVerifyPerIp: { max: 1, perSeconds: 3600 } } },
			async (t) => {
				const send = (
					path: string,
					headers: Record<string, string>,
					body = "{}",
				) =>
					t.fetch(path, {
						method: "POST",
						body,
						headers: {
							origin: t.origin,
							"content-type": "application/json",
							"content-length": String(body.length),
							...headers,
						},
					});
				const request = "/api/otp/request";
				const answers: [number, Response][] = [
					[200, await t.fetch("/health")],
					[200, await t.fetch("/api/boot")],
					[200, await t.post(request, { email: STRANGER })],
					[200, await t.post("/api/logout", {})],
					[400, await send(request, {}, "{")],
					[401, await t.post("/api/otp/verify", {})],
					[403, await send(request, { origin: APP_ORIGIN })],
					[404, await t.fetch("/nothing.js")],
					[404, await t.fetch("/api/nothing")],
					[405, await t.fetch(request)],
					[413, await send(request, {}, `"${"x".repeat(16 * 1024)}"`)],
					[415, await send(request, { "content-type": "text/plain" })],
					[429, await t.post("/api/otp/verify", {})],
				];
				for (const [status, res] of answers) {
					const answer = await read(res);
					assert.equal(answer.status, status);
					if (status < 400 || status === 401) continue;
					const { error } = answer.body as { error?: unknown };
					assert.equal(typeof error, "string", `the text of a ${status}`);
				}
			},
		));
});
