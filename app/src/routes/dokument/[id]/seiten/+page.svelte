<script lang="ts">
	/** Das ganze Dokument, Seite für Seite. Ein Tipp vergrößert und verkleinert. */
	import Blattbild from '#lib/components/Blattbild.svelte';
	import Seite from '#lib/components/Seite.svelte';
	import { beleg_href } from '#lib/woher';

	let { data } = $props();
	let gross = $state(false);

	/** Auf die Stelle zoomen, auf die getippt wurde. */
	function umschalten(e: MouseEvent & { currentTarget: HTMLElement }) {
		const r = e.currentTarget.getBoundingClientRect();
		const [ax, ay] = [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
		const knopf = e.currentTarget;
		const kasten = knopf.parentElement!;
		gross = !gross;
		requestAnimationFrame(() => {
			const n = knopf.getBoundingClientRect();
			// Am Mac ist er schmaler als das Fenster.
			kasten.scrollLeft = ax * n.width - kasten.clientWidth / 2;
			window.scrollBy(0, n.top + ay * n.height - e.clientY);
		});
	}
</script>

<svelte:head><title>Dokument – Kvit</title></svelte:head>

<Seite titel="Dokument" zurueck={{ href: beleg_href(data.id, data.von), text: 'Beleg' }}>
	<div class="seiten" class:gross>
		{#each data.seiten as hochkant, i (i)}
			<button type="button" class="blatt" aria-label="Seite {i + 1} {gross ? 'verkleinern' : 'vergrößern'}" onclick={umschalten}>
				<Blattbild id={data.id} seite={i + 1} {hochkant} stellen={data.stellen} spaet={i > 1} />
			</button>
		{/each}
	</div>
</Seite>

<style>
	.seiten {
		display: grid;
		gap: var(--raum-4);
		margin: 0 calc(-1 * var(--seitenrand));
		padding: 1px var(--seitenrand) var(--raum-5);
		overflow-x: auto;
	}
	.blatt {
		position: relative;
		display: block;
		width: 100%;
		padding: 0;
		border: 0;
		background: none;
		cursor: zoom-in;
	}
	.gross .blatt {
		width: 220%;
		cursor: zoom-out;
	}
</style>
