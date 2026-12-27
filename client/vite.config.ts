/**
 * How the page is built, and its dev server.
 *
 * `base` makes every address in the build relative, so the same build works under any mount
 * path. Nothing of a deployment is in it: the theme, the logo and the texts come from the
 * server when the page is opened.
 *
 * @module
 */

import { fileURLToPath } from "node:url";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

/** Where `pnpm run dev` listens, in the root of the repository. */
const SERVER = "http://127.0.0.1:21490";

/** What the server answers in development too. The rest is this dev server's. */
const SERVER_PATHS = ["/api", "/public", "/health", "/theme.css"];

const here = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
	base: "./",
	plugins: [svelte(), tailwindcss()],
	build: {
		outDir: here("../dist/client"),
		// Said, because Vite does not empty a directory outside this package by itself.
		emptyOutDir: true,
	},
	server: {
		port: 21491,
		// `PUBLIC_URL` in `example/dev.env` names this port, and signing in works from no other.
		strictPort: true,
		proxy: Object.fromEntries(SERVER_PATHS.map((path) => [path, SERVER])),
		fs: {
			// This package, the texts it shares with the server, and what is installed.
			allow: [here("./"), here("../src/i18n"), here("../node_modules")],
		},
	},
});
