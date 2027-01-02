<script lang="ts">
	/**
	 * Etwas in die Ablage geben: ein Papier fotografieren, Blatt für Blatt, oder
	 * PDFs und Fotos aussuchen. Am Mac geht auch Hineinziehen, egal wo in der App.
	 */
	import { onMount } from 'svelte';
	import { aktion } from '#lib/aktion';
	import { mit_dateien } from '#lib/fallen';
	import { hinweis_zeigen } from '#lib/hinweis.svelte';
	import { HOECHSTENS_BYTES, hinzufuegen as h } from '#lib/hinzufuegen.svelte';
	import { nachladen } from '#lib/nachladen';
	import Formblatt from './Formblatt.svelte';
	import Symbol from './Symbol.svelte';

	/** Zwanzig Fotos über Mobilfunk dauern. */
	const FRIST_MS = 180_000;
	let fehler = $state<string | null>(null);
	const fotos = $derived(h.blaetter.filter((b) => b.art === 'foto').length);
	const meldung = $derived(fehler ?? h.fehler ?? (h.bytes > HOECHSTENS_BYTES ? 'Das ist zu viel auf einmal. Bitte in zwei Schritten.' : null));

	function aus(e: Event & { currentTarget: HTMLInputElement }) {
		const l = [...(e.currentTarget.files ?? [])];
		// Damit sich dieselbe Datei gleich noch einmal auswählen lässt.
		e.currentTarget.value = '';
		fehler = null;
		void h.dazu(l);
	}
	/** Beim Zumachen ist weg, was noch dalag; das Blatt fragt vorher. Geht es gerade hinaus, darf man es zumachen, und es bleibt, bis es drüben ist. */
	function schliessen() {
		h.offen = false;
		fehler = null;
		if (!h.sendet) h.leeren();
	}
	async function ablegen(e: SubmitEvent) {
		e.preventDefault();
		if (h.sendet || h.laedt || !h.blaetter.length || h.bytes > HOECHSTENS_BYTES) return;
		h.sendet = true;
		fehler = h.fehler = null;
		const form = new FormData();
		const hinaus = h.blaetter;
		for (const b of hinaus) form.append('datei', b.daten, b.name);
		const n = h.dokumente;
		const r = await aktion<{ angenommen: number[]; fehler: string | null }>('/ablage?/hinzufuegen', form, FRIST_MS);
		h.sendet = false;
		// Was Paperless schon hat, kommt nicht noch einmal mit.
		if (r.ok && r.daten.fehler) for (const i of r.daten.angenommen) h.weg(hinaus[i].nr);
		if (!r.ok || r.daten.fehler) {
			// Die Seiten sind noch da, auch wenn das Blatt inzwischen zu ist: Noch einmal fotografieren soll sie niemand.
			h.offen = true;
			fehler = r.ok ? r.daten.fehler : r.fehler;
			return;
		}
		schliessen();
		hinweis_zeigen({ text: n === 1 ? 'Paperless liest es ein. Gleich steht es unter „Neu“.' : `Paperless liest ${n} Dokumente ein. Gleich stehen sie unter „Neu“.` }, 5000);
		await nachladen();
	}

	/* Vor dem Fenster dran (lib/fallen.ts): Was hier ankommt, öffnet der Browser nicht. */
	let schwebt = $state(false);
	onMount(() => {
		const darueber = (e: DragEvent) => {
			if (!mit_dateien(e)) return;
			e.preventDefault();
			e.dataTransfer!.dropEffect = 'copy';
			schwebt = true;
		};
		const weg = (e: DragEvent) => {
			// Von einem Element zum nächsten ist noch nicht hinaus.
			if (!e.relatedTarget) schwebt = false;
		};
		const fallen = (e: DragEvent) => {
			schwebt = false;
			if (!mit_dateien(e)) return;
			e.preventDefault();
			const l = [...(e.dataTransfer?.files ?? [])];
			if (h.offen) void h.dazu(l);
			// Liegt gerade ein anderes Blatt offen, gehört die Datei nicht hierher.
			else if (!document.querySelector('dialog[open]')) h.beginnen(l);
		};
		document.addEventListener('dragover', darueber);
		document.addEventListener('dragleave', weg);
		document.addEventListener('drop', fallen);
		return () => {
			document.removeEventListener('dragover', darueber);
			document.removeEventListener('dragleave', weg);
			document.removeEventListener('drop', fallen);
		};
	});
</script>

<Formblatt offen={h.offen} titel="Hinzufügen" klein ruht={!h.blaetter.length || h.laedt > 0} fragt={!h.sendet && (h.blaetter.length || h.laedt) ? 'immer' : false} verwerfen={h.blaetter.length > 1 ? `${h.blaetter.length} Seiten verwerfen` : 'Verwerfen'} onschliessen={schliessen}>
	{#snippet links(weg)}<button type="button" class="kopfknopf" onclick={weg}>{h.sendet ? 'Schließen' : 'Abbrechen'}</button>{/snippet}
	{#snippet rechts()}<button type="submit" form="hinzufuegen" class="kopfknopf fett" aria-disabled={h.sendet}>{h.sendet ? 'Einen Moment …' : 'Ablegen'}</button>{/snippet}

	<form id="hinzufuegen" onsubmit={ablegen} novalidate>
		{#if h.blaetter.length || h.laedt}
			<ul class="blaetter" aria-label="Ausgewählt">
				{#each h.blaetter as b, i (b.nr)}
					<li>
						{#if b.bild}<img src={b.bild} alt="Seite {i + 1}" />{:else}<span class="pdf"><Symbol name="blatt" groesse="30px" /><small>{b.name}</small></span>{/if}
						<button type="button" class="weg" aria-disabled={h.sendet} aria-label="{b.art === 'foto' ? `Seite ${i + 1}` : b.name} entfernen" onclick={() => h.weg(b.nr)}><Symbol name="kreuz" groesse="11px" /></button>
					</li>
				{/each}
				{#each { length: h.laedt } as _, i (i)}<li class="laedt" aria-hidden="true"></li>{/each}
			</ul>
		{/if}
		<div class="wege" class:ruht={h.sendet}>
			<label class="weg-knopf nur-finger"><Symbol name="kamera" gefuellt groesse="22px" /><span aria-hidden="true">{fotos ? 'Nächste Seite' : 'Fotografieren'}</span><input type="file" aria-label={fotos ? 'Nächste Seite fotografieren' : 'Fotografieren'} accept="image/*" capture="environment" disabled={h.sendet} onchange={aus} /></label>
			<label class="weg-knopf"><Symbol name="fotos" groesse="22px" /><span aria-hidden="true">{h.blaetter.length ? 'Weitere' : 'Auswählen'}</span><input type="file" aria-label={h.blaetter.length ? 'Weitere auswählen' : 'Fotos oder PDFs auswählen'} accept="image/*,application/pdf" multiple disabled={h.sendet} onchange={aus} /></label>
		</div>
		{#if meldung}
			<p class="blatt-fussnote blatt-fehler" role="alert">{meldung}</p>
		{:else}
			<p class="blatt-fussnote">{fotos > 1 ? `Die ${fotos} Fotos werden ein Dokument mit ${fotos} Seiten.` : 'Mehrere Fotos werden die Seiten eines Dokuments, jedes PDF ist eins für sich.'}<span class="nur-maus"> Dateien kannst du auch hierher ziehen.</span></p>
		{/if}
	</form>
</Formblatt>

{#if schwebt && !h.offen}
	<div class="fallen" aria-hidden="true"><p><Symbol name="ablage" gefuellt groesse="40px" />In die Ablage</p></div>
{/if}

<style>
	.wege {
		display: grid;
		grid-auto-flow: column;
		grid-auto-columns: minmax(0, 1fr);
		gap: 10px;
	}
	/* Nebeneinander bräche jedes Wort mittendrin. */
	@container style(--ab-ax1: 1px) {
		.wege {
			grid-auto-flow: row;
		}
	}
	.weg-knopf {
		position: relative;
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 8px;
		min-height: var(--zeile);
		padding: 0 var(--raum-3);
		border-radius: var(--radius-rund);
		background: var(--akzent-leise);
		color: var(--akzent);
		font-weight: 600;
		overflow: hidden;
		cursor: pointer;
		-webkit-tap-highlight-color: transparent;
	}
	.wege:not(.ruht) .weg-knopf:active {
		opacity: 0.6;
	}
	.ruht .weg-knopf {
		background: var(--ruhend);
		color: var(--text-zweit);
		cursor: default;
	}
	.weg-knopf:has(:focus-visible) {
		outline: 3px solid var(--akzent);
		outline-offset: 2px;
	}
	/* Über dem ganzen Knopf, damit VoiceOver ihn auch dort findet. */
	input {
		position: absolute;
		inset: 0;
		opacity: 0;
		cursor: pointer;
		font-size: 0;
	}
	.blaetter {
		display: flex;
		gap: 10px;
		margin: 0 calc(-1 * var(--seitenrand)) var(--raum-4);
		padding: 6px var(--seitenrand);
		overflow-x: auto;
		list-style: none;
		scrollbar-width: none;
	}
	li {
		position: relative;
		flex: none;
		width: 96px;
		height: 134px;
		border-radius: var(--radius-klein);
		background: #fff;
		box-shadow: 0 0 0 1px var(--linie);
	}
	li img {
		width: 100%;
		height: 100%;
		object-fit: cover;
		border-radius: inherit;
	}
	.pdf {
		display: grid;
		place-items: center;
		align-content: center;
		gap: 8px;
		height: 100%;
		padding: 0 8px;
		color: #4a42b0;
	}
	small {
		max-width: 100%;
		overflow: hidden;
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		font-size: 12px;
		line-height: 1.25;
		text-align: center;
		color: #48484a;
		overflow-wrap: anywhere;
	}
	.laedt {
		background: var(--ruhend);
	}
	.weg {
		position: absolute;
		top: -6px;
		right: -6px;
		display: grid;
		place-items: center;
		width: 24px;
		height: 24px;
		padding: 0;
		border: 0;
		border-radius: 50%;
		background: rgb(60 60 67);
		color: #fff;
		cursor: pointer;
	}
	.weg::after {
		content: '';
		position: absolute;
		inset: -10px;
	}
	@media (pointer: fine) {
		.nur-finger {
			display: none;
		}
	}
	@media not (pointer: fine) {
		.nur-maus {
			display: none;
		}
	}
	.fallen {
		position: fixed;
		inset: 0;
		z-index: 60;
		display: grid;
		place-items: center;
		background: color-mix(in srgb, var(--flaeche-tief) 70%, transparent);
		pointer-events: none;
	}
	.fallen p {
		display: grid;
		justify-items: center;
		gap: var(--raum-3);
		padding: var(--raum-6) var(--raum-7);
		border-radius: var(--radius-gross);
		background: var(--flaeche-hoch);
		box-shadow: var(--schatten-schwebend);
		font-weight: 600;
		color: var(--akzent);
	}
</style>
