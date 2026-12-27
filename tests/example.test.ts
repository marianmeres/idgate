// The example deployment, `example/`: it has to load without a word of complaint, because it
// is what people copy from.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, test } from "node:test";
import { parseEnv } from "node:util";
import { EXAMPLE_PASSWORD } from "../example/password.ts";
import { EXAMPLE_TOKEN } from "../example/token.ts";
import { loadAgents } from "../src/agents-file.ts";
import { DEFAULT_PORT, resolveEnvOptions } from "../src/env.ts";
import { loadAllCustomMessages } from "../src/i18n/load.ts";
import { verifyPassword } from "../src/passwords.ts";
import { loadPasswords } from "../src/passwords-file.ts";
import { loadPeople } from "../src/people-file.ts";
import { MAX_THEME_CSS } from "../src/theme.ts";
import { hashToken, isToken } from "../src/tokens.ts";
import { createTestLogger, withTestIdgate } from "./helpers.ts";

const EXAMPLE_DIR = join(import.meta.dirname, "../example");
const CONFIG_DIR = join(EXAMPLE_DIR, "config");

describe("example/config", () => {
	test("has four people in two groups", async () => {
		const logger = createTestLogger();
		const people = await loadPeople(CONFIG_DIR, logger);
		assert.deepEqual(logger.lines, []);
		assert.equal(people.length, 4);
		for (const { id, email } of people) {
			assert.match(id, /^m-[0-9a-z]{8}$/);
			assert.match(email ?? "", /^[a-z]+@example\.com$/);
		}
		const groups = new Set(people.flatMap((person) => person.groups));
		assert.deepEqual([...groups].sort(), ["board", "staff"]);
	});

	test("has one agent, whose token is the example's", async () => {
		const logger = createTestLogger();
		const agents = await loadAgents(CONFIG_DIR, logger);
		assert.deepEqual(logger.lines, []);
		assert.equal(agents.length, 1);
		const [agent] = agents;
		assert.equal(agent?.identity.id, "a-example-bot");
		assert.deepEqual(agent?.identity.groups, ["bots"]);
		assert.ok(isToken(EXAMPLE_TOKEN));
		assert.equal(agent?.tokenHash, hashToken(EXAMPLE_TOKEN));
	});

	test("has one password, which is the example's and Jana's", async () => {
		const logger = createTestLogger();
		const passwords = await loadPasswords(CONFIG_DIR, logger);
		const people = await loadPeople(CONFIG_DIR, logger);
		assert.deepEqual(logger.lines, []);
		assert.equal(passwords.length, 1);
		const [{ id, passwordHash } = { id: "", passwordHash: "" }] = passwords;
		assert.equal(
			people.find((person) => person.id === id)?.email,
			"jana@example.com",
		);
		assert.equal(await verifyPassword(EXAMPLE_PASSWORD, passwordHash), true);
	});

	test("has the same texts in both languages", async () => {
		const logger = createTestLogger();
		const messages = await loadAllCustomMessages(CONFIG_DIR, ["en", "sk"], logger);
		assert.deepEqual(logger.lines, []);
		for (const lang of ["en", "sk"]) {
			const texts = messages[lang] ?? {};
			assert.deepEqual(Object.keys(texts), ["app.title", "login.description"]);
			for (const text of Object.values(texts)) assert.notEqual(text.trim(), "");
		}
	});

	test("has a logo for each scheme and a stylesheet, which an instance serves", async () => {
		const own = await readFile(join(CONFIG_DIR, "theme.css"), "utf8");
		assert.ok(Buffer.byteLength(own) <= MAX_THEME_CSS);
		await withTestIdgate({ options: { configDir: CONFIG_DIR } }, async (t) => {
			const boot = (await (await t.fetch("/api/boot")).json()) as {
				logo: { light: string; dark: string };
			};
			assert.deepEqual(boot.logo, {
				light: "public/logo.svg",
				dark: "public/logo-dark.svg",
			});
			for (const path of [boot.logo.light, boot.logo.dark]) {
				const res = await t.fetch(`/${path}`);
				assert.equal(res.status, 200, path);
				assert.match(res.headers.get("content-type") ?? "", /^image\/svg\+xml/);
			}
			const css = await (await t.fetch("/theme.css")).text();
			assert.ok(css.endsWith(own));

			const res = await t.fetch("/api/whoami", {
				headers: { authorization: `Bearer ${EXAMPLE_TOKEN}` },
			});
			const { identity } = (await res.json()) as { identity: { id: string } };
			assert.equal(identity.id, "a-example-bot");
			assert.deepEqual(t.logger.lines, []);
		});
	});
});

test("example/dev.env is an environment that the server takes", async () => {
	const env = parseEnv(await readFile(join(EXAMPLE_DIR, "dev.env"), "utf8"));
	const { options, mail, listen } = resolveEnvOptions((key) => env[key]);
	assert.equal(options.publicUrl, "http://localhost:21491");
	assert.equal(options.configDir, "example/config");
	assert.equal(options.logDir, "tmp/dev-log");
	assert.match(options.sessionSecret, /public/);
	assert.equal(options.passwords, true);
	assert.equal(mail?.kind, "log");
	assert.equal(listen.port, DEFAULT_PORT);
});
