<script lang="ts">
	/**
	 * Der GiroCode groß, immer dunkel auf weiß: Die Banking-App scannt ihn vom
	 * iPad oder Mac ab. Am iPhone selbst lässt sich das Bild an sie teilen.
	 */
	import { hinweis_zeigen } from '#lib/hinweis.svelte';
	import Formblatt from './Formblatt.svelte';
	import Symbol from './Symbol.svelte';

	let { offen = $bindable(false), code, name, betrag, dran }: { offen?: boolean; code: { n: number; pfad: string }; name: string; betrag: string; /** Wer ihn auch gerade offen hat. */ dran: string | null } = $props();
	const kasten = $derived(`-4 -4 ${code.n + 8} ${code.n + 8}`);
	const kann_teilen = typeof navigator !== 'undefined' && typeof navigator.canShare === 'function';

	async function bild_teilen() {
		const px = 12;
		const groesse = (code.n + 8) * px;
		const leinwand = document.createElement('canvas');
		leinwand.width = leinwand.height = groesse;
		const stift = leinwand.getContext('2d')!;
		stift.fillStyle = '#fff';
		stift.fillRect(0, 0, groesse, groesse);
		stift.setTransform(px, 0, 0, px, 4 * px, 4 * px);
		stift.fillStyle = '#000';
		stift.fill(new Path2D(code.pfad));
		const bild = await new Promise<Blob | null>((r) => leinwand.toBlob(r, 'image/png'));
		if (!bild) return;
		const datei = new File([bild], 'GiroCode.png', { type: 'image/png' });
		try {
			if (!navigator.canShare({ files: [datei] })) throw new Error();
			await navigator.share({ files: [datei] });
		} catch (f) {
			if ((f as Error).name !== 'AbortError') hinweis_zeigen({ text: 'Teilen ging nicht.' });
		}
	}
</script>

<Formblatt {offen} titel="GiroCode" klein onschliessen={() => (offen = false)}>
	{#snippet rechts()}<button type="button" class="kopfknopf fett" onclick={() => (offen = false)}>Fertig</button>{/snippet}
	{#if dran}<p class="band warnung"><Symbol name="person" gefuellt groesse="1.3em" /><span>{dran} ist auch gerade dran.</span></p>{/if}
	<div class="karte">
		<svg viewBox={kasten} shape-rendering="crispEdges" role="img" aria-label="GiroCode für {name}, {betrag}"><rect x="-4" y="-4" width={code.n + 8} height={code.n + 8} fill="#fff" /><path d={code.pfad} fill="#000" /></svg>
		<p class="was">{name}: {betrag}</p>
		<p>Mit der Banking-App scannen, dann ist alles ausgefüllt.</p>
	</div>
	{#if kann_teilen}
		<button type="button" class="ton" onclick={() => void bild_teilen()}>Bild an die Banking-App teilen</button>
	{/if}
</Formblatt>

<style>
	.karte {
		display: grid;
		justify-items: center;
		padding: var(--raum-4);
		border-radius: var(--radius);
		background: var(--flaeche);
		text-align: center;
	}
	svg {
		width: min(100%, 260px);
		/* Konzentrisch zur Karte. Um den Code bleibt genug Weiß, dass nichts davon fehlt. */
		border-radius: calc(var(--radius) - var(--raum-4));
	}
	/* „Farben umkehren“ gälte sonst auch ihm, und hell auf dunkel liest ihn nicht jede Banking-App. Bei Fotos macht Safari das von selbst. */
	@media (inverted-colors) {
		svg {
			filter: invert(1);
		}
	}
	.karte p {
		margin: var(--raum-1) 0 0;
		font-size: var(--unterzeile);
		color: var(--text-zweit);
	}
	.karte .was {
		margin-top: var(--raum-3);
		font-size: 1em;
		font-weight: 600;
		color: var(--text);
	}
	.ton {
		width: 100%;
		margin-top: var(--raum-3);
	}
</style>
