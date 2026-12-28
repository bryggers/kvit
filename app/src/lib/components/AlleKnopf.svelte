<script lang="ts">
	/** „Alle“ neben „Fertig“: wählt alles aus, was gerade eingegrenzt ist, auch was noch nicht geladen ist. Ein zweiter Tipp nimmt es wieder weg. */
	import { adresse, type Filter } from '#lib/ablage';
	import { ansagen } from '#lib/ansage';
	import { auswahl, type Gewaehltes } from '#lib/auswahl.svelte';
	import { hinweis_zeigen } from '#lib/hinweis.svelte';

	let { filter, wer }: { filter: Filter; wer?: string } = $props();
	let laedt = false;

	async function alle() {
		if (laedt) return;
		laedt = true;
		const weg = adresse('/ablage/alle', filter, wer ? { wer } : {});
		const r = await fetch(weg).catch(() => null);
		const d = r?.ok ? ((await r.json().catch(() => null)) as { zahl: number; dokumente: Gewaehltes[] } | null) : null;
		// Wechselt die Liste noch, erst danach: Ausgewählt ist immer nur, was zu sehen ist.
		await auswahl.bereit();
		laedt = false;
		// Inzwischen beendet oder anders eingegrenzt.
		if (!auswahl.an || weg !== adresse('/ablage/alle', filter, wer ? { wer } : {})) return;
		if (!d) return hinweis_zeigen({ text: 'Das ging gerade nicht.' });
		if (d.zahl > d.dokumente.length) return hinweis_zeigen({ text: `Das sind ${d.zahl.toLocaleString('de-DE')}. Bitte erst eingrenzen, dann geht es mit „Alle“.` });
		auswahl.alle(d.dokumente);
		ansagen(auswahl.zahl ? `${auswahl.zahl} ausgewählt.` : 'Nichts ausgewählt.');
	}
</script>

<button type="button" onclick={() => void alle()}>Alle</button>

<style>
	button {
		min-height: var(--treffflaeche);
		margin: 0 calc(-1 * var(--raum-2));
		padding: 0 var(--raum-2);
		border: 0;
		background: none;
		color: var(--akzent);
		font: inherit;
		cursor: pointer;
		-webkit-tap-highlight-color: transparent;
	}
</style>
