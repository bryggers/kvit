<script lang="ts">
	/**
	 * Die Reihe zum Eingrenzen: Absender, Art, Jahr, Thema. Ein Tipp öffnet die
	 * Auswahl, was gewählt ist, steht ausgefüllt da und trägt ein Kreuz zum
	 * Wegnehmen. Gewähltes rückt nach vorn: Ein langer Name schöbe sonst die
	 * übrigen aus dem Bild, und niemand sähe, was gerade gilt.
	 */
	import { MERKMALE, type Auswahl, type Merkmal } from '#lib/ablage';
	import type { Eingrenzen } from '#lib/eingrenzen.svelte';
	import { spuerbar } from '#lib/haptik';
	import Symbol from './Symbol.svelte';
	import WahlBlatt from './WahlBlatt.svelte';

	let { grenzen, auswahl, ohne = [], ongewaehlt }: { grenzen: Eingrenzen; auswahl: Auswahl; /** Was hier feststeht, etwa der Absender auf seiner Seite. */ ohne?: Merkmal[]; /** Die Liste dazu ist da. */ ongewaehlt?: () => void } = $props();

	const NAME: Record<Merkmal, string> = { absender: 'Absender', art: 'Art', zeit: 'Jahr', thema: 'Thema' };
	let offen = $state<Merkmal | null>(null);
	const filter = $derived(grenzen.filter);
	const onwahl = (m: Merkmal, w: Parameters<Eingrenzen['waehlen']>[1]) => void grenzen.waehlen(m, w).then((ja) => ja && ongewaehlt?.());
	const da = $derived(MERKMALE.filter((m) => !ohne.includes(m) && (filter[m] !== null || auswahl[m].length > 0)));
	const reihe = $derived([...da.filter((m) => filter[m] !== null), ...da.filter((m) => filter[m] === null)]);
</script>

<div class="merkmale" role="group" aria-label="Eingrenzen">
	{#each reihe as m (m)}
		{#if filter[m] !== null}
			<span class="chip an">
				<button type="button" class="wahl" aria-label="{NAME[m]}: {grenzen.gewaehlt[m]}. Ändern" onclick={() => (offen = m)}>{grenzen.gewaehlt[m]}</button>
				<button type="button" class="weg" use:spuerbar aria-label="{NAME[m]} nicht mehr eingrenzen" onclick={() => onwahl(m, null)}><Symbol name="kreuz" groesse="0.72em" /></button>
			</span>
		{:else}
			<button type="button" class="chip" aria-haspopup="dialog" onclick={() => (offen = m)}>{NAME[m]}<Symbol name="winkel-unten" groesse="0.7em" /></button>
		{/if}
	{/each}
</div>

<WahlBlatt merkmal={offen} liste={offen ? auswahl[offen] : []} wert={offen && filter[offen] !== null ? String(filter[offen]) : null} onwahl={(m, w) => ((offen = null), onwahl(m, w))} onschliessen={() => (offen = null)} />

<style>
	/* Die Reihe rollt seitlich und klemmt deshalb auch oben und unten: Der Platz für die Treffflächen muss in ihr liegen, der Abstand nach außen wird um dasselbe Maß kleiner. */
	.merkmale {
		display: flex;
		flex: none;
		gap: var(--raum-2);
		margin: -6px calc(-1 * var(--seitenrand)) calc(var(--raum-4) - 6px);
		padding: 6px var(--seitenrand);
		overflow-x: auto;
		scrollbar-width: none;
	}
	.merkmale::-webkit-scrollbar {
		display: none;
	}
	.chip {
		position: relative;
		flex: none;
		display: inline-flex;
		align-items: center;
		gap: 5px;
		min-height: 34px;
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
	.chip > :global(svg) {
		color: var(--text-zweit);
	}
	.an {
		gap: 0;
		padding: 0;
		background: var(--akzent-voll);
		color: var(--text-auf-voll);
		font-weight: 600;
	}
	.an button {
		position: relative;
		align-self: stretch;
		border: 0;
		background: none;
		color: inherit;
		font: inherit;
		cursor: pointer;
	}
	.wahl {
		max-width: min(56vw, 20em);
		padding: 0 0 0 var(--raum-3);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.weg {
		display: grid;
		place-items: center;
		width: 34px;
		padding: 0 2px 0 0;
	}
	/* Trefffläche 44 pt, auch wenn die Kapsel kleiner aussieht. */
	.chip:not(.an)::after,
	.an button::after {
		content: '';
		position: absolute;
		inset: -5px 0;
	}
	.wahl::after {
		overflow: visible;
	}
</style>
