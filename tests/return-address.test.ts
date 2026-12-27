import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createMockTransport } from "@marianmeres/send-email";
import type { IdgateOptions, ResolvedOptions } from "../src/options.ts";
import { resolveOptions } from "../src/options.ts";
import { MAX_RETURN_LENGTH, resolveReturn } from "../src/return-address.ts";

const TAB = "\t";

function options(overrides: Partial<IdgateOptions> = {}): ResolvedOptions {
	return resolveOptions({
		publicUrl: "https://example.com/id",
		allowedOrigins: ["https://app.example.com"],
		sessionSecret: "s".repeat(32),
		configDir: "/nonexistent/idgate/config",
		mail: { transport: createMockTransport(), from: "idgate@example.com" },
		...overrides,
	});
}

/** A path of exactly `length` characters. */
const pathOf = (length: number) => `/${"x".repeat(length - 1)}`;

describe("resolveReturn", () => {
	const o = options();

	const taken: [value: string, answer: string][] = [
		["/docs/#/files/a%20b.pdf", "https://example.com/docs/#/files/a%20b.pdf"],
		["https://example.com/x?y=1#z", "https://example.com/x?y=1#z"],
		["https://app.example.com/t/42", "https://app.example.com/t/42"],
		["/", "https://example.com/"],
		["/a?b=https://evil.example/", "https://example.com/a?b=https://evil.example/"],
		// A path that comes to start with two slashes still names the host in the answer.
		["/.//evil.example", "https://example.com//evil.example"],
		// The answer is written as the browser would write it.
		["HTTPS://Example.COM:443", "https://example.com/"],
	];
	for (const [value, answer] of taken) {
		test(`${JSON.stringify(value)} is taken`, () => {
			assert.equal(resolveReturn(o, value), answer);
		});
	}

	const refused: [what: string, value: unknown][] = [
		["another host without a scheme", "//evil.example/x"],
		["the same after three slashes", "///evil.example/x"],
		["a backslash for the second slash", "/\\evil.example"],
		["a tab between two slashes", `/${TAB}/evil.example`],
		["a line break between two slashes", "/\n/evil.example"],
		["a control character at the end", "/docs/\u0000"],
		["a control character past ASCII", "/docs/\u0085"],
		["a backslash in a whole URL", "https://evil.example\\@example.com/"],
		["a space before two slashes", " //evil.example"],
		["another host", "https://evil.example/"],
		["a host that starts like the public one", "https://example.com.evil.example/"],
		["a host that ends like the public one", "https://evilexample.com/"],
		["a subdomain that is not allowed", "https://other.example.com/"],
		["the public host as a user name", "https://example.com@evil.example/"],
		["a user name and a password", "https://user:pw@example.com/"],
		["a user name alone", "https://user@example.com/"],
		["another scheme, so another origin", "http://example.com/"],
		["another port, so another origin", "https://example.com:8443/"],
		["another host after one slash", "https:/evil.example/"],
		["a script", "javascript:alert(1)"],
		["a document in the address", "data:text/html,x"],
		["a blob of the public origin", "blob:https://example.com/7b1c"],
		["neither a path nor a whole URL", "docs/x"],
		["a hash alone", "#/files"],
		["a whole URL that does not parse", "https://"],
		["2001 characters", pathOf(2001)],
		["a number", 42],
		["null", null],
		["nothing", undefined],
		["a list", ["/docs/"]],
		["an empty text", ""],
	];
	for (const [what, value] of refused) {
		test(`${what} is refused`, () => {
			assert.equal(resolveReturn(o, value), null);
		});
	}

	test("2000 characters are not too many", () => {
		assert.equal(MAX_RETURN_LENGTH, 2000);
		assert.equal(
			resolveReturn(o, pathOf(2000)),
			`https://example.com${pathOf(2000)}`,
		);
	});

	test("without allowedOrigins only the public origin is taken", () => {
		const alone = options({ allowedOrigins: [] });
		assert.equal(resolveReturn(alone, "https://app.example.com/t/42"), null);
		assert.equal(resolveReturn(alone, "/t/42"), "https://example.com/t/42");
	});

	test("on a loopback host an http: address is taken", () => {
		const local = options({ publicUrl: "http://localhost:1234/id" });
		assert.equal(resolveReturn(local, "/docs/"), "http://localhost:1234/docs/");
		assert.equal(
			resolveReturn(local, "http://localhost:1234/docs/"),
			"http://localhost:1234/docs/",
		);
		assert.equal(resolveReturn(local, "http://localhost:4321/docs/"), null);
	});
});
