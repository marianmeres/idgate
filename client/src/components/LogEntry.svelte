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

<!-- A row of the table that the screen makes from `lg` up. Under that it is a block, in which the
     order is another one, and the second cell is no box: how somebody signed in comes after who
     it was. -->
<div
	class={[
		"border-border flex flex-wrap gap-x-1 gap-y-1 rounded-md border p-3",
		"lg:col-span-full lg:grid lg:grid-cols-subgrid lg:gap-x-6 lg:rounded-none lg:border-0 lg:border-b lg:border-l-4 lg:py-2",
		isMarked ? "border-l-destructive border-l-4" : "lg:border-l-transparent",
	]}
	role="row"
>
	<div
		class="text-muted-foreground text-sm max-lg:order-4 lg:whitespace-nowrap lg:tabular-nums"
		role="cell"
	>
		<time datetime={record.time}>{formatTime(record.time, i18n.lang)}</time>
		<span class="lg:hidden" aria-hidden="true">·</span>
	</div>
	<div class="min-w-0 max-lg:contents" role="cell">
		<p
			class={[
				"flex gap-2 max-lg:order-1 max-lg:basis-full",
				isMarked ? "font-bold" : "font-medium",
			]}
		>
			{#if isMarked}
				<span
					class="bg-destructive text-destructive-foreground grid size-6 shrink-0 place-items-center rounded-full lg:size-5"
					aria-hidden="true"
				>
					!
				</span>
			{/if}
			{t(eventKey(record))}
		</p>
		{#if detail}
			<p class="wrap-anywhere max-lg:order-3 max-lg:basis-full">
				{t(detail, null, record.reason)}
			</p>
		{/if}
	</div>
	<div
		class="flex min-w-0 flex-col gap-1 max-lg:order-2 max-lg:basis-full lg:gap-0"
		role="cell"
	>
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
	</div>
	<div
		class="text-muted-foreground min-w-0 text-sm wrap-anywhere max-lg:order-5"
		role="cell"
	>
		<bdi>{record.ip}</bdi>
		{#if record.country}
			· {countryName(record.country, i18n.lang)}
		{/if}
	</div>
</div>
