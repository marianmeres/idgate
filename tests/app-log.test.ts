// The access log on a screen of the page: who may read it, what they get, and who is told
// where it is.
import assert from "node:assert/strict";
import { appendFile, copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, test } from "node:test";
import type { AccessRecord } from "../src/access-log.ts";
import { formatAccessLine } from "../src/access-log.ts";
import type { BootPayload } from "../src/app.ts";
import type { IdentitySource } from "../src/identity.ts";
import { ConfigError } from "../src/options.ts";
import { PEOPLE_FILE } from "../src/people-file.ts";
import { createSessionToken } from "../src/session.ts";
import { hashToken, newToken } from "../src/tokens.ts";
import type { TestIdgate, TestIdgateInput } from "./helpers.ts";
import {
	BOT,
	codeFrom,
	createCookieJar,
	createTestIdgate,
	IP_COUNTRY_DB,
	JANA,
	JANA_PASSWORD,
	PETER,
	passwordsFile,
	requestCode,
	START_MS,
	signInAs,
	sourceOf,
	TEST_IP,
	waitFor,
	withTestIdgate,
} from "./helpers.ts";

const TIME = new Date(START_MS).toISOString();
/** The file that a test instance writes to. */
const FILE = "access-2026-12.jsonl";
const LOG_URL = "https://example.com/id/log";

interface LogBody {
	records: (AccessRecord & { name?: string; country?: string })[];
	next: string | null;
}

/** An instance whose log the people of the board may read: {@link JANA}, and not {@link PETER}. */
function withLog(
	body: (t: TestIdgate) => Promise<void>,
	{ options, ...input }: TestIdgateInput = {},
): Promise<void> {
	return withTestIdgate(
		{ ...input, options: { logGroups: ["board"], ...options } },
		body,
	);
}

/** Puts `records` into the log, in place of what is there. */
async function writeLog(
	t: TestIdgate,
	records: AccessRecord[],
	name = FILE,
): Promise<void> {
	await writeFile(join(t.dirs.log, name), records.map(formatAccessLine).join(""));
}

async function readLog(
	t: TestIdgate,
	jar = createCookieJar(),
	query = "",
): Promise<LogBody> {
	const res = await t.fetch(`/api/log${query}`, { jar });
	assert.equal(res.status, 200);
	return (await res.json()) as LogBody;
}

async function assertRefused(res: Response, status: number, error: string) {
	assert.equal(res.status, status);
	assert.equal(res.headers.get("cache-control"), "no-store");
	assert.deepEqual(await res.json(), { error });
}

const bootOf = async (t: TestIdgate, jar = createCookieJar()): Promise<BootPayload> =>
	(await (await t.fetch("/api/boot", { jar })).json()) as BootPayload;

describe("without logGroups", () => {
	for (const options of [{}, { logGroups: [] }]) {
		test(`there is no route, no screen and no field: ${JSON.stringify(options)}`, () =>
			withTestIdgate(
				{
					options: { ...options, passwords: true },
					passwords: "id;password_hash\n",
				},
				async (t) => {
					const jar = createCookieJar();
					const code = await requestCode(t, jar, JANA.email);
					const verified = await t.post(
						"/api/otp/verify",
						{ email: JANA.email, code },
						{ jar },
					);
					assert.deepEqual(await verified.json(), { ok: true, identity: JANA });
					for (const path of ["/api/log", "/log", "/log/"]) {
						const res = await t.fetch(path, { jar });
						assert.equal(res.status, 404, path);
						await res.body?.cancel();
					}
					const whoami = await (await t.fetch("/api/whoami", { jar })).json();
					assert.deepEqual(Object.keys(whoami as object), [
						"contract",
						"identity",
						"loginUrl",
						"logoutUrl",
					]);
					assert.equal("logUrl" in (await bootOf(t, jar)), false);
					assert.equal("logUrl" in (await t.idgate.kit.ask(null)), false);
				},
			));
	}

	test("and with them, but no logDir, there is no instance", async () => {
		await assert.rejects(
			createTestIdgate({ options: { logGroups: ["board"], logDir: null } }),
			(err) =>
				err instanceof ConfigError &&
				/"logGroups"/.test(err.message) &&
				/"logDir"/.test(err.message),
		);
	});
});

describe("who may read it", () => {
	test("a person of a group, and nobody else", () =>
		withLog(async (t) => {
			await assertRefused(await t.fetch("/api/log"), 401, "unauthorized");
			const peter = await signInAs(t, PETER.email);
			await assertRefused(
				await t.fetch("/api/log", { jar: peter }),
				403,
				"forbidden",
			);
			const jana = await signInAs(t, JANA.email);
			const res = await t.fetch("/api/log", { jar: jana });
			assert.equal(res.status, 200);
			assert.equal(res.headers.get("cache-control"), "no-store");
			assert.deepEqual(res.headers.getSetCookie(), []);
		}));

	test("one group of several is enough, however the option writes it", () =>
		withLog(
			async (t) => {
				const { records } = await readLog(t, await signInAs(t, JANA.email));
				assert.equal(records.length, 2);
			},
			{ options: { logGroups: ["office", " Board "] } },
		));

	test("it is asked each time, so that a change of the file is enough", () =>
		withLog(async (t) => {
			const jar = await signInAs(t, JANA.email);
			await readLog(t, jar);
			await t.writeConfig(
				PEOPLE_FILE,
				"id;email;name;groups\nm-jana;jana@example.com;Jana Nová;staff\n",
			);
			await assertRefused(await t.fetch("/api/log", { jar }), 403, "forbidden");
			assert.equal("logUrl" in (await bootOf(t, jar)), false);
		}));

	test("an access token reads nothing, whatever groups its agent is in", () => {
		const token = newToken();
		const agents = `id;name;groups;token_hash\n${BOT.id};Bot;board;${hashToken(token)}\n`;
		return withLog(
			async (t) => {
				const headers = { authorization: `Bearer ${token}` };
				await assertRefused(
					await t.fetch("/api/log", { headers }),
					401,
					"unauthorized",
				);
				// Nor is the agent told of the screen.
				const answer = await t.idgate.kit.ask(headers);
				assert.equal(answer.identity?.kind, "agent");
				assert.equal("logUrl" in answer, false);
				// Nor does a session with its id help, which is one that nobody gets.
				const jar = createCookieJar();
				const session = createSessionToken(t.idgate.options, BOT.id, START_MS);
				jar.set(t.idgate.options.cookieName, session);
				await assertRefused(
					await t.fetch("/api/log", { jar }),
					401,
					"unauthorized",
				);
			},
			{ agents },
		);
	});

	test("no other origin may read the answer, not even one of the site's", () =>
		withLog(
			async (t) => {
				const jar = await signInAs(t, JANA.email);
				for (const origin of [
					"https://app.example.com",
					"https://evil.example",
				]) {
					const res = await t.fetch("/api/log", { jar, headers: { origin } });
					const names = [...res.headers.keys()];
					assert.deepEqual(
						names.filter((name) => name.startsWith("access-control-")),
						[],
					);
					await res.body?.cancel();
				}
			},
			{ options: { allowedOrigins: ["https://app.example.com"] } },
		));

	test("nothing but a GET is answered", () =>
		withLog(async (t) => {
			const jar = await signInAs(t, JANA.email);
			for (const method of ["POST", "PUT", "DELETE", "OPTIONS"]) {
				const res = await t.fetch("/api/log", { method, jar });
				assert.ok([404, 405].includes(res.status), `${method} ${res.status}`);
				await res.body?.cancel();
			}
		}));

	test("a source that cannot answer is a 503", async () => {
		let isDown = false;
		const byId: IdentitySource["byId"] = async (id) => {
			if (isDown) throw new Error("the database is gone");
			return id === JANA.id ? JANA : null;
		};
		const identities = sourceOf([JANA], { byId });
		await withLog(
			async (t) => {
				const jar = await signInAs(t, JANA.email);
				isDown = true;
				await assertRefused(
					await t.fetch("/api/log", { jar }),
					503,
					"identities_unavailable",
				);
			},
			{ options: { identities } },
		);
	});
});

describe("what it answers", () => {
	test("the records of this instance, newest first, and reading adds none", () =>
		withLog(async (t) => {
			const stranger = "nobody@example.com";
			await t.post("/api/otp/request", { email: stranger });
			const jar = await signInAs(t, JANA.email);
			for (let i = 0; i < 2; i++) {
				const body = await readLog(t, jar);
				const common = { time: TIME, ip: TEST_IP };
				assert.deepEqual(body, {
					records: [
						{
							...common,
							event: "login_ok",
							email: JANA.email,
							id: JANA.id,
							method: "code",
							name: JANA.name,
						},
						{
							...common,
							event: "otp_requested",
							email: JANA.email,
							known: true,
							name: JANA.name,
						},
						{
							...common,
							event: "otp_requested",
							email: stranger,
							known: false,
						},
					],
					next: null,
				});
			}
			assert.equal((await t.log()).length, 3);
		}));

	test("a page at a time, across the end of a month, and only what is asked for", () =>
		withLog(async (t) => {
			const jar = await signInAs(t, JANA.email);
			const failed = (n: number, time: string): AccessRecord => ({
				time,
				event: "login_failed",
				email: `${n}@example.com`,
				ip: TEST_IP,
				method: "code",
				reason: "mismatch",
			});
			const november = [1, 2].map((n) => failed(n, "2026-11-30T23:59:59.000Z"));
			const december = [3, 4].map((n) => failed(n, "2026-12-01T00:00:00.000Z"));
			await writeLog(t, november, "access-2026-11.jsonl");
			await writeLog(t, december);

			const first = await readLog(t, jar, "?limit=3");
			assert.deepEqual(
				first.records.map(({ email }) => email[0]),
				["4", "3", "2"],
			);
			assert.match(first.next ?? "", /^2026-11:\d+$/);
			const second = await readLog(t, jar, `?limit=3&before=${first.next}`);
			assert.deepEqual(second, { records: [november[0]], next: null });

			const found = await readLog(t, jar, "?q=3%40&kind=login_failed");
			assert.deepEqual(found, { records: [december[0]], next: null });
		}));

	test("a query that makes no sense is a 400", () =>
		withLog(async (t) => {
			const jar = await signInAs(t, JANA.email);
			for (const query of [
				"?limit=1000",
				"?kind=nothing",
				"?before=x",
				`?q=${"x".repeat(255)}`,
			]) {
				await assertRefused(
					await t.fetch(`/api/log${query}`, { jar }),
					400,
					"invalid_query",
				);
			}
			// Whoever may not read is not told what a good one is.
			await assertRefused(await t.fetch("/api/log?limit=0"), 401, "unauthorized");
		}));

	test("a broken line, and what a stranger typed, change nothing", () =>
		withLog(async (t) => {
			const jar = await signInAs(t, JANA.email);
			const typed: AccessRecord = {
				time: TIME,
				event: "login_failed",
				email: '<img src=x onerror="alert(1)">\n{"a":1}',
				ip: TEST_IP,
				method: "code",
				reason: "no_code",
			};
			await writeLog(t, [typed]);
			await appendFile(join(t.dirs.log, FILE), '{"time":"2026-12-18T1');
			assert.deepEqual(await readLog(t, jar), { records: [typed], next: null });
		}));

	test("a log directory that is gone is an empty log", () =>
		withLog(async (t) => {
			const jar = await signInAs(t, JANA.email);
			await rm(t.dirs.log, { recursive: true });
			assert.deepEqual(await readLog(t, jar), { records: [], next: null });
		}));

	test("a file that cannot be read is a 500 that says no more", () =>
		withLog(async (t) => {
			const jar = await signInAs(t, JANA.email);
			// Not a directory any more, which keeps out even who runs as root.
			await rm(t.dirs.log, { recursive: true });
			await writeFile(t.dirs.log, "");
			await assertRefused(
				await t.fetch("/api/log", { jar }),
				500,
				"Internal Server Error",
			);
			await rm(t.dirs.log);
			await mkdir(t.dirs.log);
		}));
});

describe("the names beside the records", () => {
	const base = { time: TIME, ip: TEST_IP } as const;

	test("are today's, of the person with the id, or else with the address", () =>
		withLog(async (t) => {
			const jar = await signInAs(t, JANA.email);
			await writeLog(t, [
				// Jana had another address then.
				{ ...base, event: "login_ok", email: "old@example.com", id: JANA.id },
				// Somebody who is gone had the address that is Peter's now.
				{ ...base, event: "login_ok", email: PETER.email, id: "m-gone" },
				// Nobody's then, and somebody's since.
				{ ...base, event: "otp_requested", email: PETER.email, known: false },
				{ ...base, event: "login_failed", email: " PETER@Example.com " },
				{ ...base, event: "login_failed", email: "nobody@example.com" },
				{ ...base, event: "login_failed", email: "not an address" },
				{ ...base, event: "login_failed", email: "" },
			]);
			const { records } = await readLog(t, jar);
			assert.deepEqual(
				records.toReversed().map(({ name }) => name ?? null),
				[JANA.name, null, PETER.name, PETER.name, null, null, null],
			);
			assert.equal("name" in (records[0] ?? {}), false);
		}));

	test("each person is looked up once, and an agent is nobody here", async () => {
		const asked: string[] = [];
		const found = sourceOf([JANA, PETER, BOT]);
		const identities = sourceOf([], {
			byEmail: (email) => {
				asked.push(email);
				return found.byEmail(email);
			},
			byId: (id) => {
				asked.push(id);
				return found.byId(id);
			},
		});
		await withLog(
			async (t) => {
				const jar = await signInAs(t, JANA.email);
				const { email } = PETER;
				await writeLog(t, [
					{ ...base, event: "logout", email, id: PETER.id },
					{ ...base, event: "login_ok", email, id: PETER.id },
					{ ...base, event: "otp_requested", email, known: true },
					{ ...base, event: "otp_requested", email, known: true },
					{ ...base, event: "logout", email: "", id: BOT.id },
				]);
				asked.length = 0;
				const { records } = await readLog(t, jar);
				assert.deepEqual(asked.sort(), [BOT.id, JANA.id, PETER.id, email].sort());
				assert.equal(records[0]?.name, undefined);
				assert.equal(records.filter(({ name }) => name === PETER.name).length, 4);
			},
			{ options: { identities } },
		);
	});
});

describe("logUrl", () => {
	test("is in every answer about a reader, and in none about anybody else", async () => {
		const passwords = await passwordsFile({
			[JANA.id]: JANA_PASSWORD,
			[PETER.id]: JANA_PASSWORD,
		});
		await withLog(
			async (t) => {
				for (const [person, logUrl] of [
					[JANA, LOG_URL],
					[PETER, undefined],
				] as const) {
					const { email } = person;
					const jar = createCookieJar();
					const code = await requestCode(t, jar, email);
					const answers = [
						await t.post("/api/otp/verify", { email, code }, { jar }),
						await t.post(
							"/api/password/verify",
							{ email, password: JANA_PASSWORD },
							{ jar },
						),
						await t.fetch("/api/boot", { jar }),
						await t.fetch("/api/whoami", { jar }),
					];
					for (const res of answers) {
						assert.equal(res.status, 200);
						const body = (await res.json()) as Record<string, unknown>;
						assert.deepEqual(body.identity, person);
						assert.equal(body.logUrl, logUrl);
						assert.equal("logUrl" in body, logUrl !== undefined);
					}
					const answer = await t.idgate.kit.ask({ cookie: jar.header() });
					assert.equal(answer.logUrl, logUrl);
					assert.equal("logUrl" in answer, logUrl !== undefined);
				}
				assert.equal("logUrl" in (await bootOf(t)), false);
				assert.equal("logUrl" in (await t.idgate.kit.ask(null)), false);
			},
			{ passwords, options: { passwords: true } },
		);
	});

	test("is the public address of the screen, at the root too", async () => {
		for (const [publicUrl, logUrl] of [
			["https://id.example.com", "https://id.example.com/log"],
			["https://example.com/docs/id", "https://example.com/docs/id/log"],
		] as const) {
			await withLog(
				async (t) => {
					const cookie = (await signInAs(t, JANA.email)).header();
					assert.equal((await t.idgate.kit.ask({ cookie })).logUrl, logUrl);
				},
				{ publicUrl },
			);
		}
	});
});

describe("the countries beside the records", () => {
	const recordFrom = (ip: string): AccessRecord => ({
		time: TIME,
		event: "login_failed",
		email: "nobody@example.com",
		ip,
	});
	const AUSTRALIAN = recordFrom("1.0.0.1");

	/** The lines that say something of the database. */
	const saidOf = (t: TestIdgate) =>
		t.logger.lines.filter(({ text }) => text.includes("IP countries"));

	test("are those of the public addresses, also of records from before", () =>
		withLog(
			async (t) => {
				const jar = await signInAs(t, JANA.email);
				const places = ["1.0.0.1", "1.0.16.1", "192.168.1.1", "unknown"];
				await writeLog(t, places.map(recordFrom));
				const { records } = await readLog(t, jar);
				assert.deepEqual(records.toReversed(), [
					{ ...recordFrom("1.0.0.1"), country: "AU" },
					{ ...recordFrom("1.0.16.1"), country: "JP" },
					recordFrom("192.168.1.1"),
					recordFrom("unknown"),
				]);
				assert.deepEqual(saidOf(t), []);
			},
			{ options: { ipCountryDb: IP_COUNTRY_DB } },
		));

	test("are none without the option", () =>
		withLog(async (t) => {
			const jar = await signInAs(t, JANA.email);
			await writeLog(t, [AUSTRALIAN]);
			const { records } = await readLog(t, jar);
			assert.deepEqual(records, [AUSTRALIAN]);
		}));

	test("are none while there is no database, which only a reader finds out", async () => {
		const options = { ipCountryDb: "" };
		await withTestIdgate({}, async ({ dirs }) => {
			// In a directory that is there as long as the instance below.
			options.ipCountryDb = join(dirs.config, "ipinfo_lite.mmdb");
			await withLog(
				async (t) => {
					const peter = await signInAs(t, PETER.email);
					for (const jar of [peter, createCookieJar()]) {
						const res = await t.fetch("/api/log", { jar });
						assert.ok([401, 403].includes(res.status));
						await res.body?.cancel();
					}
					const jar = await signInAs(t, JANA.email);
					await t.fetch("/api/log?limit=0", { jar });
					assert.deepEqual(saidOf(t), []);

					await writeLog(t, [AUSTRALIAN]);
					for (let i = 0; i < 3; i++) {
						const { records } = await readLog(t, jar);
						assert.deepEqual(records, [AUSTRALIAN]);
					}
					assert.deepEqual(
						saidOf(t).map(({ level }) => level),
						["warn"],
					);

					await copyFile(IP_COUNTRY_DB, options.ipCountryDb);
					const { records } = await readLog(t, jar);
					assert.deepEqual(records, [{ ...AUSTRALIAN, country: "AU" }]);
				},
				{ options },
			);
		});
	});

	test("are not in the files, and signing in is the same whatever there is", async () => {
		const files = new Set<string>();
		for (const ipCountryDb of [
			null,
			IP_COUNTRY_DB,
			"/nonexistent",
			import.meta.filename,
		]) {
			await withLog(
				async (t) => {
					const jar = createCookieJar();
					const init = { jar, ip: "1.0.0.1" };
					const { email } = JANA;
					await t.post("/api/otp/request", { email }, init);
					await waitFor(() => t.transport.sent.length > 0, "the code");
					const code = codeFrom(t.transport.sent.at(-1));
					const res = await t.post("/api/otp/verify", { email, code }, init);
					assert.equal(res.status, 200);
					await res.body?.cancel();
					const { records } = await readLog(t, jar);
					assert.equal(records.length, 2);
					files.add(await readFile(join(t.dirs.log, FILE), "utf8"));
				},
				{ options: { ipCountryDb } },
			);
		}
		assert.equal(files.size, 1);
	});
});
