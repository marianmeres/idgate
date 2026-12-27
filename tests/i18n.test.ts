import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { BUILTIN_CATALOGS } from "../src/i18n/catalogs.ts";
import type { Messages } from "../src/i18n/core.ts";
import { createT, PLURAL_SUFFIXES } from "../src/i18n/core.ts";
import { en } from "../src/i18n/en.ts";
import {
	loadAllCustomMessages,
	loadCustomMessages,
	MAX_LANGUAGE_FILE_BYTES,
	messagesFor,
} from "../src/i18n/load.ts";
import { sk } from "../src/i18n/sk.ts";
import type { IdgateLogger } from "../src/options.ts";

/** Keeps the warnings it is given, and nothing else. */
function recorder(): IdgateLogger & { warnings: string[] } {
	const warnings: string[] = [];
	return {
		warnings,
		debug: () => {},
		log: () => {},
		warn: (...args: unknown[]) => {
			warnings.push(args.map(String).join(" "));
		},
		error: () => {},
	};
}

let root: string;
let count = 0;

/** A configuration directory of its own for each call, with `files` in its `lang/`. */
async function configDir(files: Record<string, string> = {}): Promise<string> {
	const dir = join(root, `config-${count++}`);
	await mkdir(join(dir, "lang"), { recursive: true });
	for (const [name, text] of Object.entries(files)) {
		await writeFile(join(dir, "lang", name), text);
	}
	return dir;
}

before(async () => {
	root = await mkdtemp(join(tmpdir(), "idgate-i18n-"));
});

after(async () => {
	await rm(root, { recursive: true, force: true });
});

describe("createT", () => {
	test("fills the placeholders it has a value for, once", () => {
		const t = createT("en", [{ hi: "Hello {name}, {unknown} {name}!", n: "{a}{b}" }]);
		assert.equal(t("hi", { name: "Ann" }), "Hello Ann, {unknown} Ann!");
		assert.equal(t("n", { a: 1, b: "{a}" }), "1{a}", "a value is not a text to fill");
		for (const values of [undefined, null, false] as const) {
			assert.equal(t("hi", values), "Hello {name}, {unknown} {name}!");
		}
	});

	test("gives the fallback, filled, or the key, for a key no layer has", () => {
		const t = createT("en", [{}]);
		assert.equal(t("missing"), "missing");
		assert.equal(t("missing", { x: 1 }, "Fallback {x}"), "Fallback 1");
		assert.equal(t("missing", null, ""), "");
		assert.equal(t("missing", null, false), "missing");
		assert.equal(t("missing", null, true), "missing");
		assert.equal(t("toString"), "toString", "the prototype is not a layer");
	});

	test("takes the text of the last layer that has one", () => {
		const t = createT("en", [{ a: "1", b: "1" }, { b: "2" }, {}]);
		assert.equal(t("a"), "1");
		assert.equal(t("b"), "2");
	});

	test("takes an empty text for a text", () => {
		const t = createT("sk", [{ x: "English" }, { x: "" }]);
		assert.equal(t("x", null, "fallback"), "");
	});

	test("counts in English", () => {
		const t = createT("en", messagesFor("en"));
		const validity = (n: number) => t("mail.otp.validity", { count: n });
		assert.equal(validity(0), "The code is valid for 0 minutes.");
		assert.equal(validity(1), "The code is valid for 1 minute.");
		assert.equal(validity(10), "The code is valid for 10 minutes.");
	});

	test("counts in Slovak, fractions too", () => {
		const t = createT("sk", messagesFor("sk"));
		const validity = (n: number) => t("mail.otp.validity", { count: n });
		assert.equal(validity(1), "Kód platí 1 minútu.");
		assert.equal(validity(2), "Kód platí 2 minúty.");
		assert.equal(validity(4), "Kód platí 4 minúty.");
		assert.equal(validity(5), "Kód platí 5 minút.");
		assert.equal(validity(1.5), "Kód platí 1.5 minúty.");
	});

	test("tries _other and then the bare key for a plural form no layer has", () => {
		const t = createT("sk", [{ a_other: "{count} other", b: "{count} bare" }]);
		assert.equal(t("a", { count: 2 }), "2 other");
		assert.equal(t("b", { count: 2 }), "2 bare");
		assert.equal(t("c", { count: 2 }, "{count} fallback"), "2 fallback");
	});

	test("selects no plural form by a count that is not a number", () => {
		const t = createT("en", [{ x: "bare {count}", x_one: "one", x_other: "other" }]);
		assert.equal(t("x", { count: "1" }), "bare 1");
	});

	test("looks for a plural form in every layer before it settles for another", () => {
		const t = createT("sk", [
			{ f_one: "{count} item", f_other: "{count} items" },
			{ f_one: "{count} kus", f_few: "{count} kusy", f_other: "{count} kusov" },
			{ f_other: "{count} položiek" },
		]);
		assert.equal(t("f", { count: 1 }), "1 kus");
		assert.equal(t("f", { count: 3 }), "3 kusy");
		assert.equal(t("f", { count: 7 }), "7 položiek");
	});

	test("counts as English does in a language it has no rules for", () => {
		const layers = [{ x_one: "one", x_few: "few", x_other: "other" }];
		for (const lang of ["qqq", "not a tag", ""]) {
			const t = createT(lang, layers);
			assert.equal(t("x", { count: 1 }), "one", lang);
			assert.equal(t("x", { count: 3 }), "other", lang);
		}
	});
});

describe("the built-in catalogs", () => {
	const PLURAL_KEY = new RegExp(`^(.+)_(${PLURAL_SUFFIXES.join("|")})$`);
	const base = (key: string) => PLURAL_KEY.exec(key)?.[1] ?? key;
	const bases = (messages: Messages) =>
		[...new Set(Object.keys(messages).map(base))].sort();

	test("hold the same keys, plural forms aside", () => {
		assert.deepEqual(bases(sk), bases(en));
	});

	test("have a text with a count in exactly the plural forms of its language", () => {
		for (const [lang, messages] of Object.entries(BUILTIN_CATALOGS)) {
			const wanted = new Intl.PluralRules(lang).resolvedOptions().pluralCategories;
			const forms = new Map<string, string[]>();
			for (const [key, text] of Object.entries(messages)) {
				const [, name, form] = PLURAL_KEY.exec(key) ?? [];
				if (name === undefined || form === undefined) {
					assert.ok(!text.includes("{count}"), `${lang}: ${key} has no form`);
					continue;
				}
				forms.set(name, [...(forms.get(name) ?? []), form]);
			}
			assert.ok(forms.size > 0, `${lang}: no text with a count`);
			for (const [name, found] of forms) {
				assert.deepEqual(found.sort(), [...wanted].sort(), `${lang}: ${name}`);
			}
		}
	});

	test("have the same placeholders in both languages", () => {
		const placeholders = (messages: Messages) => {
			const found: Record<string, string[]> = {};
			for (const [key, text] of Object.entries(messages)) {
				const names = [...text.matchAll(/\{\w+\}/g)].map((match) => match[0]);
				found[base(key)] = [
					...new Set([...(found[base(key)] ?? []), ...names]),
				].sort();
			}
			return found;
		};
		assert.deepEqual(placeholders(sk), placeholders(en));
	});

	test("hold no text of a screen idgate does not have", () => {
		for (const [lang, messages] of Object.entries(BUILTIN_CATALOGS)) {
			const foreign = Object.keys(messages).filter((key) =>
				/^(browser|viewer|search|support|log|og|menu)\./.test(key),
			);
			assert.deepEqual(foreign, [], lang);
		}
	});

	test("have a title that holds the place, and no description", () => {
		for (const messages of [en, sk]) {
			assert.equal(messages["app.title"], "idgate");
			assert.equal(messages["login.description"], "");
		}
	});

	test("reach nothing but each other, so that the page can be built from them", async () => {
		const shared = ["core.ts", "en.ts", "sk.ts", "catalogs.ts"];
		for (const name of shared) {
			const source = await readFile(
				new URL(`../src/i18n/${name}`, import.meta.url),
				"utf8",
			);
			for (const match of source.matchAll(
				/\b(?:from|import)\s*\(?\s*["']([^"']+)["']/g,
			)) {
				const specifier = match[1] ?? "";
				assert.ok(
					shared.some((other) => specifier === `./${other}`),
					`${name} imports ${specifier}`,
				);
			}
		}
	});

	test("lie between English and the deployment's own texts", () => {
		const custom = { x: "custom" };
		assert.deepEqual(messagesFor("sk", custom), [en, sk, custom]);
		assert.deepEqual(messagesFor("en", custom), [en, custom]);
		assert.deepEqual(messagesFor("de", custom), [en, custom]);
		assert.deepEqual(messagesFor("toString"), [en, {}]);
	});
});

describe("a deployment's own texts", () => {
	test("win over the built-in ones", async () => {
		const dir = await configDir({
			"sk.json": JSON.stringify({
				"app.title": "Spolok",
				"login.description": "Stránky spolku.\nLen pre členov.",
				"mail.otp.validity_few": "Platí {count} minúty.",
			}),
		});
		const logger = recorder();
		const custom = await loadCustomMessages(dir, "sk", logger);
		const t = createT("sk", messagesFor("sk", custom));
		assert.equal(t("app.title"), "Spolok");
		assert.equal(t("login.description"), "Stránky spolku.\nLen pre členov.");
		assert.equal(t("mail.otp.validity", { count: 3 }), "Platí 3 minúty.");
		assert.equal(t("mail.otp.validity", { count: 5 }), "Kód platí 5 minút.");
		assert.equal(t("mail.otp.ignore"), sk["mail.otp.ignore"]);
		assert.deepEqual(logger.warnings, []);
	});

	test("may be a part of a language, with English for the rest", async () => {
		const dir = await configDir({
			"de.json": JSON.stringify({
				"mail.otp.greeting": "Hallo {name},",
				"mail.otp.validity_one": "Der Code ist {count} Minute gültig.",
				"mail.otp.validity_other": "Der Code ist {count} Minuten gültig.",
			}),
		});
		const t = createT("de", messagesFor("de", await loadCustomMessages(dir, "de")));
		assert.equal(t("mail.otp.greeting", { name: "Eva" }), "Hallo Eva,");
		assert.equal(
			t("mail.otp.validity", { count: 10 }),
			"Der Code ist 10 Minuten gültig.",
		);
		assert.equal(t("mail.otp.ignore"), en["mail.otp.ignore"]);
	});

	test("may hold keys that no catalog has, without a word", async () => {
		const texts = {
			"app.title": "Example",
			"browser.root": "Documents",
			"host.items_one": "{count} item",
			anything: "",
		};
		assert.ok(!Object.hasOwn(en, "browser.root"));
		const dir = await configDir({ "en.json": JSON.stringify(texts) });
		const logger = recorder();
		assert.deepEqual(await loadCustomMessages(dir, "en", logger), texts);
		assert.deepEqual(logger.warnings, []);
	});

	test("are read again on every call", async () => {
		const dir = await configDir({ "en.json": JSON.stringify({ a: "Old" }) });
		assert.deepEqual(await loadCustomMessages(dir, "en"), { a: "Old" });
		await writeFile(join(dir, "lang", "en.json"), JSON.stringify({ a: "New" }));
		assert.deepEqual(await loadCustomMessages(dir, "en"), { a: "New" });
	});

	test("are none, without a warning, when there is no file or no directory", async () => {
		const logger = recorder();
		const dir = await configDir();
		assert.deepEqual(await loadCustomMessages(dir, "sk", logger), {});
		assert.deepEqual(
			await loadCustomMessages(join(root, "nowhere"), "sk", logger),
			{},
		);
		assert.deepEqual(logger.warnings, []);
	});

	test("are none, with a warning, when the file is broken JSON", async () => {
		const dir = await configDir({ "sk.json": '{ "login.description": "x", ' });
		const logger = recorder();
		const custom = await loadCustomMessages(dir, "sk", logger);
		assert.deepEqual(custom, {});
		const t = createT("sk", messagesFor("sk", custom));
		assert.equal(t("mail.otp.ignore"), sk["mail.otp.ignore"]);
		assert.equal(logger.warnings.length, 1);
		assert.match(logger.warnings[0] ?? "", /sk\.json.*not valid JSON/);
	});

	test("bring a new warning only when there is something new to say", async () => {
		const dir = await configDir({ "sk.json": "[1, 2]" });
		const file = join(dir, "lang", "sk.json");
		const logger = recorder();
		await loadCustomMessages(dir, "sk", logger);
		await loadCustomMessages(dir, "sk", logger);
		assert.equal(logger.warnings.length, 1);

		await writeFile(file, JSON.stringify({ a: 1 }));
		await loadCustomMessages(dir, "sk", logger);
		assert.equal(logger.warnings.length, 2);
		assert.match(logger.warnings[1] ?? "", /the value of "a" is not a string/);

		// Mended in between, the same mistake is news again.
		await writeFile(file, JSON.stringify({ a: "ok" }));
		assert.deepEqual(await loadCustomMessages(dir, "sk", logger), { a: "ok" });
		await writeFile(file, JSON.stringify({ a: 1 }));
		await loadCustomMessages(dir, "sk", logger);
		assert.equal(logger.warnings.length, 3);
	});

	test("are a JSON object of strings and nothing else", async () => {
		const cases = {
			null: "null",
			"a list": '["a"]',
			"a string": '"text"',
			"an object in an object": JSON.stringify({ login: { heading: "x" } }),
			"a number": JSON.stringify({ "login.heading": 1 }),
		};
		for (const [name, text] of Object.entries(cases)) {
			const dir = await configDir({ "sk.json": text });
			const logger = recorder();
			assert.deepEqual(await loadCustomMessages(dir, "sk", logger), {}, name);
			assert.equal(logger.warnings.length, 1, name);
		}
	});

	test("are not read from a file that is too large", async () => {
		const big = JSON.stringify({ x: "a".repeat(MAX_LANGUAGE_FILE_BYTES) });
		const dir = await configDir({ "sk.json": big });
		const logger = recorder();
		assert.deepEqual(await loadCustomMessages(dir, "sk", logger), {});
		assert.equal(logger.warnings.length, 1);
		assert.match(logger.warnings[0] ?? "", /larger than/);
	});

	test("may come after a byte-order mark", async () => {
		const dir = await configDir({ "sk.json": `﻿${JSON.stringify({ a: "b" })}` });
		assert.deepEqual(await loadCustomMessages(dir, "sk"), { a: "b" });
	});

	test("are none, with a warning, when the file is a directory", async () => {
		const dir = await configDir();
		await mkdir(join(dir, "lang", "sk.json"));
		const logger = recorder();
		assert.deepEqual(await loadCustomMessages(dir, "sk", logger), {});
		assert.equal(logger.warnings.length, 1);
	});

	test("are never looked for outside lang/", async () => {
		const dir = await configDir();
		await writeFile(join(dir, "other.json"), JSON.stringify({ secret: "x" }));
		const logger = recorder();
		const codes = ["../other", "sk/../../other", "SK", "", "sk.json"];
		for (const lang of codes) {
			assert.deepEqual(await loadCustomMessages(dir, lang, logger), {}, lang);
		}
		assert.equal(logger.warnings.length, codes.length);
	});

	test("are read for all languages at once, each on its own", async () => {
		const dir = await configDir({
			"en.json": JSON.stringify({ a: "en" }),
			"sk.json": "broken",
		});
		const logger = recorder();
		assert.deepEqual(await loadAllCustomMessages(dir, ["en", "sk", "de"], logger), {
			en: { a: "en" },
			sk: {},
			de: {},
		});
		assert.equal(logger.warnings.length, 1);
	});
});
