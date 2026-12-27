// What can be said of the GitHub workflows from here. GitHub runs them only after a push, and
// the one for the image only at a release, when a mistake in it is already in the way.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";

const ROOT = join(import.meta.dirname, "..");
const DIR = ".github/workflows";
const read = (path: string): string => readFileSync(join(ROOT, path), "utf8");

/** A workflow without its comments. */
const workflow = (name: string): string =>
	read(`${DIR}/${name}`).replace(/^\s*#.*\n/gm, "");

const NAMES = readdirSync(join(ROOT, DIR)).sort();
const ci = workflow("ci.yml");
const image = workflow("build-image.yml");

/** The steps of the one job that a workflow has. */
function stepsOf(text: string): string[] {
	const [, steps, ...more] = text.split(/^ {4}steps:\n/m);
	assert.ok(steps && more.length === 0, "there is one job, with steps");
	return steps.split(/^ {6}- /m).slice(1);
}

/** What a step is called here: its action without the version, its command, or its name. */
function label(step: string): string {
	const what = /^ *(?:uses|run): (.+)$/m.exec(step)?.[1] ?? "";
	if (what === "|") return /^ *name: (.+)$/m.exec(step)?.[1] ?? "";
	return what.replace(/@[^@/]+$/, "");
}

/** The one step with this label. */
function stepOf(text: string, name: string): string {
	const [step, ...more] = stepsOf(text).filter((s) => label(s) === name);
	assert.ok(step && more.length === 0, `there is one step "${name}"`);
	return step;
}

/** The lines that belong to a key, moved to the left by one level more than the key has. */
function below(text: string, key: string): string[] {
	const block = new RegExp(`^( *)${key}:(?: \\|)?\\n((?:\\1 +.+\\n)+)`, "m").exec(text);
	assert.ok(block, `there is something below "${key}"`);
	const [, indent = "", lines = ""] = block;
	return lines
		.split("\n")
		.filter(Boolean)
		.map((line) => line.slice(indent.length + 2));
}

const COMPARE = "Compare the tag with the version of the package";

describe("the workflows", () => {
	test("are these two", () => {
		assert.deepEqual(NAMES, ["build-image.yml", "ci.yml"]);
	});

	test("name every action with its major version", () => {
		for (const name of NAMES) {
			const used = [...workflow(name).matchAll(/\buses: *(.*)$/gm)].map(
				([, action = ""]) => action,
			);
			assert.ok(used.length > 0, name);
			for (const action of used) {
				assert.match(action, /^[\w-]+\/[\w-]+@v\d+$/, name);
			}
		}
	});

	test("know no secret but the token of the run, which the image is pushed with", () => {
		const secrets = (text: string) =>
			[...text.matchAll(/^ *(.*(?:secret|token).*)$/gim)].map(([, line]) => line);
		assert.deepEqual(secrets(ci), []);
		assert.deepEqual(secrets(image), [`password: \${{ secrets.GITHUB_TOKEN }}`]);
	});

	test("publish nothing to npm", () => {
		for (const name of NAMES) {
			assert.doesNotMatch(workflow(name), /publish|release|\brpm?\b/i, name);
		}
	});
});

describe("ci.yml", () => {
	test("installs the browser, and then runs what `pnpm run ci` runs here", () => {
		assert.deepEqual(stepsOf(ci).map(label), [
			"actions/checkout",
			"pnpm/action-setup",
			"actions/setup-node",
			"pnpm install --frozen-lockfile",
			"pnpm --filter idgate-client exec playwright install --with-deps chromium",
			"pnpm run ci",
		]);
	});

	test("takes the browser from the workspace package that tests with it", () => {
		const client = JSON.parse(read("client/package.json")) as {
			name: string;
			devDependencies: Record<string, string>;
		};
		assert.ok(ci.includes(`pnpm --filter ${client.name} exec playwright `));
		assert.ok(client.devDependencies["@playwright/test"]);
	});
});

describe("build-image.yml", () => {
	test("runs when the tag of a version is pushed, and never otherwise", () => {
		assert.deepEqual(below(image, "on"), [
			"push:",
			'  tags: ["v[0-9]+.[0-9]+.[0-9]+"]',
		]);
	});

	test("may read the repository and write packages, and no more", () => {
		assert.equal(image.match(/permissions:/g)?.length, 1);
		assert.deepEqual(below(image, "permissions"), [
			"contents: read",
			"packages: write",
		]);
	});

	test("compares the tag first, and has a `dist/` before it builds the image", () => {
		assert.deepEqual(stepsOf(image).map(label), [
			"actions/checkout",
			"pnpm/action-setup",
			"actions/setup-node",
			COMPARE,
			"pnpm install --frozen-lockfile",
			"pnpm run build",
			"docker/setup-buildx-action",
			"docker/login-action",
			"docker/build-push-action",
		]);
	});

	test("pushes the image of `.env.example`, to the registry it has signed in to", () => {
		const name = /^APP_IMAGE=(.+)$/m.exec(read(".env.example"))?.[1] ?? "";
		const [registry] = name.split("/");
		assert.deepEqual(below(stepOf(image, "docker/login-action"), "with"), [
			`registry: ${registry}`,
			`username: \${{ github.actor }}`,
			`password: \${{ secrets.GITHUB_TOKEN }}`,
		]);

		assert.match(stepOf(image, COMPARE), /^ *id: version$/m);
		assert.deepEqual(below(stepOf(image, "docker/build-push-action"), "with"), [
			"context: .",
			"platforms: linux/amd64",
			"push: true",
			`tags: ${name}:\${{ steps.version.outputs.version }}`,
		]);
	});

	describe("the comparison of the tag", () => {
		const { version } = JSON.parse(read("package.json")) as { version: string };
		const script = below(stepOf(image, COMPARE), "run").join("\n");

		/** Runs the script like GitHub, where the first command that fails ends it. */
		function compare(tag: string) {
			const dir = mkdtempSync(join(tmpdir(), "idgate-workflows-"));
			try {
				const output = join(dir, "output");
				writeFileSync(output, "");
				const { status, stdout } = spawnSync("sh", ["-ec", script], {
					cwd: ROOT,
					encoding: "utf8",
					env: { ...process.env, GITHUB_REF_NAME: tag, GITHUB_OUTPUT: output },
				});
				return { status, stdout, output: readFileSync(output, "utf8") };
			} finally {
				rmSync(dir, { recursive: true, force: true });
			}
		}

		test("hands the version to the step that names the image", () => {
			assert.deepEqual(compare(`v${version}`), {
				status: 0,
				stdout: "",
				output: `version=${version}\n`,
			});
		});

		test("ends the run for every other tag, and says what is wrong", () => {
			for (const tag of ["v999.0.0", version, `v${version}0`]) {
				assert.deepEqual(compare(tag), {
					status: 1,
					stdout: `::error::the tag ${tag} is not v${version}, the version in package.json\n`,
					output: "",
				});
			}
		});
	});
});
