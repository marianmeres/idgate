/**
 * The health check of the image: `node dist/healthcheck.js`, with the server's environment.
 *
 * It asks the server on this machine for `health`, and ends with `0` for a 200 and with `1`
 * for anything else.
 *
 * Only this module and `main.ts` read the environment.
 *
 * @module
 */

import process from "node:process";
import { createClog } from "@marianmeres/clog";
import type { EnvGetter } from "@marianmeres/send-email";
import { DEFAULT_PORT } from "./env.ts";

const TIMEOUT_MS = 5000;

/**
 * The address of `health` on this machine: the port is `PORT`, with the server's default, and
 * the mount path is that of `PUBLIC_URL`.
 *
 * @throws {Error} that names the variable, when one of the two makes no sense.
 */
export function healthUrl(env: EnvGetter): string {
	const publicUrl = env("PUBLIC_URL")?.trim() ?? "";
	if (!URL.canParse(publicUrl)) {
		throw new Error(`PUBLIC_URL is not a URL: ${JSON.stringify(publicUrl)}`);
	}
	const basePath = new URL(publicUrl).pathname.replace(/\/+$/, "");
	const text = env("PORT")?.trim() || String(DEFAULT_PORT);
	const port = /^\d+$/.test(text) ? Number(text) : 0;
	if (port < 1 || port > 65535) {
		throw new Error(`PORT is not the number of a port: ${JSON.stringify(text)}`);
	}
	return `http://127.0.0.1:${port}${basePath}/health`;
}

/** Resolves to the exit code. */
async function check(): Promise<number> {
	const logger = createClog("idgate-healthcheck");
	try {
		const url = healthUrl((key) => process.env[key]);
		const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
		await res.body?.cancel();
		if (res.status === 200) return 0;
		logger.error(`${url} answered ${res.status}`);
	} catch (err) {
		logger.error(err instanceof Error ? err.message : String(err));
	}
	return 1;
}

if (import.meta.main) process.exit(await check());
