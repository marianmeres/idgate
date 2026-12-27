/**
 * The look of the page as one stylesheet: a bundled colour theme by its name, then the
 * deployment's own CSS, `<configDir>/theme.css`, which so has the last word. Another look
 * needs no other build of the page.
 *
 * The deployment's file is read each time the stylesheet is asked for, so an edit takes no
 * restart. An address in it is relative to the page: `url("./public/font.woff2")`.
 *
 * @module
 */

import { readFileSync } from "node:fs";
import type { FileHandle } from "node:fs/promises";
import { open } from "node:fs/promises";
import { join } from "node:path";
import type { Demino } from "@marianmeres/demino";
import { withETag } from "@marianmeres/demino";
import { reportOnce } from "./csv-table.ts";
import type { ResolvedOptions } from "./options.ts";
import { ConfigError } from "./options.ts";

/** The name of the deployment's own CSS in `configDir`, and of the stylesheet it goes into. */
export const THEME_FILE = "theme.css";

/** The most bytes the deployment's own CSS may have. A larger file is left out. */
export const MAX_THEME_CSS = 100_000;

const THEMES = "@marianmeres/design-tokens";

/**
 * The CSS of a bundled theme.
 *
 * @param theme A name as `resolveOptions` takes it, so without a path in it.
 * @throws {ConfigError} that names `theme`, when no bundled theme has the name.
 */
export function readBundledTheme(theme: string): string {
	const file = new URL(import.meta.resolve(`${THEMES}/css/${theme}.css`));
	try {
		return readFileSync(file, "utf8");
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
		throw new ConfigError(
			`Option "theme" is not the name of a theme of ${THEMES}: ${JSON.stringify(theme)}`,
		);
	}
}

/**
 * The stylesheet as it is now: `bundled`, then the deployment's own CSS when there is any.
 *
 * It never rejects. A file that is too large or cannot be read is left out, with a warning
 * that is not repeated until its text changes, which the file's size is a part of.
 */
export async function buildThemeCss(
	o: ResolvedOptions,
	bundled: string,
): Promise<string> {
	const file = join(o.configDir, THEME_FILE);
	let own: string | null = null;
	let problem: string | null = null;
	try {
		own = await readOwnCss(file);
	} catch (err) {
		const reason = err instanceof Error ? err.message : String(err);
		problem = `Theme file ${file} is left out: ${reason}`;
	}
	reportOnce(file, problem, o.logger);
	return own === null ? bundled : `${bundled}\n${own}`;
}

/** Adds `GET /theme.css`. `bundled` is what {@link readBundledTheme} gave. */
export function registerThemeRoute(
	app: Demino,
	o: ResolvedOptions,
	bundled: string,
): void {
	app.get(
		`/${THEME_FILE}`,
		withETag(
			async () =>
				new Response(await buildThemeCss(o, bundled), {
					headers: {
						"content-type": "text/css; charset=utf-8",
						"cache-control": "no-cache",
						"x-content-type-options": "nosniff",
					},
				}),
		),
	);
}

/** `null` when there is no such file. Throws what the warning is to say is wrong with it. */
async function readOwnCss(file: string): Promise<string | null> {
	let handle: FileHandle;
	try {
		handle = await open(file, "r");
	} catch (err) {
		if ((err as NodeJS.ErrnoException)?.code === "ENOENT") return null;
		throw err;
	}
	try {
		const stats = await handle.stat();
		if (!stats.isFile()) throw new Error("not a regular file");
		checkSize(stats.size);
		const bytes = await handle.readFile();
		// It may have grown since its size was asked for.
		checkSize(bytes.byteLength);
		// Some editors begin a file with a byte-order mark. In the middle of a stylesheet it
		// would be a part of the first selector, and that rule would be lost.
		return bytes.toString("utf8").replace(/^﻿/, "");
	} finally {
		await handle.close();
	}
}

function checkSize(size: number): void {
	if (size > MAX_THEME_CSS) {
		throw new Error(`it has ${size} bytes, and may have ${MAX_THEME_CSS}`);
	}
}
