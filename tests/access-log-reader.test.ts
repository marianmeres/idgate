import assert from "node:assert/strict";
import { appendFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import type { AccessRecord } from "../src/access-log.ts";
import { ACCESS_EVENTS, formatAccessLine } from "../src/access-log.ts";
import type { LogPage, LogQuery } from "../src/access-log-reader.ts";
import {
	formatPlace,
	LOG_KINDS,
	MAX_SCAN_BYTES,
	parseLogQuery,
	readLogPage,
} from "../src/access-log-reader.ts";

const NOV = "access-2026-11.jsonl";
const DEC = "access-2026-12.jsonl";
/** The reader takes this much of a file at once. */
const CHUNK = 64 * 1024;

let root: string;
let count = 0;

before(async () => {
	root = await mkdtemp(join(tmpdir(), "idgate-log-reader-"));
});

after(async () => {
	await rm(root, { recursive: true, force: true });
});

/** A record whose address tells it from the others: `1@example.com`, `2@example.com`. */
function recordOf(n: number, more: Partial<AccessRecord> = {}): AccessRecord {
	return {
		time: "2026-12-18T09:30:00.000Z",
		event: "logout",
		email: `${n}@example.com`,
		ip: "203.0.113.7",
		...more,
	};
}

const recordsOf = (from: number, to: number): AccessRecord[] =>
	Array.from({ length: to - from + 1 }, (_, i) => recordOf(from + i));

const linesOf = (records: AccessRecord[]): string =>
	records.map(formatAccessLine).join("");

/** A directory with these files in it. */
async function logWith(files: Record<string, string | Buffer>): Promise<string> {
	const dir = join(root, `log-${count++}`);
	await mkdir(dir);
	for (const [name, content] of Object.entries(files)) {
		await writeFile(join(dir, name), content);
	}
	return dir;
}

function queryOf(text = ""): LogQuery {
	const query = parseLogQuery(new URLSearchParams(text));
	assert.ok(query, `refused: ${text}`);
	return query;
}

/** The numbers in the addresses of a page's records. */
const numbersOf = ({ records }: LogPage): number[] =>
	records.map(({ email }) => Number.parseInt(email, 10));

/** Every page of the log from the newest record to the oldest, each asked for as one goes on. */
async function allPages(
	dir: string,
	query: LogQuery,
	maxScanBytes?: number,
): Promise<LogPage[]> {
	const pages: LogPage[] = [];
	let { before } = query;
	do {
		const page = await readLogPage(dir, { ...query, before }, maxScanBytes);
		pages.push(page);
		before = page.next;
		assert.ok(pages.length < 10_000, "it does not come to an end");
	} while (before !== null);
	return pages;
}

/** `n`, and each number below it down to 1. */
const downFrom = (n: number): number[] => Array.from({ length: n }, (_, i) => n - i);

describe("parseLogQuery", () => {
	test("without parameters, or with empty ones, it is the newest 50 of all", () => {
		for (const text of ["", "q=&kind=&before=&limit=", "q=%20%20&kind=,", "x=1"]) {
			assert.deepEqual(queryOf(text), {
				text: "",
				kinds: new Set(),
				before: null,
				limit: 50,
			});
		}
	});

	test("reads each parameter", () => {
		const query = queryOf(
			"q=%20Jana%40Example.com%20&kind=otp_unknown,login_failed&before=2026-12:4096&limit=100",
		);
		assert.deepEqual(query, {
			text: "jana@example.com",
			kinds: new Set(["otp_unknown", "login_failed"]),
			before: { month: "2026-12", offset: 4096 },
			limit: 100,
		});
		assert.ok(query.before);
		assert.equal(formatPlace(query.before), "2026-12:4096");
	});

	test("takes every event by its name, and one kind besides", () => {
		assert.deepEqual([...LOG_KINDS], [...ACCESS_EVENTS, "otp_unknown"]);
		for (const kind of LOG_KINDS) {
			assert.deepEqual(queryOf(`kind=${kind}`).kinds, new Set([kind]));
		}
	});

	test("refuses what makes no sense, and does not read it as something else", () => {
		for (const text of [
			`q=${"x".repeat(255)}`,
			"kind=login",
			"kind=login_ok,nothing",
			"kind=LOGIN_OK",
			"kind=__proto__",
			"before=2026-12",
			"before=2026-13:0",
			"before=2026-00:0",
			"before=2026-12:-1",
			"before=2026-12:1.5",
			"before=2026-12:1234567890123456",
			"before=../2026-12:0",
			"limit=0",
			"limit=101",
			"limit=1000",
			"limit=-1",
			"limit=1e1",
			"limit=ten",
		]) {
			assert.equal(parseLogQuery(new URLSearchParams(text)), null, text);
		}
		assert.equal(queryOf(`q=${"x".repeat(254)}`).text.length, 254);
	});
});

describe("readLogPage", () => {
	test("gives the newest record first, and every field as it was written", async () => {
		const records: AccessRecord[] = [
			recordOf(1, { event: "otp_requested", known: true }),
			recordOf(2, { event: "login_ok", id: "m-jana", method: "code" }),
			recordOf(3, {
				event: "login_failed",
				method: "password",
				reason: "mismatch",
			}),
			recordOf(4, { id: "m-jana" }),
		];
		const dir = await logWith({ [DEC]: linesOf(records) });
		assert.deepEqual(await readLogPage(dir, queryOf()), {
			records: records.toReversed(),
			next: null,
		});
	});

	test("goes on where a page ended, across the end of a month", async () => {
		const dir = await logWith({
			[NOV]: linesOf(recordsOf(1, 5)),
			[DEC]: linesOf(recordsOf(6, 11)),
		});
		const pages = await allPages(dir, queryOf("limit=4"));
		assert.deepEqual(pages.map(numbersOf), [
			[11, 10, 9, 8],
			[7, 6, 5, 4],
			[3, 2, 1],
		]);
		assert.equal(pages[0]?.next?.month, "2026-12");
		assert.equal(pages[1]?.next?.month, "2026-11");
	});

	test("says that there is nothing older when the last record was the oldest", async () => {
		const dir = await logWith({ [DEC]: linesOf(recordsOf(1, 4)) });
		const pages = await allPages(dir, queryOf("limit=2"));
		assert.deepEqual(pages.map(numbersOf), [
			[4, 3],
			[2, 1],
		]);
	});

	test("a record that is added between two pages moves nothing", async () => {
		const dir = await logWith({ [DEC]: linesOf(recordsOf(1, 4)) });
		const first = await readLogPage(dir, queryOf("limit=2"));
		await appendFile(join(dir, DEC), linesOf(recordsOf(5, 9)));
		const second = await readLogPage(dir, { ...queryOf(), before: first.next });
		assert.deepEqual([first, second].map(numbersOf), [
			[4, 3],
			[2, 1],
		]);
	});

	test("reads a file that is longer than what is read at once", async () => {
		// Two bytes and four to a character, so that some are cut in two between the reads.
		const records = Array.from({ length: 3000 }, (_, i) =>
			recordOf(i + 1, { email: `${i + 1}-ľščťžýáíé-😀@example.com` }),
		);
		const text = linesOf(records);
		assert.ok(Buffer.byteLength(text) > 5 * CHUNK);
		const dir = await logWith({ [DEC]: text });
		const pages = await allPages(dir, queryOf("limit=100"));
		assert.deepEqual(
			pages.flatMap(({ records }) => records),
			records.toReversed(),
		);
	});

	test("a line break at the edge of a read, and at either side of it", async () => {
		for (const by of [-1, 0, 1]) {
			const last = recordOf(551, { reason: "" });
			const text = linesOf([...recordsOf(2, 550), last]);
			last.reason = "x".repeat(CHUNK + by - Buffer.byteLength(text));
			const tail = linesOf([...recordsOf(2, 550), last]);
			assert.equal(Buffer.byteLength(tail), CHUNK + by);
			const dir = await logWith({ [DEC]: linesOf([recordOf(1)]) + tail });
			const pages = await allPages(dir, queryOf("limit=100"));
			assert.deepEqual(pages.flatMap(numbersOf), downFrom(551), `${by}`);
		}
	});

	test("passes over what is not a record", async () => {
		const good = formatAccessLine(recordOf(1)).trimEnd();
		const broken = [
			"",
			"   ",
			good.slice(0, -10),
			`${good}${good}`,
			"null",
			"[]",
			"7",
			'"login_ok"',
			"{}",
			JSON.stringify({ ...recordOf(2), event: "nothing" }),
			JSON.stringify({ ...recordOf(2), event: "toString" }),
			JSON.stringify({ ...recordOf(2), time: "yesterday" }),
			JSON.stringify({ ...recordOf(2), time: 7 }),
			JSON.stringify({ ...recordOf(2), email: null }),
			JSON.stringify({ ...recordOf(2), ip: undefined }),
			"\u0000\u0000\u0000",
		];
		const text = `${broken.join("\n")}\n${good}\r\n${broken.join("\n")}`;
		const dir = await logWith({ [DEC]: text });
		const page = await readLogPage(dir, queryOf());
		assert.deepEqual(page, { records: [recordOf(1)], next: null });
	});

	test("a line without its line break yet is read, when it is whole", async () => {
		const text = linesOf([recordOf(1)]) + JSON.stringify(recordOf(2));
		const dir = await logWith({ [DEC]: text });
		assert.deepEqual(numbersOf(await readLogPage(dir, queryOf())), [2, 1]);
	});

	test("gives no field that a record does not have, nor one of another kind", async () => {
		const extra = {
			...recordOf(1),
			name: "Eve",
			known: "no",
			id: 7,
			method: "magic",
		};
		const dir = await logWith({ [DEC]: `${JSON.stringify(extra)}\n` });
		const { records } = await readLogPage(dir, queryOf());
		assert.deepEqual(records, [recordOf(1)]);
	});

	test("reads the files of the log, and no other of the directory", async () => {
		const dir = await logWith({
			[DEC]: linesOf([recordOf(1)]),
			"access-2026-12.jsonl.bak": linesOf([recordOf(2)]),
			"access-2026-13.jsonl": linesOf([recordOf(3)]),
			"other.jsonl": linesOf([recordOf(4)]),
		});
		await mkdir(join(dir, NOV));
		const page = await readLogPage(dir, queryOf());
		assert.deepEqual([numbersOf(page), page.next], [[1], null]);
	});

	test("without a file, or a directory, there is nothing", async () => {
		const nothing = { records: [], next: null };
		assert.deepEqual(await readLogPage(await logWith({}), queryOf()), nothing);
		const empty = await logWith({ [NOV]: "", [DEC]: "" });
		assert.deepEqual(await readLogPage(empty, queryOf()), nothing);
		const missing = join(root, "never-made");
		assert.deepEqual(await readLogPage(missing, queryOf()), nothing);
	});

	test("goes on from a place that is in no file any more, or past its end", async () => {
		const dir = await logWith({ [NOV]: linesOf(recordsOf(1, 2)) });
		for (const [before, numbers] of [
			["2026-12:4096", [2, 1]],
			["2026-11:999999999999999", [2, 1]],
			["2026-11:0", []],
			["2026-10:4096", []],
		] as const) {
			const page = await readLogPage(dir, queryOf(`before=${before}`));
			assert.deepEqual(numbersOf(page), numbers, before);
			assert.equal(page.next, null, before);
		}
	});
});

describe("what is asked for", () => {
	const records: AccessRecord[] = [
		recordOf(1, { event: "otp_requested", known: true }),
		recordOf(2, { event: "otp_requested", known: false }),
		recordOf(3, { event: "login_failed", method: "code", reason: "mismatch" }),
		recordOf(4, { event: "login_ok", id: "m-Jana", ip: "2001:DB8::7" }),
		recordOf(5, { event: "logout", id: "m-Jana" }),
		recordOf(6, { event: "login_failed", email: "6 Jana <b>@" }),
	];
	let dir: string;

	before(async () => {
		dir = await logWith({ [DEC]: linesOf(records) });
	});

	const find = async (text: string): Promise<number[]> =>
		numbersOf(await readLogPage(dir, queryOf(text)));

	test("a kind, or several", async () => {
		assert.deepEqual(await find("kind=otp_requested"), [2, 1]);
		assert.deepEqual(await find("kind=otp_unknown"), [2]);
		assert.deepEqual(await find("kind=login_ok"), [4]);
		assert.deepEqual(await find("kind=otp_unknown,login_failed"), [6, 3, 2]);
		assert.deepEqual(await find("kind=otp_unknown,otp_requested"), [2, 1]);
	});

	test("a part of the address, the id or the IP address, letter case aside", async () => {
		assert.deepEqual(await find("q=JANA"), [6, 5, 4]);
		assert.deepEqual(await find("q=2001:db8"), [4]);
		assert.deepEqual(await find("q=3%40example"), [3]);
		assert.deepEqual(await find("q=%3Cb%3E"), [6]);
		// The reason and the event are not looked at: there are kinds for those.
		assert.deepEqual(await find("q=mismatch"), []);
		assert.deepEqual(await find("q=.*"), []);
	});

	test("both at once", async () => {
		assert.deepEqual(await find("q=jana&kind=login_failed"), [6]);
	});
});

describe("how far one call looks", () => {
	const wanted = recordOf(1, { event: "login_failed" });
	const query = queryOf("kind=login_failed");

	test("a filter that few records pass stops, and goes on from there", async () => {
		const others = recordsOf(2, 2000);
		const dir = await logWith({
			[NOV]: linesOf([wanted, ...others]),
			[DEC]: linesOf(others),
		});
		const maxScanBytes = 50_000;
		const lineBytes = Buffer.byteLength(linesOf([recordOf(1000)]));
		const pages = await allPages(dir, query, maxScanBytes);
		assert.ok(pages.length > 5, `${pages.length}`);
		assert.deepEqual(
			pages.flatMap(({ records }) => records),
			[wanted],
		);
		for (const [i, { next }] of pages.entries()) {
			const from = pages[i - 1]?.next;
			if (!next || !from || next.month !== from.month) continue;
			const looked = from.offset - next.offset;
			assert.ok(looked >= maxScanBytes, `${looked}`);
			assert.ok(looked < maxScanBytes + lineBytes, `${looked}`);
		}
	});

	test("the limit holds over the end of a month too", async () => {
		const others = linesOf(recordsOf(2, 100));
		const dir = await logWith({ [NOV]: linesOf([wanted]) + others, [DEC]: others });
		const size = Buffer.byteLength(others);
		const page = await readLogPage(dir, query, size + 200);
		assert.deepEqual(page.records, []);
		assert.equal(page.next?.month, "2026-11");
		assert.ok((page.next?.offset ?? 0) > size / 2);
	});

	test("a file without line breaks is passed over in steps", async () => {
		const junk = Buffer.alloc(10 * CHUNK, "x");
		const dir = await logWith({
			[DEC]: Buffer.concat([
				Buffer.from(linesOf([recordOf(1), recordOf(2)])),
				junk,
				Buffer.from(`\n${linesOf([recordOf(3)])}`),
			]),
		});
		// In one call, and in many that stop in the middle of it.
		assert.deepEqual(numbersOf(await readLogPage(dir, queryOf())), [3, 2, 1]);
		const pages = await allPages(dir, queryOf(), CHUNK);
		assert.deepEqual(pages.flatMap(numbersOf), [3, 2, 1]);
		assert.ok(pages.length > 5, `${pages.length}`);
	});

	test("4 MiB are looked through at once", async () => {
		assert.equal(MAX_SCAN_BYTES, 4 * 1024 * 1024);
		const others = linesOf(recordsOf(2, 9999));
		const half = others.repeat(Math.ceil(MAX_SCAN_BYTES / 2 / others.length));
		const dir = await logWith({ [NOV]: linesOf([wanted]), [DEC]: half });
		assert.deepEqual(await readLogPage(dir, query), {
			records: [wanted],
			next: null,
		});
		await writeFile(join(dir, DEC), half + half + others);
		const { records, next } = await readLogPage(dir, query);
		assert.deepEqual(records, []);
		assert.equal(next?.month, "2026-12");
	});
});
