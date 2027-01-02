<script lang="ts">
	/**
	 * Ein Dokument in einer Liste: das Blatt in klein, Absender und Betrag,
	 * darunter worum es geht und was damit ist. Farbe nur, wenn etwas zu tun
	 * ist. Mit `onhaken` steht rechts ein Kreis zum Abhaken wie in
	 * „Erinnerungen“, sonst der Winkel.
	 *
	 * Ist es gerade unterwegs zum Server (`stand`), wird die Zeile blass und im
	 * Kreis steht der Haken mit einem Ring, der sich dreht, wenn es dauert, auch
	 * solange unklar ist, ob es ankam. Voll ist der Kreis erst, wenn der Server
	 * zugestimmt hat.
	 *
	 * Vorgelesen sagt der Kreis, was ein Tipp tut, und danach, wie weit es ist.
	 * „Überwiesen“ allein klänge, als wäre es das schon. `aria-busy` heißt: Die
	 * Zeile geht gleich, so lange wartet die Ansage dazu (lib/ansage.ts).
	 *
	 * Mit `onwahl` wird ausgewählt statt geöffnet: Der Kreis steht dann links,
	 * und die ganze Zeile schaltet ihn. `stelle` zeigt, wo das Gesuchte steht.
	 */
	import { aufgesetzt } from '#lib/abhaken';
	import type { Auftragsstand } from '#lib/auftrag';
	import type { Zeile } from '#lib/dokument';
	import { spuerbar } from '#lib/haptik';
	import type { Fundstelle } from '#lib/server/suche';
	import { vorladen } from '#lib/vorladen';
	import { beleg_href } from '#lib/woher';
	import Symbol from './Symbol.svelte';

	let {
		z,
		von,
		haken = '',
		onhaken,
		stand,
		gewaehlt = false,
		onwahl,
		stelle = null
	}: { z: Zeile; von: string; haken?: string; onhaken?: () => unknown; stand?: Auftragsstand; gewaehlt?: boolean; onwahl?: () => void; stelle?: Fundstelle | null } = $props();

	const STAND: Record<Auftragsstand, string> = { unterwegs: 'Wird abgehakt', unklar: 'Unklar, ob abgehakt', bestaetigt: 'Abgehakt', weg: 'Abgehakt' };
	const kreis = $derived(stand ? STAND[stand] : `Als ${haken.toLowerCase()} abhaken`);
</script>

{#snippet inhalt()}
	<img class="mini papier" src="/dokument/{z.id}/mini" alt="" width="36" height="50" loading="lazy" decoding="async" />
	<span class="worte">
		<span class="reihe">
			<span class="name">{z.name}</span>{#if z.betrag}<span class="fest">{z.betrag}</span>{/if}
		</span>
		<span class="reihe unter">
			<span class="name">{z.unter}</span>{#if z.marke}<span class="fest {z.marke.ton}">{z.marke.text}</span>{/if}
		</span>
		<!-- Bricht die Zeile zwischen zwei Funden um, verlöre Safari für die Stimme das Leerzeichen dort. Sie bekommt den Text deshalb am Stück. -->
		{#if stelle}<span class="stelle" aria-hidden="true">{#each stelle as s, i (i)}{#if s.fett}<b>{s.text}</b>{:else}{s.text}{/if}{/each}</span><span class="nur-vorlesen">{stelle.map((s) => s.text).join('')}</span>{/if}
	</span>
{/snippet}

<div class="zeile dok" class:gewaehlt class:laeuft={stand} aria-busy={stand && stand !== 'unklar' ? 'true' : undefined}>
	{#if onwahl}
		<button type="button" class="wohin kern waehlt" role="checkbox" aria-checked={gewaehlt} use:spuerbar onclick={onwahl}>
			<span class="punkt" class:gehakt={gewaehlt} aria-hidden="true">{#if gewaehlt}<Symbol name="haken" groesse="1em" />{/if}</span>
			{@render inhalt()}
		</button>
	{:else}
		<a class="wohin kern" use:vorladen href={beleg_href(z.id, von)} aria-current={gewaehlt ? 'page' : undefined}>
			{@render inhalt()}
			{#if !onhaken}<span class="winkel"><Symbol name="winkel-rechts" groesse="0.9em" /></span>{/if}
		</a>
	{/if}
	{#if onhaken}
		<button type="button" class="kreis" use:spuerbar class:gehakt={stand} class:unterwegs={stand === 'unterwegs' || stand === 'unklar'} aria-label="{kreis}: {z.name}{z.betrag ? `, ${z.betrag}` : ''}" onpointerdown={aufgesetzt} onclick={() => onhaken()}>
			<span aria-hidden="true">{#if stand}<Symbol name="haken" groesse="1em" />{/if}</span>
		</button>
	{/if}
</div>

<style>
	.dok {
		padding: 0;
		gap: 0;
		min-height: 66px;
	}
	/* In der ersten und letzten Zeile säße das Bild sonst zu nah an der runden Ecke der Karte. */
	:global(.liste > li:first-child) .dok {
		padding-top: 4px;
	}
	:global(.liste > li:last-child) .dok {
		padding-bottom: 4px;
	}
	.gewaehlt {
		background: var(--akzent-leise);
	}
	.wohin {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 8px 8px 8px var(--raum-4);
		color: inherit;
		text-decoration: none;
	}
	.mini {
		flex: none;
		object-fit: cover;
		object-position: top;
		background: #fff;
		box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.14);
	}
	.worte {
		flex: 1;
		min-width: 0;
	}
	.reihe {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 10px;
		line-height: 1.3;
	}
	.name {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	/* Der Absender steht ganz da, auch wenn er zwei Zeilen braucht: An ihm erkennt man den Beleg. Der Betrag bleibt rechts, wo man ihn sucht. */
	.reihe:not(.unter) > .name {
		overflow: visible;
		overflow-wrap: anywhere;
		white-space: normal;
		-webkit-hyphens: auto;
		hyphens: auto;
		/* Passt ein Wort ganz in die nächste Zeile, bleibt es ganz: „Tierversicherung / Weser“, nicht „We-ser“. */
		-webkit-hyphenate-limit-before: 4;
		-webkit-hyphenate-limit-after: 5;
		hyphenate-limit-chars: 12 4 5;
		text-wrap-style: pretty;
	}
	.fest {
		flex: none;
		font-variant-numeric: tabular-nums;
	}
	/* Über Standardgröße bricht der Name um, statt gekürzt zu werden (typography.md: „Keep text truncation to a minimum as font size increases“). */
	@container style(--ab-xl: 1px) {
		.reihe {
			flex-wrap: wrap;
			row-gap: 0;
		}
		.reihe > .name {
			flex-basis: min-content;
			white-space: normal;
			overflow-wrap: break-word;
		}
		.fest {
			margin-left: auto;
		}
	}
	/* Ab „AX1“ stehen Betrag und Frist immer darunter, auf der Achse des Namens. */
	@container style(--ab-ax1: 1px) {
		.reihe > .name {
			flex-basis: 100%;
		}
		.fest {
			margin-left: 0;
		}
	}
	/* Ab „AX3“ steht am iPhone das Vorschaubild darüber, wie die Zeichen der anderen Zeilen (app.css). */
	@container style(--ab-ax3: 1px) {
		@media (max-width: 767px) {
			.wohin {
				display: grid;
				grid-template-columns: minmax(0, 1fr) auto;
				gap: var(--raum-1) var(--raum-2);
			}
			.mini {
				grid-column: 1 / -1;
			}
		}
	}
	.unter {
		font-size: var(--unterzeile);
		line-height: 1.4;
		color: var(--text-zweit);
	}
	.or {
		color: var(--schwere-warnung);
		font-weight: 600;
	}
	.rot {
		color: var(--schwere-kritisch);
		font-weight: 600;
	}
	/* Ein Stück Text um den Fund, höchstens zwei Zeilen. Fett und nicht gelb: Den Marker gibt es nur auf dem Papier. */
	.stelle {
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		overflow: hidden;
		margin-top: 2px;
		font-size: var(--fussnote);
		line-height: 1.35;
		color: var(--text-zweit);
		overflow-wrap: anywhere;
	}
	.stelle b {
		font-weight: 600;
		color: var(--text);
	}
	.waehlt {
		border: 0;
		background: none;
		font: inherit;
		text-align: left;
		cursor: pointer;
		padding-right: var(--raum-4);
	}
	.kreis {
		align-self: stretch;
		flex: none;
		display: grid;
		place-items: center;
		width: 46px;
		margin-left: -4px;
		padding: 0;
		border: 0;
		background: none;
		cursor: pointer;
		-webkit-tap-highlight-color: transparent;
	}
	.punkt {
		flex: none;
	}
	.punkt,
	.kreis span {
		display: grid;
		place-items: center;
		width: 25px;
		height: 25px;
		box-sizing: border-box;
		border: 1.5px solid var(--text-dritt);
		border-radius: 50%;
		color: var(--text-auf-voll);
		font-size: 15px;
		transition:
			background-color 0.15s ease,
			border-color 0.15s ease,
			color 0.15s ease,
			transform 0.15s ease;
	}
	.kreis:active span {
		transform: scale(0.88);
	}
	.punkt.gehakt,
	.kreis.gehakt span {
		border-color: var(--akzent-voll);
		background: var(--akzent-voll);
	}

	/* Unterwegs: blass, bis der Server zugestimmt hat. */
	.wohin {
		transition: opacity 0.15s ease;
	}
	.laeuft .wohin {
		opacity: 0.5;
	}
	.kreis.unterwegs span {
		position: relative;
		background: none;
		color: var(--akzent);
	}
	/* Dauert es, wird aus dem Ring ein Bogen, der sich dreht. */
	.kreis.unterwegs span::after {
		content: '';
		position: absolute;
		inset: -1.5px;
		border: 1.5px solid var(--akzent-voll);
		border-radius: 50%;
	}
	@media (prefers-reduced-motion: no-preference) {
		.kreis.unterwegs span {
			animation: ring-weicht 0.2s 0.3s ease both;
		}
		.kreis.unterwegs span::after {
			border-right-color: transparent;
			animation: drehen 0.8s 0.3s linear infinite;
		}
	}
	@keyframes ring-weicht {
		to {
			border-color: color-mix(in srgb, var(--akzent-voll) 25%, transparent);
		}
	}
	@keyframes drehen {
		to {
			transform: rotate(1turn);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.kreis span,
		.wohin {
			transition: none;
		}
	}
</style>
