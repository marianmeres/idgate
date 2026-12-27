/**
 * A whole site on one origin: idgate, and two apps that leave the sign-in to it.
 *
 * | Path | What is there |
 * | --- | --- |
 * | `/id` | idgate |
 * | `/app` | the example app, which asks idgate **over HTTP**, as an app of a site does |
 * | `/inside` | the same app, which asks **in the same process**, as one that runs idgate inside itself does |
 *
 * The two apps differ in the kit they are given and in nothing else. A person who signs in is
 * signed in to both, because the session's cookie is for the whole host.
 *
 * @module
 */

import { join } from "node:path";
import type { DeminoServeHandler } from "@marianmeres/demino";
import { deminoCompose } from "@marianmeres/demino";
import { serve } from "@marianmeres/demino/node";
import type { Idgate } from "../src/app.ts";
import { createIdgate } from "../src/app.ts";
import { createIdentityKit } from "../src/kit.ts";
import type { IdgateOptions } from "../src/options.ts";
import { createExampleApp } from "./app.ts";

/** Where the site listens, and any setting of its idgate that the site does not make itself. */
export interface ExampleSiteOptions
	extends Omit<IdgateOptions, "publicUrl" | "sessionSecret"> {
	/** A loopback host. The secret is public, so nobody else may reach the site. */
	host: string;
	/** `0` lets the operating system choose a free one. */
	port: number;
}

export interface ExampleSite {
	/** Without a slash at the end: `"http://127.0.0.1:21492"`. */
	origin: string;
	close(): Promise<void>;
}

/**
 * Starts the site. idgate serves the page of `dist/client/`, which `pnpm run build:client`
 * makes, unless `clientDir` names another.
 */
export async function startExampleSite(
	options: ExampleSiteOptions,
): Promise<ExampleSite> {
	const { host, port, ...settings } = options;

	// The site listens before there is anything to serve: idgate and the kit need its address,
	// and a port that the operating system chooses is not known sooner.
	let site: DeminoServeHandler = () => new Response(null, { status: 503 });
	const server = await serve((req, info) => site(req, info), {
		hostname: host,
		port,
		webSockets: false,
		onListen: () => {},
	});
	const origin = `http://${host}:${server.port}`;

	let idgate: Idgate | undefined;
	async function close(): Promise<void> {
		await server.shutdown();
		await idgate?.close();
	}

	try {
		idgate = createIdgate({
			clientDir: join(import.meta.dirname, "../dist/client"),
			...settings,
			publicUrl: `${origin}/id`,
			sessionSecret: "idgate-example-secret-that-is-public-do-not-use-it",
		});
		await idgate.checkWritable();

		const app = createExampleApp({
			mountPath: "/app",
			kit: createIdentityKit({ url: `${origin}/id` }),
		});
		const inside = createExampleApp({ mountPath: "/inside", kit: idgate.kit });
		// Without this, demino prints a line for every request.
		for (const each of [app, inside]) each.logger(idgate.options.logger);

		site = deminoCompose([idgate.app, app, inside]);
	} catch (err) {
		await close();
		throw err;
	}
	return { origin, close };
}
