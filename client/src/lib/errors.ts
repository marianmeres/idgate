/**
 * What to tell a person about a request that failed.
 *
 * The server's own message is not for people, and is not translated. A screen shows
 * {@link errorText}, or a text of its own for a status that means something there.
 *
 * @module
 */

import type { HttpErrorCause } from "@marianmeres/http-utils";
import { HTTP_ERROR } from "@marianmeres/http-utils";
import { t } from "./i18n.svelte.ts";

/** The status of the answer, `0` when there was none, or `null` for any other error. */
export function httpStatus(err: unknown): number | null {
	return err instanceof HTTP_ERROR.HttpError ? err.status : null;
}

/** The body of the answer, parsed when it was JSON. */
export function httpBody(err: unknown): unknown {
	return err instanceof HTTP_ERROR.HttpError ? err.body : undefined;
}

/** How many whole seconds the answer says to wait (`Retry-After`), or `null`. */
export function retryAfterSeconds(err: unknown): number | null {
	if (!(err instanceof HTTP_ERROR.HttpError)) return null;
	const cause = err.cause as Partial<HttpErrorCause> | null | undefined;
	// Not a number for a date, which is the header's other form. The server sends none.
	const seconds = Number(cause?.response?.headers["retry-after"]);
	return Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : null;
}

/** The text for an error of any request, in the page's language. */
export function errorText(err: unknown): string {
	switch (httpStatus(err)) {
		case 0:
			return t("error.network");
		case 429: {
			const seconds = retryAfterSeconds(err);
			return seconds === null
				? t("error.rate_limited")
				: t("error.rate_limited_wait", { count: seconds });
		}
		// The first and the last are a reverse proxy's, when it cannot reach the server.
		case 502:
		case 503:
		case 504:
			return t("error.unavailable");
		default:
			return t("error.unexpected");
	}
}
