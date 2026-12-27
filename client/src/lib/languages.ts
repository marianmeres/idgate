/**
 * Choosing among languages, and naming them. Nothing here needs the page.
 *
 * @module
 */

/**
 * The first of `wanted` that is offered, as `offered` writes it, or `null`. `wanted` are the
 * tags a browser gives, best first. One counts when it is offered itself or when its language
 * is without the region: `sk-SK` finds `sk`. Letter case does not matter.
 */
export function pickLanguage(
	wanted: readonly string[],
	offered: readonly string[],
): string | null {
	const byLowerCase = new Map(offered.map((lang) => [lang.toLowerCase(), lang]));
	for (const tag of wanted) {
		const lower = tag.toLowerCase();
		const found = byLowerCase.get(lower) ?? byLowerCase.get(lower.replace(/-.*/, ""));
		if (found !== undefined) return found;
	}
	return null;
}

/**
 * What a language calls itself, such as "slovenčina" for `sk`, or its code when that is not
 * known. It comes from the browser, so a language that a deployment adds has a name too.
 */
export function ownLanguageName(lang: string): string {
	try {
		return new Intl.DisplayNames([lang], { type: "language" }).of(lang) ?? lang;
	} catch {
		return lang;
	}
}
