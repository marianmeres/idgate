// The countries of IP addresses: when the database is loaded, what happens without one that can
// be used, and that nothing is left watching it.
import assert from "node:assert/strict";
import { unwatchFile, watchFile } from "node:fs";
import { copyFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import { createIpCountries } from "../src/ip-countries.ts";
import type { TestLogger } from "./helpers.ts";
import { createTestLogger, IP_COUNTRY_DB, waitFor } from "./helpers.ts";

let dir: string;
let file: string;
let logger: TestLogger;

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "idgate-ip-"));
	file = join(dir, "ipinfo_lite.mmdb");
	logger = createTestLogger();
});

afterEach(() => rm(dir, { recursive: true, force: true }));

/** What was logged, each line with its level in front. */
const said = () => logger.lines.map(({ level, text }) => `${level}: ${text}`);

/** Runs `body` with what Node has to watch `file` with, which is one thing for a file. */
function withWatcher<T>(body: (watcher: ReturnType<typeof watchFile>) => T): T {
	const own = () => {};
	try {
		return body(watchFile(file, { persistent: false }, own));
	} finally {
		unwatchFile(file, own);
	}
}

/** How many watch the file, besides the one who asks. */
const watchers = () => withWatcher((watcher) => watcher.listenerCount("change") - 1);

/** Says that the file has changed, as Node does within some seconds. */
const noticeChange = () => withWatcher((watcher) => void watcher.emit("change"));

describe("the lookup", () => {
	test("gives the country of a public address, and of nothing else", async () => {
		const countries = createIpCountries({ file: IP_COUNTRY_DB, logger });
		const countryOf = await countries.load();
		assert.equal(countryOf("1.0.0.1"), "AU");
		assert.equal(countryOf("::ffff:1.0.16.1"), "JP");
		for (const ip of ["203.0.113.7", "192.168.1.1", "127.0.0.1", "unknown", ""]) {
			assert.equal(countryOf(ip), null, ip);
		}
		await countries.close();
		assert.deepEqual(said(), []);
	});

	test("knows no country without a file, and says nothing about it", async () => {
		const countries = createIpCountries({ file: null, logger });
		assert.equal((await countries.load())("1.0.0.1"), null);
		await countries.close();
		assert.deepEqual(said(), []);
	});
});

describe("the database", () => {
	test("is loaded when it is first asked for, once for all who ask", async () => {
		await copyFile(IP_COUNTRY_DB, file);
		const countries = createIpCountries({ file, logger });
		assert.equal(watchers(), 0);
		const lookups = await Promise.all([countries.load(), countries.load()]);
		lookups.push(await countries.load());
		for (const countryOf of lookups) assert.equal(countryOf("1.0.0.1"), "AU");
		assert.equal(watchers(), 1);
		await countries.close();
	});

	test("that is missing is warned of once, and is used once it is there", async () => {
		const countries = createIpCountries({ file, logger });
		assert.deepEqual(said(), []);
		for (let i = 0; i < 3; i++) {
			assert.equal((await countries.load())("1.0.0.1"), null);
		}
		assert.equal(said().length, 1);
		assert.match(said()[0] ?? "", /^warn: .*ipinfo_lite\.mmdb.*ENOENT/);

		// Another thing that is wrong is news.
		await writeFile(file, "no database");
		for (let i = 0; i < 2; i++) await countries.load();
		assert.equal(said().length, 2);
		assert.equal(watchers(), 0);

		await copyFile(IP_COUNTRY_DB, file);
		assert.equal((await countries.load())("1.0.0.1"), "AU");
		assert.equal(said().length, 2);
		await countries.close();
	});

	test("that is replaced is loaded, and one that cannot be used is not", async () => {
		await copyFile(IP_COUNTRY_DB, file);
		const countries = createIpCountries({ file, logger });
		const countryOf = await countries.load();
		noticeChange();
		await waitFor(() => said().length === 1, "the word of a new database");
		assert.match(said()[0] ?? "", /^log: .*built 2026-12-27$/);

		await writeFile(file, "no database");
		noticeChange();
		await waitFor(() => said().length === 2, "the word of a bad one");
		assert.match(said()[1] ?? "", /^warn: .*ipinfo_lite\.mmdb/);
		assert.equal(countryOf("1.0.0.1"), "AU");
		assert.equal((await countries.load())("1.0.0.1"), "AU");
		await countries.close();
	});
});

describe("close", () => {
	test("stops the watching, also of a file that is still being loaded", async () => {
		await copyFile(IP_COUNTRY_DB, file);
		for (const isLoaded of [true, false]) {
			const countries = createIpCountries({ file, logger });
			const loading = countries.load();
			if (isLoaded) {
				await loading;
				assert.equal(watchers(), 1);
			}
			await countries.close();
			assert.equal(watchers(), 0);
			assert.equal((await loading)("1.0.0.1"), "AU");
		}
	});

	test("is the end: nothing is loaded after it", async () => {
		await copyFile(IP_COUNTRY_DB, file);
		const countries = createIpCountries({ file, logger });
		await countries.close();
		assert.equal((await countries.load())("1.0.0.1"), null);
		assert.equal(watchers(), 0);
	});
});
