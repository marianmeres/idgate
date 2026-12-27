/**
 * The deployment's own texts: `<configDir>/lang/<code>.json`, one file per language.
 *
 * Such a file changes some of the built-in texts, or brings a language that is not built in,
 * and need not be complete. It is read each time it is asked for, so an edit takes no restart.
 * This is the one module of the texts that needs Node: the page gets them from the server.
 *
 * @module
 */

import type { FileHandle } from "node:fs/promises";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { createClog } from "@marianmeres/clog";
import type { IdgateLogger } from "../options.ts";
import { LANGUAGE_CODE } from "../options.ts";
import type { Messages } from "./core.ts";

export { messagesFor } from "./catalogs.ts";

/** The most a language file may hold. A larger one is ignored. */
export const MAX_LANGUAGE_FILE_BYTES = 256 * 1024;

/** What was last logged about a file. A broken one is read again on every request. */
const lastWarning = new Map<string, string>();
let defaultLogger: IdgateLogger | undefined;

/**
 * Reads the deployment's own texts for `lang`. Never throws.
 *
 * No file means no texts, `{}`. So does a file that is too large or is anything but a JSON
 * object of strings, with a warning, which is not repeated until its text changes. The keys
 * are not looked at: an app that runs idgate inside itself may keep its own texts in the
 * same file.
 *
 * @param lang A code that `resolveOptions` would take. For any other, nothing is read.
 * @param logger Default: a clog logger named `"idgate"`.
 */
export async function loadCustomMessages(
	configDir: string,
	lang: string,
	logger?: IdgateLogger,
): Promise<Messages> {
	if (typeof lang !== "string" || !LANGUAGE_CODE.test(lang)) {
		// The code becomes a part of a path, so an unchecked one stops here.
		log(logger).warn(
			`Language files: not a language code: ${JSON.stringify(String(lang).slice(0, 40))}`,
		);
		return {};
	}
	const file = join(configDir, "lang", `${lang}.json`);
	try {
		const messages = await readMessages(file);
		lastWarning.delete(file);
		return messages ?? {};
	} catch (err) {
		const text = `Language file ${file} is ignored: ${err instanceof Error ? err.message : String(err)}`;
		if (lastWarning.get(file) !== text) {
			lastWarning.set(file, text);
			log(logger).warn(text);
		}
		return {};
	}
}

/** What {@link loadCustomMessages} gives for each of `languages`, by its code. */
export async function loadAllCustomMessages(
	configDir: string,
	languages: readonly string[],
	logger?: IdgateLogger,
): Promise<Record<string, Messages>> {
	const all = await Promise.all(
		languages.map(
			async (lang) =>
				[lang, await loadCustomMessages(configDir, lang, logger)] as const,
		),
	);
	return Object.fromEntries(all);
}

/** `null` when there is no such file. Throws what the warning is to say is wrong with it. */
async function readMessages(file: string): Promise<Messages | null> {
	let handle: FileHandle;
	try {
		handle = await open(file, "r");
	} catch (err) {
		if ((err as NodeJS.ErrnoException)?.code === "ENOENT") return null;
		throw err;
	}
	let text: string;
	try {
		const stats = await handle.stat();
		if (!stats.isFile()) throw new Error("not a regular file");
		if (stats.size > MAX_LANGUAGE_FILE_BYTES) throw tooLarge();
		const bytes = await handle.readFile();
		// It may have grown since its size was asked for.
		if (bytes.byteLength > MAX_LANGUAGE_FILE_BYTES) throw tooLarge();
		text = bytes.toString("utf8");
	} finally {
		await handle.close();
	}
	return parseMessages(text);
}

function tooLarge(): Error {
	return new Error(`larger than ${MAX_LANGUAGE_FILE_BYTES} bytes`);
}

function parseMessages(text: string): Messages {
	let data: unknown;
	try {
		// Some editors begin a file with a byte-order mark, which is not JSON.
		data = JSON.parse(text.replace(/^﻿/, ""));
	} catch (err) {
		throw new Error(`not valid JSON: ${err instanceof Error ? err.message : err}`);
	}
	if (data === null || typeof data !== "object" || Array.isArray(data)) {
		throw new Error("not a JSON object");
	}
	for (const [key, value] of Object.entries(data)) {
		if (typeof value !== "string") {
			throw new Error(`the value of ${JSON.stringify(key)} is not a string`);
		}
	}
	return data as Messages;
}

function log(logger: IdgateLogger | undefined): IdgateLogger {
	if (logger) return logger;
	defaultLogger ??= createClog("idgate");
	return defaultLogger;
}
