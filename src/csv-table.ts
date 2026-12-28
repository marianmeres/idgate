/**
 * Reading a file of identities: a table that a spreadsheet exported, whose first row names
 * its columns, and the warning about what is wrong with it.
 *
 * Nothing here puts a cell's content into a message. A cell may hold a secret that was put
 * there by mistake, so a warning tells rows and reasons only.
 *
 * @module
 */

import { readFile } from "node:fs/promises";
import { createClog } from "@marianmeres/clog";
import { parseCsv } from "@marianmeres/parse-csv";
import type { IdgateLogger } from "./options.ts";

/** A row under the column names. */
export interface CsvRow {
	/** Its number in a spreadsheet: counted from 1, column names and blank rows included. */
	number: number;
	/** As they are in the file. {@link cellOf} reads one. */
	cells: string[];
	/** The line of the file that it starts on, counted from 0. */
	line: number;
	/** How many lines it takes: more than one when a value in quotes has line breaks. */
	lines: number;
}

export interface CsvTable {
	/** What stands between two values. */
	delimiter: string;
	/** The cells of the first row that is not blank, trimmed and in lower case. */
	columns: string[];
	/** The rows under it that are not blank. */
	rows: CsvRow[];
	/**
	 * The number of the row at which the reading stopped, because a quote in it is not
	 * closed: neither that row nor any after it is in `rows`. `null` when the whole file was
	 * read. {@link unreadRows} makes the problem to report out of it.
	 */
	stoppedAt: number | null;
}

/** Something wrong with one row, in words that do not repeat what the row holds. */
export interface RowProblem {
	row: number;
	reason: string;
}

/** The first one wins a tie. */
const DELIMITERS: readonly string[] = [",", ";", "\t"];
/** Where a line of a file ends. The pair is one end, as it is for the parser. */
const LINE_BREAK = /\r\n|\r|\n/g;
/** How many rows a warning lists. */
const MAX_LISTED_ROWS = 10;

/** What was last logged about a file. A broken one is read again on every request. */
const lastWarning = new Map<string, string>();
let defaultLogger: IdgateLogger | undefined;

/**
 * Reads the file now. `null` when there is no such file.
 *
 * It may start with a byte-order mark, and has a comma, a semicolon or a tab between values.
 * A value in quotes may hold any of the three, and line breaks.
 *
 * A quote that is not closed ends the reading at its row: what comes after it cannot be told
 * from the rest of that value. See {@link CsvTable.stoppedAt}.
 *
 * @throws When the file is there and cannot be read.
 */
export async function readCsvTable(file: string): Promise<CsvTable | null> {
	let bytes: Uint8Array;
	try {
		bytes = await readFile(file);
	} catch (err) {
		if ((err as NodeJS.ErrnoException)?.code === "ENOENT") return null;
		throw err;
	}
	return parseCsvTable(decodeCsv(bytes).text);
}

/** The table that `text` is, read as {@link readCsvTable} reads a file. */
export function parseCsvTable(text: string): CsvTable {
	// With a line break after the last line, a quote that is left open there holds one, as a
	// quote that is left open anywhere else does.
	const whole = text.replace(/[^\r\n]$/, "$&\n");
	const delimiter = detectDelimiter(whole);
	let line = 0;
	const all = parseCsv(whole, { delimiter }).map((cells, index): CsvRow => {
		// Every row ends one line, and every line break inside a cell of it ends one more.
		const breaks = cells.map((cell) => cell.match(LINE_BREAK)?.length ?? 0);
		const lines = 1 + breaks.reduce((sum, each) => sum + each, 0);
		const row = { number: index + 1, cells, line, lines };
		line += lines;
		return row;
	});
	const broken = firstBrokenRow(whole, all, delimiter);
	const [names, ...rows] = (
		broken === null ? all : all.slice(0, broken.number - 1)
	).filter(({ cells }) => cells.some((cell) => cell.trim() !== ""));
	const columns = (names?.cells ?? []).map((cell) => cell.trim().toLowerCase());
	return { delimiter, columns, rows, stoppedAt: broken?.number ?? null };
}

/**
 * What is wrong with a table whose reading stopped before the end of the file: a list of
 * one, to go after the problems of the rows that were read. Empty when all of it was read.
 */
export function unreadRows(table: CsvTable): RowProblem[] {
	if (table.stoppedAt === null) return [];
	const reason = "skipped, with every row after it: a quote is not closed";
	return [{ row: table.stoppedAt, reason }];
}

/** Where the first column with one of `names` is, or `-1` when there is none. */
export function findColumn(table: CsvTable, names: readonly string[]): number {
	return table.columns.findIndex((column) => names.includes(column));
}

/** A row's cell, trimmed. Empty when the row is shorter, or when `column` is `-1`. */
export function cellOf(row: CsvRow, column: number): string {
	return (row.cells[column] ?? "").trim();
}

/** A name fit for display: one line, no control characters, single spaces. */
export function cleanName(name: string): string {
	return name.replace(/[\s\p{Cc}]+/gu, " ").trim();
}

/** The part of a warning that tells the rows, at most ten of them, each with its reason. */
export function describeRows(problems: readonly RowProblem[]): string {
	const listed = problems
		.slice(0, MAX_LISTED_ROWS)
		.map(({ row, reason }) => `${row} (${reason})`)
		.join(", ");
	const more = problems.length > MAX_LISTED_ROWS ? ", …" : "";
	return `${problems.length} row(s) with a problem: ${listed}${more}`;
}

/**
 * Logs what is wrong with `file`, unless that was the last thing logged about it. `null` says
 * that nothing is wrong, so that a problem that comes back is logged again.
 *
 * @param logger Default: a clog logger named `"idgate"`.
 */
export function reportOnce(
	file: string,
	warning: string | null,
	logger?: IdgateLogger,
): void {
	if (warning === null) {
		lastWarning.delete(file);
		return;
	}
	if (lastWarning.get(file) === warning) return;
	lastWarning.set(file, warning);
	log(logger).warn(warning);
}

/** How the text of a file is written down. */
export type CsvEncoding = "utf-8" | "utf-16le" | "utf-16be";

/**
 * The text of a file: UTF-8, unless a byte-order mark says UTF-16. The mark stays in the text,
 * where the parser skips it. Bytes that are no text become the replacement character.
 */
export function decodeCsv(bytes: Uint8Array): { text: string; encoding: CsvEncoding } {
	let encoding: CsvEncoding = "utf-8";
	if (bytes[0] === 0xff && bytes[1] === 0xfe) encoding = "utf-16le";
	if (bytes[0] === 0xfe && bytes[1] === 0xff) encoding = "utf-16be";
	const decoder = new TextDecoder(encoding, { ignoreBOM: true });
	return { text: decoder.decode(bytes), encoding };
}

/**
 * The first row whose quotes cannot be relied on, or `null`.
 *
 * The parser is a lenient one. It takes a quote that is never closed for the start of a
 * value that goes over line breaks, and reads on: the rows below end up inside one cell,
 * which would then be somebody's name. Only a row that holds a line break can have taken in
 * another one, so each of those is read once more, alone and strictly, from the lines it
 * was made of. A value that a spreadsheet wrote over several lines passes. A quote inside a
 * value of one line stays what it always was, a character of that value.
 */
function firstBrokenRow(
	text: string,
	rows: readonly CsvRow[],
	delimiter: string,
): CsvRow | null {
	const lines = text.split(LINE_BREAK);
	for (const row of rows) {
		if (row.lines === 1) continue;
		const record = lines.slice(row.line, row.line + row.lines).join("\n");
		if (!isStrictCsv(record, delimiter)) return row;
	}
	return null;
}

/** Whether every quote of `text` opens or closes a value, or stands doubled inside one. */
function isStrictCsv(text: string, delimiter: string): boolean {
	try {
		parseCsv(text, { delimiter, strict: true });
		return true;
	} catch (err) {
		if (err instanceof SyntaxError) return false;
		throw err;
	}
}

/**
 * The most frequent delimiter of the first line that is not blank, leaving out what is inside
 * quotes. The comma, when no other one is the most frequent alone.
 */
function detectDelimiter(text: string): string {
	const line = text.split(LINE_BREAK).find((l) => l.trim() !== "") ?? "";
	const counts = DELIMITERS.map(() => 0);
	let quoted = false;
	for (const char of line) {
		if (char === '"') quoted = !quoted;
		if (quoted) continue;
		const index = DELIMITERS.indexOf(char);
		if (index !== -1) counts[index] = (counts[index] ?? 0) + 1;
	}
	const max = Math.max(...counts);
	const winners = DELIMITERS.filter((_, index) => counts[index] === max);
	return winners.length === 1 ? (winners[0] ?? ",") : ",";
}

function log(logger: IdgateLogger | undefined): IdgateLogger {
	if (logger) return logger;
	defaultLogger ??= createClog("idgate");
	return defaultLogger;
}
