/**
 * The page and the files it loads, for anyone who asks. What the page shows comes from the
 * API, which knows who is asking.
 *
 * | Path | What answers it | How long a browser keeps it |
 * | --- | --- | --- |
 * | `/` | `index.html` of the build | it asks again each time |
 * | `/log` | the same, in an instance that has `logGroups` | it asks again each time |
 * | `/assets/*` | the build's files, which are named after their content | for good |
 * | `/favicon.svg` | the deployment's own, else the build's | it asks again each time |
 * | `/<name>.<extension>` | a file at the top of the build | it asks again each time |
 * | `/public/*` | the deployment's own files, `<configDir>/public/` | it asks again each time |
 *
 * There is no route that takes every path, so an unknown path of the API stays a 404, and a
 * `GET` of a route that takes a `POST` stays a 405. Nothing else of `configDir` can be reached:
 * the files with the identities lie beside `public/`, not in it.
 *
 * @module
 */

import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Demino, ServeStaticOptions } from "@marianmeres/demino";
import { serveStatic } from "@marianmeres/demino";
import { createHttpError } from "@marianmeres/http-utils";
import type { ResolvedOptions } from "./options.ts";

/** The part of `configDir` that any visitor may fetch, and the path it is served under. */
export const PUBLIC_DIR = "public";

/**
 * Where the page shows the access log. It is an address of its own, for an app to link to and
 * for a bookmark. There is no slash after it, so the page's relative addresses lead to the same
 * places from here as from `/`.
 */
export const LOG_PAGE_PATH = "/log";

const PAGE_FILE = "index.html";
const ASSETS_DIR = "assets";
const FAVICON_FILE = "favicon.svg";

/**
 * What the page may load and do: its own origin's files and nothing else, no script inside
 * the page, and no other page around it. Styles may be inline, because the UI library sets
 * them on its elements.
 */
export const PAGE_CSP = [
	"default-src 'self'",
	"script-src 'self'",
	"style-src 'self' 'unsafe-inline'",
	"img-src 'self' data:",
	"font-src 'self'",
	"connect-src 'self'",
	"object-src 'none'",
	"base-uri 'none'",
	"form-action 'self'",
	"frame-ancestors 'none'",
].join("; ");

/**
 * The headers of the page. Its own address may hold the one to come back to, so no link on it
 * tells where it was followed from.
 */
export const PAGE_HEADERS: Readonly<Record<string, string>> = {
	"cache-control": "no-cache",
	"content-security-policy": PAGE_CSP,
	"referrer-policy": "no-referrer",
	"x-content-type-options": "nosniff",
};

/** The headers of a file whose name changes when its content does. */
const ASSET_HEADERS: Readonly<Record<string, string>> = {
	"cache-control": "public, max-age=31536000, immutable",
	"x-content-type-options": "nosniff",
};

/**
 * The headers of the deployment's own files. They are there for the page to use. Opened on
 * its own, a drawing with a script in it must not run on idgate's origin.
 */
export const PUBLIC_FILE_HEADERS: Readonly<Record<string, string>> = {
	"cache-control": "no-cache",
	"content-security-policy": "default-src 'none'; sandbox",
	"x-content-type-options": "nosniff",
};

/**
 * Adds the page and its files to `app`. They go after every other route, because the first
 * one that matches a path answers it.
 *
 * Without a build in `clientDir` the API works all the same. The page is then a 404
 * `client_missing`, and one warning says so now.
 */
export function registerClientRoutes(app: Demino, o: ResolvedOptions): void {
	const { basePath, clientDir, configDir, logger, logGroups } = o;

	const page = join(clientDir, PAGE_FILE);
	if (!existsSync(page)) {
		logger.warn(`There is no page to sign in on, only the API: no file ${page}`);
	}

	/** The top of the build. All of it has the page's headers: `/index.html` is the page too. */
	const top: ServeStaticOptions = {
		fsRoot: clientDir,
		urlRoot: basePath,
		headers: PAGE_HEADERS,
	};
	const assets: ServeStaticOptions = {
		fsRoot: join(clientDir, ASSETS_DIR),
		urlRoot: `${basePath}/${ASSETS_DIR}`,
		headers: ASSET_HEADERS,
	};
	const publicFiles: ServeStaticOptions = {
		fsRoot: join(configDir, PUBLIC_DIR),
		urlRoot: `${basePath}/${PUBLIC_DIR}`,
		headers: PUBLIC_FILE_HEADERS,
	};

	async function servePage(req: Request): Promise<Response> {
		const response = await serveStatic(req, top);
		if (response.status === 404) throw createHttpError(404, "client_missing");
		return orThrow(response);
	}

	app.get("/", (req) => {
		const { pathname, search } = new URL(req.url);
		// The router takes `/id` for `/id/`, but the page's relative addresses need the slash.
		if (basePath !== "" && pathname === basePath) {
			return movedTo(`${basePath}/${search}`);
		}
		return servePage(req);
	});
	if (logGroups.length > 0) {
		app.get(LOG_PAGE_PATH, (req) => {
			const { pathname, search } = new URL(req.url);
			// And here they need that there is none.
			if (pathname.endsWith("/")) {
				return movedTo(`${basePath}${LOG_PAGE_PATH}${search}`);
			}
			// Whoever may not read the log gets the page as well. It holds nothing of the log.
			return servePage(new Request(new URL(`${basePath}/`, req.url), req));
		});
	}
	app.get(`/${PUBLIC_DIR}/*`, (req) => serveFile(req, publicFiles));
	app.get(`/${ASSETS_DIR}/*`, (req) => serveFile(req, assets));
	app.get(`/${FAVICON_FILE}`, (req) =>
		serveFile(req, { ...publicFiles, urlRoot: basePath }, top),
	);
	app.get("/[file(.+\\..+)]", (req) => serveFile(req, top));
}

/** The file that `req` asks for, from the first of `places` that has it. */
async function serveFile(
	req: Request,
	...places: ServeStaticOptions[]
): Promise<Response> {
	for (const place of places) {
		const response = await serveStatic(req, { ...place, showIndex: false });
		// A redirect leads to a directory, or to the same path without its `..`: no file.
		if (response.status !== 301 && response.status !== 404) return orThrow(response);
	}
	throw createHttpError(404);
}

function movedTo(location: string): Response {
	return new Response(null, { status: 301, headers: { location } });
}

/** A refusal is plain text here. Thrown, it becomes JSON as every other error does. */
function orThrow(response: Response): Response {
	if (response.status >= 400) throw createHttpError(response.status);
	return response;
}
