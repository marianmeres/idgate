// The server as a program runs it: over a copy of `example/config`, on a port that the
// operating system chooses, and at the end as a process of its own.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cp, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import type { SendOptions } from "@marianmeres/send-email";
import { EXAMPLE_PASSWORD } from "../example/password.ts";
import { resolveEnvOptions } from "../src/env.ts";
import { healthUrl } from "../src/healthcheck.ts";
import type { IdgateServer } from "../src/main.ts";
import { createLogTransport, createMailTransport, startServer } from "../src/main.ts";
import type { IdgateOptions } from "../src/options.ts";
import { ConfigError } from "../src/options.ts";
import {
	CLIENT_DIR,
	codeFrom,
	createCookieJar,
	createTestLogger,
	createTestTransport,
	waitFor,
} from "./helpers.ts";

const ROOT = join(import.meta.dirname, "..");
const MAIN = join(ROOT, "src/main.ts");
const HEALTHCHECK = join(ROOT, "src/healthcheck.ts");
const SECRET = "a-secret-of-the-tests-and-of-nothing-else";

/** The least a server's environment has to hold, but for the mail server. */
const ENV: Readonly<Record<string, string>> = {
	PUBLIC_URL: "https://example.com/id",
	SESSION_SECRET: SECRET,
	CONFIG_DIR: "/srv/idgate/config",
	SMTP_FROM: "idgate@example.com",
	SMTP_HOST: "smtp.example.com",
};

const getter =
	(env: Record<string, string | undefined>) =>
	(key: string): string | undefined =>
		env[key];

interface Deployment {
	root: string;
	/** A copy of the example's. */
	configDir: string;
	/** It does not exist yet. */
	logDir: string;
	logger: ReturnType<typeof createTestLogger>;
	transport: ReturnType<typeof createTestTransport>;
	options: IdgateOptions;
}

/** Runs `body` over a deployment of its own, which is removed at the end. */
async function withDeployment(body: (d: Deployment) => Promise<void>): Promise<void> {
	const root = await mkdtemp(join(tmpdir(), "idgate-main-"));
	try {
		const configDir = join(root, "config");
		const logDir = join(root, "log");
		await cp(join(ROOT, "example/config"), configDir, { recursive: true });
		const logger = createTestLogger();
		const transport = createTestTransport();
		const options: IdgateOptions = {
			publicUrl: "http://127.0.0.1/id",
			sessionSecret: SECRET,
			configDir,
			logDir,
			mail: { transport, from: "idgate@example.com" },
			clientDir: CLIENT_DIR,
			logger,
		};
		await body({ root, configDir, logDir, logger, transport, options });
	} finally {
		await rm(root, { recursive: true, force: true });
	}
}

/** Runs `body` while a server is up, on a free port. */
async function withServer(
	options: IdgateOptions,
	body: (server: IdgateServer) => Promise<void>,
): Promise<void> {
	const server = await startServer(options, { port: 0 });
	try {
		await body(server);
	} finally {
		await server.close();
	}
}

/** Starts `node <file>` with this environment and no other. */
function start(file: string, env: Record<string, string>) {
	const child = spawn(process.execPath, [file], {
		cwd: ROOT,
		env,
		stdio: ["ignore", "pipe", "pipe"],
		// Ends one that hangs. The test then fails on its exit code.
		timeout: 20_000,
	});
	let output = "";
	for (const stream of [child.stdout, child.stderr]) {
		stream.setEncoding("utf8").on("data", (text: string) => {
			output += text;
		});
	}
	const exited = new Promise<number | null>((resolve, reject) => {
		child.on("error", reject);
		child.on("close", resolve);
	});
	return { child, exited, output: () => output };
}

const isConfigError =
	(...parts: string[]) =>
	(err: unknown): boolean =>
		err instanceof ConfigError && parts.every((part) => err.message.includes(part));

describe("startServer", () => {
	test("serves an instance under its mount path, until it is closed", () =>
		withDeployment(async ({ options, logDir, logger }) => {
			let url = "";
			await withServer(options, async (server) => {
				({ url } = server);
				assert.ok(server.port > 0);
				assert.equal(url, `http://127.0.0.1:${server.port}/id`);

				const health = await fetch(`${url}/health`);
				assert.equal(health.status, 200);
				assert.deepEqual(await health.json(), { ok: true });

				const boot = await fetch(`${url}/api/boot`);
				const { messages } = (await boot.json()) as {
					messages: Record<string, Record<string, string>>;
				};
				assert.equal(messages.en?.["app.title"], "Example club");
				for (const path of ["/", "/theme.css", "/public/logo.svg"]) {
					const res = await fetch(url + path);
					assert.equal(res.status, 200, path);
					await res.body?.cancel();
				}

				assert.ok(logger.lines.some(({ text }) => text.includes(`${url}/ for`)));
				assert.ok((await stat(logDir)).isDirectory(), "it was not there before");
			});
			await assert.rejects(fetch(`${url}/health`));
			assert.ok(logger.lines.every(({ level }) => level === "log"));
		}));

	test("signs a person in over HTTP", () =>
		withDeployment(async ({ options, transport }) => {
			await withServer(options, async ({ url }) => {
				const jar = createCookieJar();
				const post = async (path: string, body: unknown): Promise<Response> => {
					const res = await fetch(url + path, {
						method: "POST",
						body: JSON.stringify(body),
						headers: {
							// that of the public URL, which has no port
							origin: "http://127.0.0.1",
							"content-type": "application/json",
							cookie: jar.header(),
						},
					});
					jar.store(res);
					return res;
				};
				const email = "jana@example.com";
				assert.equal((await post("/api/otp/request", { email })).status, 200);
				await waitFor(() => transport.sent.length === 1, "the mail");
				const code = codeFrom(transport.sent[0]);
				const verified = await post("/api/otp/verify", { email, code });
				assert.equal(verified.status, 200);
				const whoami = await fetch(`${url}/api/whoami`, {
					headers: { cookie: jar.header() },
				});
				const { identity } = (await whoami.json()) as { identity: unknown };
				assert.deepEqual(identity, {
					id: "m-7k3q9x2a",
					kind: "person",
					email,
					name: "Jana Nová",
					groups: ["board"],
				});
			});
		}));

	test("a configuration directory that is not one stops the start", () =>
		withDeployment(async ({ root, options }) => {
			const missing = join(root, "nothing-here");
			const file = join(root, "a-file");
			await writeFile(file, "");
			for (const configDir of [missing, file]) {
				await assert.rejects(
					startServer({ ...options, configDir }, { port: 0 }),
					isConfigError('"configDir"', configDir),
				);
			}
		}));

	test("a log directory that cannot be written stops the start", () =>
		withDeployment(async ({ logDir, options }) => {
			// A file in its place is in the way of everybody, root included.
			await writeFile(logDir, "");
			await assert.rejects(
				startServer(options, { port: 0 }),
				isConfigError("logDir", logDir),
			);
		}));

	test("a theme that does not exist stops the start", () =>
		withDeployment(async ({ options }) => {
			await assert.rejects(
				startServer({ ...options, theme: "no-such-theme" }, { port: 0 }),
				isConfigError('"theme"'),
			);
		}));

	test("a port that is taken is refused, and its holder goes on", () =>
		withDeployment(async ({ options }) => {
			await withServer(options, async ({ port, url }) => {
				await assert.rejects(
					startServer(options, { port }),
					(err: unknown) => (err as { code?: unknown }).code === "EADDRINUSE",
				);
				assert.equal((await fetch(`${url}/health`)).status, 200);
			});
		}));
});

describe("the mail transport that the environment names", () => {
	for (const [value, name] of [
		[undefined, "nodemailer-smtp"],
		["smtp", "nodemailer-smtp"],
		["mock", "mock"],
		["log", "log"],
	] as const) {
		test(`MAIL_TRANSPORT ${value ?? "without a value"}: ${name}`, () => {
			const env = getter({ ...ENV, MAIL_TRANSPORT: value });
			const logger = createTestLogger();
			const { mail } = resolveEnvOptions(env);
			assert.ok(mail);
			const transport = createMailTransport(mail.kind, env, logger);
			assert.equal(transport.name, name);
			const said = logger.lines.map(({ level, text }) => [
				level,
				text.split(":")[0],
			]);
			// Nobody gets a mail from the other two, and that is said.
			const expected =
				name === "nodemailer-smtp" ? [] : [["warn", `MAIL_TRANSPORT=${name}`]];
			assert.deepEqual(said, expected);
		});
	}

	test("a mail server that is missing or makes no sense is named", () => {
		for (const [name, value] of [
			["SMTP_HOST", undefined],
			["SMTP_PORT", "twenty-five"],
		] as const) {
			assert.throws(
				() =>
					createMailTransport(
						"smtp",
						getter({ ...ENV, [name]: value }),
						createTestLogger(),
					),
				isConfigError(name),
			);
		}
	});

	test("log prints each message, and sends none", async () => {
		const logger = createTestLogger();
		const transport = createLogTransport(logger);
		const message: SendOptions = {
			from: "idgate@example.com",
			to: ["jana@example.com", "eva@example.com"],
			subject: "Your code",
			text: "Your code:\n\n123456\n",
		};
		assert.deepEqual(await transport.send(message), { externalId: "log-1" });
		assert.deepEqual(await transport.send(message), { externalId: "log-2" });
		assert.equal(logger.lines.length, 2);
		assert.deepEqual(logger.lines[0], {
			level: "log",
			text: [
				"Mail log-1, not sent",
				"From: idgate@example.com",
				"To: jana@example.com, eva@example.com",
				"Subject: Your code",
				"",
				"Your code:\n\n123456\n",
			].join("\n"),
		});
	});
});

describe("the program", () => {
	test("serves, prints the code of a mail, is healthy, and ends on SIGTERM", () =>
		withDeployment(async ({ configDir, logDir }) => {
			const env = {
				PUBLIC_URL: "http://localhost/id",
				SESSION_SECRET: SECRET,
				CONFIG_DIR: configDir,
				LOG_DIR: logDir,
				SMTP_FROM: "idgate@example.com",
				MAIL_TRANSPORT: "log",
				PORT: "0",
			};
			const { child, exited, output } = start(MAIN, env);
			try {
				const listening = /Listening on (http:\S+?:(\d+)\/id)\//;
				await waitFor(() => listening.test(output()), "the server", 15_000);
				const [, url = "", port = ""] = listening.exec(output()) ?? [];

				const asked = await fetch(`${url}/api/otp/request`, {
					method: "POST",
					body: JSON.stringify({ email: "jana@example.com" }),
					headers: {
						origin: "http://localhost",
						"content-type": "application/json",
					},
				});
				assert.equal(asked.status, 200);
				await waitFor(() => /^\s*\d{6}\s*$/m.test(output()), "the code");

				const healthy = { PUBLIC_URL: env.PUBLIC_URL, PORT: port };
				const up = start(HEALTHCHECK, healthy);
				assert.equal(await up.exited, 0, up.output());

				child.kill("SIGTERM");
				assert.equal(await exited, 0, output());
				const down = start(HEALTHCHECK, healthy);
				assert.equal(await down.exited, 1, down.output());
			} finally {
				child.kill("SIGKILL");
			}
		}));

	test("without mail, serves and signs a person in with a password", () =>
		withDeployment(async ({ configDir, logDir }) => {
			// Nothing of a mail server, and no sender.
			const env = {
				PUBLIC_URL: "http://localhost/id",
				SESSION_SECRET: SECRET,
				CONFIG_DIR: configDir,
				LOG_DIR: logDir,
				MAIL_TRANSPORT: "none",
				PASSWORDS: "true",
				PORT: "0",
			};
			const { child, exited, output } = start(MAIN, env);
			try {
				const listening = /Listening on (http:\S+?:\d+\/id)\//;
				await waitFor(() => listening.test(output()), "the server", 15_000);
				const [, url = ""] = listening.exec(output()) ?? [];
				const post = (path: string, body: unknown): Promise<Response> =>
					fetch(url + path, {
						method: "POST",
						body: JSON.stringify(body),
						headers: {
							origin: "http://localhost",
							"content-type": "application/json",
						},
					});

				const email = "jana@example.com";
				const wrong = await post("/api/password/verify", {
					email,
					password: `${EXAMPLE_PASSWORD}?`,
				});
				assert.equal(wrong.status, 401);
				assert.deepEqual(await wrong.json(), { ok: false });

				const signedIn = await post("/api/password/verify", {
					email,
					password: EXAMPLE_PASSWORD,
				});
				assert.equal(signedIn.status, 200);
				const jar = createCookieJar();
				jar.store(signedIn);
				const whoami = await fetch(`${url}/api/whoami`, {
					headers: { cookie: jar.header() },
				});
				const { identity } = (await whoami.json()) as {
					identity: { id: string };
				};
				assert.equal(identity.id, "m-7k3q9x2a");

				// There is nobody to send a code.
				const asked = await post("/api/otp/request", { email });
				assert.equal(asked.status, 404);
				await asked.body?.cancel();

				assert.doesNotMatch(output(), /mail/i);
				assert.ok(!output().includes(EXAMPLE_PASSWORD));
				child.kill("SIGTERM");
				assert.equal(await exited, 0, output());
			} finally {
				child.kill("SIGKILL");
			}
		}));

	test("a setting that cannot work is one message and exit code 1", async () => {
		for (const [env, message] of [
			[{}, /not set: PUBLIC_URL, SESSION_SECRET, CONFIG_DIR, SMTP_FROM/],
			[{ ...ENV, SMTP_PORT: "no-port" }, /SMTP_PORT/],
			[{ ...ENV, MAIL_TRANSPORT: "none" }, /MAIL_TRANSPORT is none, which needs/],
			[{ ...ENV, PASSWORDS: "yes" }, /PASSWORDS must be true or false/],
			[{ ...ENV, MAIL_TRANSPORT: "mock" }, /"configDir" must be an existing/],
		] as const) {
			const { exited, output } = start(MAIN, env);
			assert.equal(await exited, 1, output());
			assert.match(output(), message);
			assert.doesNotMatch(output(), /^\s+at /m, "a stack trace");
			assert.ok(!output().includes(SECRET));
		}
	});
});

describe("healthUrl", () => {
	test("is on this machine, at PORT and under the path of PUBLIC_URL", () => {
		for (const [publicUrl, port, expected] of [
			["https://example.com", "21499", "http://127.0.0.1:21499/health"],
			["https://example.com/", "21499", "http://127.0.0.1:21499/health"],
			["https://example.com/id", "21499", "http://127.0.0.1:21499/id/health"],
			["https://example.com/a/id/", "8080", "http://127.0.0.1:8080/a/id/health"],
			["http://localhost:21491", undefined, "http://127.0.0.1:21490/health"],
			["https://example.com/id", " ", "http://127.0.0.1:21490/id/health"],
		] as const) {
			const env = getter({ PUBLIC_URL: publicUrl, PORT: port });
			assert.equal(healthUrl(env), expected);
		}
	});

	test("names the variable that makes no sense", () => {
		const PUBLIC_URL = "https://example.com";
		for (const [env, name] of [
			[{}, /^PUBLIC_URL /],
			[{ PUBLIC_URL: "example" }, /^PUBLIC_URL /],
			[{ PUBLIC_URL, PORT: "http" }, /^PORT /],
			[{ PUBLIC_URL, PORT: "0" }, /^PORT /],
			[{ PUBLIC_URL, PORT: "65536" }, /^PORT /],
		] as const) {
			assert.throws(() => healthUrl(getter(env)), { message: name });
		}
	});
});
