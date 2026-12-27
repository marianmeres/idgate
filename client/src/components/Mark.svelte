<!-- What the deployment is known by: its logo, or its title when it has none. -->
<script lang="ts">
	import { ColorScheme } from "@marianmeres/stuic";
	import { boot } from "../lib/boot.svelte.ts";
	import { t } from "../lib/i18n.svelte.ts";

	const logo = $derived(boot.payload?.logo);
	const src = $derived(
		(ColorScheme.current === ColorScheme.DARK && logo?.dark) || logo?.light,
	);
	const title = $derived(t("app.title"));
</script>

{#if src}
	<img class="mx-auto h-16 max-w-full object-contain" {src} alt={title} />
{:else}
	<span class="text-2xl font-semibold wrap-anywhere">{title}</span>
{/if}
