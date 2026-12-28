<script lang="ts">
	/** Was auf den Rechnungen und Belegen einer eingegrenzten Liste zusammenkommt, und wie es sich auf Jahre oder Monate verteilt. */
	import type { Summe } from '#lib/ablage';
	import { geld } from '#lib/dokument';
	import Saeulen from './Saeulen.svelte';

	let { summe, zeit, onzeit }: { summe: Summe; zeit: string | null; onzeit: (wert: string) => void } = $props();
	const dazu = $derived([summe.zurueck ? `${geld(summe.zurueck, summe.waehrung)} kamen zurück` : '', ...summe.dazu.map((d) => `dazu ${d}`)].filter(Boolean).join(', '));
</script>

<section class="gruppe">
	<div class="liste karte">
		<p class="gross">{geld(summe.betrag, summe.waehrung)}</p>
		<p class="worte">aus {summe.zahl} Rechnungen und Belegen{dazu ? `, ${dazu}` : ''}</p>
		{#if summe.saeulen.length}<Saeulen saeulen={summe.saeulen} waehrung={summe.waehrung} gewaehlt={null} onwahl={onzeit} name={zeit ? 'Je Monat' : 'Je Jahr'} />{/if}
	</div>
</section>

<style>
	.karte {
		padding: var(--raum-4);
	}
	.gross {
		font-size: var(--titel-1);
		font-weight: 700;
		line-height: 1.15;
		letter-spacing: -0.01em;
	}
	.worte {
		margin-top: 2px;
		font-size: var(--unterzeile);
		color: var(--text-zweit);
	}
	.karte > :global(.diagramm) {
		margin-top: var(--raum-2);
	}
</style>
