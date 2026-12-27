<script lang="ts">
	/** Eine ganze Seite mit den gelben Markierungen. */
	import { nachholen } from '#lib/bild';
	import type { Stelle } from '#lib/dokument';

	let { id, seite, hochkant, stellen, spaet = false }: { id: number; seite: number; hochkant: number; stellen: Stelle[]; spaet?: boolean } = $props();
	const prozent = (x: number) => `${x * 100}%`;

	/** Ein Foto statt eines PDFs hat seine eigenen Maße, und die kennt erst das Bild selbst. Ins A4-Blatt gezwängt, wäre es nicht zu lesen. */
	let eigen = $state<number | null>(null);
	function messen(bild: HTMLImageElement) {
		// Kommt es erst an, wenn man schon weitergegangen ist, gibt es das Blatt nicht mehr.
		if (!bild.isConnected) return;
		const h = bild.naturalHeight / bild.naturalWidth;
		eigen = h > 0 && Math.abs(h / hochkant - 1) > 0.02 ? h : null;
	}
</script>

<span class="blatt papier" data-bild="beleg:{id}:{seite}" data-sicht="0 0 1 {eigen ?? hochkant}" style:aspect-ratio={1 / (eigen ?? hochkant)}>
	<img src="/dokument/{id}/bild/{seite}" alt="Seite {seite}" loading={spaet ? 'lazy' : undefined} decoding="async" use:nachholen onload={(e) => messen(e.currentTarget as HTMLImageElement)} />
	{#each stellen.filter((s) => s.seite === seite) as s, i (i)}
		<span class="marke" style:left={prozent(s.x)} style:top={prozent(s.y)} style:width={prozent(s.b)} style:height={prozent(s.h)}></span>
	{/each}
</span>

<style>
	.blatt {
		position: relative;
		display: block;
		background: #fff;
		box-shadow: 0 0 0 1px var(--linie);
	}
	img {
		display: block;
		width: 100%;
		height: 100%;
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
