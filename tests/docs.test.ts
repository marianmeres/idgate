// The documents against the code: what they list is what there is, the answers they show are
// the real ones, and their links lead somewhere. Whether they are clear is for a reader to say.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { describe, test } from "node:test";
import { EXAMPLE_TOKEN } from "../example/token.ts";
import { ENV_VARIABLES } from "../src/env.ts";
import { resolveOptions } from "../src/options.ts";
import { isPasswordHash } from "../src/passwords.ts";
import { hashToken } from "../src/tokens.ts";
import { VERSION } from "../src/version.ts";
import type { TestIdgate, TestIdgateInput } from "./helpers.ts";
import {
	createCookieJar,
	createTestLogger,
	createTestTransport,
	JANA_PASSWORD,
	passwordHashOf,
	passwordsFile,
	requestCode,
	signInAs,
	withTestIdgate,
} from "./helpers.ts";

const ROOT = join(import.meta.dirname, "..");
const read = (path: string): string => readFileSync(join(ROOT, path), "utf8");

/** The part of `docs/` that the package leaves out. */
const DIAGRAMS = "docs/diagrams/";
/** Whether the package has a file of `docs/`. */
const isPublishedDoc = (path: string): boolean =>
	path.startsWith("docs/") && !path.startsWith(DIAGRAMS);

const DOCS = readdirSync(join(ROOT, "docs"), { recursive: true, encoding: "utf8" })
	.filter((file) => file.endsWith(".md"))
	.map((file) => `docs/${file}`)
	.sort();
const DOCUMENTS = ["README.md", "AGENTS.md", "CLAUDE.md", ...DOCS];

const README = read("README.md");
const API = read("docs/api.md");
const CONFIGURATION = read("docs/configuration.md");

/** Without the fenced blocks, where a `#` is a comment and a bracket is no link. */
const withoutBlocks = (markdown: string): string =>
	markdown.replace(/^([ \t]*)```.*?^\1```$/gms, "");

/** The contents of the fenced blocks in a language, in their order. */
const blocksOf = (markdown: string, language: string): string[] =>
	[...markdown.matchAll(new RegExp(`^\`\`\`${language}\n(.*?)\n\`\`\`$`, "gms"))].map(
		([, block = ""]) => block,
	);

/** The part under a heading, down to the next one of any level. */
function under(markdown: string, heading: string): string {
	const [, after, ...more] = markdown.split(`\n${heading}\n`);
	assert.ok(after !== undefined && more.length === 0, `one heading is "${heading}"`);
	// A `#` in a block may be a comment. So a heading is one only outside of them.
	const lines: string[] = [];
	let isBlock = false;
	for (const line of after.split("\n")) {
		if (line.startsWith("```")) isBlock = !isBlock;
		if (!isBlock && /^#{1,6} /.test(line)) break;
		lines.push(line);
	}
	return lines.join("\n");
}

/** The cells of the tables in a text, row by row, without the rows of the titles. */
function rowsOf(markdown: string): string[][] {
	const lines = withoutBlocks(markdown).split("\n");
	return lines
		.filter((line, n) => line.startsWith("| ") && !/^\| -/.test(lines[n + 1] ?? ""))
		.map((line) => line.split("|").slice(1, -1))
		.map((cells) => cells.map((cell) => cell.trim()))
		.filter(([first = ""]) => !/^-+$/.test(first));
}

/** What a text has in code: `a` and `b` of "`a`, and `b`". */
const inCode = (text: string): string[] =>
	[...text.matchAll(/`([^`]+)`/g)].map(([, code = ""]) => code);

// --- the links --------------------------------------------------------------------------

/** The names that GitHub gives the headings of a document. */
function anchorsOf(markdown: string): Set<string> {
	const anchors = new Set<string>();
	for (const [, title = ""] of withoutBlocks(markdown).matchAll(/^#{1,6} (.+)$/gm)) {
		const slug = title
			.trim()
			.toLowerCase()
			.replace(/[^\p{L}\p{N}\s_-]/gu, "")
			.replace(/\s/g, "-");
		let anchor = slug;
		for (let n = 1; anchors.has(anchor); n++) anchor = `${slug}-${n}`;
		anchors.add(anchor);
	}
	return anchors;
}

/** The targets of the links in a document. */
const linksOf = (markdown: string): string[] =>
	[...withoutBlocks(markdown).matchAll(/\]\(([^)\s]+)\)/g)].map(
		([, link = ""]) => link,
	);

/** A file or a directory of this repository on GitHub, in the default branch. */
const REPOSITORY =
	/^https:\/\/github\.com\/marianmeres\/idgate\/(?:blob|tree)\/([^/]+)\//;
/** What the package has beside `docs/`. */
const IN_PACKAGE = ["README.md", "LICENSE"];

/** What is wrong with a link in a document, or `null`. Other sites are not asked. */
function problemOf(from: string, link: string): string | null {
	const branch = REPOSITORY.exec(link)?.[1];
	if (branch === undefined && /^[a-z]+:/i.test(link)) return null;
	if (branch !== undefined && branch !== "HEAD") return "it names a branch";
	const [path = "", anchor] = link.replace(REPOSITORY, "").split("#");
	const base = branch !== undefined ? "." : posix.dirname(from);
	const target = path === "" ? from : posix.join(base, path);

	if (!existsSync(join(ROOT, target))) return "there is no such file";
	if (/^(?:\.\.|dist|node_modules|tmp)(?:\/|$)/.test(target)) {
		return "it is not in the repository";
	}
	const isPublished = isPublishedDoc(target) || IN_PACKAGE.includes(target);
	if (branch === undefined && isPublishedDoc(from) && !isPublished) {
		return "the package does not have it";
	}
	if (anchor !== undefined && !anchorsOf(read(target)).has(anchor)) {
		return "there is no such heading";
	}
	return null;
}

describe("the links", () => {
	for (const file of DOCUMENTS) {
		test(`of ${file} lead somewhere`, () => {
			const problems = linksOf(read(file))
				.map((link) => [link, problemOf(file, link)])
				.filter(([, problem]) => problem !== null);
			assert.deepEqual(problems, []);
		});
	}

	test("a link that leads nowhere is found", () => {
		const text = "[a](./b.md) `[c](d)`\n\n```sh\n[ -f x ](y)\n```\n[`e`](#f)";
		assert.deepEqual(linksOf(text), ["./b.md", "d", "#f"]);
		assert.deepEqual(
			[...anchorsOf("# A `GET /b/[id]`, c_d\n\n```sh\n# no\n```\n## X\n## X\n")],
			["a-get-bid-c_d", "x", "x-1"],
		);

		const from = "docs/api.md";
		const onGitHub = "https://github.com/marianmeres/idgate/blob";
		for (const link of [
			"./deploy.md#upgrade",
			"#errors",
			"../README.md",
			"https://example.com/x",
			`${onGitHub}/HEAD/.env.example`,
		]) {
			assert.equal(problemOf(from, link), null, link);
		}
		for (const link of [
			"./none.md",
			"#none",
			"./deploy.md#none",
			"../AGENTS.md",
			"./diagrams/README.md",
			`${onGitHub}/HEAD/none.js`,
			`${onGitHub}/a-branch/.env.example`,
		]) {
			assert.notEqual(problemOf(from, link), null, link);
		}
		assert.notEqual(problemOf("README.md", "./node_modules"), null);
		assert.equal(problemOf(`${DIAGRAMS}README.md`, "../../src/app.ts"), null);
	});

	test("the README and AGENTS.md name every document", () => {
		assert.ok(DOCS.length > 0);
		for (const file of ["README.md", "AGENTS.md"]) {
			const links = linksOf(read(file)).map((link) => posix.join(".", link));
			for (const document of DOCS) {
				assert.ok(links.includes(document), `${file}: ${document}`);
			}
		}
		assert.ok(linksOf(read("CLAUDE.md")).includes("./AGENTS.md"));
	});
});

// --- the settings -----------------------------------------------------------------------

/** The names of the fields that an interface in `src/` has. */
function fieldsOf(file: string, name: string): string[] {
	const body = new RegExp(`^export interface ${name} \\{\n(.*?)^\\}`, "ms").exec(
		read(file),
	)?.[1];
	assert.ok(body, `${file} has ${name}`);
	return [...body.matchAll(/^\t(\w+)\??:/gm)].map(([, field = ""]) => field);
}

describe("docs/configuration.md", () => {
	/** An option, the variables that set it, and what the table says of its default. */
	const options = rowsOf(under(CONFIGURATION, "## Options")).map(
		([option = "", variables = "", byDefault = ""]) => ({
			name: inCode(option)[0] ?? "",
			variables: inCode(variables),
			byDefault,
		}),
	);
	const others = rowsOf(
		under(CONFIGURATION, "## The other environment variables"),
	).flatMap(([variable = ""]) => inCode(variable));

	test("lists the options that there are, and no other", () => {
		const groups: Record<string, string> = {
			mail: "MailOptions",
			otp: "OtpOptions",
			limits: "LimitOptions",
		};
		const file = "src/options.ts";
		const there = fieldsOf(file, "IdgateOptions").flatMap((name) => {
			const group = groups[name];
			if (group === undefined) return [name];
			return fieldsOf(file, group).map((key) => `${name}.${key}`);
		});
		assert.deepEqual(options.map(({ name }) => name).toSorted(), there.toSorted());
	});

	test("has every environment variable, once, and so does .env.example", () => {
		const listed = [...options.flatMap(({ variables }) => variables), ...others];
		for (const name of ENV_VARIABLES) assert.ok(listed.includes(name), name);
		const example = [...read(".env.example").matchAll(/^(?:# )?([A-Z_]+)=/gm)];
		assert.deepEqual(
			listed.toSorted(),
			example.map(([, name = ""]) => name).toSorted(),
		);
	});

	test("says what an option is without being set", () => {
		const defaults = resolveOptions({
			publicUrl: "https://example.com/id",
			sessionSecret: "a-secret-of-the-tests-and-of-nothing-else",
			configDir: "config",
			mail: { transport: createTestTransport(), from: "idgate@example.com" },
			logger: createTestLogger(),
		}) as unknown as Record<string, unknown>;

		/** A default as the table writes it, or `null` for what it says in words. */
		function written(value: unknown): string | null {
			if (value === null || (Array.isArray(value) && value.length === 0)) {
				return "none";
			}
			if (Array.isArray(value)) return `\`${value.join(",")}\``;
			if (typeof value === "object") {
				const pairs = Object.entries(value).map(([k, v]) => `${k}: ${v}`);
				return `\`{ ${pairs.join(", ")} }\``;
			}
			return `\`${value}\``;
		}

		const inWords: string[] = [];
		for (const { name, byDefault } of options) {
			const [group = "", key] = name.split(".");
			const value = defaults[group];
			const real =
				key === undefined ? value : (value as Record<string, unknown>)[key];
			if (byDefault.replace(/: .*/, "") === "none") {
				assert.equal(written(real), "none", name);
			} else if (byDefault !== written(real)) {
				inWords.push(`${name}: ${byDefault}`);
			}
		}
		assert.deepEqual(inWords, [
			"publicUrl: required",
			"sessionSecret: required",
			"configDir: required",
			"mail.transport: required without `passwords`",
			"mail.from: required with a transport",
			"defaultLanguage: the first of `languages`",
			"cookieName: made from `publicUrl`",
			"clientDir: the page in the package",
			"logger: a logger that writes to the console",
			"now: the clock",
		]);
	});

	test("lists the themes that come with the package", () => {
		const themes = readdirSync(
			join(ROOT, "node_modules/@marianmeres/design-tokens/dist/css"),
		).map((file) => file.replace(/\.css$/, ""));
		const [, list = ""] = CONFIGURATION.split("This release comes with:");
		assert.deepEqual(inCode(list.split(".\n")[0] ?? ""), themes.toSorted());
	});
});

// --- the API ----------------------------------------------------------------------------

/** Every name that an entry exports, types included. */
function exportsOf(file: string): string[] {
	const source = read(file);
	const lists = [...source.matchAll(/^export (?:type )?\{([^}]*)\}/gm)].flatMap(
		([, list = ""]) => list.split(",").map((name) => name.trim()),
	);
	const declared = [
		...source.matchAll(
			/^export (?:async )?(?:interface|type|class|const|function) (\w+)/gm,
		),
	].map(([, name = ""]) => name);
	return [...lists.filter(Boolean), ...declared];
}

describe("docs/api.md", () => {
	for (const [entry, file] of [
		["@marianmeres/idgate", "src/index.ts"],
		["@marianmeres/idgate/kit", "src/kit.ts"],
		["@marianmeres/idgate/demino", "src/demino.ts"],
	] as const) {
		test(`lists what ${entry} exports, and nothing else`, async () => {
			const names = exportsOf(file);
			// The pattern above sees all that is there to see at runtime.
			for (const name of Object.keys(await import(`../${file}`))) {
				assert.ok(names.includes(name), name);
			}
			const [table = ""] = under(API, `## \`${entry}\``).split("\n\n| When");
			const listed = rowsOf(table).flatMap(([name = ""]) => inCode(name));
			assert.deepEqual(listed.toSorted(), names.toSorted());
		});
	}

	/**
	 * The routes as the document writes them, each with its methods beside the main one. The
	 * instance has every way to sign in, and so every route.
	 */
	async function readRoutes(): Promise<Map<string, string[]>> {
		const routes = new Map<string, string[]>();
		const options = { passwords: true, logGroups: ["board"] };
		await withTestIdgate({ options }, async ({ idgate }) => {
			const { basePath } = idgate.options;
			const byPath = Map.groupBy(idgate.app.routes(), ({ route }) =>
				route
					.slice(basePath.length)
					.replace(/^\/\[file\(.*$/, "/<name>.<extension>"),
			);
			for (const [path, all] of byPath) {
				const methods = all.map(({ method }) => method);
				const isAside = (method: string) => ["HEAD", "OPTIONS"].includes(method);
				for (const method of methods.filter((name) => !isAside(name))) {
					routes.set(`${method} ${path}`, methods.filter(isAside));
				}
			}
		});
		return routes;
	}

	test("has every route, and no other, and a section for each of the API", async () => {
		const routes = await readRoutes();
		const listed = rowsOf(under(API, "## The HTTP routes")).flatMap(([route = ""]) =>
			inCode(route),
		);
		assert.deepEqual(listed.toSorted(), [...routes.keys()].toSorted());

		const sections = [...API.matchAll(/^### `([A-Z]+ \/\S*)`$/gm)].map(([, r]) => r);
		const withSection = [...routes.keys()].filter((r) => /\/(api\/|health$)/.test(r));
		assert.deepEqual(sections.toSorted(), withSection.toSorted());
		for (const [route, aside] of routes) {
			if (!aside.includes("OPTIONS")) continue;
			assert.match(under(API, `### \`${route}\``), /`OPTIONS`/, route);
		}
	});
});

// --- the answers ------------------------------------------------------------------------

/** An instance whose answers are the ones that the documents show. */
const withShown = async (
	body: (t: TestIdgate) => Promise<void>,
	options: TestIdgateInput["options"] = {},
): Promise<void> =>
	withTestIdgate(
		{
			people: "id;email;name;groups\nm-7k3q9x2a;jana@example.com;Jana Nová;board\n",
			agents: `id;name;groups;token_hash\na-example-bot;Example bot;bots;${hashToken(EXAMPLE_TOKEN)}\n`,
			passwords: await passwordsFile({ "m-7k3q9x2a": JANA_PASSWORD }),
			limits: { otpRequestCooldownSeconds: 30 },
			options: {
				passwords: true,
				supportEmail: "help@example.com",
				mainSiteUrl: "https://example.com",
				...options,
			},
		},
		body,
	);

describe("the answers in the documents are the real ones", () => {
	const EMAIL = "jana@example.com";
	/** The JSON blocks under the section of a route, read. */
	const shownFor = (route: string): unknown[] =>
		blocksOf(under(API, `### \`${route}\``), "json").map((text) => JSON.parse(text));

	/** Asks, and gives back the answer's JSON. */
	async function answer(asked: Promise<Response>, status = 200): Promise<unknown> {
		const res = await asked;
		assert.equal(res.status, status);
		return res.json();
	}

	test("of what an app may ask", () =>
		withShown(async (t) => {
			assert.deepEqual(shownFor("GET /health"), [await answer(t.fetch("/health"))]);

			const jar = await signInAs(t, EMAIL);
			const headers = { authorization: `Bearer ${EXAMPLE_TOKEN}` };
			const person = await answer(t.fetch("/api/whoami", { jar }));
			const agent = await answer(t.fetch("/api/whoami", { headers }));
			assert.deepEqual(shownFor("GET /api/whoami"), [person]);
			const contract = blocksOf(read("docs/contract.md"), "json");
			assert.deepEqual(
				contract.map((text) => JSON.parse(text)),
				[person, (agent as { identity: unknown }).identity],
			);

			const signedOut = await answer(t.post("/api/logout", {}, { jar }));
			assert.deepEqual(shownFor("POST /api/logout"), [signedOut]);
		}));

	test("of what the page asks", () =>
		withShown(async (t) => {
			await t.writeConfig("lang/en.json", '{ "app.title": "Example club" }');
			await t.writeConfig("public/logo.svg", "<svg/>");
			await t.writeConfig("public/logo-dark.svg", "<svg/>");
			const boot = await answer(t.fetch("/api/boot?return=%2Fdocs%2F"));
			const [shown, ...more] = shownFor("GET /api/boot");
			// The version in the document is an example, and not the one of this release.
			assert.deepEqual({ ...(shown as object), version: VERSION }, boot);
			assert.deepEqual(more, []);

			const jar = createCookieJar();
			const code = await requestCode(t, jar, EMAIL);
			// `requestCode` has looked at the answer: `{ ok: true }`.
			assert.deepEqual(shownFor("POST /api/otp/request"), [{ ok: true }]);
			const wrong = { email: EMAIL, code: "none" };
			const refused = await answer(t.post("/api/otp/verify", wrong, { jar }), 401);
			const right = { email: EMAIL, code };
			const verified = await answer(t.post("/api/otp/verify", right, { jar }));
			assert.deepEqual(shownFor("POST /api/otp/verify"), [verified, refused]);

			const guess = { email: EMAIL, password: `${JANA_PASSWORD}?` };
			const notTaken = await answer(t.post("/api/password/verify", guess), 401);
			const known = { email: EMAIL, password: JANA_PASSWORD };
			const taken = await answer(t.post("/api/password/verify", known));
			assert.deepEqual(shownFor("POST /api/password/verify"), [taken, notTaken]);
		}));

	test("of what a reader of the log asks", () =>
		withShown(
			async (t) => {
				for (const email of ["jana@example.org", "jnaa@example.com"]) {
					await answer(t.post("/api/otp/request", { email }));
				}
				const jar = await signInAs(t, EMAIL);
				const section = under(API, "### `GET /api/log`");
				const [address] = inCode(section).filter((code) => code.includes("?"));
				const asked = address?.replace("GET ", "") ?? "";
				const log = await answer(t.fetch(asked, { jar }));
				assert.deepEqual(shownFor("GET /api/log"), [log]);

				const { logUrl } = (await answer(t.fetch("/api/whoami", { jar }))) as {
					logUrl?: string;
				};
				const whoami = under(API, "### `GET /api/whoami`");
				assert.ok(whoami.includes(`"logUrl": "${logUrl}"`), logUrl);
			},
			{ logGroups: ["board"] },
		));
});

// --- the example ------------------------------------------------------------------------

/**
 * The first piece of `shown` that is not in `source` after the piece before it, or `null`.
 * A line that begins with `// …` stands for what is left out.
 */
function firstNotIn(source: string, shown: string): string | null {
	const pieces = shown
		.split(/^[ \t]*\/\/ ….*$/m)
		.map((piece) => piece.replace(/^\n+|\s+$/g, ""))
		.filter((piece) => piece !== "");
	assert.ok(pieces.length > 0, "there is something to compare");
	let at = 0;
	for (const piece of pieces) {
		const found = `\n${source}`.indexOf(`\n${piece}\n`, at);
		if (found === -1) return piece;
		at = found + piece.length;
	}
	return null;
}

describe("the example in the README", () => {
	const source = read("example/app.ts")
		.replaceAll('"../src/demino.ts"', '"@marianmeres/idgate/demino"')
		.replaceAll('"../src/kit.ts"', '"@marianmeres/idgate/kit"');
	const shown = blocksOf(README, "ts").filter((block) =>
		block.includes("identify(kit)"),
	);

	test("is the code of the example app, with the package's names", () => {
		assert.equal(shown.length, 1);
		assert.equal(firstNotIn(source, shown[0] ?? ""), null);
		assert.match(shown[0] ?? "", /requireIdentity\(\{/);
	});

	test("a line that is not the app's is found, and one in the wrong place", () => {
		assert.equal(firstNotIn("a\nb\nc\n", "a\n// … b\nc"), null);
		assert.equal(firstNotIn("a\nb\nc\n", "a\nc"), "a\nc");
		assert.equal(firstNotIn("a\nb\nc\n", "c\n// …\na"), "a");
		assert.equal(firstNotIn("ab\n", "b"), "b");
	});
});

// --- the commands -----------------------------------------------------------------------

describe("the command of the package", () => {
	/** What a text runs with npx, up to the name of the command. */
	const runsOf = (text: string): string[] =>
		[...text.matchAll(/\bnpx (\S*idgate)\b(?: ([a-z][a-z-]*))?/g)].map(
			([, name = "", command = ""]) => `${name} ${command}`.trim(),
		);

	test("goes by the whole name, since the bare one on npm is not ours", () => {
		const names = ["set-password", "new-password", "new-token"];
		const known = ["", ...names.map((name) => ` ${name}`)].map(
			(command) => `@marianmeres/idgate${command}`,
		);
		for (const file of DOCUMENTS) {
			const unknown = runsOf(read(file)).filter((run) => !known.includes(run));
			assert.deepEqual(unknown, [], file);
		}
		const shown = runsOf(CONFIGURATION);
		for (const name of names) {
			assert.ok(shown.includes(`@marianmeres/idgate ${name}`), name);
		}
		assert.deepEqual(runsOf("npx idgate new-token"), ["idgate new-token"]);
	});
});

// --- what must not be in a document -----------------------------------------------------

describe("no document", () => {
	/** What looks like a token, or like the hash of one, or like the hash of a password. */
	const secretsIn = (text: string): string[] =>
		[
			...text.matchAll(/\bidg_[\w-]+|(?<![\w-])[0-9a-f]{64}(?![\w-])/gi),
			...text.matchAll(/(?<=\bBearer )(?![$<…])[!#-&(-~]+/g),
			...[...text.matchAll(/\bscrypt:[\w=:-]+/g)].filter(([found]) =>
				isPasswordHash(found),
			),
		].map(([found]) => found);

	test("has a token other than the example's, or a hash that somebody could copy", () => {
		for (const file of DOCUMENTS) {
			const found = secretsIn(read(file)).filter((text) => text !== EXAMPLE_TOKEN);
			assert.deepEqual(found, [], file);
		}
	});

	test("a token is found, and so is the hash of a password", async () => {
		const token = "idg_abc-DEF_123";
		assert.deepEqual(secretsIn(`-H 'Authorization: Bearer ${token}'`), [
			token,
			token,
		]);
		assert.deepEqual(secretsIn(`x;${hashToken(token)}\n`), [hashToken(token)]);
		const passwordHash = await passwordHashOf("somebody's password");
		assert.deepEqual(secretsIn(`m-1;${passwordHash}\n`), [passwordHash]);
		assert.deepEqual(secretsIn("m-1;scrypt:ln=15:r=8:p=3:…\n"), []);
		assert.deepEqual(secretsIn('"Bearer $TOKEN", Bearer <token>, `idg_`, idg_…'), []);
	});
});
