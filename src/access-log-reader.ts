/**
 * Reads the access log back, a page at a time and the newest first: what the page of idgate
 * shows to the people of `logGroups`.
 *
 * The files of a busy deployment are long, so they are read from their end, and only as far as
 * a page needs. A filter that few records pass would still lead through all of them. So one
 * call looks at {@link MAX_SCAN_BYTES} at most, and then gives what it has found, which may be
 * nothing, with the place to go on from.
 *
 * That place is a month and an offset in its file. The files only grow at their end, and are
 * removed whole, so between two calls no record is given twice and none is left out.
 *
 * A line that is not a record is passed over: one that was cut short, or edited by hand. The
 * address in a record may be anything that a stranger typed, and is given as it is.
 *
 * @module
 */

import type { FileHandle } from "node:fs/promises";
import { open } from "node:fs/promises";
import type { AccessEvent, AccessRecord } from "./access-log.ts";
import { ACCESS_EVENTS, accessLogFiles } from "./access-log.ts";
import { MAX_EMAIL_LENGTH } from "./identity.ts";

/**
 * What a reader may ask for: every event by its name, and `otp_unknown`, the part of
 * `otp_requested` that was for an address of nobody's.
 */
export const LOG_KINDS = [...ACCESS_EVENTS, "otp_unknown"] as const;

export type LogKind = (typeof LOG_KINDS)[number];

/** Between two lines of a file, or at either end of it. */
export interface LogPlace {
	/** The month of the file, `YYYY-MM`. */
	month: string;
	/** In bytes, from the start of the file. */
	offset: number;
}

/** What to look for. */
export interface LogQuery {
	/** In lower case. The address, the id or the IP address has it in it. `""` for any. */
	text: string;
	/** Empty for all kinds. */
	kinds: ReadonlySet<LogKind>;
	/** Only what is older than this place. `null` starts with the newest record. */
	before: LogPlace | null;
	/** The most records to give. */
	limit: number;
}

/** What was found. */
export interface LogPage {
	/** The newest first. */
	records: AccessRecord[];
	/** Where to go on to what is older, or `null` when nothing is. */
	next: LogPlace | null;
}

export const DEFAULT_LOG_LIMIT = 50;
export const MAX_LOG_LIMIT = 100;
/** How much of the files one call looks at: some 20,000 records. */
export const MAX_SCAN_BYTES = 4 * 1024 * 1024;

/** How much is read at once. */
const CHUNK_BYTES = 64 * 1024;
/** No record is as long. What is longer is no line of this log, and is not kept in memory. */
const MAX_LINE_BYTES = 16 * 1024;
const LF = 0x0a;
const NOTHING = Buffer.alloc(0);

/** As {@link formatPlace} writes it. An offset of 15 digits is a safe integer still. */
const PLACE = /^(\d{4}-(?:0[1-9]|1[0-2])):(\d{1,15})$/;
/** 1 to 999: the most that may be asked for is less. */
const LIMIT = /^[1-9]\d{0,2}$/;

/** `place` as text: `2026-12:4096`. */
export function formatPlace({ month, offset }: LogPlace): string {
	return `${month}:${offset}`;
}

/**
 * The query of an address: `q`, the text; `kind`, any of {@link LOG_KINDS} between commas;
 * `before`, a place as {@link formatPlace} writes it; and `limit`. Each may be left out or
 * empty.
 *
 * `null` when one of them makes no sense. Read as if it were not there, it would give records
 * that nobody asked for.
 */
export function parseLogQuery(params: URLSearchParams): LogQuery | null {
	const text = (params.get("q") ?? "").trim().toLowerCase();
	if (text.length > MAX_EMAIL_LENGTH) return null;

	const kinds = new Set<LogKind>();
	for (const name of (params.get("kind") ?? "").split(",")) {
		if (name === "") continue;
		const kind = LOG_KINDS.find((known) => known === name);
		if (kind === undefined) return null;
		kinds.add(kind);
	}

	let before: LogPlace | null = null;
	const place = params.get("before") ?? "";
	if (place !== "") {
		const [, month, offset] = PLACE.exec(place) ?? [];
		if (month === undefined) return null;
		before = { month, offset: Number(offset) };
	}

	let limit = DEFAULT_LOG_LIMIT;
	const most = params.get("limit") ?? "";
	if (most !== "") {
		limit = LIMIT.test(most) ? Number(most) : Number.POSITIVE_INFINITY;
		if (limit > MAX_LOG_LIMIT) return null;
	}
	return { text, kinds, before, limit };
}

/**
 * The newest records of the log in `logDir` that `query` asks for.
 *
 * @param maxScanBytes A test's own, in place of {@link MAX_SCAN_BYTES}.
 */
export async function readLogPage(
	logDir: string,
	query: LogQuery,
	maxScanBytes: number = MAX_SCAN_BYTES,
): Promise<LogPage> {
	const { before, limit } = query;
	const records: AccessRecord[] = [];
	let scanned = 0;

	const files = (await accessLogFiles(logDir)).filter(
		({ month }) => before === null || month <= before.month,
	);
	for (const [index, { month, file }] of files.entries()) {
		const handle = await openIfThere(file);
		if (handle === null) continue;
		try {
			const { size } = await handle.stat();
			let end = month === before?.month ? Math.min(before.offset, size) : size;
			for await (const { start, line } of linesBackward(handle, end)) {
				const record = readRecord(line);
				if (record !== null && isWanted(record, query)) records.push(record);
				scanned += end - start;
				end = start;
				if (records.length < limit && scanned < maxScanBytes) continue;
				const isLast = start === 0 && index === files.length - 1;
				return { records, next: isLast ? null : { month, offset: start } };
			}
		} finally {
			await handle.close();
		}
	}
	return { records, next: null };
}

/**
 * The lines of the first `end` bytes, the last one first, each with the place where it starts.
 * In the place of one that is longer than {@link MAX_LINE_BYTES} there are empty ones, so that
 * the caller can stop also in the middle of it.
 */
async function* linesBackward(
	handle: FileHandle,
	end: number,
): AsyncGenerator<{ start: number; line: string }> {
	/** What is from here on has been read. */
	let position = end;
	/** The end of a line whose start has not been read. It begins at `position`. */
	let rest: Buffer = NOTHING;
	let isTooLong = false;

	while (position > 0) {
		const length = Math.min(CHUNK_BYTES, position);
		position -= length;
		const bytes = Buffer.concat([await readAt(handle, position, length), rest]);
		// Cut at line breaks only, so never inside of a character.
		let lineEnd = bytes.length;
		while (lineEnd > 0) {
			const lineBreak = bytes.lastIndexOf(LF, lineEnd - 1);
			if (lineBreak === -1) break;
			const line = isTooLong ? "" : bytes.toString("utf8", lineBreak + 1, lineEnd);
			yield { start: position + lineBreak + 1, line };
			isTooLong = false;
			lineEnd = lineBreak;
		}
		rest = bytes.subarray(0, lineEnd);
		if (isTooLong || rest.length > MAX_LINE_BYTES) {
			isTooLong = true;
			rest = NOTHING;
			yield { start: position, line: "" };
		}
	}
	if (rest.length > 0) yield { start: 0, line: rest.toString("utf8") };
}

/** `length` bytes from `position` on, or fewer when the file has become shorter. */
async function readAt(
	handle: FileHandle,
	position: number,
	length: number,
): Promise<Buffer> {
	const buffer = Buffer.alloc(length);
	let filled = 0;
	while (filled < length) {
		const { bytesRead } = await handle.read(
			buffer,
			filled,
			length - filled,
			position + filled,
		);
		if (bytesRead === 0) break;
		filled += bytesRead;
	}
	return buffer.subarray(0, filled);
}

/** `null` when the file was removed since the directory was read. */
async function openIfThere(file: string): Promise<FileHandle | null> {
	try {
		return await open(file, "r");
	} catch (err) {
		if ((err as NodeJS.ErrnoException)?.code === "ENOENT") return null;
		throw err;
	}
}

/** The record that a line holds, with the keys of a record and no other. */
function readRecord(line: string): AccessRecord | null {
	if (line === "") return null;
	let value: unknown;
	try {
		value = JSON.parse(line);
	} catch {
		return null;
	}
	if (typeof value !== "object" || value === null) return null;
	const fields = value as Record<string, unknown>;
	const { time, email, ip, id, known, method, reason } = fields;
	const event = ACCESS_EVENTS.find((name) => name === fields.event);
	if (
		event === undefined ||
		typeof time !== "string" ||
		Number.isNaN(Date.parse(time)) ||
		typeof email !== "string" ||
		typeof ip !== "string"
	) {
		return null;
	}
	return {
		time,
		event,
		email,
		ip,
		...(typeof id === "string" && { id }),
		...(typeof known === "boolean" && { known }),
		...((method === "code" || method === "password") && { method }),
		...(typeof reason === "string" && { reason }),
	};
}

function isWanted(record: AccessRecord, { text, kinds }: LogQuery): boolean {
	const { event, known, email, id = "", ip } = record;
	const isKind =
		kinds.size === 0 ||
		kinds.has(event satisfies AccessEvent) ||
		(kinds.has("otp_unknown") && event === "otp_requested" && known === false);
	return isKind && [email, id, ip].some((value) => value.toLowerCase().includes(text));
}
