<script lang="ts">
	/**
	 * Alles, was in Paperless liegt, nach Monat. Eingrenzen lässt es sich nach
	 * Absender, Art, Jahr und Thema, auch zugleich; dann steht darüber, was auf
	 * den Rechnungen und Belegen zusammenkommt.
	 */
	import { onDestroy } from 'svelte';
	import { adresse, zeit_name } from '#lib/ablage';
	import { ansagen } from '#lib/ansage';
	import { auswahl } from '#lib/auswahl.svelte';
	import AlleKnopf from '#lib/components/AlleKnopf.svelte';
	import AuswahlKnopf from '#lib/components/AuswahlKnopf.svelte';
	import Dokumentliste from '#lib/components/Dokumentliste.svelte';
	import EinstellungenKnopf from '#lib/components/EinstellungenKnopf.svelte';
	import HinzufuegenKnopf from '#lib/components/HinzufuegenKnopf.svelte';
	import Merkmale from '#lib/components/Merkmale.svelte';
	import Seite from '#lib/components/Seite.svelte';
	import Summenkarte from '#lib/components/Summenkarte.svelte';
	import { Eingrenzen } from '#lib/eingrenzen.svelte';

	let { data } = $props();

	const hier = $derived(adresse('/ablage', data.filter));
	const eingegrenzt = $derived(hier !== '/ablage');
	const zahl = $derived(data.zahl === 0 ? 'Nichts gefunden.' : data.zahl === 1 ? 'Ein Dokument.' : `${data.zahl.toLocaleString('de-DE')} Dokumente.`);
	onDestroy(() => auswahl.beenden());

	const grenzen = new Eingrenzen(() => data, (f) => adresse('/ablage', f));
	const sagen = () => ansagen(eingegrenzt ? zahl : 'Alle Dokumente.');
	async function holen(seite: number) {
		const r = await fetch(adresse('/ablage/mehr', data.filter, { seite: String(seite) }));
		if (!r.ok) throw new Error(String(r.status));
		return r.json();
	}
</script>

<svelte:head><title>Ablage – Kvit</title></svelte:head>

<Seite titel="Ablage">
	{#snippet links()}<AuswahlKnopf da={data.zeilen.length > 0} />{/snippet}
	{#snippet rechts()}{#if auswahl.an}<AlleKnopf filter={grenzen.filter} />{:else}{#if !data.nur_lesen}<HinzufuegenKnopf />{/if}<EinstellungenKnopf />{/if}{/snippet}

	{#if data.auswahl}<Merkmale {grenzen} auswahl={data.auswahl} ongewaehlt={sagen} />{/if}
	<div class="ergebnis" aria-busy={grenzen.unterwegs}>
		{#if data.fehler}<p class="zusammenfassung">{data.fehler}</p>{:else if eingegrenzt}<p class="zusammenfassung">{zahl}</p>{/if}
		{#if data.summe}<Summenkarte summe={data.summe} zeit={data.filter.zeit} onzeit={(z) => void grenzen.waehlen('zeit', { wert: z, name: zeit_name(z) }).then((ja) => ja && sagen())} />{/if}
		<Dokumentliste zeilen={data.zeilen} weiter={data.weiter} zu={hier} {holen} von={hier} />
	</div>
</Seite>
