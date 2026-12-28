<!--
	Light, dark, or as the system has it: one button that shows which is on, and goes to the next.
	The UI library keeps the choice in the browser, under the key that `main.ts` gives it.
-->
<script lang="ts">
	import { ColorSchemeSwitcher } from "@marianmeres/stuic";
	import { t } from "../lib/i18n.svelte.ts";
</script>

<ColorSchemeSwitcher
	variant="cycle"
	labels={{
		group: t("common.appearance"),
		system: t("common.appearance_system"),
		light: t("common.appearance_light"),
		dark: t("common.appearance_dark"),
	}}
/>
