<!--
	The access log, the newest record first, for those who may read it.

	It is a list and not a table, because it is mostly read on a phone. There is no live view: a
	reload shows what is new, and the screen says so.
-->
<script lang="ts">
	import {
		Button,
		ButtonGroupRadio,
		DismissibleMessage,
		FieldInput,
		H,
	} from "@marianmeres/stuic";
	import { onMount } from "svelte";
	import LogEntry from "../components/LogEntry.svelte";
	import type { LogRecord } from "../lib/access-log.ts";
	import { LOOK_KINDS } from "../lib/access-log.ts";
	import { api } from "../lib/api.ts";
	import { boot } from "../lib/boot.svelte.ts";
	import { httpStatus } from "../lib/errors.ts";
	import { escapeHtml } from "../lib/html.ts";
	import { t } from "../lib/i18n.svelte.ts";
	import type { LogAnswer } from "../lib/types.ts";

	/** How long nobody types before the text is looked for. */
	const TYPING_MS = 300;
	/** The server takes no longer text. */
	const MAX_TEXT = 254;
	/** Who made the data that the countries come from. A name, so it is no text of a catalog. */
	const IP_DATA = { name: "IPinfo", url: "https://ipinfo.io" };

	let show = $state("everything");
	let text = $state("");
	// The library writes a label as HTML.
	const options = $derived(
		["everything", "attention"].map((value) => ({
			value,
			label: escapeHtml(t(`access_log.show_${value}`)),
		})),
	);

	let records: LogRecord[] = $state.raw([]);
	/** Where older ones go on, or `null` when there are none. */
	let next: string | null = $state(null);
	/** Whether the last answer had no record in it. */
	let foundNothing = $state(false);
	let busy = $state(true);
	/** What went wrong last. A function, so that its text follows the language. */
	let error: (() => string) | null = $state.raw(null);

	const hasCountry = $derived(records.some(({ country }) => country));
	const progress = $derived.by(() => {
		if (busy) return t("access_log.loading");
		if (error) return "";
		if (next !== null) return foundNothing ? t("access_log.nothing_yet") : "";
		return t(records.length > 0 ? "access_log.end" : "access_log.empty");
	});

	/** What the records on the screen were asked for with. Older ones are asked for the same. */
	let asked = { q: "", kind: "" };
	/** Counts the questions: only the answer to the last one is shown. */
	let question = 0;
	let timer: ReturnType<typeof setTimeout> | undefined;

	/** Starts anew, with what the switch and the field say now. */
	async function find(): Promise<void> {
		clearTimeout(timer);
		asked = { q: text.trim(), kind: show === "attention" ? LOOK_KINDS : "" };
		await load(null);
	}

	function findSoon(): void {
		clearTimeout(timer);
		timer = setTimeout(find, TYPING_MS);
	}

	/** Shows the newest records, or adds those that are older than `before`. */
	async function load(before: string | null): Promise<void> {
		const number = ++question;
		busy = true;
		error = null;
		try {
			const query = { ...asked, before };
			const answer = await api.get<LogAnswer>("api/log", { query });
			if (number !== question) return;
			// A proxy that is set up wrongly answers with a page of its own, and with a 200.
			if (!Array.isArray(answer?.records)) throw new Error("This is not a log");
			records = before === null ? answer.records : [...records, ...answer.records];
			next = answer.next;
			foundNothing = answer.records.length === 0;
		} catch (err) {
			if (number !== question) return;
			if (before === null) {
				// Those that are there were asked for with something else.
				records = [];
				next = null;
			}
			fail(httpStatus(err));
		} finally {
			if (number === question) busy = false;
		}
	}

	function fail(status: number | null): void {
		// The session is over, or the person is no reader any more. The page then shows
		// another screen in place of this one.
		if (status === 401) boot.identity = null;
		else if (status === 403) boot.mayReadLog = false;
		else error = () => t(status === 0 ? "error.network" : "access_log.failed");
	}

	// The group also says its value when it is first drawn, which changes nothing.
	function choose(value: string | undefined): void {
		if (value === undefined || value === show) return;
		show = value;
		void find();
	}

	function submit(event: SubmitEvent): void {
		event.preventDefault();
		void find();
	}

	onMount(() => {
		void find();
		return () => {
			clearTimeout(timer);
			question += 1;
		};
	});
</script>

<div class="flex flex-col gap-4">
	<H level={2} class="m-0 text-center">{t("access_log.heading")}</H>
	<p class="text-muted-foreground text-center text-sm">{t("access_log.note")}</p>

	<form class="flex flex-col gap-4" role="search" onsubmit={submit}>
		<ButtonGroupRadio
			{options}
			bind:value={() => show, choose}
			aria-label={t("access_log.show")}
		/>
		<FieldInput
			bind:value={text}
			type="search"
			name="q"
			autocomplete="off"
			autocapitalize="off"
			spellcheck={false}
			maxlength={MAX_TEXT}
			oninput={findSoon}
			validate={false}
			class="mb-0"
		>
			<!-- Not as a string, which the library would write as HTML. -->
			{#snippet label()}{t("access_log.search_label")}{/snippet}
		</FieldInput>
	</form>

	{#if records.length > 0}
		<ul class="flex flex-col gap-3" aria-busy={busy}>
			{#each records as record, index (index)}
				<LogEntry {record} />
			{/each}
		</ul>
	{/if}
	{#if hasCountry}
		<!-- Not for decoration: the licence of the data asks for it. -->
		<p class="text-muted-foreground text-center text-sm">
			{t("access_log.ip_credit")}
			<a class="text-foreground underline underline-offset-2" href={IP_DATA.url}>
				{IP_DATA.name}
			</a>
		</p>
	{/if}

	<p class="text-muted-foreground min-h-6 text-center" role="status">{progress}</p>
	<DismissibleMessage
		message={error?.()}
		intent="destructive"
		onDismiss={false}
		forceAsHtml={false}
		class="mb-0 text-center"
	/>
	{#if next !== null}
		<Button type="button" disabled={busy} onclick={() => load(next)} class="w-full">
			{t("access_log.older")}
		</Button>
	{:else if error}
		<Button type="button" onclick={find} class="w-full">
			{t("access_log.retry")}
		</Button>
	{/if}
	<Button variant="outline" href="./" class="w-full">{t("access_log.back")}</Button>
</div>
