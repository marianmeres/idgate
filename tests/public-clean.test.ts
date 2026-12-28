// The repository is public, and this keeps two kinds of text out of what git would commit:
// the scoped name of a package that is not public, and the ids of the working plan, which
// say nothing to a reader who does not have it. It cannot catch everything: a private
// project named without its scope gets past it.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { test } from "node:test";

const ROOT = join(import.meta.dirname, "..");
const SCOPE = "@marianmeres";
const LOCKFILE = "pnpm-lock.yaml";

/**
 * The scope's packages that may be named: what package.json and the lockfile name. A name is
 * added together with the dependency that brings it, and only once it is public on npm.
 */
const PUBLIC = new Set([
	// this package
	"idgate",
	// dependencies
	"clog",
	"demino",
	"design-tokens",
	"http-utils",
	"ip-country",
	"parse-csv",
	"safe-html",
	"send-email",
	// dependencies of those
	"batch",
	"midware",
	"pubsub",
	"simple-router",
	// the page's, in client/package.json
	"stuic",
	// dependencies of that, and one it only offers to work with
	"calendar-utils",
	"countries",
	"cron-parser",
	"icons-fns",
	"item-collection",
	"paging-store",
	"parse-boolean",
	"searchable",
	"store",
	"ticker",
	"tree",
	"trend-chart",
	// run by a script of package.json
	"release",
	"sync-versions",
]);

/** An id of the plan: a letter and two digits, but not the time in a date. */
const PLAN_ID = /(?<![0-9A-Za-z])[TD][0-9]{2}(?![0-9A-Za-z:])/g;

const TEXT_EXTENSIONS = new Set([
	".ts",
	".js",
	".svelte",
	".md",
	".mmd",
	".json",
	".yaml",
	".yml",
	".sh",
	".css",
	".html",
]);

/** What the next commit could hold: tracked files, and new ones that are not ignored. */
function committableFiles(): string[] {
	const out = execFileSync(
		"git",
		["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
		{ cwd: ROOT, encoding: "utf8" },
	);
	const files = [...new Set(out.split("\0").filter(Boolean))];
	assert.ok(files.length > 0, "git lists no files: is this a checkout?");
	return files;
}

/** A file's text, or `null` for a binary file and for one that is deleted but not staged. */
function readText(file: string): string | null {
	let bytes: Buffer;
	try {
		bytes = readFileSync(join(ROOT, file));
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
		throw err;
	}
	return bytes.subarray(0, 8000).includes(0) ? null : bytes.toString("utf8");
}

/** Every match of `pattern` in `files`, as `file:line: match`. */
function find(
	files: string[],
	pattern: RegExp,
	isOffence: (match: RegExpMatchArray) => boolean = () => true,
): string[] {
	const found: string[] = [];
	for (const file of files) {
		for (const [index, line] of (readText(file) ?? "").split("\n").entries()) {
			for (const match of line.matchAll(pattern)) {
				if (isOffence(match)) found.push(`${file}:${index + 1}: ${match[0]}`);
			}
		}
	}
	return found;
}

test("every package of the scope that a committable file names is public", () => {
	const files = committableFiles();
	for (const file of ["package.json", LOCKFILE]) {
		assert.ok(files.includes(file), `${file} would not be committed`);
	}
	const offences = find(
		files,
		new RegExp(`${SCOPE}/([a-z0-9][a-z0-9._-]*)`, "g"),
		// A sentence may end right after a name, and `name-*` leaves its dash.
		(match) => !PUBLIC.has((match[1] ?? "").replace(/[._-]+$/, "")),
	);
	assert.deepEqual(offences, [], `not known to be public:\n${offences.join("\n")}`);
});

test("no committable text names an id of the plan", () => {
	// Put together here, so that this file holds none itself.
	for (const letter of ["T", "D"]) {
		assert.match(`see ${letter}07.`, new RegExp(PLAN_ID.source));
		assert.doesNotMatch(`2026-12-27${letter}10:15`, new RegExp(PLAN_ID.source));
	}

	const files = committableFiles().filter(
		(file) =>
			file !== LOCKFILE &&
			(TEXT_EXTENSIONS.has(extname(file)) || basename(file) === "Dockerfile"),
	);
	assert.ok(files.includes("src/options.ts"), "the source is not among the files");
	const offences = find(files, PLAN_ID);
	assert.deepEqual(offences, [], `ids of the plan:\n${offences.join("\n")}`);
});
