/**
 * The access log: who asked for a code, who signed in or failed to, with a code or with a
 * password, and who signed out.
 *
 * A record goes to every place that is set: first to a file of `logDir`, then to the host's
 * own function, `onAccess`. The caller learns whether all of them took it, and so can refuse
 * a session that would leave no record. With no place set, a write does nothing and succeeds,
 * so the caller never asks whether there is a log.
 *
 * There is one file a month, `access-YYYY-MM.jsonl`, the month in UTC, with one JSON object
 * per line. No value can break a line: JSON escapes the control characters, and the three
 * others that some readers take for a line break are escaped here.
 *
 * Writes are done one after the other, in the order they were asked for, and the time of a
 * record is when its write was asked for. One that fails does not stop the next. When one
 * was cut short and left a piece of a line behind, the next record still starts on a line of
 * its own.
 *
 * Files older than the retention period are removed, and no other file of the directory is
 * ever touched. `access-log-reader.ts` reads the files back.
 *
 * @module
 */

import { randomUUID } from "node:crypto";
import type { FileHandle } from "node:fs/promises";
import { appendFile, mkdir, open, readdir, unlink } from "node:fs/promises";
import { join } from "node:path";
import type { IdgateLogger } from "./options.ts";
import { ConfigError } from "./options.ts";

/** The name of every event. */
export const ACCESS_EVENTS = [
	"otp_requested",
	"login_ok",
	"login_failed",
	"logout",
] as const;

/** What happened. */
export type AccessEvent = (typeof ACCESS_EVENTS)[number];

/** What a person signs in with: a code that was sent by mail, or a password. */
export type SignInMethod = "code" | "password";

/** One event, as the caller hands it over. The log adds the time. */
export interface AccessEntry {
	event: AccessEvent;
	email: string;
	ip: string;
	/** The person's id, for `login_ok` and `logout`. */
	id?: string;
	/** Whether the address is a person's, for `otp_requested`. */
	known?: boolean;
	/** What was shown, for `login_ok` and `login_failed`. */
	method?: SignInMethod;
	/** Why it failed, for `login_failed`. */
	reason?: string;
}

/** An entry with its time: what a line of the file holds, and what `onAccess` is handed. */
export interface AccessRecord extends AccessEntry {
	/** ISO 8601, in UTC. */
	time: string;
}

/**
 * A host's function that takes the records. It gets one at a time, in the order of the
 * writes, and the next one waits until it is done with this one. When it throws or rejects,
 * the record counts as not written, and a sign-in that needed it does not happen. One that
 * never settles holds up every sign-in after it.
 */
export type AccessHook = (record: AccessRecord) => void | Promise<void>;

/** What {@link createAccessLog} takes. */
export interface AccessLogOptions {
	/** The directory of the files, or `null` for none. */
	logDir: string | null;
	/** The host's function, or `null` for none. */
	onAccess: AccessHook | null;
	/** How many months before the current one are kept. `0` keeps everything. */
	retentionMonths: number;
	/** The clock, in milliseconds since the epoch. */
	now: () => number;
	logger: IdgateLogger;
}

/** The access log of one instance. */
export interface AccessLog {
	/**
	 * Records every entry, all of them with one time. Resolves when each place that is set
	 * took them all, and rejects otherwise. What the file did not take is not handed to
	 * `onAccess`.
	 */
	write(...entries: AccessEntry[]): Promise<void>;
	/**
	 * Creates `logDir` when it is missing, and checks that a file can be made in it and that
	 * the current month's file can be written. Does nothing without a `logDir`.
	 *
	 * @throws {ConfigError} that names `logDir`.
	 */
	checkWritable(): Promise<void>;
	/** Removes the files older than the retention period, and resolves to their names. */
	prune(): Promise<string[]>;
	/**
	 * Prunes now and then once a day, on a timer that does not keep the process alive. Does
	 * nothing without a `logDir`.
	 */
	start(): void;
	/** Ends the timer that `start` set. */
	stop(): void;
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** The keys of a line, in the order they are written. */
const LINE_KEYS = [
	"time",
	"event",
	"email",
	"ip",
	"id",
	"known",
	"method",
	"reason",
] as const;
/** What some readers take for a line break, and JSON leaves as it is. */
const LINE_BREAKS = /[\u0085\u2028\u2029]/g;
const LF = 0x0a;
/** The group is the month, `YYYY-MM`. */
const FILE_NAME = /^access-(\d{4}-(?:0[1-9]|1[0-2]))\.jsonl$/;

/** The name of the file for the month of `ms`, in UTC: `access-YYYY-MM.jsonl`. */
export function accessLogFileName(ms: number): string {
	return `access-${new Date(ms).toISOString().slice(0, 7)}.jsonl`;
}

/**
 * The files of the log in `logDir`, the newest month first, each with its month as `YYYY-MM`.
 * None when there is no such directory.
 */
export async function accessLogFiles(
	logDir: string,
): Promise<{ month: string; file: string }[]> {
	const files: { month: string; file: string }[] = [];
	for (const name of await regularFiles(logDir)) {
		const month = FILE_NAME.exec(name)?.[1];
		if (month !== undefined) files.push({ month, file: join(logDir, name) });
	}
	// As text, a month sorts as it does in time.
	return files.sort((a, b) => (a.month < b.month ? 1 : -1));
}

/** The line for `record`, with its line break. */
export function formatAccessLine(record: AccessRecord): string {
	// A list as the second argument is both which keys are written and in what order.
	const json = JSON.stringify(record, [...LINE_KEYS]);
	return `${json.replace(LINE_BREAKS, unicodeEscape)}\n`;
}

/** The access log over the places that `o` sets. See the module's description. */
export function createAccessLog(o: AccessLogOptions): AccessLog {
	const { logDir, onAccess, now, logger } = o;
	const files = logDir === null ? null : createLogFiles({ ...o, logDir });
	let queue: Promise<void> = Promise.resolve();
	let timer: ReturnType<typeof setInterval> | null = null;

	/** Hands `records` to every place that is set. */
	async function deliver(fileName: string, records: AccessRecord[]): Promise<void> {
		await files?.append(fileName, records.map(formatAccessLine).join(""));
		if (onAccess === null) return;
		// The file has all of them by now, so a failure here does not keep the rest back.
		const failures: unknown[] = [];
		for (const record of records) {
			try {
				await onAccess(record);
			} catch (err) {
				logger.error(
					`Access log: onAccess failed for ${record.event}: ${message(err)}`,
				);
				failures.push(err);
			}
		}
		if (failures.length > 0) throw failures[0];
	}

	function pruneAndLog(): void {
		files?.prune().catch((err) => {
			logger.error(`Access log: could not prune ${logDir}: ${message(err)}`);
		});
	}

	return {
		async write(...entries) {
			if (entries.length === 0 || (files === null && onAccess === null)) return;
			// Up to the queue nothing is awaited: the time and the place in the order are
			// those of the call.
			const ms = now();
			const time = new Date(ms).toISOString();
			const records = entries.map((entry) => toRecord(entry, time));
			const done = queue.then(() => deliver(accessLogFileName(ms), records));
			queue = done.catch(() => {});
			await done;
		},

		async checkWritable() {
			await files?.checkWritable();
		},

		async prune() {
			return (await files?.prune()) ?? [];
		},

		start() {
			if (files === null || timer !== null) return;
			pruneAndLog();
			timer = setInterval(pruneAndLog, DAY_MS);
			timer.unref();
		},

		stop() {
			if (timer === null) return;
			clearInterval(timer);
			timer = null;
		},
	};
}

/** The monthly files of one directory. The caller appends one thing at a time. */
function createLogFiles(o: AccessLogOptions & { logDir: string }) {
	const { logDir, retentionMonths, now, logger } = o;
	/** The file whose last write here went well, and which so ends with a line break. */
	let intact: string | null = null;

	return {
		async append(name: string, lines: string): Promise<void> {
			const file = join(logDir, name);
			try {
				const whole = intact === name || (await endsWithLineBreak(file));
				// Until this write is known to have gone well, the file is in doubt.
				intact = null;
				await appendFile(file, whole ? lines : `\n${lines}`);
				intact = name;
			} catch (err) {
				logger.error(`Access log: could not write ${file}: ${message(err)}`);
				throw err;
			}
		},

		async checkWritable(): Promise<void> {
			try {
				await mkdir(logDir, { recursive: true });
				const probe = join(logDir, `.idgate-write-check-${randomUUID()}`);
				await (await open(probe, "wx")).close();
				await unlink(probe);
				await appendFile(join(logDir, accessLogFileName(now())), "");
			} catch (err) {
				throw new ConfigError(
					`Option "logDir" must be a writable directory: ${logDir} (${message(err)})`,
				);
			}
		},

		async prune(): Promise<string[]> {
			if (retentionMonths <= 0) return [];
			const current = monthOf(accessLogFileName(now()));
			// A clock past the year 9999 gives a name that is none of this log's.
			if (current === null) return [];
			const removed: string[] = [];
			for (const name of await regularFiles(logDir)) {
				const month = monthOf(name);
				if (month === null || current - month <= retentionMonths) continue;
				const file = join(logDir, name);
				try {
					await unlink(file);
					removed.push(name);
				} catch (err) {
					if (isMissing(err)) continue;
					logger.warn(`Access log: could not remove ${file}: ${message(err)}`);
				}
			}
			removed.sort();
			if (removed.length > 0) {
				logger.log(
					`Access log: removed ${removed.length} file(s) older than ` +
						`${retentionMonths} month(s): ${removed.join(", ")}`,
				);
			}
			return removed;
		},
	};
}

/** The entry with its time, and with no key that is unset or not one of a record's. */
function toRecord(entry: AccessEntry, time: string): AccessRecord {
	const { event, email, ip, id, known, method, reason } = entry;
	return {
		time,
		event,
		email,
		ip,
		...(id !== undefined && { id }),
		...(known !== undefined && { known }),
		...(method !== undefined && { method }),
		...(reason !== undefined && { reason }),
	};
}

function unicodeEscape(char: string): string {
	return `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`;
}

/** The month in a log file's name, as a number of months. `null` for any other name. */
function monthOf(name: string): number | null {
	const month = FILE_NAME.exec(name)?.[1];
	if (month === undefined) return null;
	return Number(month.slice(0, 4)) * 12 + Number(month.slice(5)) - 1;
}

/** The names of the regular files in `dir`. None when there is no such directory. */
async function regularFiles(dir: string): Promise<string[]> {
	try {
		const entries = await readdir(dir, { withFileTypes: true });
		return entries.filter((entry) => entry.isFile()).map((entry) => entry.name);
	} catch (err) {
		if (isMissing(err)) return [];
		throw err;
	}
}

/** Whether a line can be added to `file` as it is. A missing or an empty one takes it too. */
async function endsWithLineBreak(file: string): Promise<boolean> {
	let handle: FileHandle;
	try {
		handle = await open(file, "r");
	} catch (err) {
		if (isMissing(err)) return true;
		throw err;
	}
	try {
		const { size } = await handle.stat();
		if (size === 0) return true;
		const last = new Uint8Array(1);
		await handle.read(last, 0, 1, size - 1);
		return last[0] === LF;
	} finally {
		await handle.close();
	}
}

function isMissing(err: unknown): boolean {
	return (err as NodeJS.ErrnoException | null)?.code === "ENOENT";
}

function message(err: unknown): string {
	return err instanceof Error ? err.message : String(err);
}
