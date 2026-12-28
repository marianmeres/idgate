<!-- In the place of the access log, for somebody who is signed in and may not read it. -->
<script lang="ts">
	import { Button, H } from "@marianmeres/stuic";
	import { t } from "../lib/i18n.svelte.ts";
	import type { Identity } from "../lib/types.ts";

	interface Props {
		identity: Identity;
	}

	const { identity }: Props = $props();
</script>

<div class="flex flex-col gap-4">
	<H level={2} class="m-0 text-center">{t("access_log.heading")}</H>
	<p class="text-center wrap-anywhere" role="alert">
		{t("access_log.forbidden", { name: identity.name, email: identity.email ?? "" })}
	</p>
	<Button variant="outline" href="./" class="w-full">{t("access_log.back")}</Button>
</div>
