<!--
	The page. It is blank until the server has answered, so that the first thing drawn is in
	the deployment's look and in the right language.

	It has two screens, and shows the one or the other by whether somebody is signed in. When the
	person came from an app, this is also where they are sent back.
-->
<script lang="ts">
	import Footer from "./components/Footer.svelte";
	import Mark from "./components/Mark.svelte";
	import { boot } from "./lib/boot.svelte.ts";
	import { i18n, t } from "./lib/i18n.svelte.ts";
	import { mayReturnNow, noteReturn } from "./lib/return.ts";
	import SignedIn from "./screens/SignedIn.svelte";
	import SignIn from "./screens/SignIn.svelte";

	/** Whether the browser is on its way to the app, and only waits for the app's answer. */
	let isLeaving = $state(false);

	$effect(() => {
		document.documentElement.lang = i18n.lang;
	});

	// Runs when the server has answered, and whenever somebody signs in or out. It comes before
	// the page is drawn, so the signed-in screen does not flash up on the way.
	$effect.pre(() => {
		const { identity, payload } = boot;
		if (!identity || !payload?.redirect) return;
		const { redirect } = payload;

		if (identity !== payload.identity) {
			// Signed in just now, so nothing repeats itself. This page stays in the history.
			noteReturn(redirect);
			isLeaving = true;
			location.assign(redirect);
		} else if (mayReturnNow(redirect)) {
			// Came signed in. This page is not kept, or going back would lead to the app again.
			noteReturn(redirect);
			isLeaving = true;
			location.replace(redirect);
		}
	});

	// A browser may keep the page as it was left, and show that when the person comes back to it.
	// By then it may be somebody else who is signed in, or nobody, and nothing is on its way.
	function startOver(event: PageTransitionEvent): void {
		if (event.persisted && boot.identity) location.reload();
	}
</script>

<svelte:window onpageshow={startOver} />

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
			{#if isLeaving}
				<p class="text-center" role="status">{t("signed_in.redirecting")}</p>
			{:else if boot.identity}
				<SignedIn identity={boot.identity} redirect={boot.payload.redirect} />
			{:else}
				<SignIn
					otp={boot.payload.otp}
					signInWith={boot.payload.signInWith}
					signedOut={boot.signedOut}
				/>
			{/if}
		</main>
		<Footer />
	</div>
{/if}
