/**
 * `pnpm run example`: the example site over the configuration in this directory, to try by
 * hand. Every mail is printed here in place of being sent, with the code to sign in with. One
 * person also has a password, which is public.
 *
 * @module
 */

import { join } from "node:path";
import process from "node:process";
import { createClog } from "@marianmeres/clog";
import { createLogTransport } from "../src/main.ts";
import { EXAMPLE_PASSWORD } from "./password.ts";
import { startExampleSite } from "./site.ts";
import { EXAMPLE_TOKEN } from "./token.ts";

const logger = createClog("example");

const site = await startExampleSite({
	host: "127.0.0.1",
	port: 21492,
	configDir: join(import.meta.dirname, "config"),
	logDir: join(import.meta.dirname, "../tmp/example-log"),
	logGroups: ["board"],
	mail: { transport: createLogTransport(logger), from: "idgate@example.com" },
	passwords: true,
	logger,
});

const { origin } = site;
console.log(`
The example site runs. Sign in as jana@example.com: the code is printed here.
Or with the password ${EXAMPLE_PASSWORD}

  ${origin}/id/      idgate
  ${origin}/id/log   who signed in, for the people of the board: Jana is one
  ${origin}/app/     an app that asks it over HTTP
  ${origin}/inside/  the same app, which asks it in the same process

An agent shows its token:

  curl -H 'Authorization: Bearer ${EXAMPLE_TOKEN}' ${origin}/app/api/me
`);

async function stop(): Promise<void> {
	await site.close();
	process.exit(0);
}
process.once("SIGTERM", stop);
process.once("SIGINT", stop);
