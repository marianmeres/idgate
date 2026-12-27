// The parts of the page's code that need no browser.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ownLanguageName, pickLanguage } from "../client/src/lib/languages.ts";
import { mainSite } from "../client/src/lib/main-site.ts";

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
