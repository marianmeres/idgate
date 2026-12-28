<!--
	Who is signed in, the way on when there is one, and signing out.

	Whoever may read the access log has a link to it here. The link to the main site is below
	every screen, in the footer.
-->
<script lang="ts">
	import { Button, DismissibleMessage, H } from "@marianmeres/stuic";
	import { errorText } from "../lib/errors.ts";
	import { t } from "../lib/i18n.svelte.ts";
	import { signOut } from "../lib/session.ts";
	import type { Identity } from "../lib/types.ts";

	interface Props {
		identity: Identity;
		/** Where the person came from, as the server gave it: it has checked the address. */
		redirect: string | null;
		mayReadLog: boolean;
	}

	const { identity, redirect, mayReadLog }: Props = $props();

	let busy = $state(false);
	/** Why signing out failed. A function, so that its text follows the language. */
	let error: (() => string) | null = $state.raw(null);

	/** When it works, the page shows the sign-in screen in place of this one. */
	async function leave(): Promise<void> {
		busy = true;
		error = null;
		try {
			await signOut();
		} catch (err) {
			error = () => errorText(err);
		} finally {
			busy = false;
		}
	}
</script>

<div class="flex flex-col gap-4">
	<H level={2} class="m-0 text-center">{t("signed_in.heading")}</H>
	<p class="text-muted-foreground text-center wrap-anywhere">
		{t("signed_in.as", { name: identity.name, email: identity.email ?? "" })}
	</p>
	<DismissibleMessage
		message={error?.()}
		intent="destructive"
		onDismiss={false}
		forceAsHtml={false}
		class="mb-0 text-center"
	/>
	{#if redirect}
		<Button intent="primary" href={redirect} class="w-full">
			{t("signed_in.continue")}
		</Button>
	{/if}
	{#if mayReadLog}
		<Button variant="outline" href="./log" class="w-full">
			{t("access_log.heading")}
		</Button>
	{/if}
	<Button
		variant="outline"
		type="button"
		disabled={busy}
		onclick={leave}
		class="w-full"
	>
		{t("signed_in.sign_out")}
	</Button>
</div>
