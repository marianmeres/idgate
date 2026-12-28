/**
 * `pnpm run smoke:npm`: does the package work for somebody who installs it?
 *
 * It builds and packs the package, checks which files are in the tarball, and installs that
 * into an empty project outside this repository. From there it makes an access token and
 * passwords with the package's own commands, starts a server, signs a person in, and asks
 * through both kits who is calling.
 *
 * It is not a part of `ci`, because npm fetches the dependencies from the registry. It
 * publishes nothing, removes what it made, and never prints the token or a password.
 *
 * @module
 */

import assert from "node:assert/strict";
import { type ExecFileException, execFile } from "node:child_process";
import {
	mkdir,
	mkdtemp,
	readdir,
	readFile,
	realpath,
	rm,
	stat,
	writeFile,
} from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { AGENTS_FILE } from "../src/agents-file.ts";
import { PAGE_CSP } from "../src/client-assets.ts";
import * as sourceDemino from "../src/demino.ts";
import * as sourceIndex from "../src/index.ts";
import * as sourceKit from "../src/kit.ts";
import { PASSWORDS_FILE } from "../src/passwords-file.ts";
import { PEOPLE_FILE } from "../src/people-file.ts";
import {
	BOT,
	codeFrom,
	createCookieJar,
	createTestTransport,
	DEFAULT_PEOPLE,
	JANA,
	waitFor,
} from "../tests/helpers.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const NAME = "@marianmeres/idgate";

/** Everything in the tarball is one of these. */
const ALLOWED = [/^dist\//, /^docs\//, /^package\.json$/, /^LICENSE$/, /^README\.md$/];

/** And none of these, however deep it is: work files, sources, and what a deployment keeps. */
const DENIED = [
	/(^|\/)(tmp|tests|example|scripts|diagrams)\//,
	/(^|\/)client\/(src|e2e)\//,
	/(^|\/)\.env/,
	/\.(csv|jsonl|log|svelte)$/,
	/(?<!\.d)\.ts$/,
];

/** The package is of no use without these. */
const REQUIRED = [
	"package.json",
	"LICENSE",
	"README.md",
	"docs/contract.md",
	"dist/index.js",
	"dist/index.d.ts",
	"dist/kit.js",
	"dist/kit.d.ts",
	"dist/demino.js",
	"dist/demino.d.ts",
	"dist/main.js",
	"dist/healthcheck.js",
	"dist/cli/idgate.js",
	"dist/cli/new-token.js",
	"dist/cli/new-password.js",
	"dist/client/index.html",
];

/** Any way in which a built module can load another one. */
const LOADS_A_MODULE = /^\s*import\b|\bfrom\s*["']|\bimport\s*\(|\brequire\s*\(/m;

/** Where people would reach the instance. The smoke test asks it as a proxy in front would. */
const PUBLIC_ORIGIN = "https://example.com";
const PUBLIC_URL = `${PUBLIC_ORIGIN}/id`;

const COMMAND_TIMEOUT_MS = 5 * 60_000;
const REQUEST_TIMEOUT_MS = 10_000;

interface RunOptions {
	cwd?: string;
	env?: NodeJS.ProcessEnv;
	/** What it prints is not repeated, not even when it fails. */
	isSecret?: boolean;
}

/** Runs a command to its end and returns what it printed, which is shown only if it fails. */
function run(command: string, args: string[], options: RunOptions = {}): Promise<string> {
	const { cwd = ROOT, env = process.env, isSecret = false } = options;
	return new Promise((resolve, reject) => {
		const done = (err: ExecFileException | null, stdout: string, stderr: string) => {
			if (!err) return resolve(stdout);
			const how = err.killed
				? `was ended by ${err.signal}`
				: `failed (${err.code})`;
			const output = isSecret ? "" : `\n${stdout}${stderr}`;
			reject(new Error(`${[command, ...args].join(" ")} ${how}${output}`));
		};
		const limits = { timeout: COMMAND_TIMEOUT_MS, maxBuffer: 2 ** 26 };
		execFile(command, args, { cwd, env, ...limits }, done);
	});
}

/** `pnpm run` adds settings of its own to the environment, and npm would read them as its. */
function envWithoutPnpm(): NodeJS.ProcessEnv {
	return Object.fromEntries(
		Object.entries(process.env).filter(([key]) => !/^p?npm_/i.test(key)),
	);
}

/** Packs the package into the empty directory `dir`, and returns the tarball's path. */
async function pack(dir: string): Promise<string> {
	await run("pnpm", ["pack", "--pack-destination", dir]);
	const files = await readdir(dir);
	assert.equal(files.length, 1, `pnpm pack made ${files.length} files`);
	return join(dir, files[0] ?? "");
}

async function checkFiles(tarball: string): Promise<void> {
	const files = (await run("tar", ["-tzf", tarball]))
		.split("\n")
		.filter((line) => line !== "" && !line.endsWith("/"))
		.map((line) => line.replace(/^package\//, ""));
	const unwanted = files.filter(
		(file) =>
			!ALLOWED.some((pattern) => pattern.test(file)) ||
			DENIED.some((pattern) => pattern.test(file)),
	);
	assert.deepEqual(unwanted, [], "the tarball holds what must not be published");
	const missing = REQUIRED.filter((file) => !files.includes(file));
	assert.deepEqual(missing, [], "the tarball lacks what the package needs");

	const { size } = await stat(tarball);
	console.log(`the tarball has ${files.length} files and ${Math.ceil(size / 1024)} kB`);
}

/** Makes a new project in `dir` whose one dependency is the tarball. */
async function install(tarball: string, dir: string): Promise<void> {
	const manifest = { name: "smoke", version: "1.0.0", private: true, type: "module" };
	await writeFile(join(dir, "package.json"), JSON.stringify(manifest));
	await run(
		"npm",
		["install", "--ignore-scripts", "--no-audit", "--no-fund", tarball],
		{ cwd: dir, env: envWithoutPnpm() },
	);
}

/** The file that `specifier` leads to for a module in `project`. */
function resolveFrom(project: string, specifier: string): string {
	const file = createRequire(join(project, "package.json")).resolve(specifier);
	assert.ok(
		file.startsWith(join(project, "node_modules") + sep),
		`${specifier} is not the installed one: ${file}`,
	);
	return file;
}

/** Imports an entry of the installed package, which has to export what its source does. */
async function importFrom<T extends object>(
	project: string,
	specifier: string,
	source: T,
): Promise<T> {
	const installed = await import(pathToFileURL(resolveFrom(project, specifier)).href);
	assert.deepEqual(Object.keys(installed), Object.keys(source), specifier);
	return installed;
}

/** An app that only asks idgate must not load a server, so these entries load nothing. */
async function checkLoadsNothing(project: string, specifier: string): Promise<void> {
	const code = await readFile(resolveFrom(project, specifier), "utf8");
	assert.equal(
		LOADS_A_MODULE.exec(code)?.[0],
		undefined,
		`${specifier} loads a module`,
	);
}

/** Runs a command of the installed package, and returns what it printed. */
type RunCli = (project: string, name: string, ...args: string[]) => Promise<string>;

/** As the documents have it. With `--no`, npx never takes the package from the registry. */
const runCommand: RunCli = (project, ...args) =>
	run("npx", ["--no", NAME, ...args], {
		cwd: project,
		env: envWithoutPnpm(),
		isSecret: true,
	});

/** By the path of its file, which is how the image has it, and older documents of apps. */
const runFile: RunCli = (project, name, ...args) => {
	const file = join(project, "node_modules", NAME, `dist/cli/${name}.js`);
	return run(process.execPath, [file, ...args], { cwd: project, isSecret: true });
};

/** A token and its hash, from the command of the installed package. */
async function makeToken(
	project: string,
	runCli: RunCli,
): Promise<{ token: string; hash: string }> {
	const printed = await runCli(project, "new-token");
	const [, token, hash] =
		/^token: (\S+)\ntoken_hash: ([0-9a-f]{64})\n$/.exec(printed) ?? [];
	// Without the output in the message: it holds a token.
	assert.ok(token && hash, "new-token does not print a token and a hash");
	return { token, hash };
}

/** A password and its hash, from the command of the installed package. */
async function makePassword(
	project: string,
	runCli: RunCli,
): Promise<{ password: string; hash: string }> {
	const printed = await runCli(project, "new-password");
	const [, password, hash] =
		/^password: (\S+)\npassword_hash: (\S+)\n$/.exec(printed) ?? [];
	// Without the output in the message: it holds a password.
	assert.ok(password && hash, "new-password does not print a password and a hash");
	return { password, hash };
}

/** Gives a person of the configuration a new password, and returns it. */
async function setPassword(
	project: string,
	who: string,
	configDir: string,
): Promise<string> {
	const config = relative(project, configDir);
	const printed = await runCommand(project, "set-password", who, "--config", config);
	const [, password] = /^password: (\S+)\n$/.exec(printed) ?? [];
	assert.ok(password, "set-password does not print a password alone");
	return password;
}

async function get(url: string | URL): Promise<Response> {
	const signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
	const response = await fetch(url, { signal });
	assert.equal(response.status, 200, `GET ${url}`);
	return response;
}

/** The page with its script, and the look: files that only a complete build has. */
async function checkPage(serverUrl: string): Promise<void> {
	const pageUrl = `${serverUrl}/`;
	const page = await get(pageUrl);
	assert.equal(page.headers.get("content-security-policy"), PAGE_CSP);
	const script = /src="(\.\/assets\/[^"]+\.js)"/.exec(await page.text())?.[1];
	assert.ok(script, "the page names no script in assets/");
	assert.notEqual(await (await get(new URL(script, pageUrl))).text(), "", script);

	const theme = await get(`${serverUrl}/theme.css`);
	assert.match(await theme.text(), /--stuic-color-background:/);
}

/** Signs a person in the way the page does, and returns the browser's `Cookie` header. */
async function signIn(
	serverUrl: string,
	email: string,
	transport: ReturnType<typeof createTestTransport>,
): Promise<string> {
	const jar = createCookieJar();
	async function post(path: string, body: object): Promise<unknown> {
		const response = await fetch(`${serverUrl}${path}`, {
			method: "POST",
			headers: {
				origin: PUBLIC_ORIGIN,
				"content-type": "application/json",
				cookie: jar.header(),
			},
			body: JSON.stringify(body),
			signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
		});
		assert.equal(response.status, 200, `POST ${path}`);
		jar.store(response);
		return response.json();
	}

	await post("/api/otp/request", { email });
	await waitFor(() => transport.sent.length === 1, "the mail with the code");
	assert.equal(transport.sent[0]?.to, email);
	const code = codeFrom(transport.sent[0]);
	const verified = await post("/api/otp/verify", { email, code });
	assert.deepEqual(verified, { ok: true, identity: JANA });
	return jar.header();
}

/** Signs a person in with a password, the way the page does, or is refused with a 401. */
async function signInWithPassword(
	serverUrl: string,
	email: string,
	password: string,
	isRight = true,
): Promise<void> {
	const response = await fetch(`${serverUrl}/api/password/verify`, {
		method: "POST",
		headers: { origin: PUBLIC_ORIGIN, "content-type": "application/json" },
		body: JSON.stringify({ email, password }),
		signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
	});
	assert.equal(response.status, isRight ? 200 : 401, "POST /api/password/verify");
	if (!isRight) return;
	assert.deepEqual(await response.json(), { ok: true, identity: JANA });
	assert.ok(response.headers.getSetCookie().length > 0, "it sets no session cookie");
}

/** Uses the installed package over the configuration in `configDir`, which it writes. */
async function use(project: string, configDir: string): Promise<void> {
	const index = await importFrom(project, NAME, sourceIndex);
	const { createIdentityKit } = await importFrom(project, `${NAME}/kit`, sourceKit);
	await importFrom(project, `${NAME}/demino`, sourceDemino);
	for (const entry of ["kit", "demino"]) {
		await checkLoadsNothing(project, `${NAME}/${entry}`);
	}
	const { version } = JSON.parse(await readFile(join(ROOT, "package.json"), "utf8"));
	assert.equal(index.VERSION, version);

	await makeToken(project, runFile);
	await makePassword(project, runFile);
	const { token, hash } = await makeToken(project, runCommand);
	const made = await makePassword(project, runCommand);
	await writeFile(join(configDir, PEOPLE_FILE), DEFAULT_PEOPLE);
	await writeFile(
		join(configDir, PASSWORDS_FILE),
		`id;password_hash\n${JANA.id};${made.hash}\n`,
	);
	await writeFile(
		join(configDir, AGENTS_FILE),
		`id;name;groups;token_hash\n${BOT.id};${BOT.name};${BOT.groups.join(" ")};${hash}\n`,
	);

	const transport = createTestTransport();
	const options: sourceIndex.IdgateOptions = {
		publicUrl: PUBLIC_URL,
		sessionSecret: "a-secret-of-the-smoke-test-and-of-nothing-else",
		configDir,
		mail: { transport, from: "idgate@example.com" },
		passwords: true,
	};
	const server = await index.startServer(options, { port: 0 });
	// `startServer` keeps its instance to itself. This one has the same options, and so it
	// knows the same sessions: they are in the cookies, and nowhere on the server.
	const idgate = index.createIdgate(options);
	try {
		await checkPage(server.url);
		const cookie = await signIn(server.url, JANA.email, transport);
		await signInWithPassword(server.url, JANA.email, made.password);
		// The server goes on, and sees the new hash at the next sign-in.
		const next = await setPassword(project, JANA.email, configDir);
		await signInWithPassword(server.url, JANA.email, made.password, false);
		await signInWithPassword(server.url, JANA.email, next);
		const authorization = `Bearer ${token}`;
		const kits = {
			"over HTTP": createIdentityKit({ url: server.url }),
			"in the same process": idgate.kit,
		};
		for (const [how, kit] of Object.entries(kits)) {
			const identityOf = async (from: sourceKit.Credentials) =>
				(await kit.ask(from)).identity;
			assert.deepEqual(await identityOf({ cookie }), JANA, `the person, ${how}`);
			assert.deepEqual(
				await identityOf({ authorization }),
				BOT,
				`the agent, ${how}`,
			);
			assert.equal(await identityOf({}), null, `nobody, ${how}`);
		}
	} finally {
		await idgate.close();
		await server.close();
	}
}

async function smoke(work: string): Promise<void> {
	const makeDir = async (name: string): Promise<string> => {
		const path = join(work, name);
		await mkdir(path);
		return path;
	};

	console.log("building and packing");
	await run("pnpm", ["run", "build"]);
	const tarball = await pack(await makeDir("pack"));
	await checkFiles(tarball);

	console.log("installing the tarball into an empty project");
	const project = await makeDir("project");
	await install(tarball, project);

	console.log("using the installed package");
	await use(project, await makeDir("config"));
}

// Node names a module by its real path, and on macOS the temporary directory is a link.
const work = await realpath(await mkdtemp(join(tmpdir(), "idgate-smoke-npm-")));
try {
	await smoke(work);
	console.log("smoke:npm passed");
} catch (err) {
	console.error("smoke:npm failed:", err);
	process.exitCode = 1;
} finally {
	await rm(work, { recursive: true, force: true });
}
