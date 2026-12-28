/**
 * What the tests of the app share: an instance over temporary directories, with a clock the
 * test moves, a mail transport and a logger that keep what they get, and small limits; a
 * cookie jar that stands in for a browser; and a reader of the access log.
 */

import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { DeminoServeInfo } from "@marianmeres/demino";
import type { EmailTransport, SendOptions } from "@marianmeres/send-email";
import type { AccessRecord } from "../src/access-log.ts";
import { AGENTS_FILE } from "../src/agents-file.ts";
import type { Idgate } from "../src/app.ts";
import { createIdgate } from "../src/app.ts";
import type { IdentitySource } from "../src/identity.ts";
import type { Identity } from "../src/kit.ts";
import type { IdgateLogger, IdgateOptions, LimitOptions } from "../src/options.ts";
import { hashPassword } from "../src/passwords.ts";
import { PASSWORDS_FILE } from "../src/passwords-file.ts";
import { PEOPLE_FILE } from "../src/people-file.ts";
import { hashToken } from "../src/tokens.ts";

/** Stands in for the built page: `index.html`, `favicon.svg` and one file of `assets/`. */
export const CLIENT_DIR = join(import.meta.dirname, "fixtures/client");

/** A small IP database: `1.0.0.1` is in Australia, and `1.0.16.1` in Japan. */
export const IP_COUNTRY_DB = join(
	import.meta.dirname,
	"fixtures/ip-country/ipinfo_lite_sample.mmdb",
);

/** Where the clock of every test instance starts: 2026-12-18 12:00 UTC. */
export const START_MS = Date.UTC(2026, 11, 18, 12, 0, 0);

/** The people of {@link DEFAULT_PEOPLE}, as idgate describes them. */
export const JANA: Identity & { email: string } = {
	id: "m-jana",
	kind: "person",
	email: "jana@example.com",
	name: "Jana Nová",
	groups: ["board"],
};
export const PETER: Identity & { email: string } = {
	id: "m-peter",
	kind: "person",
	email: "peter@example.com",
	name: "Peter",
	groups: [],
};

/** An agent, as idgate describes the one of {@link agentsFile}. */
export const BOT: Identity = {
	id: "a-deploy",
	kind: "agent",
	email: null,
	name: "Deploy bot",
	groups: ["ops"],
};

/** An agents file with {@link BOT} in it, whose access token is `token`. */
export function agentsFile(token: string): string {
	return `id;name;groups;token_hash\na-deploy;Deploy bot;ops;${hashToken(token)}\n`;
}

/** The password of {@link JANA} in the tests that give her one. */
export const JANA_PASSWORD = "a password of the tests alone";

const hashes = new Map<string, Promise<string>>();

/** A hash of `password`: the same one each time, because making one takes a while. */
export function passwordHashOf(password: string): Promise<string> {
	let hash = hashes.get(password);
	if (hash === undefined) {
		hash = hashPassword(password);
		hashes.set(password, hash);
	}
	return hash;
}

/** A passwords file in which each id of `passwords` has the hash of its password. */
export async function passwordsFile(passwords: Record<string, string>): Promise<string> {
	let text = "id;password_hash\n";
	for (const [id, password] of Object.entries(passwords)) {
		text += `${id};${await passwordHashOf(password)}\n`;
	}
	return text;
}

/** The people file of a test instance, unless the test gives its own. */
export const DEFAULT_PEOPLE = `id;email;name;groups
m-jana;jana@example.com;Jana Nová;board
m-peter;peter@example.com;Peter;
`;

/** A source over a list, whose lookups a test may replace. */
export function sourceOf(
	identities: Identity[],
	overrides: Partial<IdentitySource> = {},
): IdentitySource {
	return {
		byEmail: async (email) => identities.find((i) => i.email === email) ?? null,
		byId: async (id) => identities.find((i) => i.id === id) ?? null,
		...overrides,
	};
}

/** Where a test's request comes from, unless it says otherwise. */
export const TEST_IP = "198.51.100.10";

/** A clock that moves only when the test moves it. */
export interface TestClock {
	now(): number;
	advance(ms: number): void;
}

export function createClock(start: number = START_MS): TestClock {
	let ms = start;
	return {
		now: () => ms,
		advance: (by) => {
			ms += by;
		},
	};
}

/**
 * Keeps every message from the moment `send` is called. A send that is held stays pending
 * until `release()`, and one that is made while `failing` rejects.
 */
export interface TestTransport extends EmailTransport {
	/** Every message handed over, in order, whatever became of it. */
	sent: SendOptions[];
	/** How many sends are over, well or not. */
	settled: number;
	failing: boolean;
	hold(): void;
	release(): void;
}

export function createTestTransport(): TestTransport {
	let gate = Promise.withResolvers<void>();
	gate.resolve();
	const transport: TestTransport = {
		name: "test",
		sent: [],
		settled: 0,
		failing: false,
		async send(message) {
			const externalId = `test-${transport.sent.push(message)}`;
			await gate.promise;
			transport.settled++;
			if (transport.failing) throw new Error("the test transport sends nothing");
			return { externalId };
		},
		hold() {
			gate = Promise.withResolvers<void>();
		},
		release() {
			gate.resolve();
		},
	};
	return transport;
}

/**
 * What demino's `rateLimit` logs, by chance: on one request in a thousand it drops the clients
 * it no longer needs, and says how many. The whole line, so that one with more in it is kept.
 */
const LIMIT_CLEANUP = /^\[rateLimit\] Cleaned up: \d+$/;

/**
 * Keeps every line, so that a test can read it and nothing is printed. Only the debug line of
 * {@link LIMIT_CLEANUP} is left out: with it, what an instance logs would differ between runs.
 */
export interface TestLogger extends IdgateLogger {
	lines: { level: string; text: string }[];
}

export function createTestLogger(): TestLogger {
	const lines: TestLogger["lines"] = [];
	const at =
		(level: string) =>
		(...args: unknown[]) => {
			const texts = args.map((arg) =>
				typeof arg === "string" ? arg : JSON.stringify(arg),
			);
			const text = texts.join(" ");
			if (level === "debug" && LIMIT_CLEANUP.test(text)) return;
			lines.push({ level, text });
		};
	return {
		lines,
		debug: at("debug"),
		log: at("log"),
		warn: at("warn"),
		error: at("error"),
	};
}

/**
 * Small enough to reach in a test, and large enough to sign in a few times. Two codes may be
 * asked for right after each other: a test of the wait between them sets its own.
 */
export const TEST_LIMITS: Partial<LimitOptions> = {
	otpRequestPerEmail: { max: 10, perSeconds: 3600 },
	otpRequestCooldownSeconds: 0,
	otpRequestPerIp: { max: 20, perSeconds: 3600 },
	otpVerifyPerIp: { max: 20, perSeconds: 3600 },
	passwordPerEmail: { max: 10, perSeconds: 3600 },
	passwordPerIp: { max: 20, perSeconds: 3600 },
};

export interface TestIdgateInput {
	/** Default `"https://example.com/id"`. */
	publicUrl?: string;
	/** What `people.csv` holds, or `null` for no file. Default {@link DEFAULT_PEOPLE}. */
	people?: string | null;
	/** What `agents.csv` holds. Default: no file. */
	agents?: string;
	/** What `passwords.csv` holds. Default: no file. */
	passwords?: string;
	/** Laid over {@link TEST_LIMITS}. */
	limits?: Partial<LimitOptions>;
	/** Any other option, laid over those of a test. */
	options?: Partial<Omit<IdgateOptions, "limits" | "publicUrl">>;
}

export interface TestRequestInit extends RequestInit {
	/** The browser: its cookies go with the request, and it keeps those of the answer. */
	jar?: CookieJar;
	/** Default {@link TEST_IP}. */
	ip?: string;
}

export interface TestIdgate {
	idgate: Idgate;
	/** The directories of the instance. `log` is its `logDir`, unless the test sets another. */
	dirs: { config: string; log: string };
	clock: TestClock;
	transport: TestTransport;
	logger: TestLogger;
	/** The public URL's origin. */
	origin: string;
	/** Calls the app in this process. `path` is under the mount path. */
	fetch(path: string, init?: TestRequestInit): Promise<Response>;
	/** Sends `body` as JSON with the headers that idgate's own page sends. */
	post(path: string, body: unknown, init?: TestRequestInit): Promise<Response>;
	/** Writes a file of the configuration directory. `name` may have directories in it. */
	writeConfig(name: string, content: string): Promise<void>;
	/** Every record of the access log's files, oldest first. */
	log(): Promise<AccessRecord[]>;
	/** Closes the instance and removes its directories. */
	dispose(): Promise<void>;
}

/** An instance over directories of its own. Whoever makes it disposes of it. */
export async function createTestIdgate(input: TestIdgateInput = {}): Promise<TestIdgate> {
	const root = await mkdtemp(join(tmpdir(), "idgate-app-"));
	const dirs = { config: join(root, "config"), log: join(root, "log") };
	const clock = createClock();
	const transport = createTestTransport();
	const logger = createTestLogger();

	async function writeConfig(name: string, content: string): Promise<void> {
		const file = join(dirs.config, name);
		await mkdir(dirname(file), { recursive: true });
		await writeFile(file, content);
	}

	let idgate: Idgate;
	try {
		await mkdir(dirs.config);
		await mkdir(dirs.log);
		const { people = DEFAULT_PEOPLE, agents, passwords } = input;
		if (people !== null) await writeConfig(PEOPLE_FILE, people);
		if (agents !== undefined) await writeConfig(AGENTS_FILE, agents);
		if (passwords !== undefined) await writeConfig(PASSWORDS_FILE, passwords);
		idgate = createIdgate({
			publicUrl: input.publicUrl ?? "https://example.com/id",
			sessionSecret: "a-secret-of-the-tests-and-of-nothing-else",
			configDir: dirs.config,
			logDir: dirs.log,
			mail: { transport, from: "idgate@example.com" },
			clientDir: CLIENT_DIR,
			now: clock.now,
			logger,
			...input.options,
			limits: { ...TEST_LIMITS, ...input.limits },
		});
	} catch (err) {
		await rm(root, { recursive: true, force: true });
		throw err;
	}
	const { origin, basePath } = idgate.options;

	async function fetch(path: string, init: TestRequestInit = {}): Promise<Response> {
		const { jar, ip = TEST_IP, ...rest } = init;
		const headers = new Headers(rest.headers);
		if (jar && jar.header() !== "") headers.set("cookie", jar.header());
		const info: DeminoServeInfo = { remoteAddr: { hostname: ip, port: 40000 } };
		const request = new Request(`${origin}${basePath}${path}`, { ...rest, headers });
		const res = await idgate.app(request, info);
		jar?.store(res);
		return res;
	}

	return {
		idgate,
		dirs,
		clock,
		transport,
		logger,
		origin,
		fetch,
		post(path, body, init = {}) {
			const text = JSON.stringify(body);
			const headers = new Headers({
				origin,
				"content-type": "application/json",
				"content-length": String(Buffer.byteLength(text)),
			});
			for (const [name, value] of new Headers(init.headers))
				headers.set(name, value);
			return fetch(path, { method: "POST", body: text, ...init, headers });
		},
		writeConfig,
		log: () => readAccessLog(dirs.log),
		async dispose() {
			await idgate.close();
			await rm(root, { recursive: true, force: true });
		},
	};
}

/** Runs `body` over a new instance, and disposes of it however that ends. */
export async function withTestIdgate(
	input: TestIdgateInput,
	body: (t: TestIdgate) => Promise<void>,
): Promise<void> {
	const t = await createTestIdgate(input);
	try {
		await body(t);
	} finally {
		await t.dispose();
	}
}

/** Asks for a code in the browser `jar`, and reads it out of the mail. */
export async function requestCode(
	t: TestIdgate,
	jar: CookieJar,
	email: string,
): Promise<string> {
	const before = t.transport.sent.length;
	const res = await t.post("/api/otp/request", { email }, { jar });
	assert.equal(res.status, 200);
	assert.deepEqual(await res.json(), { ok: true });
	await waitFor(() => t.transport.sent.length > before, "the mail with the code");
	return codeFrom(t.transport.sent.at(-1));
}

/** Signs the person with this address in, in a browser of its own, which it resolves to. */
export async function signInAs(t: TestIdgate, email: string): Promise<CookieJar> {
	const jar = createCookieJar();
	const code = await requestCode(t, jar, email);
	const res = await t.post("/api/otp/verify", { email, code }, { jar });
	assert.equal(res.status, 200);
	await res.body?.cancel();
	assert.ok(jar.get(t.idgate.options.cookieName), "there is no session cookie");
	return jar;
}

/** The code in a mail: the one line of its text that is digits and nothing else. */
export function codeFrom(message: SendOptions | undefined): string {
	const code = /^\d+$/m.exec(message?.text ?? "")?.[0];
	assert.ok(code, "the mail has no code");
	return code;
}

/** Every record of every file of the access log in `logDir`, oldest first. */
export async function readAccessLog(logDir: string): Promise<AccessRecord[]> {
	const names = (await readdir(logDir)).filter((name) => name.endsWith(".jsonl"));
	const records: AccessRecord[] = [];
	for (const name of names.sort()) {
		const text = await readFile(join(logDir, name), "utf8");
		for (const line of text.split("\n")) {
			if (line !== "") records.push(JSON.parse(line) as AccessRecord);
		}
	}
	return records;
}

/** A cookie as an answer sets it. */
export interface SetCookie {
	name: string;
	value: string;
	/** By name in lower case. An attribute without a value has an empty one. */
	attributes: Record<string, string>;
}

/** Reads the text of one `Set-Cookie` header. */
export function parseSetCookie(header: string): SetCookie {
	const [[name, value] = ["", ""], ...attributes] = header
		.split(";")
		.map((part): [string, string] => {
			const at = part.indexOf("=");
			return at === -1
				? [part.trim(), ""]
				: [part.slice(0, at).trim(), part.slice(at + 1).trim()];
		});
	return {
		name: decodeURIComponent(name),
		value: decodeURIComponent(value),
		attributes: Object.fromEntries(
			attributes.map(([key, text]) => [key.toLowerCase(), text]),
		),
	};
}

/** The cookies `res` sets, by name. No answer may set one twice. */
export function setCookies(res: Response): Map<string, SetCookie> {
	const cookies = res.headers.getSetCookie().map(parseSetCookie);
	const byName = new Map(cookies.map((cookie) => [cookie.name, cookie]));
	assert.equal(byName.size, cookies.length, "a cookie is set twice");
	return byName;
}

/** The cookies of one browser. */
export interface CookieJar {
	get(name: string): string | undefined;
	set(name: string, value: string): void;
	/** The `Cookie` header, or `""` without cookies. */
	header(): string;
	/** Keeps the cookies `res` sets, and drops those it removes. */
	store(res: Response): void;
}

export function createCookieJar(): CookieJar {
	const cookies = new Map<string, string>();
	return {
		get: (name) => cookies.get(name),
		set: (name, value) => {
			cookies.set(name, value);
		},
		header: () =>
			[...cookies]
				.map(([name, value]) => `${name}=${encodeURIComponent(value)}`)
				.join("; "),
		store(res) {
			for (const { name, value, attributes } of setCookies(res).values()) {
				if (attributes["max-age"] === "0") cookies.delete(name);
				else cookies.set(name, value);
			}
		},
	};
}

/** Resolves once `check()` holds, and fails when it does not within `timeoutMs`. */
export async function waitFor(
	check: () => boolean,
	what: string,
	timeoutMs = 2000,
): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (!check()) {
		if (Date.now() > deadline) assert.fail(`waited in vain for ${what}`);
		await new Promise((resolve) => setTimeout(resolve, 2));
	}
}
