<script lang="ts">
	/**
	 * Ein Ausschnitt der Seite mit dem Betrag, gelb markiert, was Kvit
	 * gelesen hat. So fällt ein Lesefehler sofort auf. Ein Tipp öffnet das
	 * ganze Dokument.
	 */
	import { A4, ausschnitt } from '#lib/ausschnitt';
	import { nachholen } from '#lib/bild';
	import type { Stelle } from '#lib/dokument';

	let { id, stellen, seiten, href }: { id: number; stellen: Stelle[]; seiten: number[]; href: string } = $props();
	/** Höhe durch Breite der Seite; ohne Angabe A4. */
	const hochkant = $derived(seiten[ausschnitt(stellen).seite - 1] ?? A4);
	const a = $derived(ausschnitt(stellen, hochkant));
	const prozent = (x: number) => `${x * 100}%`;
</script>

<a class="ausschnitt papier" data-bild="beleg:{id}:{a.seite}" data-sicht="{a.x} {a.y * hochkant} {a.b} {a.h * hochkant}" {href} aria-label="Dokument ansehen" style:aspect-ratio={a.b / (a.h * hochkant)}>
	<img
		src="/dokument/{id}/bild/{a.seite}"
		alt=""
		decoding="async"
		use:nachholen
		style:width={prozent(1 / a.b)}
		style:left={prozent(-a.x / a.b)}
		style:top={prozent(-a.y / a.h)}
	/>
	{#each stellen.filter((s) => s.seite === a.seite) as s, i (i)}
		<span
			class="marke"
			style:left={prozent((s.x - a.x) / a.b)}
			style:top={prozent((s.y - a.y) / a.h)}
			style:width={prozent(s.b / a.b)}
			style:height={prozent(s.h / a.h)}
		></span>
	{/each}
</a>

<style>
	.ausschnitt {
		position: relative;
		display: block;
		overflow: hidden;
		border-radius: var(--radius);
		background: #fff;
		box-shadow: 0 0 0 1px var(--linie);
	}
	.ausschnitt:active {
		opacity: 0.85;
	}
	img {
		position: absolute;
		height: auto;
		max-width: none;
	}
	.marke {
		position: absolute;
		box-sizing: content-box;
		margin: -2px -3px;
		padding: 2px 3px;
		border-radius: 2px;
		background: var(--marker);
		mix-blend-mode: multiply;
	}
</style>
