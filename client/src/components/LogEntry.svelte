<!--
	One record of the access log.

	What needs a look says so in words, in bold and with a mark, and not by its colour alone. The
	address may be anything that a stranger typed. It is only ever drawn as text, apart from the
	text around it, and an absurdly long one is cut.
-->
<script lang="ts">
	import type { LogRecord } from "../lib/access-log.ts";
	import {
		countryName,
		detailKey,
		eventKey,
		formatTime,
		needsLook,
	} from "../lib/access-log.ts";
	import { i18n, t } from "../lib/i18n.svelte.ts";

	interface Props {
		record: LogRecord;
	}

	const { record }: Props = $props();

	const isMarked = $derived(needsLook(record));
	const detail = $derived(detailKey(record));
</script>

<li
	class={[
		"border-border flex flex-col gap-1 rounded-md border p-3",
		isMarked && "border-l-destructive border-l-4",
	]}
>
	<p class={["flex gap-2", isMarked ? "font-bold" : "font-medium"]}>
		{#if isMarked}
			<span
				class="bg-destructive text-destructive-foreground grid size-6 shrink-0 place-items-center rounded-full"
				aria-hidden="true"
			>
				!
			</span>
		{/if}
		{t(eventKey(record))}
	</p>
	{#if record.name}
		<p class="wrap-anywhere">{record.name}</p>
	{/if}
	<p class="line-clamp-3 wrap-anywhere">
		{#if record.email.trim()}
			<bdi>{record.email}</bdi>
		{:else}
			<span class="text-muted-foreground">{t("access_log.no_address")}</span>
		{/if}
	</p>
	{#if detail}
		<p class="wrap-anywhere">{t(detail, null, record.reason)}</p>
	{/if}
	<p class="text-muted-foreground text-sm wrap-anywhere">
		<time datetime={record.time}>{formatTime(record.time, i18n.lang)}</time>
		· <bdi>{record.ip}</bdi>
		{#if record.country}
			· {countryName(record.country, i18n.lang)}
		{/if}
	</p>
</li>
