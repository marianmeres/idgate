<!--
	Signing in: first the address, then the code that was sent to it. When the last attempt at a
	code was wrong, the only thing left is to ask for a new one.

	It says the same for an address that nobody has. The server answers both alike, so there is
	nothing here that could tell them apart.

	Where to go after the right code is not decided here: `verifyCode` sets `boot.identity`, and
	the page shows something else.
-->
<script lang="ts">
	import {
		Button,
		DismissibleMessage,
		EMAIL_VERIFY_FORM_MESSAGES_EN,
		EmailVerifyForm,
		FieldInput,
		H,
	} from "@marianmeres/stuic";
	import { onMount, tick } from "svelte";
	import type { TranslateFn } from "../../../src/i18n/core.ts";
	import { errorText, httpStatus } from "../lib/errors.ts";
	import { i18n, renamedT, t } from "../lib/i18n.svelte.ts";
	import { requestCode, verifyCode } from "../lib/session.ts";
	import type { BootPayload } from "../lib/types.ts";

	interface Props {
		otp: BootPayload["otp"];
		/** Whether the person comes here from signing out, which the first step then says. */
		signedOut: boolean;
	}

	const { otp, signedOut }: Props = $props();

	/** How long it says that a new code is on its way. */
	const RESENT_MS = 3000;

	let step: "address" | "code" | "spent" = $state("address");
	/** The request that is on its way. There is never more than one. */
	let busy: "request" | "verify" | null = $state(null);
	/** What went wrong last. A function, so that its text follows the language. */
	let error: (() => string) | null = $state.raw(null);

	let email = $state("");
	let emailInput: HTMLInputElement | undefined = $state();
	const description = $derived(t("login.description").trim());

	/** The address the code was asked for. */
	let sentTo = $state("");
	/** Known once a wrong code was tried. */
	let attemptsRemaining: number | undefined = $state();
	/** Another number draws the form anew, with its field empty and focused. */
	let form = $state(0);
	/** Whether the code is not the first one for this address, and was asked for just now. */
	let resent = $state(false);

	// The server takes no second request for an address before `mayAskAt`. It is a time and not
	// a count, because a phone stops the page while its owner looks for the mail.
	let mayAskAt = $state(0);
	let now = $state(0);
	const cooldown = $derived(Math.max(0, Math.ceil((mayAskAt - now) / 1000)));
	const isCoolingDown = $derived(cooldown > 0);

	$effect(() => {
		if (!isCoolingDown) return;
		const timer = setInterval(() => (now = Date.now()), 1000);
		return () => clearInterval(timer);
	});

	$effect(() => {
		if (!resent) return;
		const timer = setTimeout(() => (resent = false), RESENT_MS);
		return () => clearTimeout(timer);
	});

	/** Asks for a code, and opens the step for it. */
	async function askForCode(address: string): Promise<void> {
		if (busy) return;
		busy = "request";
		error = null;
		try {
			await requestCode(address, i18n.lang);
			now = Date.now();
			mayAskAt = now + otp.resendCooldownSeconds * 1000;
			resent = step !== "address";
			sentTo = address;
			attemptsRemaining = undefined;
			form += 1;
			step = "code";
		} catch (err) {
			// A browser takes some addresses that the server does not.
			error =
				httpStatus(err) === 400
					? () => t("login.email_invalid")
					: () => errorText(err);
		} finally {
			busy = null;
		}
	}

	async function submitAddress(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		const address = email.trim();
		if (emailInput?.validity.valid) return askForCode(address);
		error = () => t(address ? "login.email_invalid" : "login.email_required");
		emailInput?.focus();
	}

	async function submitCode(code: string): Promise<void> {
		if (busy) return;
		busy = "verify";
		error = null;
		try {
			const result = await verifyCode(sentTo, code);
			if (result.ok) return;
			attemptsRemaining = result.attemptsRemaining;
			if (attemptsRemaining === 0) {
				step = "spent";
			} else {
				error = () => t("otp.wrong_code");
				form += 1;
			}
		} catch (err) {
			// The code was not tried, so it stays in the field, to be sent once more.
			error = () => errorText(err);
		} finally {
			busy = null;
		}
	}

	// The button that had the focus is gone with the screen before.
	onMount(() => {
		if (signedOut) emailInput?.focus();
	});

	async function changeAddress(): Promise<void> {
		step = "address";
		error = null;
		await tick();
		emailInput?.focus();
	}

	// The library's form writes two of its texts as HTML: its error, and the line with the
	// address, which it puts in bold. A deployment may have texts of its own there, and a text
	// is never markup, so both are escaped first.
	function escapeHtml(text: string): string {
		return text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
	}

	const otpT = renamedT("email_verify_form.", "otp.", EMAIL_VERIFY_FORM_MESSAGES_EN);
	const formT: TranslateFn = (key, values, fallback) => {
		if (key !== "email_verify_form.subheading") return otpT(key, values, fallback);
		const address = String((values && values.email) || "");
		return escapeHtml(t("otp.subheading")).replaceAll("{email}", () => address);
	};

	/** Names the boxes of the code in the page's language. The library does it in English. */
	function nameBoxes(element: HTMLElement): void {
		const boxes = element.querySelectorAll("input");
		for (const [index, box] of boxes.entries()) {
			const values = { number: index + 1, length: boxes.length };
			box.ariaLabel = t("otp.digit_label", values);
		}
	}
</script>

{#if step === "address"}
	<form class="flex flex-col gap-4" novalidate onsubmit={submitAddress}>
		<H level={2} class="m-0 text-center">{t("login.heading")}</H>
		{#if signedOut && !sentTo}
			<p class="text-center" role="status">{t("login.signed_out")}</p>
		{/if}
		{#if description}
			<p
				class="text-muted-foreground text-center wrap-anywhere whitespace-pre-line"
				data-testid="description"
			>
				{description}
			</p>
		{/if}
		<DismissibleMessage
			message={error?.()}
			intent="destructive"
			onDismiss={false}
			forceAsHtml={false}
			class="mb-0 text-center"
		/>
		<!-- Checked in `submitAddress`: the field's own message is not an alert, and stays in
		     the language it was written in. -->
		<FieldInput
			bind:input={emailInput}
			bind:value={email}
			type="email"
			name="email"
			autocomplete="email"
			required
			validate={false}
			class="mb-0"
		>
			<!-- Not as a string, which the library would write as HTML. -->
			{#snippet label()}{t("login.email_label")}{/snippet}
		</FieldInput>
		<Button intent="primary" type="submit" disabled={busy !== null} class="w-full">
			{busy ? t("login.submitting") : t("login.submit")}
		</Button>
	</form>
{:else if step === "code"}
	<div class="flex flex-col gap-4">
		{#key form}
			<EmailVerifyForm
				email={sentTo}
				codeLength={otp.codeLength}
				onSubmit={submitCode}
				isSubmitting={busy === "verify"}
				error={error ? escapeHtml(error()) : undefined}
				{attemptsRemaining}
				t={formT}
				class="text-center wrap-anywhere [&>h2]:m-0"
				otpInputProps={{ class: "min-w-0 [&>input]:min-w-0" }}
				{@attach nameBoxes}
			/>
		{/key}
		<!-- Not the form's own control, which says that a code was sent before it knows. -->
		<div class="flex flex-col items-center gap-1 text-center text-sm">
			<div
				class="text-muted-foreground flex min-h-9 flex-wrap items-center justify-center gap-x-1"
			>
				<p role="status">{resent ? t("otp.resent") : ""}</p>
				{#if !resent}
					{#if isCoolingDown}
						<p>{t("otp.resend_wait", { count: cooldown })}</p>
					{:else}
						<p>{t("otp.resend_prompt")}</p>
						<Button
							variant="link"
							size="sm"
							type="button"
							disabled={busy !== null}
							onclick={() => askForCode(sentTo)}
						>
							{t("otp.resend")}
						</Button>
					{/if}
				{/if}
			</div>
			<Button
				variant="link"
				size="sm"
				type="button"
				disabled={busy !== null}
				onclick={changeAddress}
			>
				{t("otp.change_email")}
			</Button>
		</div>
	</div>
{:else}
	<div class="flex flex-col gap-4">
		<H level={2} class="m-0 text-center">{t("otp.heading")}</H>
		<DismissibleMessage
			message={error ? error() : t("otp.no_attempts")}
			intent="destructive"
			onDismiss={false}
			forceAsHtml={false}
			class="mb-0 text-center"
		/>
		<Button
			intent="primary"
			type="button"
			disabled={busy !== null || isCoolingDown}
			onclick={() => askForCode(sentTo)}
			class="w-full"
		>
			{t("otp.request_new")}
		</Button>
		{#if isCoolingDown}
			<p class="text-muted-foreground text-center text-sm">
				{t("otp.resend_wait", { count: cooldown })}
			</p>
		{/if}
	</div>
{/if}
