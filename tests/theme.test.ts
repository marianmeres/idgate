import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, test } from "node:test";
import { ConfigError } from "../src/options.ts";
import {
	buildThemeCss,
	MAX_THEME_CSS,
	readBundledTheme,
	THEME_FILE,
} from "../src/theme.ts";
import type { TestIdgate } from "./helpers.ts";
import { createTestIdgate, withTestIdgate } from "./helpers.ts";

/** A bundled theme as the package has it. */
const bundled = (name: string): Promise<string> =>
	readFile(
		new URL(import.meta.resolve(`@marianmeres/design-tokens/css/${name}.css`)),
		"utf8",
	);

const OWN = ":root { --stuic-color-primary: #c0ffee; } /* žltá */\n";

async function cssOf(t: TestIdgate): Promise<string> {
	const res = await t.fetch("/theme.css");
	assert.equal(res.status, 200);
	return res.text();
}

const warnings = (t: TestIdgate): string[] =>
	t.logger.lines.filter(({ level }) => level === "warn").map(({ text }) => text);

describe("the bundled theme", () => {
	test("is zinc unless the options name another, light and dark", () =>
		withTestIdgate({}, async (t) => {
			const css = await cssOf(t);
			assert.equal(css, await bundled("zinc"));
			assert.match(css, /^:root \{/m);
			assert.match(css, /^:root\.dark \{/m);
			assert.deepEqual(warnings(t), []);
		}));

	test("is the one the options name", () =>
		withTestIdgate({ options: { theme: "slate-teal-ocean" } }, async (t) => {
			assert.equal(await cssOf(t), await bundled("slate-teal-ocean"));
		}));

	test("a name that no theme has stops the start with an error that names theme", async () => {
		const namesIt = (err: unknown): boolean =>
			err instanceof ConfigError &&
			err.message.includes('"theme"') &&
			err.message.includes("no-such-theme");
		assert.throws(() => readBundledTheme("no-such-theme"), namesIt);
		await assert.rejects(
			createTestIdgate({ options: { theme: "no-such-theme" } }),
			namesIt,
		);
	});
});

describe("the deployment's own CSS", () => {
	test("comes after the theme, and is read again each time", () =>
		withTestIdgate({}, async (t) => {
			const theme = await bundled("zinc");
			await t.writeConfig(THEME_FILE, OWN);
			const css = await cssOf(t);
			assert.ok(css.startsWith(theme));
			assert.ok(css.endsWith(OWN));
			assert.equal(css, await buildThemeCss(t.idgate.options, theme));

			await t.writeConfig(THEME_FILE, "a{}");
			assert.ok((await cssOf(t)).endsWith("\na{}"));
			await t.writeConfig(THEME_FILE, "");
			assert.equal((await cssOf(t)).trim(), theme.trim());
			assert.deepEqual(warnings(t), []);
		}));

	test("loses a byte-order mark, which would break its first rule", () =>
		withTestIdgate({}, async (t) => {
			await t.writeConfig(THEME_FILE, `﻿${OWN}`);
			const css = await cssOf(t);
			assert.ok(css.endsWith(`\n${OWN}`));
			assert.ok(!css.includes("﻿"));
		}));

	test("is taken up to the limit, counted in bytes, and left out above it", () =>
		withTestIdgate({}, async (t) => {
			const theme = await bundled("zinc");
			const longest = "ž".repeat(MAX_THEME_CSS / 2);
			await t.writeConfig(THEME_FILE, longest);
			assert.ok((await cssOf(t)).endsWith(longest));
			assert.deepEqual(warnings(t), []);

			await t.writeConfig(THEME_FILE, `${longest}x`);
			for (let i = 0; i < 3; i++) assert.equal(await cssOf(t), theme);
			assert.equal(warnings(t).length, 1, "it is said once");
			assert.match(warnings(t)[0] ?? "", /theme\.css.* 100001 .*100000/);

			await t.writeConfig(THEME_FILE, `${longest}xy`);
			for (let i = 0; i < 3; i++) assert.equal(await cssOf(t), theme);
			assert.equal(warnings(t).length, 2, "and again when its size has changed");
			assert.match(warnings(t)[1] ?? "", / 100002 /);

			await t.writeConfig(THEME_FILE, OWN);
			assert.ok((await cssOf(t)).endsWith(OWN));
			await t.writeConfig(THEME_FILE, `${longest}xy`);
			assert.equal(await cssOf(t), theme);
			assert.equal(warnings(t).length, 3, "and when it is wrong once more");
		}));

	test("is left out when it is no file, with a warning", () =>
		withTestIdgate({}, async (t) => {
			await mkdir(join(t.dirs.config, THEME_FILE));
			assert.equal(await cssOf(t), await bundled("zinc"));
			assert.equal(warnings(t).length, 1);
			assert.match(warnings(t)[0] ?? "", /theme\.css is left out/);
		}));
});

describe("GET /theme.css", () => {
	test("is a stylesheet that a browser asks for again, and gets when it has changed", () =>
		withTestIdgate({}, async (t) => {
			const get = (etag = "", method = "GET") =>
				t.fetch("/theme.css", { method, headers: { "if-none-match": etag } });

			const first = await get();
			assert.equal(first.headers.get("content-type"), "text/css; charset=utf-8");
			assert.equal(first.headers.get("cache-control"), "no-cache");
			assert.equal(first.headers.get("x-content-type-options"), "nosniff");
			const etag = first.headers.get("etag") ?? "";
			assert.match(etag, /^"[^"]+"$/);

			const same = await get(etag);
			assert.equal(same.status, 304);
			assert.equal(same.headers.get("cache-control"), "no-cache");
			assert.equal(await same.text(), "");
			const head = await get("", "HEAD");
			assert.equal(head.headers.get("etag"), etag);
			assert.equal(await head.text(), "");

			await t.writeConfig(THEME_FILE, OWN);
			const changed = await get(etag);
			assert.equal(changed.status, 200);
			assert.notEqual(changed.headers.get("etag"), etag);
			assert.ok((await changed.text()).endsWith(OWN));
		}));
});
