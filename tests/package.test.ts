// What the manifests promise to whoever installs the package. That the packed one works is
// shown by `pnpm run smoke:npm`, which needs the registry and so is not among the tests.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import * as demino from "../src/demino.ts";
import * as index from "../src/index.ts";
import * as kit from "../src/kit.ts";

const ROOT = join(import.meta.dirname, "..");
const read = (path: string): string => readFileSync(join(ROOT, path), "utf8");

const pkg = JSON.parse(read("package.json"));
const client = JSON.parse(read("client/package.json"));

describe("the package", () => {
	test("is public, under the MIT licence, which is in the repository", () => {
		assert.equal(pkg.publishConfig.access, "public");
		assert.notEqual(pkg.private, true);
		assert.equal(pkg.license, "MIT");
		assert.match(read("LICENSE"), /^MIT License\n/);
	});

	test("ships the build and the documents without the diagrams, and nothing else", () => {
		assert.deepEqual(pkg.files, ["dist", "docs", "!docs/diagrams"]);
	});

	test("has three entries, and one command", () => {
		assert.deepEqual(pkg.exports, {
			".": { types: "./dist/index.d.ts", default: "./dist/index.js" },
			"./kit": { types: "./dist/kit.d.ts", default: "./dist/kit.js" },
			"./demino": { types: "./dist/demino.d.ts", default: "./dist/demino.js" },
		});
		assert.deepEqual(pkg.bin, { idgate: "./dist/cli/idgate.js" });
		// The build keeps the first line, and without it a shell would run the file.
		assert.match(read("src/cli/idgate.ts"), /^#!\/usr\/bin\/env node\n/);
	});

	test("has the commands that deployments run by their path", () => {
		for (const name of ["new-token", "new-password"]) {
			assert.match(read(`src/cli/${name}.ts`), /^if \(import\.meta\.main\) /m);
		}
	});

	// Types leave nothing at runtime, so they are not in these lists. A new name is a promise
	// to keep, so it is added here on purpose.
	test("the entries export exactly these names", () => {
		assert.deepEqual(Object.keys(index), [
			"CONTRACT_VERSION",
			"ConfigError",
			"ENV_VARIABLES",
			"IdentityUnavailableError",
			"VERSION",
			"createFileIdentities",
			"createIdgate",
			"hashPassword",
			"hashToken",
			"loadAgents",
			"loadPasswords",
			"loadPeople",
			"newPassword",
			"newToken",
			"normalizeEmail",
			"resolveEnvOptions",
			"resolveOptions",
			"startServer",
		]);
		assert.deepEqual(Object.keys(kit), [
			"CONTRACT_VERSION",
			"IdentityUnavailableError",
			"createIdentityKit",
			"credentialsOf",
			"loginAddress",
			"passCookies",
			"signOut",
		]);
		assert.deepEqual(Object.keys(demino), [
			"identify",
			"identityAnswerOf",
			"identityOf",
			"requireIdentity",
		]);
	});
});

describe("the client", () => {
	test("is private: it is published only as a part of the build", () => {
		assert.equal(client.private, true);
	});

	test("has the version of the package, which `pnpm run version:sync` gives it", () => {
		assert.equal(client.version, pkg.version);
	});

	test("has no runtime dependencies, because the build bundles them", () => {
		assert.equal(client.dependencies, undefined);
	});
});
