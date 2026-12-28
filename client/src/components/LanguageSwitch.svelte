<!--
	The languages the deployment offers, by their codes. There is nothing to show for one.

	A screen reader is told the name of each, and in that language: the person who looks for it
	may not read the one that is on.

	A code of two letters is in a circle, as far from the group's edge at the side as above and
	below. The library's own measures are for words, and make it an oval. A longer code still
	gets the width that it needs.
-->
<script lang="ts">
	import { ButtonGroupRadio } from "@marianmeres/stuic";
	import { i18n, t } from "../lib/i18n.svelte.ts";
	import { ownLanguageName } from "../lib/languages.ts";

	const options = $derived(
		i18n.languages.map((lang) => ({ label: lang.toUpperCase(), value: lang })),
	);

	// The group also says its value when it is first drawn. That is not a choice, and must not
	// be kept as one.
	function choose(lang: string | undefined): void {
		if (lang !== undefined && lang !== i18n.lang) i18n.choose(lang);
	}
</script>

{#if i18n.languages.length > 1}
	<ButtonGroupRadio
		{options}
		bind:value={() => i18n.lang, choose}
		aria-label={t("login.language")}
		buttonProps={(index) => {
			const lang = i18n.languages[index] ?? "";
			const name = ownLanguageName(lang);
			return { "aria-label": name, title: name, lang };
		}}
		size="sm"
		class="w-auto [--stuic-button-group-padding-x:var(--stuic-button-group-padding-y)]"
		classButton="min-w-(--stuic-button-group-button-min-height) px-1.5"
	/>
{/if}
