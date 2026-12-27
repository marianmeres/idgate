<!--
	The page. It is blank until the server has answered, so that the first thing drawn is in
	the deployment's look and in the right language.
-->
<script lang="ts">
	import Footer from "./components/Footer.svelte";
	import Mark from "./components/Mark.svelte";
	import { boot } from "./lib/boot.svelte.ts";
	import { i18n, t } from "./lib/i18n.svelte.ts";
	import SignIn from "./screens/SignIn.svelte";

	$effect(() => {
		document.documentElement.lang = i18n.lang;
	});
</script>

<svelte:head>
	<title>{t("app.title")}</title>
</svelte:head>

{#if boot.failed}
	<main class="grid min-h-dvh place-items-center p-6 text-center">
		<p role="alert">{t("error.boot")}</p>
	</main>
{:else if boot.payload}
	<div
		class="mx-auto flex min-h-dvh w-full max-w-sm flex-col justify-center gap-8 px-4 py-8"
	>
		<header class="text-center">
			<h1><Mark /></h1>
		</header>
		<main>
			{#if boot.identity}
				<p class="text-center wrap-anywhere">{boot.identity.name}</p>
			{:else}
				<SignIn otp={boot.payload.otp} />
			{/if}
		</main>
		<Footer />
	</div>
{/if}
