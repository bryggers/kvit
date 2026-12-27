<script lang="ts" module>
	import type { PageData } from './$types';
	import { kreuz, suchfeld } from '#lib/eingabe';
	import type { Weitere } from '#lib/seitenweise';

	type Zeile = PageData['zeilen'][number];
	/** Was beim letzten Mal geladen war: Wer aus einem Beleg zurückkommt, soll die Liste so lang vorfinden, wie sie war. */
	let vorige: Weitere<Zeile> | null = null;
</script>

<script lang="ts">
	/**
	 * Alle Dokumente aus Paperless nach Monat, mit dessen Volltextsuche.
	 * Unten angekommen, lädt die Seite die nächsten fünfzig nach.
	 */
	import { beforeNavigate, goto } from '$app/navigation';
	import { onDestroy, untrack } from 'svelte';
	import { ansagen } from '#lib/ansage';
	import DokumentZeile from '#lib/components/DokumentZeile.svelte';
	import EinstellungenKnopf from '#lib/components/EinstellungenKnopf.svelte';
	import ListenEnde from '#lib/components/ListenEnde.svelte';
	import Seite from '#lib/components/Seite.svelte';
	import Symbol from '#lib/components/Symbol.svelte';
	import { kommt_zurueck } from '#lib/nachschub.svelte';
	import { anfang, anhaengen, auffrischen, nach_monat, zusammen, type Seite as Seitenteil } from '#lib/seitenweise';

	let { data } = $props();

	let suche = $state(untrack(() => data.suche));
	const frage = $derived(`${data.filter ?? ''}|${data.suche}`);
	const treffer = $derived(data.fehler ?? (data.suche || data.filter ? (data.zahl === 0 ? 'Nichts gefunden.' : data.zahl === 1 ? 'Ein Dokument.' : `${data.zahl.toLocaleString('de-DE')} Dokumente.`) : ''));
	/** Nach jeder Suche und jedem Filter einmal, auch wenn es wieder gleich viele sind. Was sonst dazukommt, unterbricht niemanden. */
	let gesagt_zu = untrack(() => frage);
	$effect(() => {
		if (frage === gesagt_zu) return;
		gesagt_zu = frage;
		if (treffer) ansagen(treffer);
	});
	/** Was über die erste Seite hinaus geladen ist (lib/seitenweise.ts). */
	let geladen = $state.raw(kommt_zurueck() ? vorige : null);
	$effect(() => {
		vorige = geladen;
	});
	const mehr = $derived(geladen?.zu === frage ? geladen : anfang(frage, data));
	const alle = $derived(zusammen(data.zeilen, mehr.zeilen));

	const adresse = (q: string, art: string | null) => {
		const p = new URLSearchParams();
		if (q.trim()) p.set('q', q.trim());
		if (art) p.set('art', art);
		return `/ablage${p.size ? `?${p}` : ''}`;
	};
	function wechseln(art: string | null) {
		clearTimeout(warte);
		void goto(adresse(suche, art), { replace: true, reset: false });
	}

	// Suchen beim Tippen, mit einer kleinen Pause.
	let warte: ReturnType<typeof setTimeout> | undefined;
	// Wer vorher schon weitertippt, soll nicht zurückgeholt werden.
	beforeNavigate(() => clearTimeout(warte));
	function tippen() {
		clearTimeout(warte);
		warte = setTimeout(() => wechseln(data.filter), 300);
	}

	async function holen(seite: number): Promise<Seitenteil<Zeile>> {
		const p = new URLSearchParams({ seite: String(seite), q: data.suche, art: data.filter ?? '' });
		const r = await fetch(`/ablage/mehr?${p}`);
		if (!r.ok) throw new Error(String(r.status));
		return r.json();
	}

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
			// Kam inzwischen eine andere Suche oder eine frische Liste, gehört die Seite nirgends mehr hin.
			if (mehr === vorher) geladen = anhaengen(vorher, x);
			runde++;
		} catch {
			// Ein Aussetzer beendet die Ablage nicht: Gleich noch einmal, solange man hier unten steht.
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
		const [alt, erste] = [geladen, data];
		if (alt?.zu !== frage || erste.fehler || alt.hinter === erste.zeilen) return;
		let gilt = true;
		const uhr = setTimeout(
			() => {
				aufgefrischt = Date.now();
				void auffrischen(alt, erste, (seite) => (gilt ? holen(seite) : Promise.reject())).then((x) => gilt && (geladen = x), () => undefined);
			},
			Math.max(0, aufgefrischt + 5000 - Date.now())
		);
		return () => {
			gilt = false;
			clearTimeout(uhr);
		};
	});

	const monat_fmt = new Intl.DateTimeFormat('de-DE', { timeZone: 'UTC', month: 'long', year: 'numeric' });
	const monate = $derived(nach_monat(alle).map((m) => ({ ...m, name: monat_fmt.format(new Date(`${m.monat}-15T12:00:00Z`)) })));
</script>

<svelte:head><title>Ablage – Kvit</title></svelte:head>

<Seite titel="Ablage">
	{#snippet rechts()}<EinstellungenKnopf />{/snippet}

	<search class="suchfeld">
		<Symbol name="suche" groesse="1.05em" />
		<input
			type="search"
			bind:value={suche}
			placeholder="Absender, Betrag oder Text"
			aria-label="In der Ablage suchen"
			autocomplete="off"
			autocorrect="off"
			spellcheck="false"
			autocapitalize="none"
			enterkeyhint="search"
			oninput={tippen}
			use:suchfeld={() => ((suche = ''), tippen())}
		/>
		{#if suche}
			<button type="button" class="leeren" aria-label="Suche leeren" use:kreuz onclick={() => ((suche = ''), tippen())}><Symbol name="leeren" groesse="1.05em" /></button>
		{/if}
	</search>

	<div class="filter" role="group" aria-label="Nach Art filtern">
		<button type="button" aria-pressed={data.filter === null} onclick={() => wechseln(null)}>Alle</button>
		{#each data.auswahl as f (f.wert)}
			<button type="button" aria-pressed={data.filter === f.wert} onclick={() => wechseln(data.filter === f.wert ? null : f.wert)}>{f.name}</button>
		{/each}
	</div>

	{#if treffer}<p class="zusammenfassung">{treffer}</p>{/if}

	{#if data.suche}
		<!-- Bei einer Suche zählt, was am besten passt, nicht der Monat. -->
		{#if data.zeilen.length}
			<ul class="liste" style:--trenner-links="64px">
				{#each alle as z (z.id)}<li><DokumentZeile {z} von="/ablage" /></li>{/each}
			</ul>
		{/if}
	{:else}
		{#each monate as m (m.monat)}
			<section class="gruppe">
				<h2 class="kopf">{m.name}</h2>
				<ul class="liste" style:--trenner-links="64px">
					{#each m.zeilen as z (z.id)}<li><DokumentZeile {z} von="/ablage" /></li>{/each}
				</ul>
			</section>
		{/each}
	{/if}
	<ListenEnde liste={{ mehr: mehr.weiter, laedt, runde, nachladen }} />
</Seite>

<style>
	.suchfeld {
		margin-bottom: var(--raum-3);
	}
	.filter {
		display: flex;
		gap: var(--raum-2);
		margin: 0 calc(-1 * var(--seitenrand)) var(--raum-4);
		padding: 0 var(--seitenrand);
		overflow-x: auto;
		scrollbar-width: none;
	}
	.filter button {
		position: relative;
		flex: none;
		min-height: 32px;
		padding: 0 var(--raum-3);
		border: 0;
		border-radius: var(--radius-rund);
		background: var(--flaeche);
		color: var(--text);
		font: inherit;
		font-size: var(--unterzeile);
		cursor: pointer;
		-webkit-tap-highlight-color: transparent;
	}
	/* Trefffläche 44 pt, auch wenn die Kapsel kleiner aussieht. */
	.filter button::after {
		content: '';
		position: absolute;
		inset: -6px 0;
	}
	/* Die Reihe rollt seitlich und klemmt deshalb auch oben und unten: Der Platz für die Treffflächen muss in ihr liegen, der Abstand nach außen wird um dasselbe Maß kleiner. */
	.filter {
		margin-block: -6px calc(var(--raum-4) - 6px);
		padding-block: 6px;
	}
	.filter button[aria-pressed='true'] {
		background: var(--akzent-voll);
		color: var(--text-auf-voll);
		font-weight: 600;
	}
</style>
