import assert from "node:assert/strict";
import {
	chmod,
	mkdir,
	mkdtemp,
	readdir,
	readFile,
	rm,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import type {
	AccessEntry,
	AccessHook,
	AccessLogOptions,
	AccessRecord,
} from "../src/access-log.ts";
import {
	ACCESS_EVENTS,
	accessLogFileName,
	createAccessLog,
	formatAccessLine,
} from "../src/access-log.ts";
import type { IdgateLogger } from "../src/options.ts";
import { ConfigError } from "../src/options.ts";

const NOW = Date.UTC(2026, 11, 18, 9, 30, 0);
const TIME = "2026-12-18T09:30:00.000Z";
/** The file of the month that `NOW` is in. */
const FILE = "access-2026-12.jsonl";
const ENTRY: AccessEntry = {
	event: "login_ok",
	email: "jana@example.com",
	ip: "203.0.113.7",
};

/** The mode of a directory keeps nobody out who runs as root. */
const canLock = process.platform !== "win32" && process.getuid?.() !== 0;
const needsLock = { skip: !canLock && "needs a POSIX system and a user other than root" };

let root: string;
let count = 0;

before(async () => {
	root = await mkdtemp(join(tmpdir(), "idgate-access-log-"));
});

after(async () => {
	await rm(root, { recursive: true, force: true });
});

/** Keeps what it is given, by level. */
function recorder() {
	const logs: string[] = [];
	const warnings: string[] = [];
	const errors: string[] = [];
	const keep =
		(lines: string[]) =>
		(...args: unknown[]): void => {
			lines.push(args.map(String).join(" "));
		};
	const logger: IdgateLogger = {
		debug: () => {},
		log: keep(logs),
		warn: keep(warnings),
		error: keep(errors),
	};
	return { logger, logs, warnings, errors };
}

async function emptyDir(): Promise<string> {
	const dir = join(root, `log-${count++}`);
	await mkdir(dir);
	return dir;
}

/** A log over a directory of its own, unless told otherwise, on a clock that the test moves. */
async function setup(overrides: Partial<AccessLogOptions> = {}) {
	const dir = overrides.logDir ?? (await emptyDir());
	const clock = { ms: NOW };
	const { logger, ...logged } = recorder();
	const log = createAccessLog({
		logDir: dir,
		onAccess: null,
		retentionMonths: 12,
		now: () => clock.ms,
		logger,
		...overrides,
	});
	return { log, dir, clock, ...logged };
}

/** The lines of a file, the last of which must be a whole one. */
async function linesOf(dir: string, name = FILE): Promise<string[]> {
	const text = await readFile(join(dir, name), "utf8");
	assert.ok(text.endsWith("\n"), "the file ends with a line break");
	return text.slice(0, -1).split("\n");
}

async function recordsOf(dir: string, name = FILE): Promise<AccessRecord[]> {
	return (await linesOf(dir, name)).map((line) => JSON.parse(line));
}

async function idsOf(dir: string, name = FILE): Promise<(string | undefined)[]> {
	return (await recordsOf(dir, name)).map(({ id }) => id);
}

/** An empty file of the log for each `YYYY-MM`. */
async function monthFiles(dir: string, months: string[]): Promise<void> {
	for (const month of months) await writeFile(join(dir, `access-${month}.jsonl`), "");
}

/** A host's function that keeps what it is handed. */
function into(seen: AccessRecord[]): AccessHook {
	return (record) => {
		seen.push(record);
	};
}

/**
 * Runs `fn` in an empty working directory, where a file whose path was made without a
 * directory would land, and checks that it is still empty.
 */
async function makesNoFile(fn: () => Promise<void>): Promise<void> {
	const cwd = process.cwd();
	const dir = await emptyDir();
	process.chdir(dir);
	try {
		await fn();
	} finally {
		process.chdir(cwd);
	}
	assert.deepEqual(await readdir(dir), []);
}

/** A promise, and what settles it. */
function deferred() {
	let resolve = () => {};
	const promise = new Promise<void>((r) => {
		resolve = r;
	});
	return { promise, resolve };
}

/** Lets everything run that waits for nothing but the event loop and the disk. */
const aMoment = () => new Promise((r) => setTimeout(r, 25));

describe("a log line", () => {
	test("is one JSON object: time, event, email, ip, then what the entry has", async () => {
		const { log, dir } = await setup();
		await log.write({
			reason: "mismatch",
			known: true,
			id: "m-1",
			ip: "203.0.113.7",
			email: "jana@example.com",
			event: "login_failed",
		});
		assert.equal(
			await readFile(join(dir, FILE), "utf8"),
			'{"time":"2026-12-18T09:30:00.000Z","event":"login_failed",' +
				'"email":"jana@example.com","ip":"203.0.113.7","id":"m-1","known":true,' +
				'"reason":"mismatch"}\n',
		);
	});

	test("has time as its first key, for every event", async () => {
		const { log, dir } = await setup();
		await log.write(...ACCESS_EVENTS.map((event) => ({ ...ENTRY, event })));
		const records = await recordsOf(dir);
		assert.deepEqual(
			records.map(({ event }) => event),
			["otp_requested", "login_ok", "login_failed", "logout"],
		);
		for (const record of records) assert.equal(Object.keys(record)[0], "time");
	});

	test("leaves out what the entry does not have, and keeps a false", async () => {
		const { log, dir } = await setup();
		await log.write({ ...ENTRY, id: undefined, known: undefined, reason: undefined });
		await log.write({ ...ENTRY, event: "otp_requested", known: false });
		const [bare, unknown] = await recordsOf(dir);
		assert.deepEqual(bare, { time: TIME, ...ENTRY });
		assert.deepEqual(unknown, {
			time: TIME,
			...ENTRY,
			event: "otp_requested",
			known: false,
		});
	});

	test("holds no key that is not a record's", async () => {
		const seen: AccessRecord[] = [];
		const { log, dir } = await setup({ onAccess: into(seen) });
		await log.write({ ...ENTRY, code: "042917" } as AccessEntry);
		assert.deepEqual(await recordsOf(dir), [{ time: TIME, ...ENTRY }]);
		assert.deepEqual(seen, [{ time: TIME, ...ENTRY }]);
	});

	test("stays one line whatever the address holds", async () => {
		const { log, dir } = await setup();
		const emails = [
			"a\n@example.com",
			"b\r\n@example.com",
			"c\r@example.com",
			"d\u2028@example.com",
			"e\u2029@example.com",
			"f\u0085@example.com",
			'g"}\n{"event":"login_ok"@example.com',
		];
		for (const email of emails) await log.write({ ...ENTRY, email });
		const lines = await linesOf(dir);
		assert.equal(lines.length, emails.length);
		for (const [i, line] of lines.entries()) {
			assert.doesNotMatch(line, /[\r\n\u0085\u2028\u2029]/);
			assert.equal(JSON.parse(line).email, emails[i]);
		}
	});

	test("and the name of its file are in UTC", () => {
		const ms = Date.UTC(2027, 0, 1);
		assert.equal(accessLogFileName(ms), "access-2027-01.jsonl");
		assert.equal(accessLogFileName(ms - 1), "access-2026-12.jsonl");
		// The order of the keys is the line's own, not the record's.
		assert.equal(
			formatAccessLine({ id: "m-1", ...ENTRY, time: "2027-01-01T00:00:00.000Z" }),
			'{"time":"2027-01-01T00:00:00.000Z","event":"login_ok",' +
				'"email":"jana@example.com","ip":"203.0.113.7","id":"m-1"}\n',
		);
	});
});

describe("writing", () => {
	test("the last second of a year and the next one go to two files", async () => {
		const { log, clock, dir } = await setup();
		clock.ms = Date.UTC(2026, 11, 31, 23, 59, 59);
		const first = log.write({ ...ENTRY, id: "m-1" });
		clock.ms += 1000;
		const second = log.write({ ...ENTRY, id: "m-2" });
		await Promise.all([first, second]);

		assert.deepEqual((await readdir(dir)).sort(), [FILE, "access-2027-01.jsonl"]);
		assert.deepEqual(await recordsOf(dir), [
			{ time: "2026-12-31T23:59:59.000Z", ...ENTRY, id: "m-1" },
		]);
		assert.deepEqual(await recordsOf(dir, "access-2027-01.jsonl"), [
			{ time: "2027-01-01T00:00:00.000Z", ...ENTRY, id: "m-2" },
		]);
	});

	test("100 writes at once give 100 whole lines, in the order of the calls", async () => {
		const { log, dir } = await setup();
		const ids = Array.from({ length: 100 }, (_, i) => `m-${i}`.padEnd(400, "x"));
		await Promise.all(ids.map((id) => log.write({ ...ENTRY, id })));
		assert.deepEqual(await idsOf(dir), ids);
	});

	test("several entries of one call are one line each, with one time", async () => {
		const { log, dir } = await setup();
		await log.write({ ...ENTRY, id: "m-1" }, { ...ENTRY, id: "m-2" });
		assert.deepEqual(await recordsOf(dir), [
			{ time: TIME, ...ENTRY, id: "m-1" },
			{ time: TIME, ...ENTRY, id: "m-2" },
		]);
	});

	test("no entry is no line and no file", async () => {
		const { log, dir } = await setup();
		await log.write();
		assert.deepEqual(await readdir(dir), []);
	});

	test("adds to the lines that are there", async () => {
		const dir = await emptyDir();
		const old = formatAccessLine({ time: TIME, ...ENTRY, id: "m-1" });
		await writeFile(join(dir, FILE), old);
		const { log } = await setup({ logDir: dir });
		await log.write({ ...ENTRY, id: "m-2" });
		assert.equal(
			await readFile(join(dir, FILE), "utf8"),
			old + formatAccessLine({ time: TIME, ...ENTRY, id: "m-2" }),
		);
	});

	test("rejects when the directory is a file, and logs no personal data", async () => {
		const logDir = join(await emptyDir(), "file");
		await writeFile(logDir, "not a directory");
		const { log, errors } = await setup({ logDir });
		await assert.rejects(log.write(ENTRY));
		assert.equal(errors.length, 1);
		assert.match(errors[0] ?? "", /^Access log: could not write /);
		assert.doesNotMatch(errors[0] ?? "", /jana|203\.0\.113/);
	});

	test("rejects when the directory cannot be written", needsLock, async () => {
		const { log, dir } = await setup();
		await chmod(dir, 0o555);
		try {
			await assert.rejects(log.write(ENTRY), { code: "EACCES" });
		} finally {
			await chmod(dir, 0o755);
		}
	});

	test("rejects when the clock gives no time", async () => {
		const { log, clock, dir } = await setup();
		clock.ms = Number.NaN;
		await assert.rejects(log.write(ENTRY), RangeError);
		clock.ms = NOW;
		await log.write(ENTRY);
		assert.equal((await linesOf(dir)).length, 1);
	});

	test("goes on after a write that failed", async () => {
		const { log, dir } = await setup();
		await rm(dir, { recursive: true });
		const failed = log.write({ ...ENTRY, id: "m-1" });
		const next = log.write({ ...ENTRY, id: "m-2" });
		await assert.rejects(failed);
		await assert.rejects(next, "the directory is still missing");

		await mkdir(dir);
		await log.write({ ...ENTRY, id: "m-3" });
		assert.deepEqual(await idsOf(dir), ["m-3"]);
	});

	test("starts on a line of its own after a line that a failure cut short", async () => {
		const { log, dir } = await setup();
		await log.write({ ...ENTRY, id: "m-1" });

		// A write that fails, and then the piece of a line that one cut short leaves.
		await rm(dir, { recursive: true });
		await writeFile(dir, "");
		await assert.rejects(log.write({ ...ENTRY, id: "m-2" }));
		await rm(dir);
		await mkdir(dir);
		const piece = '{"time":"2026-12-18';
		await writeFile(
			join(dir, FILE),
			formatAccessLine({ time: TIME, ...ENTRY, id: "m-1" }) + piece,
		);

		await log.write({ ...ENTRY, id: "m-3" });
		await log.write({ ...ENTRY, id: "m-4" });
		const lines = await linesOf(dir);
		assert.equal(lines.length, 4);
		assert.equal(lines[1], piece);
		assert.equal(JSON.parse(lines[2] ?? "").id, "m-3");
		assert.equal(JSON.parse(lines[3] ?? "").id, "m-4");
	});

	test("starts on a line of its own after what an earlier run cut short", async () => {
		const dir = await emptyDir();
		await writeFile(join(dir, FILE), '{"time":"2026');
		const { log } = await setup({ logDir: dir });
		await log.write(ENTRY);
		const lines = await linesOf(dir);
		assert.equal(lines.length, 2);
		assert.deepEqual(JSON.parse(lines[1] ?? ""), { time: TIME, ...ENTRY });
	});
});

describe("onAccess", () => {
	test("alone is handed the record with the clock's time, and no file is made", async () => {
		const seen: AccessRecord[] = [];
		const { log, clock } = await setup({ logDir: null, onAccess: into(seen) });
		await makesNoFile(async () => {
			await log.write({ ...ENTRY, id: "m-1" });
			clock.ms += 1500;
			await log.write({ ...ENTRY, event: "logout", id: "m-1" });
		});
		assert.deepEqual(seen, [
			{ time: TIME, ...ENTRY, id: "m-1" },
			{ time: "2026-12-18T09:30:01.500Z", ...ENTRY, event: "logout", id: "m-1" },
		]);
	});

	test("beside the file is handed what the line holds, once the line is there", async () => {
		const seen: AccessRecord[] = [];
		const linesThen: number[] = [];
		const { log, dir } = await setup({
			onAccess: async (record) => {
				seen.push(record);
				linesThen.push((await linesOf(dir)).length);
			},
		});
		await log.write({ ...ENTRY, event: "otp_requested", known: false });
		await log.write({ ...ENTRY, id: "m-1", email: "a\u2028\n@example.com" });
		await log.write({ ...ENTRY, event: "login_failed", reason: "mismatch" });
		assert.equal(seen.length, 3);
		assert.deepEqual(seen, await recordsOf(dir));
		assert.deepEqual(linesThen, [1, 2, 3]);
	});

	test("that rejects makes the write reject, and the line stays", async () => {
		const failure = new Error("the host's log is closed");
		const { log, dir, errors } = await setup({
			onAccess: () => Promise.reject(failure),
		});
		await assert.rejects(log.write({ ...ENTRY, id: "m-1" }), failure);
		assert.deepEqual(await idsOf(dir), ["m-1"]);
		assert.deepEqual(errors, [
			"Access log: onAccess failed for login_ok: the host's log is closed",
		]);
	});

	test("that throws makes the write reject, with a file and without", async () => {
		const failure = new Error("the host's log is closed");
		const onAccess = () => {
			throw failure;
		};
		for (const overrides of [{ onAccess }, { onAccess, logDir: null }]) {
			const { log, errors } = await setup(overrides);
			await assert.rejects(log.write(ENTRY), failure);
			assert.equal(errors.length, 1);
		}
	});

	test("that throws nothing useful still makes the write reject", async () => {
		const { log } = await setup({ onAccess: () => Promise.reject() });
		const outcome = await log.write(ENTRY).then(
			() => "resolved",
			() => "rejected",
		);
		assert.equal(outcome, "rejected");
	});

	test("that resolves late holds the write until then", async () => {
		const gate = deferred();
		const { log } = await setup({ onAccess: () => gate.promise });
		let done = false;
		const write = log.write(ENTRY).then(() => {
			done = true;
		});
		await aMoment();
		assert.equal(done, false);
		gate.resolve();
		await write;
		assert.equal(done, true);
	});

	test("gets one record at a time, in the order of the writes", async () => {
		const gate = deferred();
		const steps: string[] = [];
		const { log } = await setup({
			onAccess: async ({ id }) => {
				steps.push(`${id} in`);
				if (id === "m-1") await gate.promise;
				steps.push(`${id} out`);
			},
		});
		const first = log.write({ ...ENTRY, id: "m-1" }, { ...ENTRY, id: "m-2" });
		const second = log.write({ ...ENTRY, id: "m-3" });
		await aMoment();
		assert.deepEqual(steps, ["m-1 in"]);
		gate.resolve();
		await Promise.all([first, second]);
		assert.deepEqual(steps, [
			"m-1 in",
			"m-1 out",
			"m-2 in",
			"m-2 out",
			"m-3 in",
			"m-3 out",
		]);
	});

	test("that fails once is still handed the other records", async () => {
		const seen: AccessRecord[] = [];
		const { log, dir } = await setup({
			onAccess: (record) => {
				if (record.id === "m-1") throw new Error("not this one");
				seen.push(record);
			},
		});
		const first = log.write({ ...ENTRY, id: "m-1" }, { ...ENTRY, id: "m-2" });
		const second = log.write({ ...ENTRY, id: "m-3" });
		await assert.rejects(first, /not this one/);
		await second;
		assert.deepEqual(await idsOf(dir), ["m-1", "m-2", "m-3"]);
		assert.deepEqual(
			seen.map(({ id }) => id),
			["m-2", "m-3"],
		);
	});

	test("is not called when the directory cannot be written", needsLock, async () => {
		const seen: AccessRecord[] = [];
		const { log, dir } = await setup({ onAccess: into(seen) });
		await chmod(dir, 0o555);
		try {
			await assert.rejects(log.write(ENTRY), { code: "EACCES" });
		} finally {
			await chmod(dir, 0o755);
		}
		assert.deepEqual(seen, []);

		await log.write(ENTRY);
		assert.equal(seen.length, 1);
	});

	test("is not called when the directory is a file", async () => {
		const logDir = join(await emptyDir(), "file");
		await writeFile(logDir, "");
		const seen: AccessRecord[] = [];
		const { log } = await setup({ logDir, onAccess: into(seen) });
		await assert.rejects(log.write(ENTRY));
		assert.deepEqual(seen, []);
	});
});

describe("with no place set", () => {
	test("a write resolves, and no file is made", async () => {
		const { log, logs, warnings, errors } = await setup({ logDir: null });
		await makesNoFile(async () => {
			await log.write(ENTRY);
			await log.write(ENTRY, ENTRY);
			await log.checkWritable();
			assert.deepEqual(await log.prune(), []);
		});
		assert.deepEqual([...logs, ...warnings, ...errors], []);
	});
});

describe("checkWritable", () => {
	test("makes a missing directory and the month's file, and leaves no other", async () => {
		const logDir = join(await emptyDir(), "nested", "log");
		const { log } = await setup({ logDir });
		await log.checkWritable();
		assert.deepEqual(await readdir(logDir), [FILE]);
		assert.equal(await readFile(join(logDir, FILE), "utf8"), "");
	});

	test("changes nothing in a file that is there", async () => {
		const { log, dir } = await setup();
		await log.write(ENTRY);
		await log.checkWritable();
		await log.write(ENTRY);
		assert.equal((await linesOf(dir)).length, 2);
	});

	test("does not call onAccess", async () => {
		const seen: AccessRecord[] = [];
		const { log } = await setup({ onAccess: into(seen) });
		await log.checkWritable();
		assert.deepEqual(seen, []);
	});

	test("throws a ConfigError that names logDir when that is a file", async () => {
		const logDir = join(await emptyDir(), "file");
		await writeFile(logDir, "");
		const { log } = await setup({ logDir });
		await assert.rejects(log.checkWritable(), (err: unknown) => {
			assert.ok(err instanceof ConfigError);
			assert.match(err.message, /"logDir"/);
			assert.ok(err.message.includes(logDir));
			return true;
		});
	});

	test("throws a ConfigError when the directory is locked", needsLock, async () => {
		const { log, dir } = await setup();
		await chmod(dir, 0o555);
		try {
			await assert.rejects(log.checkWritable(), ConfigError);
		} finally {
			await chmod(dir, 0o755);
		}
	});

	test("throws a ConfigError when the month's file is locked", needsLock, async () => {
		const { log, dir } = await setup();
		await writeFile(join(dir, FILE), "", { mode: 0o444 });
		await assert.rejects(log.checkWritable(), ConfigError);
	});
});

describe("retention", () => {
	test("12 keeps this month and the 12 before it, and removes what is older", async () => {
		const { log, dir, logs } = await setup({ retentionMonths: 12 });
		const kept = [
			...["2025-12", "2026-01", "2026-02", "2026-03", "2026-04", "2026-05"],
			...["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"],
			"2026-12",
			// A clock that was wrong for a while is no reason to lose anything.
			"2027-03",
		];
		await monthFiles(dir, [...kept, "2025-11", "2025-01", "2019-06"]);

		assert.deepEqual(await log.prune(), [
			"access-2019-06.jsonl",
			"access-2025-01.jsonl",
			"access-2025-11.jsonl",
		]);
		assert.deepEqual(
			(await readdir(dir)).sort(),
			kept.map((month) => `access-${month}.jsonl`),
		);
		assert.equal(logs.length, 1);
	});

	test("a month ends in UTC", async () => {
		const { log, clock, dir } = await setup({ retentionMonths: 1 });
		await monthFiles(dir, ["2026-10", "2026-11", "2026-12"]);
		clock.ms = Date.UTC(2026, 11, 31, 23, 59, 59);
		assert.deepEqual(await log.prune(), ["access-2026-10.jsonl"]);
		clock.ms += 1000;
		assert.deepEqual(await log.prune(), ["access-2026-11.jsonl"]);
	});

	test("leaves alone what is not a file of the log", async () => {
		const { log, dir } = await setup({ retentionMonths: 1 });
		const foreign = [
			"notes.txt",
			"access-2020-01.jsonl.bak",
			"access-2020-01.log",
			"access-2020-13.jsonl",
			"access-2020-00.jsonl",
			"access-20-01.jsonl",
			"old-access-2020-01.jsonl",
			"activity-2020-01.jsonl",
			"Access-2020-04.jsonl",
		];
		for (const name of foreign) await writeFile(join(dir, name), "keep");
		await mkdir(join(dir, "access-2020-02.jsonl"));
		await monthFiles(dir, ["2020-03"]);

		assert.deepEqual(await log.prune(), ["access-2020-03.jsonl"]);
		assert.deepEqual(
			(await readdir(dir)).sort(),
			[...foreign, "access-2020-02.jsonl"].sort(),
		);
	});

	test("0 removes nothing", async () => {
		const { log, dir } = await setup({ retentionMonths: 0 });
		const months = ["2000-01", "2019-06", "2026-12"];
		await monthFiles(dir, months);
		assert.deepEqual(await log.prune(), []);
		assert.equal((await readdir(dir)).length, months.length);
	});

	test("a missing directory has nothing to remove", async () => {
		const { log } = await setup({ logDir: join(root, "never-made") });
		assert.deepEqual(await log.prune(), []);
	});

	test("start prunes now and once a day, on one timer, until stop", async (t) => {
		const set = t.mock.method(globalThis, "setInterval");
		const clear = t.mock.method(globalThis, "clearInterval");
		const { log, dir, logs } = await setup({ retentionMonths: 1 });
		await monthFiles(dir, ["2025-01", "2026-12"]);
		log.start();
		log.start();
		try {
			// The file is gone a moment before the log says so, and that ends the pruning.
			for (let i = 0; i < 200 && logs.length === 0; i++) await aMoment();
			assert.deepEqual(await readdir(dir), [FILE]);
			assert.equal(logs.length, 1);
			assert.match(logs[0] ?? "", /access-2025-01\.jsonl/);
			assert.equal(set.mock.callCount(), 1);
			assert.equal(set.mock.calls[0]?.arguments[1], 24 * 60 * 60 * 1000);
			assert.equal(set.mock.calls[0]?.result?.hasRef(), false);
		} finally {
			log.stop();
			log.stop();
		}
		assert.equal(clear.mock.callCount(), 1);
	});

	test("start sets no timer when there is no directory", async (t) => {
		const set = t.mock.method(globalThis, "setInterval");
		const { log } = await setup({ logDir: null, onAccess: () => {} });
		log.start();
		log.stop();
		assert.equal(set.mock.callCount(), 0);
	});

	test("start logs a pruning that fails, and does not throw", async () => {
		const logDir = join(await emptyDir(), "file");
		await writeFile(logDir, "");
		const { log, errors } = await setup({ logDir });
		log.start();
		try {
			for (let i = 0; i < 200 && errors.length === 0; i++) await aMoment();
			assert.match(errors[0] ?? "", /^Access log: could not prune /);
		} finally {
			log.stop();
		}
	});
});
