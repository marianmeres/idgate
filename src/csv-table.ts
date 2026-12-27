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
}

export interface CsvTable {
	/** The cells of the first row that is not blank, trimmed and in lower case. */
	columns: string[];
	/** The rows under it that are not blank. */
	rows: CsvRow[];
}

/** Something wrong with one row, in words that do not repeat what the row holds. */
export interface RowProblem {
	row: number;
	reason: string;
}

/** The first one wins a tie. */
const DELIMITERS: readonly string[] = [",", ";", "\t"];
/** How many rows a warning lists. */
const MAX_LISTED_ROWS = 10;

/** What was last logged about a file. A broken one is read again on every request. */
const lastWarning = new Map<string, string>();
let defaultLogger: IdgateLogger | undefined;

/**
 * Reads the file now. `null` when there is no such file.
 *
 * It may start with a byte-order mark, and has a comma, a semicolon or a tab between values.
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
	const text = decode(bytes);
	const [names, ...rows] = parseCsv(text, { delimiter: detectDelimiter(text) })
		.map((cells, index): CsvRow => ({ number: index + 1, cells }))
		.filter(({ cells }) => cells.some((cell) => cell.trim() !== ""));
	const columns = (names?.cells ?? []).map((cell) => cell.trim().toLowerCase());
	return { columns, rows };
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

/** UTF-8, unless a byte-order mark says UTF-16. The mark itself is dropped. */
function decode(bytes: Uint8Array): string {
	let encoding = "utf-8";
	if (bytes[0] === 0xff && bytes[1] === 0xfe) encoding = "utf-16le";
	if (bytes[0] === 0xfe && bytes[1] === 0xff) encoding = "utf-16be";
	return new TextDecoder(encoding).decode(bytes);
}

/**
 * The most frequent delimiter of the first line that is not blank, leaving out what is inside
 * quotes. The comma, when no other one is the most frequent alone.
 */
function detectDelimiter(text: string): string {
	const line = text.split(/\r\n|\r|\n/).find((l) => l.trim() !== "") ?? "";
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
