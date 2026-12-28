<script lang="ts">
	/** Alles von einem Absender: was zusammenkam, Jahr für Jahr, und jedes Papier dazu. */
	import { onDestroy } from 'svelte';
	import { adresse, zeit_name } from '#lib/ablage';
	import { ansagen } from '#lib/ansage';
	import { auswahl } from '#lib/auswahl.svelte';
	import AlleKnopf from '#lib/components/AlleKnopf.svelte';
	import AuswahlKnopf from '#lib/components/AuswahlKnopf.svelte';
	import Dokumentliste from '#lib/components/Dokumentliste.svelte';
	import Merkmale from '#lib/components/Merkmale.svelte';
	import Seite from '#lib/components/Seite.svelte';
	import Summenkarte from '#lib/components/Summenkarte.svelte';
	import { Eingrenzen } from '#lib/eingrenzen.svelte';
	import { BEREICHE, ist_bereich } from '#lib/woher';

	let { data } = $props();

	const pfad = $derived(`/absender/${data.wer}`);
	const hier = $derived(adresse(pfad, data.filter, { von: data.von }));
	const zahl = $derived(data.zahl === 1 ? 'Ein Dokument.' : `${data.zahl.toLocaleString('de-DE')} Dokumente.`);
	const davor = $derived(data.von.split('?')[0]);
	onDestroy(() => auswahl.beenden());

	const grenzen = new Eingrenzen(() => data, (f) => adresse(pfad, f, { von: data.von }));
	async function holen(seite: number) {
		const r = await fetch(adresse('/ablage/mehr', data.filter, { wer: data.wer, seite: String(seite) }));
		if (!r.ok) throw new Error(String(r.status));
		return r.json();
	}
</script>

<svelte:head><title>{data.name} – Kvit</title></svelte:head>

<Seite titel={data.name} zurueck={{ href: data.von, text: ist_bereich(davor) ? BEREICHE[davor] : 'Beleg' }}>
	{#snippet rechts()}{#if auswahl.an}<AlleKnopf filter={grenzen.filter} wer={data.wer} />{/if}<AuswahlKnopf da={data.zeilen.length > 0} />{/snippet}

	<Merkmale {grenzen} auswahl={data.auswahl} ohne={['absender']} ongewaehlt={() => ansagen(zahl)} />
	<div class="ergebnis" aria-busy={grenzen.unterwegs}>
		<p class="zusammenfassung">{zahl}</p>
		{#if data.summe}<Summenkarte summe={data.summe} zeit={data.filter.zeit} onzeit={(z) => void grenzen.waehlen('zeit', { wert: z, name: zeit_name(z) }).then((ja) => ja && ansagen(zahl))} />{/if}
		<Dokumentliste zeilen={data.zeilen} weiter={data.weiter} zu={hier} {holen} von={hier} />
	</div>
</Seite>
