<!-- What is below every screen: where to find help, the way back, the switches, the version. -->
<script lang="ts">
	import { boot } from "../lib/boot.svelte.ts";
	import { t } from "../lib/i18n.svelte.ts";
	import { mainSite } from "../lib/main-site.ts";
	import AppearanceSwitch from "./AppearanceSwitch.svelte";
	import LanguageSwitch from "./LanguageSwitch.svelte";

	const supportEmail = $derived(boot.payload?.supportEmail);
	const site = $derived(mainSite(boot.payload?.mainSiteUrl ?? null));
</script>

<footer class="flex flex-col items-center gap-4 text-center text-sm wrap-anywhere">
	{#if supportEmail}
		<p class="text-muted-foreground">
			{t("login.support_prompt")}
			<a
				class="text-foreground underline underline-offset-2"
				href={`mailto:${supportEmail}`}
			>
				{supportEmail}
			</a>
		</p>
	{/if}
	{#if site}
		<a class="text-foreground underline underline-offset-2" href={site.url}>
			{t("common.main_site", { host: site.host })}
		</a>
	{/if}
	<div class="flex flex-wrap items-center justify-center gap-3">
		<LanguageSwitch />
		<AppearanceSwitch />
	</div>
	<p class="text-muted-foreground">v{boot.payload?.version}</p>
</footer>
