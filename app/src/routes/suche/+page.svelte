<script lang="ts">
	/**
	 * Finden: ein Feld für alles. Wortteile genügen, und jedes Wort muss
	 * vorkommen, egal ob im Absender, im Titel, als Betrag oder irgendwo im Text.
	 * Unter jedem Treffer steht die Stelle dazu. Wer einen Absender meint, kommt
	 * mit einem Tipp zu allem von ihm.
	 */
	import { afterNavigate, beforeNavigate } from '$app/navigation';
	import { onMount, untrack } from 'svelte';
	import { adresse } from '#lib/ablage';
	import { ansagen } from '#lib/ansage';
	import DokumentZeile from '#lib/components/DokumentZeile.svelte';
	import EinstellungenKnopf from '#lib/components/EinstellungenKnopf.svelte';
	import Gruppenkopf from '#lib/components/Gruppenkopf.svelte';
	import Leer from '#lib/components/Leer.svelte';
	import Merkmale from '#lib/components/Merkmale.svelte';
	import Seite from '#lib/components/Seite.svelte';
	import Symbol from '#lib/components/Symbol.svelte';
	import { kreuz, suchfeld } from '#lib/eingabe';
	import { Eingrenzen } from '#lib/eingrenzen.svelte';
	import type { Trefferzeile } from '#lib/server/ablage';
	import { gesucht_lesen, gesucht_merken, gesucht_vergessen } from '#lib/suchen';
	import { absender_href } from '#lib/woher';

	let { data } = $props();

	let suche = $state(untrack(() => data.suche));
	let feld = $state<HTMLInputElement>();
	const t = $derived(data.treffer);
	const hier = $derived(adresse('/suche', data.filter, { q: data.suche }));
	const satz = $derived(data.fehler ?? (t ? (t.zahl === 0 ? 'Nichts gefunden.' : t.zahl === 1 ? 'Ein Dokument.' : `${t.zahl.toLocaleString('de-DE')} Dokumente.`) : ''));
	/** Nach jeder Suche einmal, auch wenn es wieder gleich viele sind. Was sonst dazukommt, unterbricht niemanden. */
	let gesagt_zu = untrack(() => hier);
	$effect(() => {
		if (hier === gesagt_zu) return;
		gesagt_zu = hier;
		if (satz) ansagen(satz);
	});

	let zuletzt = $state.raw<string[]>([]);
	onMount(() => {
		zuletzt = gesucht_lesen();
		// Am Mac kann man gleich lostippen. Am iPhone ginge die Tastatur ohnehin nur mit einem Tipp auf.
		if (matchMedia('(pointer: fine)').matches) feld?.focus();
	});

	// Suchen beim Tippen, mit einer kleinen Pause.
	let warte: ReturnType<typeof setTimeout> | undefined;
	beforeNavigate((weg) => {
		clearTimeout(warte);
		// Erst wer einen Treffer öffnet, hat gefunden, was er suchte.
		if (data.suche && t?.zahl && weg.to && weg.to.url.pathname !== '/suche') zuletzt = gesucht_merken(data.suche);
	});
	/** Führt etwas anderes hierher, etwa ein Verweis oder die Taste 5, steht im Feld, wonach wirklich gesucht ist. */
	afterNavigate((n) => {
		if (!grenzen.unterwegs && n.type !== 'enter' && data.suche !== suche.trim()) suche = data.suche;
	});
	/** Es gilt, was im Feld steht, auch wenn die Treffer dazu noch nicht da sind: Wer dann schon einen Filter wählt, verlöre sonst das letzte Wort. */
	const grenzen = new Eingrenzen(() => ({ filter: data.filter, gewaehlt: t?.gewaehlt ?? {} }), (f) => adresse('/suche', f, { q: suche.trim() }));
	const suchen = () => void grenzen.neu(!suche.trim());
	function tippen() {
		clearTimeout(warte);
		warte = setTimeout(suchen, 250);
	}
	function nochmal(q: string) {
		suche = q;
		clearTimeout(warte);
		suchen();
	}
</script>

<svelte:head><title>Suche – Kvit</title></svelte:head>

{#snippet gruppe(titel: string, zeilen: Trefferzeile[])}
	<section class="gruppe">
		<Gruppenkopf {titel} zahl={zeilen.length} />
		<ul class="liste" style:--trenner-links="64px">
			{#each zeilen as z (z.id)}<li><DokumentZeile {z} von={hier} stelle={z.stelle} /></li>{/each}
		</ul>
	</section>
{/snippet}

<Seite titel="Suche">
	{#snippet rechts()}<EinstellungenKnopf />{/snippet}

	<search class="suchfeld">
		<Symbol name="suche" groesse="1.05em" />
		<input
			type="search"
			bind:this={feld}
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

	{#if data.fehler}
		<p class="zusammenfassung">{data.fehler}</p>
	{:else if t}
		{#if t.zahl || Object.keys(grenzen.gewaehlt).length}<Merkmale {grenzen} auswahl={t.auswahl} />{/if}
		<div class="ergebnis" aria-busy={grenzen.unterwegs}>
			{#if t.ohne_text}<p class="zusammenfassung">Paperless antwortet gerade nicht. Gesucht ist nur in Absender, Titel und Angaben.</p>{/if}

			{#if t.absender.length}
				<section class="gruppe">
					<ul class="liste" style:--trenner-links="16px">
						{#each t.absender as a (a.schluessel)}
							<li>
								<a class="zeile" href={absender_href(a.schluessel, hier)} aria-label="Alles von {a.name}, {a.zahl === 1 ? 'ein Dokument' : `${a.zahl} Dokumente`}">
									<span class="geraet-symbol"><Symbol name="ablage" gefuellt groesse="1.2em" /></span>
									<span class="inhalt"><span class="haupt">Alles von {a.name}</span></span>
									<span class="wert">{a.zahl}</span>
									<span class="winkel"><Symbol name="winkel-rechts" groesse="0.9em" /></span>
								</a>
							</li>
						{/each}
					</ul>
				</section>
			{/if}
			{#if t.vorn.length}{@render gruppe('Absender und Titel', t.vorn)}{/if}
			{#if t.im_text.length}{@render gruppe('Im Text', t.im_text)}{/if}
			{#if t.mehr}<p class="fussnote">Und {t.mehr.toLocaleString('de-DE')} weitere. Ein Wort mehr grenzt es ein.</p>{/if}
			{#if t.zahl === 0}<Leer symbol="suche" titel="Keine Treffer" text={t.zu_kurz ? 'Im Text sucht Kvit erst ab drei Buchstaben.' : `Zu „${data.suche}“ fand sich nichts. Weniger Worte finden mehr, ein Wortteil genügt.`} />
			{:else if t.zu_kurz}<p class="fussnote">Im Text sucht Kvit erst ab drei Buchstaben.</p>{/if}
		</div>
	{:else if zuletzt.length}
		<section class="gruppe">
			<div class="kopfreihe"><h2 class="kopf">Zuletzt gesucht</h2><button type="button" onclick={() => (zuletzt = gesucht_vergessen())}>Leeren</button></div>
			<ul class="liste" style:--trenner-links="52px">
				{#each zuletzt as q (q)}
					<li><button type="button" class="zeile" onclick={() => nochmal(q)}><span class="geraet-symbol"><Symbol name="verlauf" groesse="1.2em" /></span><span class="inhalt"><span class="haupt">{q}</span></span></button></li>
				{/each}
			</ul>
		</section>
	{:else}
		<p class="fussnote">Ein Wortteil genügt: „versich“ findet auch die Haftpflichtversicherung. Mehrere Worte grenzen ein, auch ein Betrag oder ein Jahr: „becker 2024“.</p>
	{/if}
</Seite>

<style>
	.geraet-symbol {
		flex: none;
		display: grid;
		justify-items: center;
		width: 1.5em;
		color: var(--akzent);
	}
	button .geraet-symbol {
		color: var(--text-zweit);
	}
	.fussnote {
		padding: 0 var(--raum-4);
		font-size: var(--unterzeile);
		color: var(--text-zweit);
	}
	.kopfreihe {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
	}
	.kopfreihe button {
		padding: 0 var(--raum-4);
		border: 0;
		background: none;
		color: var(--akzent);
		font: inherit;
		font-size: var(--unterzeile);
		cursor: pointer;
	}
	.liste button.zeile {
		font: inherit;
		cursor: pointer;
	}
</style>
