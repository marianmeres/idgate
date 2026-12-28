/**
 * What the screen with the access log says about a record. Nothing here needs the page.
 *
 * @module
 */

import type { LogAnswer } from "./types.ts";

export type LogRecord = LogAnswer["records"][number];

/** What {@link needsLook} is true for, as `api/log` takes it. */
export const LOOK_KINDS = "otp_unknown,login_failed";

/**
 * Whether the page's address is the one of the log. The other one ends with a slash, also when
 * the page is served under a path that is called `log` itself.
 */
export function isLogAddress(pathname: string): boolean {
	return pathname.endsWith("/log");
}

/** Whether somebody may be in need of help: an address of nobody's, or a failed sign-in. */
export function needsLook({ event, known }: LogRecord): boolean {
	return event === "login_failed" || (event === "otp_requested" && known === false);
}

/** The key of the text that says what happened. */
export function eventKey(record: LogRecord): string {
	const { event } = record;
	if (event !== "otp_requested") return `access_log.event_${event}`;
	return needsLook(record)
		? "access_log.event_code_unknown"
		: "access_log.event_code_requested";
}

/**
 * The key of the text that says how somebody signed in, or why they did not, and `null` for a
 * record that says neither. There may be no text for a reason, when a later version wrote it.
 */
export function detailKey({ event, method, reason }: LogRecord): string | null {
	// Before there were passwords, a record did not say what it was.
	const how = method ?? "code";
	if (event === "login_ok") return `access_log.method_${how}`;
	if (event !== "login_failed" || !reason) return null;
	return `access_log.reason_${reason === "mismatch" ? `wrong_${how}` : reason}`;
}

/**
 * What `lang` calls a country, such as "Slovensko" for `SK`, or the code itself when there is
 * no name for it. The names come from the browser, so any language has them.
 */
export function countryName(code: string, lang: string): string {
	try {
		return new Intl.DisplayNames([lang], { type: "region" }).of(code) ?? code;
	} catch {
		return code;
	}
}

/** The date and the time in the reader's own time zone, as `lang` writes them. */
export function formatTime(time: string, lang: string): string {
	const date = new Date(time);
	const options = { dateStyle: "medium", timeStyle: "medium" } as const;
	try {
		return date.toLocaleString(lang, options);
	} catch {
		// A deployment may call a language what no browser knows.
		return date.toLocaleString(undefined, options);
	}
}
