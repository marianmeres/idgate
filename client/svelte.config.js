import { vitePreprocess } from "@sveltejs/vite-plugin-svelte";

/** For both the build and `svelte-check`. */
export default {
	preprocess: vitePreprocess(),
};
