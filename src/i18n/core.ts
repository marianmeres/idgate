/**
 * How a text is looked up: catalogs in layers, `{name}` placeholders, plural forms.
 *
 * The page is built from this same file, so it imports nothing.
 *
 * @module
 */

/** One catalog: a flat map from a dotted key (`"login.heading"`) to its text. */
export type Messages = Record<string, string>;

/** What fills the `{name}` placeholders. A numeric `count` selects the plural form too. */
export type TranslateValues = Record<string, string | number>;

/**
 * Gives the text of `key` with its placeholders filled.
 *
 * For a key no layer has, it gives `fallback`, filled the same way, or the key itself when
 * `fallback` is not a string. The signature is the one the page's UI library expects of a
 * translate function, so its components take this one directly.
 */
export type TranslateFn = (
	key: string,
	values?: false | null | undefined | TranslateValues,
	fallback?: string | boolean,
) => string;

/** Every form `Intl.PluralRules` may select. A key carries it at its end: `"items_few"`. */
export const PLURAL_SUFFIXES = ["zero", "one", "two", "few", "many", "other"] as const;

const PLACEHOLDER = /\{([A-Za-z_][A-Za-z0-9_]*)\}/g;

/**
 * Makes the translate function of `lang` from `layers`, lowest first: a later layer wins.
 *
 * With a numeric `values.count` three keys are tried in turn: the one with the form that the
 * language's plural rules select, the one with `_other`, and the bare one. Each is looked for
 * in all layers before the next is tried, so a layer may override a single form and leave the
 * rest to the layers under it. English rules stand in for a language that has none here.
 *
 * @example
 * ```ts
 * const t = createT("sk", [
 *     { "items_one": "{count} item", "items_other": "{count} items" },
 *     { "items_one": "{count} kus", "items_few": "{count} kusy", "items_other": "{count} kusov" },
 * ]);
 * t("items", { count: 3 }); // "3 kusy"
 * ```
 */
export function createT(lang: string, layers: readonly Messages[]): TranslateFn {
	const topFirst = [...layers].reverse();
	const plurals = pluralRules(lang);

	const lookup = (key: string): string | undefined => {
		for (const layer of topFirst) {
			// Only a layer's own keys: "toString" is a key like any other.
			if (layer && Object.hasOwn(layer, key)) {
				const text = layer[key];
				if (typeof text === "string") return text;
			}
		}
		return undefined;
	};

	return (key, values, fallback) => {
		const filling = values && typeof values === "object" ? values : null;
		let text: string | undefined;
		if (filling && typeof filling.count === "number") {
			const form = plurals.select(filling.count);
			text = lookup(`${key}_${form}`) ?? lookup(`${key}_other`);
		}
		text ??= lookup(key);
		if (text === undefined) {
			if (typeof fallback !== "string") return key;
			text = fallback;
		}
		return filling ? fill(text, filling) : text;
	};
}

/** Puts the values in, in one pass. A placeholder without a value stays as it is written. */
function fill(text: string, values: TranslateValues): string {
	return text.replace(PLACEHOLDER, (placeholder, name: string) => {
		if (!Object.hasOwn(values, name)) return placeholder;
		const value = values[name];
		return typeof value === "string" || typeof value === "number"
			? String(value)
			: placeholder;
	});
}

function pluralRules(lang: string): Intl.PluralRules {
	try {
		if (Intl.PluralRules.supportedLocalesOf([lang]).length > 0) {
			return new Intl.PluralRules(lang);
		}
	} catch {
		// `lang` is not a language tag at all.
	}
	return new Intl.PluralRules("en");
}
