/**
 * The page's language and its texts.
 *
 * The texts are put together as the server does it for the mail, with the server's own
 * modules: the built-in catalogs, and over them the deployment's texts, which come with the
 * answer of `api/boot`. So the page and the mail always say the same.
 *
 * @module
 */

import { BUILTIN_CATALOGS, messagesFor } from "../../../src/i18n/catalogs.ts";
import type { Messages, TranslateFn } from "../../../src/i18n/core.ts";
import { createT } from "../../../src/i18n/core.ts";
import { pickLanguage } from "./languages.ts";
import type { BootPayload } from "./types.ts";

/** Where the browser keeps the language that was chosen with the switch. */
const STORAGE_KEY = "idgate:lang";

class I18n {
	/** The languages to choose from: the built-in ones until {@link start}. */
	languages: readonly string[] = $state.raw(Object.keys(BUILTIN_CATALOGS));
	/** The language of the page. It is one the person reads also when the page cannot start. */
	lang: string = $state(initialLanguage(this.languages, "en"));
	/** The deployment's own texts, by language. */
	#custom: Record<string, Messages> = $state.raw({});

	/** Gives a text in the page's language. */
	t: TranslateFn = $derived(
		createT(this.lang, messagesFor(this.lang, this.#custom[this.lang])),
	);

	/** Takes over what the deployment offers. */
	start(offer: Pick<BootPayload, "languages" | "defaultLanguage" | "messages">): void {
		this.languages = offer.languages;
		this.#custom = offer.messages;
		this.lang = initialLanguage(offer.languages, offer.defaultLanguage);
	}

	/** Changes the language, and keeps the choice in the browser. */
	choose(lang: string): void {
		if (!this.languages.includes(lang)) return;
		this.lang = lang;
		try {
			localStorage.setItem(STORAGE_KEY, lang);
		} catch {
			// The browser keeps nothing for this page: the choice holds until it is left.
		}
	}
}

export const i18n = new I18n();

/** The text of `key` in the page's language. A template that calls it follows the language. */
export const t: TranslateFn = (key, values, fallback) => i18n.t(key, values, fallback);

/**
 * {@link t} for a component of the UI library whose texts the catalogs have under a prefix of
 * their own. With `renamedT("email_verify_form.", "otp.", …)` the component's
 * `email_verify_form.heading` is the catalogs' `otp.heading`.
 *
 * @param defaults The component's own English texts. One stands in for a key that the catalogs
 *   do not have, such as one that a later version of the library brings.
 */
export function renamedT(
	from: string,
	to: string,
	defaults: Readonly<Record<string, string>> = {},
): TranslateFn {
	return (key, values, fallback) =>
		t(
			key.startsWith(from) ? to + key.slice(from.length) : key,
			values,
			typeof fallback === "string" && fallback !== "" ? fallback : defaults[key],
		);
}

/** The language chosen before, else the browser's, else `fallback`: the first one offered. */
function initialLanguage(offered: readonly string[], fallback: string): string {
	const chosen = storedLanguage();
	if (chosen !== null && offered.includes(chosen)) return chosen;
	return pickLanguage(navigator.languages, offered) ?? fallback;
}

function storedLanguage(): string | null {
	try {
		return localStorage.getItem(STORAGE_KEY);
	} catch {
		return null;
	}
}
