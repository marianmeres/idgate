/**
 * What the runner, the site and the specs have to agree on: where the site is, and where it
 * keeps its files. `playwright.config.ts` chooses both once, and hands them on in the
 * environment.
 *
 * @module
 */

import { join } from "node:path";
import process from "node:process";

export const HOST = "127.0.0.1";

/** Where the example site has idgate. */
export const MOUNT_PATH = "/id";

/** What the page's footer leads to, and the name it has there for the site. */
export const SUPPORT_EMAIL = "help@example.com";
export const MAIN_SITE = { url: "https://www.example.com/", host: "example.com" };

/** The site's origin, without a mount path. */
export const origin = (): string => `http://${HOST}:${fromRunner("IDGATE_E2E_PORT")}`;

/** A copy of the example's configuration, which a spec may change: see `editConfig`. */
export const configDir = (): string => join(fromRunner("IDGATE_E2E_DATA"), "config");

export const logDir = (): string => join(fromRunner("IDGATE_E2E_DATA"), "log");

/** Every mail the site sent, one JSON object on a line. Not there before the first. */
export const mailFile = (): string => join(fromRunner("IDGATE_E2E_DATA"), "mail.jsonl");

function fromRunner(name: string): string {
	const value = process.env[name];
	if (!value) throw new Error(`${name} is not set: playwright.config.ts sets it`);
	return value;
}
