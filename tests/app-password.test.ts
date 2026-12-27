// Signing in with a password: the route, what it tells and does not tell, its limits, and
// which ways to sign in an instance has.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { AccessRecord } from "../src/access-log.ts";
import type { BootPayload } from "../src/app.ts";
import { ConfigError } from "../src/options.ts";
import { PASSWORDS_FILE } from "../src/passwords-file.ts";
import { PEOPLE_FILE } from "../src/people-file.ts";
import type { CookieJar, TestIdgate, TestIdgateInput } from "./helpers.ts";
import {
	createCookieJar,
	createTestIdgate,
	JANA,
	JANA_PASSWORD,
	PETER,
	passwordHashOf,
	passwordsFile,
	requestCode,
	START_MS,
	setCookies,
	sourceOf,
	TEST_IP,
	withTestIdgate,
} from "./helpers.ts";

const STRANGER = "nobody@example.com";
const APP_ORIGIN = "https://app.example.com";
const ROUTE = "/api/password/verify";
const WRONG = `${JANA_PASSWORD}?`;
const method = "password";

/** An instance where people sign in with a code or a password, and Jana has a password. */
async function withPasswords(
	body: (t: TestIdgate) => Promise<void>,
	input: TestIdgateInput = {},
): Promise<void> {
	await withTestIdgate(
		{
			passwords: await passwordsFile({ [JANA.id]: JANA_PASSWORD }),
			...input,
			options: { passwords: true, ...input.options },
		},
		body,
	);
}

function tryPassword(
	t: TestIdgate,
	email: string,
	password: unknown,
	init: { jar?: CookieJar; ip?: string } = {},
): Promise<Response> {
	return t.post(ROUTE, { email, password }, init);
}

/** The status and the JSON of an answer, which must not be one that may be stored. */
async function read(res: Response): Promise<{ status: number; body: unknown }> {
	assert.equal(res.headers.get("content-type"), "application/json");
	assert.equal(res.headers.get("cache-control"), "no-store");
	return { status: res.status, body: await res.json() };
}

async function assertAnswer(res: Response, status: number, body: unknown): Promise<void> {
	assert.deepEqual(await read(res), { status, body });
}

/** An answer that says no more than that the two do not go together. */
async function assertRefused(res: Response): Promise<void> {
	assert.equal(setCookies(res).size, 0);
	await assertAnswer(res, 401, { ok: false });
}

async function boot(t: TestIdgate, jar?: CookieJar): Promise<BootPayload> {
	const { status, body } = await read(await t.fetch("/api/boot", { jar }));
	assert.equal(status, 200);
	return body as BootPayload;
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
	describe(`a password at ${publicUrl}`, () => {
		test("signs its person in, with the session that a code gives", () =>
			withPasswords(
				async (t) => {
					const name = t.idgate.options.cookieName;
					const jar = createCookieJar();
					const res = await tryPassword(
						t,
						" Jana@Example.com ",
						JANA_PASSWORD,
						{
							jar,
						},
					);
					const cookies = setCookies(res);
					assert.deepEqual([...cookies.keys()], [name]);
					assert.deepEqual(cookies.get(name)?.attributes, {
						"max-age": String(30 * 24 * 3600),
						path: "/",
						secure: "",
						httponly: "",
						samesite: "Lax",
					});
					await assertAnswer(res, 200, { ok: true, identity: JANA });

					assert.deepEqual((await boot(t, jar)).identity, JANA);
					const whoami = await t.fetch("/api/whoami", { jar });
					const { identity } = (await whoami.json()) as { identity: unknown };
					assert.deepEqual(identity, JANA);

					// A code gives the same cookie, but for the token in it.
					const other = createCookieJar();
					const code = await requestCode(t, other, JANA.email);
					const withCode = await t.post(
						"/api/otp/verify",
						{ email: JANA.email, code },
						{ jar: other },
					);
					assert.deepEqual(
						setCookies(withCode).get(name)?.attributes,
						cookies.get(name)?.attributes,
					);

					assert.equal((await t.post("/api/logout", {}, { jar })).status, 200);
					assert.equal((await boot(t, jar)).identity, null);
					const { email, id } = JANA;
					const ip = TEST_IP;
					assert.deepEqual(untimed(await t.log()), [
						{ event: "login_ok", email, ip, id, method },
						{ event: "otp_requested", email, ip, known: true },
						{ event: "login_ok", email, ip, id, method: "code" },
						{ event: "logout", email, ip, id },
					]);
					// Nothing but the mail that went out.
					assert.deepEqual(
						t.logger.lines.filter(({ level }) => level !== "debug"),
						[],
					);
				},
				{ publicUrl },
			));
	});
}

describe("a password that is refused", () => {
	test("gets one answer, whether it is wrong, there is none, or the address is nobody's", () =>
		withPasswords(async (t) => {
			const answers: { headers: string[]; text: string }[] = [];
			for (const [email, password] of [
				[JANA.email, WRONG],
				[PETER.email, JANA_PASSWORD],
				[STRANGER, JANA_PASSWORD],
			] as const) {
				const res = await tryPassword(t, email, password);
				assert.equal(res.status, 401);
				assert.equal(setCookies(res).size, 0);
				answers.push({
					headers: [...res.headers].map(([name, value]) => `${name}: ${value}`),
					text: await res.text(),
				});
			}
			assert.equal(answers[0]?.text, '{"ok":false}');
			assert.deepEqual(answers[1], answers[0]);
			assert.deepEqual(answers[2], answers[0]);

			// The log is the operator's, and says which it was.
			const ip = TEST_IP;
			const event = "login_failed";
			assert.deepEqual(untimed(await t.log()), [
				{ event, email: JANA.email, ip, method, reason: "mismatch" },
				{ event, email: PETER.email, ip, method, reason: "no_password" },
				{ event, email: STRANGER, ip, method, reason: "unknown" },
			]);
		}));

	test("is every password but the one, as it was typed", () =>
		withPasswords(async (t) => {
			for (const password of [
				"",
				" ",
				` ${JANA_PASSWORD}`,
				`${JANA_PASSWORD} `,
				JANA_PASSWORD.toUpperCase(),
				JANA_PASSWORD.slice(1),
				await passwordHashOf(JANA_PASSWORD),
			]) {
				await assertRefused(await tryPassword(t, JANA.email, password));
			}
			const res = await tryPassword(t, JANA.email, JANA_PASSWORD);
			assert.equal(res.status, 200);
		}));

	test("is what is no text, or is not there at all", () =>
		withPasswords(
			async (t) => {
				for (const password of [
					undefined,
					null,
					0,
					true,
					[],
					[JANA_PASSWORD],
					{},
				]) {
					await assertRefused(await tryPassword(t, JANA.email, password));
				}
				// In another field it is not the password either.
				const res = await t.post(ROUTE, {
					email: JANA.email,
					code: JANA_PASSWORD,
				});
				await assertRefused(res);
				const reasons = (await t.log()).map(({ reason }) => reason);
				assert.deepEqual([...new Set(reasons)], ["mismatch"]);
			},
			{ limits: { passwordPerEmail: { max: 20, perSeconds: 3600 } } },
		));

	test("is the right one for another address", async () =>
		withPasswords(
			async (t) => {
				await assertRefused(await tryPassword(t, PETER.email, JANA_PASSWORD));
				const res = await tryPassword(t, PETER.email, "what only peter knows");
				await assertAnswer(res, 200, { ok: true, identity: PETER });
				await assertRefused(
					await tryPassword(t, JANA.email, "what only peter knows"),
				);
			},
			{
				passwords: await passwordsFile({
					[JANA.id]: JANA_PASSWORD,
					[PETER.id]: "what only peter knows",
				}),
			},
		));
});

describe("the passwords file", () => {
	test("is read at every sign-in: a new hash counts at once, and the old one is gone", () =>
		withPasswords(async (t) => {
			const jar = createCookieJar();
			assert.equal(
				(await tryPassword(t, JANA.email, JANA_PASSWORD, { jar })).status,
				200,
			);
			const next = "another one, set by the operator";
			await t.writeConfig(PASSWORDS_FILE, await passwordsFile({ [JANA.id]: next }));
			await assertRefused(await tryPassword(t, JANA.email, JANA_PASSWORD));
			assert.equal((await tryPassword(t, JANA.email, next)).status, 200);
			// A session that began with the old one goes on: it ends with the person's row.
			assert.deepEqual((await boot(t, jar)).identity, JANA);

			await t.writeConfig(PASSWORDS_FILE, "id;password_hash\n");
			await assertRefused(await tryPassword(t, JANA.email, next));
			assert.equal((await t.log()).at(-1)?.reason, "no_password");
		}));

	test("lets nobody in who is not in the people file, whatever it holds", () =>
		withPasswords(async (t) => {
			await t.writeConfig(PEOPLE_FILE, "id;email\nm-peter;peter@example.com\n");
			await assertRefused(await tryPassword(t, JANA.email, JANA_PASSWORD));
			assert.equal((await t.log()).at(-1)?.reason, "unknown");
			// The row that is nobody's now is said once, without what it holds.
			const warnings = t.logger.lines.filter(({ level }) => level === "warn");
			assert.equal(warnings.length, 1);
			assert.match(warnings[0]?.text ?? "", /the id is no person's in people\.csv/);
			assert.ok(!warnings[0]?.text.includes(JANA.id));
		}));

	test("when it is missing, lets nobody in and says so once", () =>
		withTestIdgate({ options: { passwords: true } }, async (t) => {
			for (let i = 0; i < 2; i++) {
				await assertRefused(await tryPassword(t, JANA.email, JANA_PASSWORD));
			}
			assert.deepEqual(
				(await t.log()).map(({ reason }) => reason),
				["no_password", "no_password"],
			);
			assert.equal(t.logger.lines.length, 1);
			assert.match(
				t.logger.lines[0]?.text ?? "",
				/passwords\.csv does not exist; nobody can sign in with a password/,
			);
		}));

	test("cannot be fetched", () =>
		withPasswords(async (t) => {
			for (const path of [
				`/${PASSWORDS_FILE}`,
				`/public/${PASSWORDS_FILE}`,
				`/public/..%2F${PASSWORDS_FILE}`,
				`/assets/..%2F${PASSWORDS_FILE}`,
			]) {
				const res = await t.fetch(path);
				assert.equal(res.status, 404, path);
				assert.ok(!(await res.text()).includes("scrypt"), path);
			}
		}));
});

describe("a password is kept to the request", () => {
	test("no log, no record and no answer has it, right or wrong", async () => {
		const records: AccessRecord[] = [];
		const onAccess = (record: AccessRecord) => {
			records.push(record);
		};
		const tried = [JANA_PASSWORD, WRONG, "what somebody typed for nobody"];
		await withPasswords(
			async (t) => {
				const answers = [
					await tryPassword(t, JANA.email, tried[0]),
					await tryPassword(t, JANA.email, tried[1]),
					await tryPassword(t, STRANGER, tried[2]),
					// One that fails on the way: the address is none.
					await tryPassword(t, "jana", tried[2]),
				];
				assert.deepEqual(
					answers.map(({ status }) => status),
					[200, 401, 401, 400],
				);
				const said = [
					...(await Promise.all(answers.map((res) => res.text()))),
					...answers.map((res) => JSON.stringify([...res.headers])),
					JSON.stringify(t.logger.lines),
					JSON.stringify(await t.log()),
					JSON.stringify(records),
				].join("\n");
				const hash = await passwordHashOf(JANA_PASSWORD);
				for (const secret of [...tried, hash]) {
					assert.ok(!said.includes(secret), secret);
				}
				assert.equal(records.length, 3);
			},
			{ options: { onAccess } },
		);
	});
});

describe("the ways to sign in", () => {
	test("without passwords there is a code and nothing else", async () =>
		withTestIdgate(
			{ passwords: await passwordsFile({ [JANA.id]: JANA_PASSWORD }) },
			async (t) => {
				assert.deepEqual((await boot(t)).signInWith, ["code"]);
				const res = await tryPassword(t, JANA.email, JANA_PASSWORD);
				assert.equal(setCookies(res).size, 0);
				await assertAnswer(res, 404, { error: "Not Found" });
				assert.deepEqual(await t.log(), []);
				assert.deepEqual(t.logger.lines, [], "the file is not read");
			},
		));

	test("with both, the page starts with the code, and either lets a person in", () =>
		withPasswords(async (t) => {
			assert.deepEqual((await boot(t)).signInWith, ["code", "password"]);
			const jar = createCookieJar();
			const code = await requestCode(t, jar, PETER.email);
			const withCode = await t.post(
				"/api/otp/verify",
				{ email: PETER.email, code },
				{ jar },
			);
			assert.equal(withCode.status, 200);
			assert.equal((await tryPassword(t, JANA.email, JANA_PASSWORD)).status, 200);
		}));

	test("without mail there is a password and nothing else", () =>
		withPasswords(
			async (t) => {
				assert.equal(t.idgate.options.mail, null);
				assert.deepEqual((await boot(t)).signInWith, ["password"]);
				for (const path of ["/api/otp/request", "/api/otp/verify"]) {
					const res = await t.post(path, { email: JANA.email, code: "000000" });
					assert.equal(setCookies(res).size, 0);
					await assertAnswer(res, 404, { error: "Not Found" });
				}
				const jar = createCookieJar();
				const res = await tryPassword(t, JANA.email, JANA_PASSWORD, { jar });
				await assertAnswer(res, 200, { ok: true, identity: JANA });
				assert.deepEqual((await boot(t, jar)).identity, JANA);
				assert.equal(t.transport.sent.length, 0);
				assert.deepEqual(t.logger.lines, []);
			},
			{ options: { mail: null } },
		));

	test("with neither there is no instance", async () => {
		for (const options of [{ mail: null }, { mail: undefined, passwords: false }]) {
			await assert.rejects(createTestIdgate({ options }), (err: unknown) => {
				assert.ok(err instanceof ConfigError, String(err));
				assert.match(
					err.message,
					/^Option "mail" is required unless "passwords"/,
				);
				return true;
			});
		}
	});
});

describe("where a password may come from", () => {
	const input = { options: { allowedOrigins: [APP_ORIGIN] } };

	test("only the page of idgate itself", () =>
		withPasswords(async (t) => {
			const body = { email: JANA.email, password: JANA_PASSWORD };
			for (const origin of [
				"https://evil.example",
				"http://example.com",
				APP_ORIGIN,
				"null",
			]) {
				const res = await t.post(ROUTE, body, { headers: { origin } });
				assert.equal(res.headers.get("access-control-allow-origin"), null);
				assert.equal(setCookies(res).size, 0);
				await assertAnswer(res, 403, { error: "Origin not allowed" });
			}
			const text = JSON.stringify(body);
			const without = await t.fetch(ROUTE, {
				method: "POST",
				body: text,
				headers: {
					"content-type": "application/json",
					"content-length": String(text.length),
				},
			});
			await assertAnswer(without, 403, { error: "Origin not allowed" });
			assert.deepEqual(await t.log(), []);
		}, input));

	test("only a POST with a JSON object that has an address", () =>
		withPasswords(async (t) => {
			const get = await t.fetch(ROUTE);
			assert.equal(get.status, 405);
			assert.equal(get.headers.get("allow"), "POST");
			await get.body?.cancel();

			const form = await t.fetch(ROUTE, {
				method: "POST",
				body: `email=${JANA.email}&password=${JANA_PASSWORD}`,
				headers: {
					origin: t.origin,
					"content-type": "application/x-www-form-urlencoded",
				},
			});
			assert.equal(form.status, 415);
			await form.body?.cancel();

			for (const body of [[], "text", null]) {
				assert.equal((await t.post(ROUTE, body)).status, 400);
			}
			for (const email of [undefined, "", "jana", 7, ["jana@example.com"]]) {
				const res = await t.post(ROUTE, { email, password: JANA_PASSWORD });
				await assertAnswer(res, 400, { error: "invalid_email" });
			}
			assert.deepEqual(await t.log(), []);
		}));

	test("a header with a token means nothing to it", () =>
		withPasswords(async (t) => {
			const res = await t.post(
				ROUTE,
				{ email: JANA.email },
				{ headers: { authorization: `Bearer ${JANA_PASSWORD}` } },
			);
			await assertRefused(res);
		}));
});

describe("the limits of passwords", () => {
	/** The statuses of `times` requests. The last one has to be over the limit. */
	async function untilLimited(
		times: number,
		send: (index: number) => Promise<Response>,
	): Promise<void> {
		for (let index = 0; index < times; index++) {
			const res = await send(index);
			const isLast = index === times - 1;
			assert.equal(res.status === 429, isLast, `request ${index}: ${res.status}`);
			if (!isLast) {
				await res.body?.cancel();
				continue;
			}
			assert.ok(Number(res.headers.get("retry-after")) >= 1);
			assert.equal(setCookies(res).size, 0);
			await assertAnswer(res, 429, { error: "Too Many Requests" });
		}
	}

	test("an address gets five tries an hour, known or not, from wherever", () =>
		withPasswords(
			async (t) => {
				assert.equal(t.idgate.options.limits.passwordPerEmail.max, 5);
				for (const email of [JANA.email, STRANGER]) {
					await untilLimited(6, (index) =>
						tryPassword(t, index % 2 ? email.toUpperCase() : email, WRONG, {
							ip: `203.0.113.${index}`,
						}),
					);
				}
				// Over the limit not even the right one is looked at, and nothing is recorded.
				const records = (await t.log()).length;
				const res = await tryPassword(t, JANA.email, JANA_PASSWORD);
				assert.equal(res.status, 429);
				assert.equal((await t.log()).length, records);
				// Another address is not held up by it.
				assert.equal((await tryPassword(t, PETER.email, WRONG)).status, 401);
			},
			{ limits: { passwordPerEmail: undefined, passwordPerIp: undefined } },
		));

	test("a client address gets so many tries, whoever they are for", () =>
		withPasswords(
			async (t) => {
				const emails = [JANA.email, STRANGER, JANA.email];
				await untilLimited(3, (index) =>
					tryPassword(
						t,
						emails[index] ?? "",
						index < 2 ? WRONG : JANA_PASSWORD,
					),
				);
				const other = await tryPassword(t, JANA.email, JANA_PASSWORD, {
					ip: "203.0.113.5",
				});
				assert.equal(other.status, 200);
			},
			{ limits: { passwordPerIp: { max: 2, perSeconds: 3600 } } },
		));

	test("what is no address counts against the client address, and no person's tries", () =>
		withPasswords(
			async (t) => {
				await untilLimited(3, () => tryPassword(t, "jana", WRONG));
			},
			{
				limits: {
					passwordPerIp: { max: 2, perSeconds: 3600 },
					passwordPerEmail: { max: 1, perSeconds: 3600 },
				},
			},
		));

	test("are apart from those of the codes", () =>
		withPasswords(
			async (t) => {
				const jar = createCookieJar();
				const code = await requestCode(t, jar, JANA.email);
				await untilLimited(2, () => tryPassword(t, JANA.email, WRONG));
				// The code still lets her in, from the same address.
				const res = await t.post(
					"/api/otp/verify",
					{ email: JANA.email, code },
					{ jar },
				);
				assert.equal(res.status, 200);
			},
			{
				limits: {
					passwordPerEmail: { max: 1, perSeconds: 3600 },
					otpRequestPerEmail: { max: 1, perSeconds: 3600 },
					otpVerifyPerIp: { max: 1, perSeconds: 3600 },
				},
			},
		));
});

describe("many passwords at once", () => {
	test("are checked one at a time, and what cannot wait is told to come back", () =>
		withPasswords(
			async (t) => {
				// More than the one that is checked and the sixteen that may wait.
				const answers = await Promise.all(
					Array.from({ length: 24 }, (_, index) =>
						tryPassword(t, `somebody-${index}@example.com`, WRONG),
					),
				);
				const statuses = answers.map(({ status }) => status);
				const busy = answers.filter(({ status }) => status === 503);
				assert.ok(busy.length >= 1, statuses.join(" "));
				assert.equal(
					statuses.filter((status) => status === 401).length,
					24 - busy.length,
					statuses.join(" "),
				);
				for (const res of busy) {
					assert.equal(setCookies(res).size, 0);
					await assertAnswer(res, 503, { error: "passwords_busy" });
				}
				// Only what was checked is in the log, and then there is room again.
				assert.equal((await t.log()).length, 24 - busy.length);
				assert.equal(
					(await tryPassword(t, JANA.email, JANA_PASSWORD)).status,
					200,
				);
				// What an app asks is not a part of the queue.
				assert.equal((await t.fetch("/api/whoami")).status, 200);
			},
			{ limits: { passwordPerIp: { max: 100, perSeconds: 3600 } } },
		));
});

describe("an identity source of the host's own", () => {
	const people = [JANA, PETER];

	test("says what a password is known by, and is never given the password", async () => {
		const hash = await passwordHashOf(JANA_PASSWORD);
		const asked: unknown[][] = [];
		const identities = sourceOf(people, {
			async passwordHashByEmail(...args) {
				asked.push(args);
				return args[0] === JANA.email ? hash : null;
			},
		});
		await withTestIdgate({ options: { identities, passwords: true } }, async (t) => {
			const res = await tryPassword(t, " JANA@example.com", JANA_PASSWORD);
			await assertAnswer(res, 200, { ok: true, identity: JANA });
			await assertRefused(await tryPassword(t, JANA.email, WRONG));
			await assertRefused(await tryPassword(t, PETER.email, JANA_PASSWORD));
			await assertRefused(await tryPassword(t, STRANGER, JANA_PASSWORD));
			// Asked for every address alike, with the address as idgate writes it.
			assert.deepEqual(asked, [
				[JANA.email],
				[JANA.email],
				[PETER.email],
				[STRANGER],
			]);
			assert.deepEqual(
				(await t.log()).map(({ reason }) => reason),
				[undefined, "mismatch", "no_password", "unknown"],
			);
		});
	});

	test("a hash for an address that it calls nobody's lets nobody in", async () => {
		const hash = await passwordHashOf(JANA_PASSWORD);
		const identities = sourceOf([PETER], { passwordHashByEmail: async () => hash });
		await withTestIdgate({ options: { identities, passwords: true } }, async (t) => {
			await assertRefused(await tryPassword(t, JANA.email, JANA_PASSWORD));
			assert.equal((await t.log()).at(-1)?.reason, "unknown");
		});
	});

	test("what it gives that is no hash is no password, and is not repeated", async () => {
		for (const given of [JANA_PASSWORD, "", 7, {}, "scrypt:ln=1:r=1:p=1:AAAA:AAAA"]) {
			const identities = sourceOf(people, {
				passwordHashByEmail: async () => given as string,
			});
			const options = { identities, passwords: true };
			await withTestIdgate({ options }, async (t) => {
				await assertRefused(await tryPassword(t, JANA.email, JANA_PASSWORD));
				assert.equal((await t.log()).at(-1)?.reason, "no_password");
				assert.deepEqual(
					t.logger.lines.map(({ level, text }) => [level, text]),
					[
						[
							"warn",
							"The identity source gave what is not a password hash for a person",
						],
					],
				);
			});
		}
	});

	test("one that has nothing to say gives `null` or nothing", async () => {
		for (const given of [null, undefined]) {
			const identities = sourceOf(people, {
				passwordHashByEmail: async () => given as null,
			});
			const options = { identities, passwords: true };
			await withTestIdgate({ options }, async (t) => {
				await assertRefused(await tryPassword(t, JANA.email, JANA_PASSWORD));
				assert.deepEqual(t.logger.lines, []);
			});
		}
	});

	test("one that cannot answer is a 503, and nobody is refused for it", async () => {
		const hash = await passwordHashOf(JANA_PASSWORD);
		for (const broken of [
			{ passwordHashByEmail: fails, byEmail: async () => JANA },
			{ passwordHashByEmail: async () => hash, byEmail: fails },
		]) {
			const identities = sourceOf(people, broken);
			const options = { identities, passwords: true };
			await withTestIdgate({ options }, async (t) => {
				const res = await tryPassword(t, JANA.email, JANA_PASSWORD);
				assert.equal(setCookies(res).size, 0);
				await assertAnswer(res, 503, { error: "identities_unavailable" });
				assert.deepEqual(await t.log(), []);
				assert.deepEqual(t.logger.lines[0], {
					level: "error",
					text: "The identity source cannot answer: the directory service is down",
				});
				assert.ok(!JSON.stringify(t.logger.lines).includes(JANA_PASSWORD));
			});
		}
	});

	test("one without the lookup cannot be used with passwords", async () => {
		const options = { identities: sourceOf(people), passwords: true };
		await assert.rejects(createTestIdgate({ options }), (err: unknown) => {
			assert.ok(err instanceof ConfigError, String(err));
			assert.match(
				err.message,
				/^Option "identities" must have a passwordHashByEmail/,
			);
			return true;
		});
	});
});

describe("a sign-in that cannot be recorded", () => {
	test("does not happen, with a password as with a code", () =>
		withPasswords(
			async (t) => {
				const res = await tryPassword(t, JANA.email, JANA_PASSWORD);
				assert.equal(setCookies(res).size, 0);
				await assertAnswer(res, 500, { error: "Internal Server Error" });
			},
			{
				options: {
					logDir: null,
					onAccess: async () => {
						throw new Error("the host's log is full");
					},
				},
			},
		));
});
