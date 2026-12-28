<script lang="ts">
	/**
	 * Beträge je Monat oder Jahr als Säulen, alle in einer Farbe. Ein Tipp wählt
	 * eine aus, dann treten die anderen zurück, und ihr Betrag steht darüber. Ist
	 * keine gewählt, trägt ihn die höchste: Eine Zahl an jeder läse niemand.
	 *
	 * Tippen lässt sich die ganze Spalte, nicht nur die Säule: Die vom Februar ist
	 * vielleicht drei Punkte hoch. Vorgelesen nennt jede Monat, Betrag und Zahl.
	 */
	import type { Saeule } from '#lib/ablage';
	import { geld, geld_rund } from '#lib/dokument';
	import { spuerbar } from '#lib/haptik';

	let { saeulen, waehrung = 'EUR', gewaehlt = null, onwahl, name }: { saeulen: Saeule[]; waehrung?: string; gewaehlt?: string | null; onwahl: (wert: string) => void; name: string } = $props();

	/** Ein runder Wert über der höchsten, damit die Linien glatte Zahlen tragen. */
	function rund(x: number): number {
		const zehner = 10 ** Math.floor(Math.log10(Math.max(1, x)));
		// Auch die Hälfte soll glatt sein, dort liegt die zweite Linie.
		return [1, 1.2, 1.6, 2, 3, 4, 5, 6, 8, 10].map((f) => f * zehner).find((g) => g >= x) ?? x;
	}
	const hoechste = $derived(Math.max(0, ...saeulen.map((s) => s.betrag)));
	const oben = $derived(rund(hoechste));
	const nennt = $derived(gewaehlt && saeulen.some((s) => s.wert === gewaehlt) ? gewaehlt : saeulen.find((s) => s.betrag === hoechste)?.wert);
	const papiere = (n: number) => (n === 0 ? 'nichts' : n === 1 ? 'ein Beleg' : `${n} Belege`);
</script>

<div class="diagramm" role="group" aria-label={name}>
	<div class="linien" aria-hidden="true">
		{#each [oben, oben / 2] as wert (wert)}<span style:bottom="{(wert / oben) * 100}%"><i>{geld_rund(wert, waehrung)}</i></span>{/each}
	</div>
	<div class="spalten" class:eine={gewaehlt !== null} class:viele={saeulen.length > 9}>
		{#each saeulen as s, i (s.wert)}
			<button type="button" use:spuerbar aria-pressed={s.wert === gewaehlt} aria-label="{s.name}: {s.zahl ? `${geld(s.betrag, waehrung)}, ` : ''}{papiere(s.zahl)}" title="{s.name}: {geld(s.betrag, waehrung)}" onclick={() => onwahl(s.wert)}>
				<span class="feld">
					<span class="saeule" class:leer={s.betrag === 0} style:height="{(s.betrag / oben) * 100}%">
						{#if s.wert === nennt && s.betrag > 0}<b class:links={i < saeulen.length * 0.15} class:rechts={i >= saeulen.length * 0.85}>{geld_rund(s.betrag, waehrung)}</b>{/if}
					</span>
				</span>
				<!-- Fehlt der Platz für drei Buchstaben, bleibt der erste (unten). Vorgelesen wird ohnehin der ganze Name. -->
				<span class="kurz">{s.kurz[0]}<i class:rest={saeulen.length > 9 && s.wert.length === 7}>{s.kurz.slice(1)}</i></span>
			</button>
		{/each}
	</div>
</div>

<style>
	.diagramm {
		--hoch: 128px;
		/* Wächst mit, aber nur so weit, wie zwölf Buchstaben nebeneinander passen. */
		--klein: min(var(--bildunterschrift), 19px);
		--wert: min(var(--fussnote), 24px);
		--oben: calc(var(--wert) + 8px);
		container-type: inline-size;
		position: relative;
		padding-top: var(--oben);
	}
	.linien {
		position: absolute;
		inset: var(--oben) 0 auto;
		height: var(--hoch);
		pointer-events: none;
	}
	.linien span {
		position: absolute;
		left: 0;
		right: 0;
		border-top: 0.5px solid var(--linie);
	}
	.linien i {
		position: absolute;
		right: 0;
		bottom: 1px;
		font-style: normal;
		font-size: var(--klein);
		line-height: 1.2;
		color: var(--text-zweit);
		font-variant-numeric: tabular-nums;
	}
	.spalten {
		position: relative;
		display: flex;
		/* Rechts stehen die Zahlen der Linien. */
		margin-right: calc(4 * var(--klein) + 2px);
	}
	button {
		position: relative;
		flex: 1 1 0;
		min-width: 0;
		padding: 0;
		border: 0;
		background: none;
		color: var(--text-zweit);
		cursor: pointer;
		-webkit-tap-highlight-color: transparent;
	}
	.feld {
		display: flex;
		align-items: flex-end;
		justify-content: center;
		height: var(--hoch);
		border-bottom: 1px solid var(--linie-stark);
	}
	.saeule {
		position: relative;
		width: min(22px, 62%);
		min-height: 2px;
		border-radius: 4px 4px 0 0;
		background: var(--diagramm);
		transition: opacity 0.18s ease;
	}
	.saeule.leer {
		min-height: 0;
	}
	.eine button:not([aria-pressed='true']) .saeule {
		opacity: 0.32;
	}
	@media (prefers-contrast: more) {
		.eine button:not([aria-pressed='true']) .saeule {
			opacity: 0.6;
		}
	}
	button[aria-pressed='true'] .kurz {
		color: var(--text);
		font-weight: 600;
	}
	b {
		position: absolute;
		left: 50%;
		bottom: calc(100% + 2px);
		transform: translateX(-50%);
		/* Liegt sie auf einer Linie, bleibt sie trotzdem lesbar. */
		padding: 1px 3px;
		background: var(--flaeche);
		font-size: var(--wert);
		font-weight: 600;
		line-height: 1.2;
		color: var(--text);
		white-space: nowrap;
	}
	/* Am Rand bleibt sie über der Karte. */
	b.links {
		left: 0;
		transform: none;
	}
	b.rechts {
		left: auto;
		right: 0;
		transform: none;
	}
	.kurz {
		display: block;
		padding-top: 5px;
		font-size: min(var(--fussnote), 19px);
		line-height: 1.3;
		font-variant-numeric: tabular-nums;
	}
	.kurz i {
		font-style: normal;
	}
	/* Zwölf Monate am iPhone: Drei Buchstaben passen gerade so. */
	.viele .kurz {
		font-size: var(--klein);
		letter-spacing: -0.01em;
	}
	/* Am kleinen iPhone oder in größerer Schrift nicht mehr. */
	@container (max-width: 18.8rem) {
		.kurz .rest {
			display: none;
		}
	}
	/* Dann gehört die ganze Breite den Säulen. Die Zahlen der Linien stehen auch in der Summe darüber. */
	@container style(--ab-ax1: 1px) {
		.linien i {
			display: none;
		}
		.spalten {
			margin-right: 0;
		}
	}
	@media (min-width: 768px) {
		.diagramm {
			--hoch: 168px;
		}
	}
	@media (hover: hover) and (pointer: fine) {
		button:hover .saeule {
			opacity: 0.75;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.saeule {
			transition: none;
		}
	}
</style>
