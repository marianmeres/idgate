// The page, the files it loads and the deployment's own files, over the build in
// `fixtures/client/` and at two mount paths.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { AGENTS_FILE } from "../src/agents-file.ts";
import { ConfigError } from "../src/options.ts";
import { PASSWORDS_FILE } from "../src/passwords-file.ts";
import { PEOPLE_FILE } from "../src/people-file.ts";
import { newToken } from "../src/tokens.ts";
import type { TestIdgate, TestIdgateInput } from "./helpers.ts";
import {
	agentsFile,
	CLIENT_DIR,
	createTestIdgate,
	JANA,
	signInAs,
	withTestIdgate,
} from "./helpers.ts";

/** Written out, and not imported, so that a change of the policy is a change here too. */
const PAGE_CSP =
	"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
	"img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; " +
	"base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const PUBLIC_FILE_CSP = "default-src 'none'; sandbox";

const ASSET = "/assets/app-1a2b3c4d.js";
const LOGO = '<svg xmlns="http://www.w3.org/2000/svg"><title>a logo</title></svg>\n';

const fixture = (path: string): Promise<string> =>
	readFile(join(CLIENT_DIR, path), "utf8");

function assertPageHeaders({ headers }: Response): void {
	assert.equal(headers.get("content-security-policy"), PAGE_CSP);
	assert.equal(headers.get("x-content-type-options"), "nosniff");
	assert.equal(headers.get("referrer-policy"), "no-referrer");
	assert.equal(headers.get("cache-control"), "no-cache");
}

async function assertPage(res: Response): Promise<void> {
	assert.equal(res.status, 200);
	assert.equal(res.headers.get("content-type"), "text/html; charset=utf-8");
	assertPageHeaders(res);
	assert.equal(await res.text(), await fixture("index.html"));
}

/** A refusal is JSON that no cache keeps, whatever kind of file was asked for. */
async function assertRefused(
	res: Response,
	status: number,
	what: string,
	error?: string,
): Promise<void> {
	assert.equal(res.status, status, what);
	assert.match(res.headers.get("content-type") ?? "", /^application\/json/, what);
	assert.equal(res.headers.get("cache-control"), "no-store", what);
	const body = (await res.json()) as { error?: unknown };
	assert.deepEqual(Object.keys(body), ["error"], what);
	if (error === undefined) assert.equal(typeof body.error, "string", what);
	else assert.equal(body.error, error, what);
}

/** Lines of the log about a missing build. */
const missingBuild = (t: TestIdgate): string[] =>
	t.logger.lines
		.filter(({ level, text }) => level === "warn" && text.includes("index.html"))
		.map(({ text }) => text);

for (const publicUrl of ["https://example.com", "https://example.com/id"]) {
	describe(`the files at ${publicUrl}`, () => {
		const run = (body: (t: TestIdgate) => Promise<void>, input?: TestIdgateInput) =>
			withTestIdgate({ publicUrl, ...input }, body);

		test("the page is the build's, with its policy, for anybody", () =>
			run(async (t) => {
				await assertPage(await t.fetch("/"));
				await assertPage(await t.fetch("/?return=%2Fdocs%2F"));
				await assertPage(await t.fetch("/index.html"));
				const jar = await signInAs(t, JANA.email);
				await assertPage(await t.fetch("/", { jar }));
				assert.deepEqual(missingBuild(t), []);
			}));

		test("the page is not sent again while it is the same, and HEAD has no body", () =>
			run(async (t) => {
				const head = await t.fetch("/", { method: "HEAD" });
				assert.equal(head.status, 200);
				assertPageHeaders(head);
				assert.equal(await head.text(), "");
				const etag = head.headers.get("etag") ?? "";
				assert.notEqual(etag, "");
				const again = await t.fetch("/", { headers: { "if-none-match": etag } });
				assert.equal(again.status, 304);
				assertPageHeaders(again);
			}));

		test("no answer is for a search engine to list, whatever was asked for", () =>
			run(async (t) => {
				await t.writeConfig("public/logo.svg", LOGO);
				const etag = (await t.fetch("/")).headers.get("etag") ?? "";
				const answers: [number, string, RequestInit?][] = [
					[200, "/"],
					[200, "/?return=%2Fdocs%2F"],
					[200, "/", { method: "HEAD" }],
					[304, "/", { headers: { "if-none-match": etag } }],
					[200, ASSET],
					[200, "/public/logo.svg"],
					[200, "/favicon.svg"],
					[200, "/theme.css"],
					[200, "/health"],
					[200, "/api/boot"],
					[200, "/api/whoami"],
					[404, "/nothing"],
					[405, "/api/otp/request"],
				];
				if (publicUrl.endsWith("/id")) answers.push([301, ""]);
				for (const [status, path, init] of answers) {
					const res = await t.fetch(path, init);
					assert.equal(res.status, status, path);
					const robots = res.headers.get("x-robots-tag");
					assert.equal(robots, "noindex, nofollow", `${status} ${path}`);
					await res.body?.cancel();
				}
			}));

		test("the screen with the log is the page at an address of its own", () =>
			run(
				async (t) => {
					const { basePath } = t.idgate.options;
					// For anybody: the page asks who it is, and says so.
					await assertPage(await t.fetch("/log"));
					const page = await t.fetch("/log?a=b");
					await assertPage(page);
					assert.equal(page.headers.get("x-robots-tag"), "noindex, nofollow");
					const etag = (await t.fetch("/")).headers.get("etag") ?? "";
					const again = await t.fetch("/log", {
						headers: { "if-none-match": etag },
					});
					assert.equal(again.status, 304);
					const head = await t.fetch("/log", { method: "HEAD" });
					assert.equal(head.status, 200);
					assert.equal(await head.text(), "");
					// With a slash the page's relative addresses would lead elsewhere.
					const res = await t.fetch("/log/?a=b");
					assert.equal(res.status, 301);
					assert.equal(res.headers.get("location"), `${basePath}/log?a=b`);
					await assertRefused(await t.fetch("/log/more"), 404, "/log/more");
				},
				{ options: { logGroups: ["board"] } },
			));

		test("a file under assets/ is kept for good", () =>
			run(async (t) => {
				const res = await t.fetch(ASSET);
				assert.equal(res.status, 200);
				assert.match(res.headers.get("content-type") ?? "", /^text\/javascript/);
				assert.equal(
					res.headers.get("cache-control"),
					"public, max-age=31536000, immutable",
				);
				assert.equal(res.headers.get("x-content-type-options"), "nosniff");
				assert.equal(await res.text(), await fixture(ASSET));
			}));

		test("a file of public/ is sandboxed, and asked for again", () =>
			run(async (t) => {
				await t.writeConfig("public/logo.svg", LOGO);
				await t.writeConfig("public/fonts/a.woff2", "a font");
				for (const [path, type, text] of [
					["/public/logo.svg", "image/svg+xml; charset=utf-8", LOGO],
					["/public/fonts/a.woff2", "font/woff2", "a font"],
				] as const) {
					const res = await t.fetch(path);
					assert.equal(res.status, 200, path);
					const { headers } = res;
					assert.equal(headers.get("content-type"), type);
					assert.equal(headers.get("content-security-policy"), PUBLIC_FILE_CSP);
					assert.equal(headers.get("x-content-type-options"), "nosniff");
					assert.equal(headers.get("cache-control"), "no-cache");
					assert.equal(await res.text(), text);
				}
			}));

		test("nothing else of the configuration directory can be fetched", () =>
			run(
				async (t) => {
					await t.writeConfig("public/logo.svg", LOGO);
					await t.writeConfig("public/.hidden.svg", LOGO);
					await t.writeConfig("public/fonts/a.woff2", "a font");
					await t.writeConfig("lang/en.json", '{"app.title":"Club"}');
					await t.writeConfig(PASSWORDS_FILE, "id;password_hash\n");
					const names = [
						PEOPLE_FILE,
						AGENTS_FILE,
						PASSWORDS_FILE,
						"lang/en.json",
					];
					const paths = names.flatMap((name) => [
						`/${name}`,
						`/public/${name}`,
						`/public/../${name}`,
						`/public/..%2F${name}`,
						`/public/%2e%2e%2f${name}`,
						`/public/fonts/..%2F..%2F${name}`,
						`/public/..%5C${name}`,
						`/assets/..%2F${name}`,
					]);
					paths.push(
						"/public",
						"/public/",
						"/public/fonts",
						"/public/fonts/",
						"/public/.hidden.svg",
						"/public/%2Ehidden.svg",
						"/public/fonts/..%2Flogo.svg",
						"/public/missing.svg",
						"/logo.svg",
					);
					for (const path of paths) {
						await assertRefused(await t.fetch(path), 404, path);
					}
				},
				{ agents: agentsFile(newToken()) },
			));

		test("nothing outside the build can be fetched", () =>
			run(async (t) => {
				for (const path of [
					"/assets",
					"/assets/",
					"/assets/missing.js",
					"/missing.js",
					"/.env",
					"/assets/..%2Findex.html",
					"/assets/..%2F..%2F..%2Fhelpers.ts",
					"/..%2F..%2Fhelpers.ts",
					"/assets/%2E%2E/%2E%2E/package.json",
					"/api/nothing.js",
					"/nothing",
				]) {
					await assertRefused(await t.fetch(path), 404, path);
				}
				await assertRefused(await t.fetch("/assets/%zz.js"), 400, "%zz");
			}));

		test("the favicon is the deployment's when it has one, and else the build's", () =>
			run(async (t) => {
				const ofBuild = await t.fetch("/favicon.svg");
				assert.equal(ofBuild.status, 200);
				assert.match(
					ofBuild.headers.get("content-type") ?? "",
					/^image\/svg\+xml/,
				);
				assert.equal(ofBuild.headers.get("cache-control"), "no-cache");
				assert.equal(await ofBuild.text(), await fixture("favicon.svg"));

				await t.writeConfig("public/favicon.svg", LOGO);
				const own = await t.fetch("/favicon.svg");
				assert.equal(own.status, 200);
				assert.equal(own.headers.get("content-security-policy"), PUBLIC_FILE_CSP);
				assert.equal(await own.text(), LOGO);
				// It has not changed since, but it is not the file the browser holds.
				const etag = ofBuild.headers.get("etag") ?? "";
				const held = await t.fetch("/favicon.svg", {
					headers: { "if-none-match": etag },
				});
				assert.equal(held.status, 200);
			}));

		test("a GET of a route that takes a POST is still a 405", () =>
			run(async (t) => {
				for (const path of [
					"/api/otp/request",
					"/api/otp/verify",
					"/api/logout",
				]) {
					const res = await t.fetch(path);
					assert.match(res.headers.get("allow") ?? "", /POST/);
					await assertRefused(res, 405, path);
				}
			}));

		test("without a build there is one warning, no page, and an API that answers", async () => {
			const root = await mkdtemp(join(tmpdir(), "idgate-no-build-"));
			try {
				for (const clientDir of [root, join(root, "nothing-here")]) {
					await run(
						async (t) => {
							for (let i = 0; i < 2; i++) {
								const page = await t.fetch("/");
								await assertRefused(page, 404, "/", "client_missing");
							}
							assert.equal((await t.fetch("/health")).status, 200);
							await signInAs(t, JANA.email);
							assert.equal((await t.fetch("/theme.css")).status, 200);
							await assertRefused(
								await t.fetch("/favicon.svg"),
								404,
								"icon",
							);

							const warnings = missingBuild(t);
							assert.equal(warnings.length, 1);
							assert.ok(warnings[0]?.includes(clientDir), warnings[0]);
						},
						{ options: { clientDir } },
					);
				}
			} finally {
				await rm(root, { recursive: true, force: true });
			}
		});

		test("a build that comes later is served without a restart", async () => {
			const root = await mkdtemp(join(tmpdir(), "idgate-late-build-"));
			try {
				await run(
					async (t) => {
						await assertRefused(
							await t.fetch("/"),
							404,
							"/",
							"client_missing",
						);
						await mkdir(root, { recursive: true });
						await writeFile(
							join(root, "index.html"),
							await fixture("index.html"),
						);
						await assertPage(await t.fetch("/"));
					},
					{ options: { clientDir: root } },
				);
			} finally {
				await rm(root, { recursive: true, force: true });
			}
		});
	});
}

describe("the mount path without its slash", () => {
	test("is redirected to the one with it, query kept", () =>
		withTestIdgate({ publicUrl: "https://example.com/id" }, async (t) => {
			for (const query of ["", "?return=%2Fdocs%2F%23%2Fa%3Fb%3D1&lang=sk"]) {
				const res = await t.fetch(query);
				assert.equal(res.status, 301);
				assert.equal(res.headers.get("location"), `/id/${query}`);
			}
		}));

	test("a deeper one too", () =>
		withTestIdgate({ publicUrl: "https://example.com/docs/id" }, async (t) => {
			const res = await t.fetch("");
			assert.equal(res.status, 301);
			assert.equal(res.headers.get("location"), "/docs/id/");
			await assertPage(await t.fetch("/"));
		}));

	test("at the root there is nothing to redirect", () =>
		withTestIdgate({ publicUrl: "https://example.com" }, async (t) => {
			await assertPage(await t.fetch(""));
		}));
});

describe("a mount path with any character in it", () => {
	// What the options let through has to work: a path that starts and then serves no page,
	// or sets no cookie, is found by nobody until somebody tries to sign in.
	test("is refused at the start, or has the page and gives a code", async () => {
		const characters = Array.from({ length: 0x7f }, (_, code) =>
			String.fromCharCode(code),
		);
		let served = 0;
		for (const character of [...characters, "á", "\u00a0", "€"]) {
			const publicUrl = `https://example.com/a${character}b`;
			let t: TestIdgate;
			try {
				t = await createTestIdgate({ publicUrl });
			} catch (err) {
				assert.ok(err instanceof ConfigError, `${publicUrl}: ${err}`);
				continue;
			}
			try {
				const page = await t.fetch("/");
				assert.equal(page.status, 200, `the page of ${publicUrl}`);
				await page.body?.cancel();
				const res = await t.post("/api/otp/request", { email: JANA.email });
				assert.equal(res.status, 200, `a code at ${publicUrl}`);
				assert.notDeepEqual(res.headers.getSetCookie(), [], publicUrl);
				await res.body?.cancel();
				served++;
			} finally {
				await t.dispose();
			}
		}
		assert.ok(served > 60, "the letters and the digits are let through");
	});
});
