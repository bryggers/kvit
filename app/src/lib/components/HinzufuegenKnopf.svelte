<script lang="ts">
	/** Das Plus oben rechts: etwas in die Ablage geben. */
	import { hinzufuegen } from '#lib/hinzufuegen.svelte';
	import Symbol from './Symbol.svelte';
</script>

<button type="button" aria-label="Hinzufügen" title="Hinzufügen" onclick={() => hinzufuegen.beginnen()}><span><Symbol name="dazu" groesse="20px" /></span></button>

<style>
	button {
		display: grid;
		place-items: center;
		width: var(--treffflaeche);
		height: var(--treffflaeche);
		padding: 0;
		border: 0;
		background: none;
		color: var(--akzent);
		cursor: pointer;
		-webkit-tap-highlight-color: transparent;
	}
	/* So groß wie das Profilbild daneben. */
	span {
		display: grid;
		place-items: center;
		width: 32px;
		height: 32px;
		border-radius: 50%;
		background: var(--akzent-leise);
	}
</style>
