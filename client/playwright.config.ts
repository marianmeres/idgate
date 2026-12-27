/**
 * The browser tests: the page as it is built, served by the example site, at a desktop and at
 * a phone size. `pnpm run test:e2e` builds the page first.
 *
 * Every worker reads this file again. So what is chosen here is kept in the environment, which
 * the workers and the site inherit:
 *
 * - `IDGATE_E2E_PORT`: the site's port. The operating system gives a free one, and two runs at
 *   once do not meet. Set it to have a certain one.
 * - `IDGATE_E2E_DATA`: a temporary directory for the site's configuration, its log and its
 *   mail, removed at the end. One that is set from outside is kept.
 *
 * @module
 */

import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { defineConfig, devices } from "@playwright/test";
import { HOST, MOUNT_PATH, origin } from "./e2e/instance.ts";

async function freePort(): Promise<string> {
	const server = createServer();
	await new Promise<void>((resolve, reject) => {
		server.once("error", reject);
		server.listen(0, HOST, resolve);
	});
	const address = server.address();
	await new Promise((resolve) => server.close(resolve));
	if (address === null || typeof address === "string") throw new Error("no port");
	return String(address.port);
}

process.env.IDGATE_E2E_PORT ||= await freePort();

if (!process.env.IDGATE_E2E_DATA) {
	const dir = mkdtempSync(join(tmpdir(), "idgate-e2e-"));
	process.env.IDGATE_E2E_DATA = dir;
	// The site has been stopped by then.
	process.once("exit", () => rmSync(dir, { recursive: true, force: true }));
}

const address = `${origin()}${MOUNT_PATH}`;

export default defineConfig({
	testDir: "./e2e",
	outputDir: "../tmp/test-results",
	// All specs share one site, and some change its configuration.
	workers: 1,
	fullyParallel: false,
	retries: 0,
	forbidOnly: Boolean(process.env.CI),
	globalTimeout: 10 * 60_000,
	reporter: "list",
	use: {
		// With the slash, so that `page.goto("./")` stays under the mount path.
		baseURL: `${address}/`,
		// What the page starts with, whatever this machine is set to.
		locale: "en-US",
		colorScheme: "light",
		trace: "retain-on-failure",
	},
	projects: [
		{
			name: "desktop",
			use: { ...devices["Desktop Chrome"], channel: "chromium" },
		},
		{
			name: "phone",
			use: {
				...devices["Pixel 7"],
				// The narrowest that the page has to work at.
				viewport: { width: 390, height: 844 },
				channel: "chromium",
			},
		},
	],
	webServer: {
		command: "node e2e/server.ts",
		url: `${address}/health`,
		reuseExistingServer: false,
		timeout: 30_000,
		gracefulShutdown: { signal: "SIGTERM", timeout: 5000 },
	},
});
