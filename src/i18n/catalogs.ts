/**
 * The catalogs that come with idgate, and what lies over what for one language.
 *
 * The page and the server stack their texts with this same file, so nothing here may import
 * a Node module. `load.ts` exports {@link messagesFor} as well.
 *
 * @module
 */

import type { Messages } from "./core.ts";
import { en } from "./en.ts";
import { sk } from "./sk.ts";

/** By language code. Any other language is the deployment's own file over the English texts. */
export const BUILTIN_CATALOGS: Readonly<Record<string, Messages>> = Object.freeze({
	en,
	sk,
});

/**
 * The layers of `lang` as `createT` takes them, lowest first: English, then the built-in
 * catalog of `lang` where there is one, then `custom`, the deployment's own texts.
 */
export function messagesFor(lang: string, custom: Messages = {}): Messages[] {
	const layers: Messages[] = [en];
	if (lang !== "en" && Object.hasOwn(BUILTIN_CATALOGS, lang)) {
		const builtin = BUILTIN_CATALOGS[lang];
		if (builtin) layers.push(builtin);
	}
	layers.push(custom);
	return layers;
}
