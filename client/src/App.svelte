<!--
	The page. It is blank until the server has answered, so that the first thing drawn is in
	the deployment's look and in the right language.

	What it shows goes by whether somebody is signed in. When the person came from an app, this
	is also where they are sent back.

	The access log has an address of its own, `./log`, and is the same page. Whoever is not
	signed in does so there, and then has the log. Nobody is sent on from it.
-->
<script lang="ts">
	import Footer from "./components/Footer.svelte";
	import Mark from "./components/Mark.svelte";
	import { isLogAddress } from "./lib/access-log.ts";
	import { boot } from "./lib/boot.svelte.ts";
	import { i18n, t } from "./lib/i18n.svelte.ts";
	import { mayReturnNow, noteReturn } from "./lib/return.ts";
	import AccessLog from "./screens/AccessLog.svelte";
	import LogForbidden from "./screens/LogForbidden.svelte";
	import SignedIn from "./screens/SignedIn.svelte";
	import SignIn from "./screens/SignIn.svelte";

	/** Which of its two addresses the page has. It does not change while the page is there. */
	const isLog = isLogAddress(location.pathname);
	const title = $derived(
		isLog ? `${t("access_log.heading")} – ${t("app.title")}` : t("app.title"),
	);

	/** Whether the browser is on its way to the app, and only waits for the app's answer. */
	let isLeaving = $state(false);

	$effect(() => {
		document.documentElement.lang = i18n.lang;
	});

	// Runs when the server has answered, and whenever somebody signs in or out. It comes before
	// the page is drawn, so the signed-in screen does not flash up on the way.
	$effect.pre(() => {
		const { identity, payload } = boot;
		if (isLog || !identity || !payload?.redirect) return;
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
	<title>{title}</title>
</svelte:head>

{#if boot.failed}
	<main class="grid min-h-dvh place-items-center p-6 text-center">
		<p role="alert">{t("error.boot")}</p>
	</main>
{:else if boot.payload}
	<!-- The log is long, and stays where it is while it changes. It is a table where there is
	     the width for one. -->
	<div
		class={[
			"mx-auto flex min-h-dvh w-full flex-col gap-8 px-4 py-8",
			isLog && boot.identity ? "max-w-md" : "max-w-sm justify-center",
			isLog && boot.identity && boot.mayReadLog && "lg:max-w-6xl",
		]}
	>
		<header class="text-center">
			<h1><Mark /></h1>
		</header>
		<main>
			{#if isLeaving}
				<p class="text-center" role="status">{t("signed_in.redirecting")}</p>
			{:else if boot.identity && isLog}
				{#if boot.mayReadLog}
					<AccessLog />
				{:else}
					<LogForbidden identity={boot.identity} />
				{/if}
			{:else if boot.identity}
				<SignedIn
					identity={boot.identity}
					redirect={boot.payload.redirect}
					mayReadLog={boot.mayReadLog}
				/>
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
