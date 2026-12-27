/**
 * The version of this package.
 *
 * @module
 */

import { readFileSync } from "node:fs";

/** As `package.json` has it, which is one level above both `src/` and `dist/`. */
export const VERSION: string = (
	JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
		version: string;
	}
).version;
