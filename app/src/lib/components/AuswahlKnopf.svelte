<script lang="ts">
	/** „Auswählen“ und danach „Fertig“, oben in der Leiste. */
	import { auswahl } from '#lib/auswahl.svelte';

	let { da }: { /** Gibt es überhaupt etwas auszuwählen? */ da: boolean } = $props();
</script>

{#if da || auswahl.an}
	<button type="button" class:fertig={auswahl.an} onclick={() => (auswahl.an ? auswahl.beenden() : auswahl.beginnen())}>{auswahl.an ? 'Fertig' : 'Auswählen'}</button>
{/if}

<style>
	button {
		min-height: var(--treffflaeche);
		/* Der Text steht auf der Achse des Titels, der Finger hat trotzdem Platz daneben. */
		margin: 0 calc(-1 * var(--raum-2));
		padding: 0 var(--raum-2);
		border: 0;
		background: none;
		color: var(--akzent);
		font: inherit;
		cursor: pointer;
		-webkit-tap-highlight-color: transparent;
	}
	.fertig {
		font-weight: 600;
	}
</style>
