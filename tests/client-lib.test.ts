// The parts of the page's code that need no browser.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ownLanguageName, pickLanguage } from "../client/src/lib/languages.ts";
import { mainSite } from "../client/src/lib/main-site.ts";
import { mayReturnNow, noteReturn } from "../client/src/lib/return.ts";

describe("pickLanguage", () => {
	test("takes the first language wanted that is offered", () => {
		assert.equal(pickLanguage(["de", "sk", "en"], ["en", "sk"]), "sk");
		assert.equal(pickLanguage(["en", "sk"], ["sk", "en"]), "en");
	});

	test("takes a language for one of its regions, but the region itself first", () => {
		assert.equal(pickLanguage(["sk-SK", "en"], ["en", "sk"]), "sk");
		assert.equal(pickLanguage(["pt-BR"], ["pt", "pt-BR"]), "pt-BR");
		assert.equal(pickLanguage(["pt"], ["pt-BR"]), null);
	});

	test("gives it as it is offered, whatever its letter case", () => {
		assert.equal(pickLanguage(["PT-br"], ["en", "pt-BR"]), "pt-BR");
	});

	test("finds none", () => {
		assert.equal(pickLanguage(["de", "fr-FR"], ["en", "sk"]), null);
		assert.equal(pickLanguage([], ["en"]), null);
	});
});

describe("ownLanguageName", () => {
	test("is the language's word for itself", () => {
		assert.equal(ownLanguageName("sk"), "slovenčina");
		assert.equal(ownLanguageName("en"), "English");
	});

	test("is the code when there is no name for it", () => {
		assert.equal(ownLanguageName("qqx"), "qqx");
		assert.equal(ownLanguageName("not a language"), "not a language");
	});
});

describe("mainSite", () => {
	test("names the host without its www", () => {
		assert.deepEqual(mainSite("https://www.example.com/club?a=1"), {
			url: "https://www.example.com/club?a=1",
			host: "example.com",
		});
		assert.deepEqual(mainSite("http://localhost:8080/"), {
			url: "http://localhost:8080/",
			host: "localhost",
		});
	});

	test("is no link without an address, or for one that is not of a site", () => {
		for (const address of [
			null,
			"",
			"example.com",
			"/club",
			"javascript:alert(1)",
			"JavaScript:alert(1)//https://example.com",
			"data:text/html,x",
		]) {
			assert.equal(mainSite(address), null, String(address));
		}
	});
});

describe("mayReturnNow", () => {
	const APP = "https://example.com/app/#/deep/link";
	const OTHER = "https://example.com/other/";
	const NOW = Date.UTC(2026, 4, 4, 10);

	/** Runs `body` in a browser where asking for `sessionStorage` calls `get`. */
	function withStorage(get: () => unknown, body: () => void): void {
		const before = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
		Object.defineProperty(globalThis, "sessionStorage", { configurable: true, get });
		try {
			body();
		} finally {
			if (before) Object.defineProperty(globalThis, "sessionStorage", before);
			else Reflect.deleteProperty(globalThis, "sessionStorage");
		}
	}

	/** What a browser keeps for a tab, with `note` in it already. */
	function tab(note?: string) {
		const kept = new Map<string, string>();
		if (note !== undefined) kept.set("idgate:returned", note);
		return {
			kept,
			getItem: (key: string) => kept.get(key) ?? null,
			setItem: (key: string, value: string) => void kept.set(key, value),
		};
	}

	test("is false for the address of the last time, for 10 seconds", () => {
		const storage = tab();
		withStorage(
			() => storage,
			() => {
				assert.equal(mayReturnNow(APP, NOW), true);
				noteReturn(APP, NOW);
				assert.equal(mayReturnNow(APP, NOW), false);
				assert.equal(mayReturnNow(APP, NOW + 9999), false);
				assert.equal(mayReturnNow(APP, NOW + 10_000), true);
				assert.equal(mayReturnNow(OTHER, NOW), true);
			},
		);
		assert.deepEqual(
			[...storage.kept],
			[["idgate:returned", JSON.stringify({ to: APP, at: NOW })]],
		);
	});

	test("starts the 10 seconds anew each time", () => {
		const storage = tab();
		withStorage(
			() => storage,
			() => {
				noteReturn(APP, NOW);
				noteReturn(APP, NOW + 10_000);
				assert.equal(mayReturnNow(APP, NOW + 19_999), false);
				assert.equal(mayReturnNow(APP, NOW + 20_000), true);
			},
		);
	});

	test("is true when the clock was set back, or when the note is not one", () => {
		const later = JSON.stringify({ to: APP, at: NOW + 1 });
		const noTime = JSON.stringify({ to: APP });
		for (const note of [later, noTime, "", "{", "null", "7", "[]", "{}"]) {
			withStorage(
				() => tab(note),
				() => assert.equal(mayReturnNow(APP, NOW), true, note),
			);
		}
	});

	test("is always true in a browser that keeps nothing", () => {
		const refuse = () => {
			throw new Error("The operation is insecure");
		};
		for (const get of [refuse, () => ({ getItem: refuse, setItem: refuse })]) {
			withStorage(get, () => {
				noteReturn(APP, NOW);
				assert.equal(mayReturnNow(APP, NOW), true);
			});
		}
	});
});
