<script lang="ts" module>
	import type { Weitere } from '#lib/seitenweise';
	import type { Ablagezeile } from '#lib/server/ablage';

	/** Was beim letzten Mal geladen war, je Seite: Wer aus einem Beleg zurückkommt, soll die Liste so lang vorfinden, wie sie war. */
	const vorige = new Map<string, Weitere<Ablagezeile>>();
	const merken = (ort: string, w: Weitere<Ablagezeile> | null) => {
		vorige.delete(ort);
		if (w) vorige.set(ort, w);
		// Fünf Ebenen zurück geht niemand.
		if (vorige.size > 5) vorige.delete(vorige.keys().next().value!);
	};
</script>

<script lang="ts">
	/**
	 * Dokumente nach Monat oder Jahr. Unten angekommen, kommen die nächsten fünfzig. Mit
	 * `auswahl` (lib/auswahl.svelte.ts) trägt jede Zeile einen Kreis.
	 */
	import { onDestroy } from 'svelte';
	import { page } from '$app/state';
	import { zeit_name } from '#lib/ablage';
	import { auswahl } from '#lib/auswahl.svelte';
	import { kommt_zurueck } from '#lib/nachschub.svelte';
	import { anfang, anhaengen, auffrischen, gruppiert, zusammen, type Seite } from '#lib/seitenweise';
	import DokumentZeile from './DokumentZeile.svelte';
	import ListenEnde from './ListenEnde.svelte';

	let {
		zeilen,
		weiter,
		zu,
		holen,
		von
	}: {
		zeilen: Ablagezeile[];
		weiter: boolean;
		/** Welche Liste das ist: Kommt eine andere, zählt das Geladene nicht mehr. */
		zu: string;
		holen: (seite: number) => Promise<Seite<Ablagezeile>>;
		/** Wohin „‹ …“ auf dem Beleg zurückführt. */
		von: string;
	} = $props();

	const ort = page.url.pathname;
	const erste = $derived({ zeilen, weiter });
	/** Was über die erste Seite hinaus geladen ist (lib/seitenweise.ts). */
	let geladen = $state.raw(kommt_zurueck() ? (vorige.get(ort) ?? null) : null);
	$effect(() => merken(ort, geladen));
	const mehr = $derived(geladen?.zu === zu ? geladen : anfang(zu, erste));
	const alle = $derived(zusammen(zeilen, mehr.zeilen));

	let laedt = $state(false);
	/** Zählt weiter, wenn unten noch einmal nachzusehen ist. */
	let runde = $state(0);
	let gleich: ReturnType<typeof setTimeout> | undefined;
	/** Steht die Seite noch? Was danach ankommt, will niemand mehr. */
	let da = true;
	onDestroy(() => {
		da = false;
		clearTimeout(gleich);
	});

	async function nachladen() {
		if (laedt || !mehr.weiter) return;
		laedt = true;
		const vorher = mehr;
		try {
			const x = await holen(vorher.seite + 1);
			if (!da) return;
			// Kam inzwischen eine andere Auswahl oder eine frische Liste, gehört die Seite nirgends mehr hin.
			if (mehr === vorher) geladen = anhaengen(vorher, x);
			runde++;
		} catch {
			// Ein Aussetzer beendet die Liste nicht: Gleich noch einmal, solange man hier unten steht.
			clearTimeout(gleich);
			if (da) gleich = setTimeout(() => runde++, 4000);
		} finally {
			laedt = false;
		}
	}

	/**
	 * Ist die erste Seite frisch, sind es die weiteren gleich auch: nach einer Live-Meldung und beim Zurückkommen. Klappt es gerade nicht,
	 * bleiben die alten stehen, und die nächste Meldung versucht es wieder. Kommen viele Meldungen hintereinander, fängt es höchstens alle
	 * fünf Sekunden von vorn an: Tief in der Ablage sind es dutzende Seiten, jedes Mal.
	 */
	let aufgefrischt = 0;
	$effect(() => {
		const [alt, vorn] = [geladen, erste];
		if (alt?.zu !== zu || alt.hinter === vorn.zeilen) return;
		let gilt = true;
		const uhr = setTimeout(
			() => {
				aufgefrischt = Date.now();
				void auffrischen(alt, vorn, (seite) => (gilt ? holen(seite) : Promise.reject())).then((x) => gilt && (geladen = x), () => undefined);
			},
			Math.max(0, aufgefrischt + 5000 - Date.now())
		);
		return () => {
			gilt = false;
			clearTimeout(uhr);
		};
	});

	const gruppen = $derived(gruppiert(alle));
</script>

{#each gruppen as g (g.gruppe)}
	<section class="gruppe">
		<h2 class="kopf">{zeit_name(g.gruppe)}</h2>
		<ul class="liste" style:--trenner-links={auswahl.an ? '104px' : '64px'}>
			{#each g.zeilen as z (z.id)}
				<li><DokumentZeile {z} {von} gewaehlt={auswahl.dokumente.has(z.id)} onwahl={auswahl.an ? () => auswahl.umschalten(z) : undefined} /></li>
			{/each}
		</ul>
	</section>
{/each}
<ListenEnde liste={{ mehr: mehr.weiter, laedt, runde, nachladen }} />
