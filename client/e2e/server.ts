/**
 * The site that the browser tests look at: the example site with the page that was just built,
 * over a copy of the example's configuration. People sign in with a code or with a password.
 * `playwright.config.ts` starts it, and stops it with SIGTERM.
 *
 * All specs of a run share it, the desktop project first and then the phone. It has no route
 * that is only for tests: a spec reads the mail from a file, and changes the configuration as
 * an operator does, in its files.
 *
 * @module
 */

import { appendFile, cp } from "node:fs/promises";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { startExampleSite } from "../../example/site.ts";
import type { MailOptions } from "../../src/options.ts";
import {
	configDir,
	HOST,
	logDir,
	MAIN_SITE,
	mailFile,
	origin,
	SUPPORT_EMAIL,
} from "./instance.ts";

/** Every spec signs in from one address, and none may meet a limit by accident. */
const GENEROUS = { max: 10_000, perSeconds: 3600 };

let sent = 0;
const mail: MailOptions = {
	from: "idgate@example.com",
	transport: {
		name: "file",
		async send(message) {
			await appendFile(mailFile(), `${JSON.stringify(message)}\n`);
			return { externalId: `file-${++sent}` };
		},
	},
};

await cp(fileURLToPath(new URL("../../example/config", import.meta.url)), configDir(), {
	recursive: true,
});

const site = await startExampleSite({
	host: HOST,
	port: Number(new URL(origin()).port),
	configDir: configDir(),
	logDir: logDir(),
	logGroups: ["board"],
	ipCountryDb: fileURLToPath(
		new URL(
			"../../tests/fixtures/ip-country/ipinfo_lite_sample.mmdb",
			import.meta.url,
		),
	),
	mail,
	passwords: true,
	supportEmail: SUPPORT_EMAIL,
	mainSiteUrl: MAIN_SITE.url,
	// Codes are asked for again at once. A spec that needs the wait answers `api/boot` itself.
	limits: {
		otpRequestPerEmail: GENEROUS,
		otpRequestCooldownSeconds: 0,
		otpRequestPerIp: GENEROUS,
		otpVerifyPerIp: GENEROUS,
		passwordPerEmail: GENEROUS,
		passwordPerIp: GENEROUS,
	},
});

process.once("SIGTERM", async () => {
	await site.close();
	process.exit(0);
});
