/**
 * The server's API as the page calls it. A path starts without a slash, as in
 * `api.get("api/boot")`, because it is taken from where the page is: the mount path.
 *
 * @module
 */

import { createHttpApi } from "@marianmeres/http-utils";

/**
 * Its methods throw on every answer that is not a success, and when there is none.
 * `errors.ts` reads what they throw.
 */
export const api = createHttpApi(new URL(".", document.baseURI).href, {
	credentials: "same-origin",
	headers: { accept: "application/json" },
});
