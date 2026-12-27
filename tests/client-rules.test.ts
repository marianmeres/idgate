// Two rules for the page that no type and no linter checks: no text is below 14 px, and no
// component has a colour of its own, because the deployment chooses the theme and a colour
// that is written down suits only one. This looks at the source. What a browser makes of it
// is another test's matter.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { extname, join, relative, sep } from "node:path";
import { describe, test } from "node:test";

const SRC = join(import.meta.dirname, "../client/src");
const EXTENSIONS = new Set([".svelte", ".css", ".ts", ".js", ".html", ".svg"]);

const MIN_PX = 14;

/** Pixels in one of each unit. An `em` is taken as one of text at the usual size. */
const PX_PER_UNIT: Record<string, number> = { px: 1, rem: 16, em: 16, pt: 4 / 3 };

function all(text: string, pattern: RegExp): string[] {
	return Array.from(text.matchAll(pattern), ([found]) => found);
}

/** What `pattern` finds whose size is under the least. Its groups are a number and a unit. */
function tooSmall(text: string, pattern: RegExp): string[] {
	return Array.from(text.matchAll(pattern))
		.filter(
			([, size, unit = "px"]) => Number(size) * (PX_PER_UNIT[unit] ?? 1) < MIN_PX,
		)
		.map(([found]) => found);
}

/** `text-[13px]`, also with a type hint and a variant in front. */
const TEXT_CLASS = /\btext-\[(?:length:)?(\d*\.?\d+)(px|rem|em|pt)\]/g;
/** A declaration, a `style:` directive, or an attribute of a drawing, where px has no unit. */
const FONT_SIZE = /\bfont-size\s*[:=]\s*["'{]*(\d*\.?\d+)(px|rem|em|pt)?(?![\w%.])/g;

/** Not a private member, `this.#add`, and not a character reference, `&#039;`. */
const HEX = /(?<![\w.&])#(?:[\da-f]{8}|[\da-f]{6}|[\da-f]{3,4})(?![\w-])/gi;
/** `color-mix()` of the theme's own colours is fine. */
const COLOR_FUNCTION =
	/\b(?:(?:rgb|hsl)a?|hwb|(?:ok)?(?:lab|lch))\(|\bcolor\(\s*(?:from|srgb|display|a98|prophoto|rec2020|xyz)\b/gi;

const HUES = [
	["slate", "gray", "zinc", "neutral", "stone", "mauve", "olive", "mist", "taupe"],
	["red", "orange", "amber", "yellow", "lime", "green", "emerald", "teal", "cyan"],
	["sky", "blue", "indigo", "violet", "purple", "fuchsia", "pink", "rose"],
].flat();
/** What a colour's class begins with. Without it, "black" and "white" are only words. */
const COLOR_CLASSES = [
	["color", "bg", "text", "border(?:-[xytrblse])?", "divide", "outline", "ring"],
	["shadow", "fill", "stroke", "from", "via", "to", "accent", "caret", "decoration"],
	["placeholder"],
].flat();
const PALETTE = new RegExp(
	`-(?:${HUES.join("|")})-(?:50|[1-9]00|950)\\b` +
		`|\\b(?:${COLOR_CLASSES.join("|")})-(?:black|white)\\b`,
	"g",
);

interface Rule {
	name: string;
	/** Every piece of `text` that breaks the rule. */
	find(text: string): string[];
	/** Texts that break it, and texts that only look as if they did. */
	bad: string[];
	good: string[];
}

const RULES: Rule[] = [
	{
		name: "no `text-xs`",
		find: (text) => all(text, /\btext-xs\b/g),
		bad: ['class="text-xs"', "sm:text-xs/5", "font-size: var(--text-xs)"],
		good: ['class="text-sm"', "gap-x-2", "text-xsmall"],
	},
	{
		name: "no text size under 14 px",
		find: (text) => [...tooSmall(text, TEXT_CLASS), ...tooSmall(text, FONT_SIZE)],
		bad: [
			"text-[13px]",
			"md:text-[0.8rem]",
			"text-[.7em]",
			"text-[length:10px]",
			"text-[10pt]",
			"font-size: 13.5px;",
			'<text font-size="12">',
			"<text font-size={12}>",
			'style:font-size="12px"',
		],
		good: [
			"text-[14px]",
			"text-[1rem]",
			"text-[var(--size)]",
			"font-size: 0.875rem;",
			"font-size: var(--text-sm);",
			"font-size: 100%;",
			'<text font-size="14">',
			"w-[10px]",
		],
	},
	{
		name: "no colour literal",
		find: (text) => [...all(text, HEX), ...all(text, COLOR_FUNCTION)],
		bad: [
			"#fff",
			"color: #A1B2C3;",
			'fill="#ff000080"',
			"bg-[#123]",
			"rgb(0 0 0)",
			"rgba(0,0,0,.5)",
			"hsl(1 2% 3%)",
			"oklch(0.5 0.1 20)",
			"color(display-p3 1 0 0)",
			"color-mix(in srgb, #fff, transparent)",
		],
		good: [
			"{#each items as item}",
			"{#if ready}",
			'href="#/add"',
			"this.#add(item)",
			"&#039;",
			"color-mix(in srgb, var(--stuic-color-info), transparent)",
			"stateColor(state)",
		],
	},
	{
		name: "no palette colour",
		find: (text) => all(text, PALETTE),
		bad: [
			"bg-zinc-100",
			"dark:hover:border-t-zinc-950/50",
			"var(--color-emerald-50)",
			"text-white",
			"bg-black/40",
		],
		good: [
			"bg-surface-1",
			"text-destructive",
			"whitespace-nowrap",
			"black-and-white",
			"border-border",
		],
	},
];

describe("each rule finds what breaks it, and nothing else", () => {
	for (const { name, find, bad, good } of RULES) {
		test(name, () => {
			for (const text of bad) assert.notDeepEqual(find(text), [], text);
			for (const text of good) assert.deepEqual(find(text), [], text);
		});
	}
});

describe("client/src keeps the rules", () => {
	const files = readdirSync(SRC, { recursive: true, withFileTypes: true })
		.filter((entry) => entry.isFile() && EXTENSIONS.has(extname(entry.name)))
		.map((entry) => join(entry.parentPath, entry.name));

	test("its files are found", () => {
		const names = files.map((file) => relative(SRC, file).replaceAll(sep, "/"));
		for (const name of ["App.svelte", "app.css", "components/Footer.svelte"]) {
			assert.ok(names.includes(name), name);
		}
	});

	for (const { name, find } of RULES) {
		test(name, () => {
			const offences: string[] = [];
			for (const file of files) {
				const lines = readFileSync(file, "utf8").split("\n");
				for (const [index, line] of lines.entries()) {
					for (const found of find(line)) {
						offences.push(`${relative(SRC, file)}:${index + 1}: ${found}`);
					}
				}
			}
			assert.deepEqual(offences, []);
		});
	}
});
