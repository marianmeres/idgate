// What can be said of the image and the deployment without Docker. That they work is shown by
// `pnpm run smoke:image`, which needs its daemon and so is not among the tests.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { createMockTransport, resolveSmtpOptions } from "@marianmeres/send-email";
import { ENV_VARIABLES, resolveEnvOptions } from "../src/env.ts";
import { resolveOptions } from "../src/options.ts";
import { createTestLogger } from "./helpers.ts";

const ROOT = join(import.meta.dirname, "..");
const read = (path: string): string => readFileSync(join(ROOT, path), "utf8");

/** The lines that say something: no comments, nothing empty. */
const code = (text: string): string[] =>
	text.split("\n").filter((line) => line.trim() !== "" && !/^\s*#/.test(line));

const dockerfile = code(read("Dockerfile")).join("\n");
const compose = `${code(read("docker-compose.yaml")).join("\n")}\n`;

/** Every variable of `.env.example`, also of a line that is commented out. */
const example = new Map<string, { value: string; isSet: boolean; above: string }>();
const exampleLines = read(".env.example").split("\n");
for (const [n, line] of exampleLines.entries()) {
	const [, hash, name = "", value = ""] = /^(# )?([A-Z_]+)=(.*)$/.exec(line) ?? [];
	if (name === "") continue;
	assert.ok(!example.has(name), `${name} is there twice`);
	example.set(name, { value, isSet: !hash, above: exampleLines[n - 1] ?? "" });
}

/** The port of the container, which is also the default one on the host. */
const PORT = "21499";

/** What the image decides, because its port and its directories depend on it. */
const FIXED: Record<string, string> = {
	HOST: "0.0.0.0",
	PORT,
	CONFIG_DIR: "/config",
	LOG_DIR: "/log",
};

/** What compose refuses to start without. */
const REQUIRED = ["APP_IMAGE", "APP_IMAGE_TAG", "PUBLIC_URL", "SESSION_SECRET"];

/** What only compose reads. */
const FOR_COMPOSE = [
	"APP_IMAGE",
	"APP_IMAGE_TAG",
	"APP_PORT",
	"APP_UID",
	"APP_GID",
	"COMPOSE_PROJECT_NAME",
	"IDENTITY_NETWORK",
	"IDENTITY_HOST",
];

/** What `.env.example` leaves to a person, filled in. */
const FILLED: Record<string, string> = {
	APP_IMAGE_TAG: "0.1.0",
	PUBLIC_URL: "https://example.com/id",
	SESSION_SECRET: "a-secret-of-the-tests-and-of-nothing-else",
	CLIENT_IP_HEADER: "x-real-ip",
	SMTP_FROM: "idgate@example.com",
	SMTP_HOST: "smtp.example.com",
};

/** The variables that `resolveSmtpOptions` asks for: send-email has no list of them. */
function smtpVariables(): string[] {
	const asked = new Set<string>();
	resolveSmtpOptions((name) => {
		asked.add(name);
		return FILLED[name];
	});
	return [...asked];
}

/** The lines below a key of the service. */
const below = (key: string): string[] =>
	(new RegExp(`^ {4}${key}:\\n((?: {6}.+\\n)+)`, "m").exec(compose)?.[1] ?? "")
		.split("\n")
		.map((line) => line.trim())
		.filter(Boolean);

describe("the image", () => {
	test("needs no token and no argument to build", () => {
		assert.doesNotMatch(dockerfile, /token|secret|npmrc/i);
		assert.doesNotMatch(dockerfile, /^\s*ARG\b/im);
	});

	test("has the Node of this repository", () => {
		const bases = [...dockerfile.matchAll(/^FROM (\S+)/gm)].map(([, name]) => name);
		const base = `node:${read(".node-version").trim()}-slim`;
		assert.deepEqual(bases, [base, base]);
	});

	test("has the production dependencies of the lockfile", () => {
		assert.match(dockerfile, /^RUN pnpm install --prod --frozen-lockfile$/m);
	});

	test("runs the build as `node`, and asks it whether it is well", () => {
		assert.match(dockerfile, /^USER node$/m);
		assert.match(dockerfile, /^CMD \["node", "dist\/main\.js"\]$/m);
		assert.match(
			dockerfile,
			/^HEALTHCHECK .*\\\n\s+CMD \["node", "dist\/healthcheck\.js"\]$/m,
		);
		assert.match(dockerfile, new RegExp(`^EXPOSE ${PORT}$`, "m"));
		assert.match(dockerfile, /^VOLUME \/log$/m);
	});

	test("makes no configuration directory: with an empty one it would know nobody", () => {
		assert.deepEqual(dockerfile.match(/.*\/config.*/g), ["\tCONFIG_DIR=/config \\"]);
	});

	test("is built from what the Dockerfile copies, and nothing else gets there", () => {
		const copied = [...dockerfile.matchAll(/^COPY (?!--from)(.+) \S+$/gm)].flatMap(
			([, sources = ""]) => sources.split(" "),
		);
		const files = [...new Set(copied)].sort();
		assert.deepEqual(files, [
			"client/package.json",
			"dist/",
			"package.json",
			"pnpm-lock.yaml",
			"pnpm-workspace.yaml",
		]);

		const [first, ...allowed] = code(read(".dockerignore"));
		assert.equal(first, "*");
		assert.deepEqual(
			allowed.sort(),
			files.map((path) => `!${path}`),
		);
	});

	test("the manifest of every workspace member is copied: the lockfile names it", () => {
		const list = /^packages:\n((?: +- .+\n)+)/m.exec(read("pnpm-workspace.yaml"));
		const members = [...(list?.[1] ?? "").matchAll(/- (\S+)/g)].map(([, m]) => m);
		assert.deepEqual(members, ["client"]);
	});
});

describe("the compose file", () => {
	test("is one service, with no database and no cache", () => {
		assert.deepEqual(compose.match(/^\S.*/gm), ["services:", "networks:"]);
		assert.deepEqual(compose.match(/^ {2}\S.*/gm), ["  app:", "  identity:"]);
		assert.doesNotMatch(compose, /postgres|redis|DATABASE_URL|db-external/i);
		assert.doesNotMatch(compose, /^\s*(build|deploy|scale|external):/m);
	});

	test("makes one network, which apps join by its name", () => {
		const name = `\${IDENTITY_NETWORK:-idgate}`;
		assert.ok(compose.endsWith(`\nnetworks:\n  identity:\n    name: "${name}"\n`));
		assert.equal(example.get("IDENTITY_NETWORK")?.value, "idgate");
	});

	test("is found there under the alias", () => {
		assert.deepEqual(below("networks"), [
			"identity:",
			`aliases: ["\${IDENTITY_HOST:-idgate}"]`,
		]);
		assert.equal(example.get("IDENTITY_HOST")?.value, "idgate");
	});

	test("is reached from the host only", () => {
		assert.deepEqual(below("ports"), [`- "127.0.0.1:\${APP_PORT:-${PORT}}:${PORT}"`]);
		assert.equal(example.get("APP_PORT")?.value, PORT);
	});

	test("runs as the user that `.env` names, and without one as the image's", () => {
		assert.match(compose, /^ {4}user: "\$\{APP_UID:-1000\}:\$\{APP_GID:-1000\}"$/m);
		for (const name of ["APP_UID", "APP_GID"]) {
			assert.partialDeepStrictEqual(example.get(name), {
				value: "1000",
				isSet: false,
			});
		}
	});

	test("mounts the configuration read-only, and the log", () => {
		assert.deepEqual(below("volumes"), ['- "./config:/config:ro"', '- "./log:/log"']);
	});

	test("refuses to start without what has no default", () => {
		const required = [...compose.matchAll(/\$\{([A-Z_]+):\?[^}]+\}/g)];
		assert.deepEqual(required.map(([, name]) => name).sort(), REQUIRED);
	});

	test("reads no variable that `.env.example` does not have", () => {
		const names = [...compose.matchAll(/\$\{([A-Z_]+)/g)].map(
			([, name = ""]) => name,
		);
		assert.deepEqual(
			names.filter((name) => !example.has(name)),
			[],
		);
	});

	test("passes all of `.env` on", () => {
		assert.match(compose, /^ {4}env_file: \.env$/m);
	});

	test("what the image decides is the same here and in `.env.example`", () => {
		for (const [name, value] of Object.entries(FIXED)) {
			assert.match(dockerfile, new RegExp(`\\s${name}=${value}(\\s|$)`), name);
			assert.ok(below("environment").includes(`${name}: "${value}"`), name);
			assert.partialDeepStrictEqual(example.get(name), { value, isSet: false });
		}
	});
});

describe(".env.example", () => {
	/** What the settings come to: `values`, laid over what a person fills in. */
	function optionsWith(values: Record<string, string>) {
		const env = { ...FILLED, ...FIXED, ...values };
		const { options, mail, listen } = resolveEnvOptions((name) => env[name]);
		const { now, ...resolved } = resolveOptions({
			...options,
			mail: mail && { transport: createMockTransport(), from: mail.from },
			logger: createTestLogger(),
		});
		const smtp = resolveSmtpOptions((name) => env[name]);
		return { ...resolved, mail, listen, smtp, logger: null };
	}

	test("has every variable that is read, and no other, each with a comment", () => {
		assert.deepEqual(
			[...example.keys()].sort(),
			[...ENV_VARIABLES, ...smtpVariables(), ...FOR_COMPOSE].sort(),
		);
		for (const [name, { above }] of example) assert.match(above, /^# .+\.$/, name);
	});

	test("leaves empty what only a person can decide, so that nobody forgets it", () => {
		const empty = [...example].filter(([, v]) => v.isSet && v.value === "");
		assert.deepEqual(
			empty.map(([name]) => name),
			Object.keys(FILLED),
		);
	});

	test("left as it is but for no mail and passwords, is an instance without mail", () => {
		// The two of the mail server stay empty, as the file has them.
		const env: Record<string, string> = {
			...FILLED,
			...FIXED,
			SMTP_FROM: "",
			SMTP_HOST: "",
			MAIL_TRANSPORT: "none",
			PASSWORDS: "true",
		};
		const { options, mail } = resolveEnvOptions((name) => env[name]);
		assert.equal(mail, null);
		const o = resolveOptions({ ...options, mail, logger: createTestLogger() });
		assert.equal(o.passwords, true);
	});

	test("a line that is commented out shows the default, or an example that works", () => {
		const defaults = optionsWith({});
		const examples: string[] = [];
		for (const [name, { value, isSet }] of example) {
			if (isSet || name in FIXED) continue;
			assert.notEqual(value, "", name);
			try {
				assert.deepEqual(optionsWith({ [name]: value }), defaults);
			} catch (err) {
				// Anything else would be a value that is refused.
				assert.ok(err instanceof assert.AssertionError, `${name}: ${err}`);
				examples.push(name);
			}
		}
		assert.deepEqual(examples, [
			"MAIN_SITE_URL",
			"SUPPORT_EMAIL",
			"COOKIE_NAME",
			"COOKIE_DOMAIN",
			"ALLOWED_ORIGINS",
			"LOG_GROUPS",
			"IP_COUNTRY_DB",
			// The transport has defaults of its own for these, which do not show here.
			"SMTP_SECURE",
			"SMTP_USER",
			"SMTP_PASS",
			"SMTP_REPLY_TO",
			"SMTP_EHLO_NAME",
			"SMTP_SERVERNAME",
			"SMTP_TLS_REJECT_UNAUTHORIZED",
			"SMTP_CONNECTION_TIMEOUT_MS",
			"SMTP_SOCKET_TIMEOUT_MS",
		]);
	});
});

test("`sh` can read the scripts", () => {
	for (const name of ["build-image", "deploy", "smoke-image"]) {
		execFileSync("sh", ["-n", join(ROOT, `scripts/${name}.sh`)]);
	}
});
