// The parts of the page's code that need no browser.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { LogRecord } from "../client/src/lib/access-log.ts";
import {
	countryName,
	detailKey,
	eventKey,
	formatTime,
	isLogAddress,
	LOOK_KINDS,
	needsLook,
} from "../client/src/lib/access-log.ts";
import { escapeHtml } from "../client/src/lib/html.ts";
import { ownLanguageName, pickLanguage } from "../client/src/lib/languages.ts";
import { mainSite } from "../client/src/lib/main-site.ts";
import { mayReturnNow, noteReturn } from "../client/src/lib/return.ts";
import { ACCESS_EVENTS } from "../src/access-log.ts";
import { parseLogQuery } from "../src/access-log-reader.ts";
import { en } from "../src/i18n/en.ts";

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

describe("a record of the access log", () => {
	const recordOf = (more: Partial<LogRecord>): LogRecord => ({
		time: "2026-12-18T12:00:00.000Z",
		event: "login_failed",
		email: "jana@example.com",
		ip: "198.51.100.10",
		...more,
	});

	test("needs a look when it failed, or the address is nobody's", () => {
		assert.equal(needsLook(recordOf({ event: "login_failed" })), true);
		assert.equal(needsLook(recordOf({ event: "otp_requested", known: false })), true);
		assert.equal(needsLook(recordOf({ event: "otp_requested", known: true })), false);
		assert.equal(needsLook(recordOf({ event: "otp_requested" })), false);
		assert.equal(needsLook(recordOf({ event: "login_ok" })), false);
		assert.equal(needsLook(recordOf({ event: "logout" })), false);
	});

	test("the server knows the kinds that are asked for", () => {
		const query = parseLogQuery(new URLSearchParams({ kind: LOOK_KINDS }));
		assert.deepEqual([...(query?.kinds ?? [])], ["otp_unknown", "login_failed"]);
	});

	test("has a text for each event, method and reason that the server writes", () => {
		const keys = ACCESS_EVENTS.map((event) => eventKey(recordOf({ event })));
		keys.push(eventKey(recordOf({ event: "otp_requested", known: false })));
		assert.equal(new Set(keys).size, ACCESS_EVENTS.length + 1);
		// The reasons that `docs/configuration.md` names.
		const reasons = {
			code: ["mismatch", "no_code", "expired", "exhausted", "unknown"],
			password: ["mismatch", "no_password", "unknown"],
		};
		for (const method of ["code", "password"] as const) {
			keys.push(detailKey(recordOf({ event: "login_ok", method })) ?? "");
			for (const reason of reasons[method]) {
				keys.push(detailKey(recordOf({ method, reason })) ?? "");
			}
		}
		for (const key of keys) assert.ok(en[key], key);
	});

	test("tells a wrong code from a wrong password, and takes no method for a code", () => {
		const reason = "mismatch";
		const keyOf = (method?: "code" | "password") =>
			detailKey(recordOf({ reason, ...(method && { method }) }));
		assert.equal(keyOf("code"), "access_log.reason_wrong_code");
		assert.equal(keyOf(), "access_log.reason_wrong_code");
		assert.equal(keyOf("password"), "access_log.reason_wrong_password");
	});

	test("says no more when there is no more to say", () => {
		assert.equal(detailKey(recordOf({ event: "logout" })), null);
		assert.equal(detailKey(recordOf({ event: "otp_requested", known: true })), null);
		assert.equal(detailKey(recordOf({})), null);
	});

	test("has the name of its country, or the code when there is none", () => {
		assert.equal(countryName("SK", "sk"), "Slovensko");
		assert.equal(countryName("SK", "en"), "Slovakia");
		assert.equal(countryName("QX", "en"), "QX");
		assert.equal(countryName("not a country", "en"), "not a country");
		assert.equal(countryName("SK", "not a language"), "SK");
	});

	test("has its time in words, also for a language that nobody knows", () => {
		const time = "2026-12-18T12:00:00.000Z";
		assert.match(formatTime(time, "en"), /^Dec 1[789], 2026, \d+:\d\d:00\s[AP]M$/);
		assert.match(formatTime(time, "sk"), /^1[789]\. 12\. 2026, \d+:\d\d:00$/);
		assert.match(formatTime(time, "not a language"), /2026/);
	});
});

test("the log's address is told from the mount path, whatever that is called", () => {
	for (const path of ["/log", "/id/log", "/docs/id/log", "/log/log"]) {
		assert.equal(isLogAddress(path), true, path);
	}
	for (const path of [
		"/",
		"/id/",
		"/log/",
		"/id/index.html",
		"/blog/",
		"/id/catalog",
	]) {
		assert.equal(isLogAddress(path), false, path);
	}
});

test("escapeHtml leaves nothing that is markup", () => {
	assert.equal(
		escapeHtml(`<b class="a">it's</b> & more`),
		"&#60;b class=&#34;a&#34;&#62;it&#39;s&#60;/b&#62; &#38; more",
	);
	assert.equal(escapeHtml("Všetko"), "Všetko");
});
