<script lang="ts">
	/**
	 * Themen zuordnen, einem Dokument oder mehreren zugleich. In Paperless sind
	 * das Tags. Gehört nur ein Teil der Dokumente dazu, steht dort ein Strich, und
	 * so bleibt es auch, solange ihn niemand antippt.
	 */
	import type { Wahl } from '#lib/ablage';
	import { aktion } from '#lib/aktion';
	import { hinweis_zeigen } from '#lib/hinweis.svelte';
	import { nachladen } from '#lib/nachladen';
	import Formblatt from './Formblatt.svelte';
	import Symbol from './Symbol.svelte';

	let { offen, dokumente, onschliessen, ongesichert }: { offen: boolean; dokumente: { id: number }[]; onschliessen: () => void; ongesichert?: () => void } = $props();

	/** Jede Änderung ist in Paperless ein eigener Weg. */
	const FRIST_MS = 60_000;
	let themen = $state.raw<Wahl[] | null>(null);
	let zahl = $state(0);
	/** Was jemand umgestellt hat: dazu oder weg. */
	let gestellt = $state<Record<string, boolean>>({});
	let neu = $state('');
	let fehler = $state<string | null>(null);
	let sendet = $state(false);
	let mal = 0;

	$effect.pre(() => {
		if (!offen) return;
		mal++;
		[themen, gestellt, neu, fehler] = [null, {}, '', null];
		void holen(dokumente.map((d) => d.id).join(), mal);
	});
	async function holen(ids: string, dieses: number) {
		const r = await fetch(`/ablage/themen?ids=${ids}`).catch(() => null);
		const d = r?.ok ? ((await r.json().catch(() => null)) as { dokumente: number; themen: Wahl[] } | null) : null;
		if (dieses !== mal) return;
		if (d) [themen, zahl] = [d.themen, d.dokumente];
		else fehler = 'Die Themen ließen sich gerade nicht laden.';
	}

	type Stand = 'true' | 'false' | 'mixed';
	const stand = (t: Wahl): Stand => (gestellt[t.wert] !== undefined ? (String(gestellt[t.wert]) as Stand) : t.zahl === 0 ? 'false' : t.zahl === zahl ? 'true' : 'mixed');
	const umschalten = (t: Wahl) => (gestellt[t.wert] = stand(t) !== 'true');

	async function sichern(e: SubmitEvent) {
		e.preventDefault();
		if (sendet || !themen) return;
		const ids = dokumente.map((d) => d.id).join();
		const [dazu, weg] = [true, false].map((an) => themen!.filter((t) => gestellt[t.wert] === an && (an ? t.zahl < zahl : t.zahl > 0)).map((t) => t.wert).join());
		if (!dazu && !weg && !neu.trim()) return onschliessen();
		sendet = true;
		const dieses = mal;
		const r = await aktion<{ zahl: number }>('/ablage?/themen', { ids, dazu, weg, neu: neu.trim() }, FRIST_MS);
		sendet = false;
		await nachladen();
		if (r.ok) {
			if (offen && dieses === mal) onschliessen();
			ongesichert?.();
			if (r.daten.zahl < dokumente.length) hinweis_zeigen({ text: `Bei ${dokumente.length - r.daten.zahl} ging es nicht.` });
		} else if (offen && dieses === mal) fehler = r.fehler;
		else hinweis_zeigen({ text: r.fehler });
	}
</script>

<Formblatt {offen} titel="Themen" fragt ruht="unveraendert" {onschliessen}>
	{#snippet links(weg)}<button type="button" class="kopfknopf" onclick={weg}>Abbrechen</button>{/snippet}
	{#snippet rechts()}<button type="submit" form="themen" class="kopfknopf fett" aria-disabled={sendet}>Sichern</button>{/snippet}

	<form id="themen" onsubmit={sichern} novalidate>
		{#if themen?.length}
			<div class="blatt-karte">
				{#each themen as t (t.wert)}
					{@const s = stand(t)}
					<button type="button" class="blatt-knopfzeile blatt-zeile" role="checkbox" aria-checked={s} onclick={() => umschalten(t)}>
						<span class="name">{t.name}</span>
						<span class="punkt" class:an={s !== 'false'} aria-hidden="true">{#if s === 'true'}<Symbol name="haken" groesse="15px" />{:else if s === 'mixed'}<i></i>{/if}</span>
					</button>
				{/each}
			</div>
		{:else if themen}
			<p class="blatt-fussnote">Noch gibt es kein Thema. Das erste legst du hier an, etwa „Haus“ oder „Auto“.</p>
		{:else if !fehler}
			<p class="blatt-fussnote">Wird geladen …</p>
		{/if}
		<div class="blatt-karte neu">
			<label class="blatt-zeile"><span class="nur-vorlesen">Neues Thema</span><input class="blatt-feld links" type="text" bind:value={neu} placeholder="Neues Thema" autocomplete="off" maxlength="60" enterkeyhint="done" /></label>
		</div>
		{#if fehler}<p class="blatt-fussnote blatt-fehler" role="alert">{fehler}</p>{:else}<p class="blatt-fussnote">In Paperless heißen Themen Tags.</p>{/if}
	</form>
</Formblatt>

<style>
	.name {
		flex: 1;
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.punkt {
		flex: none;
		display: grid;
		place-items: center;
		width: 25px;
		height: 25px;
		box-sizing: border-box;
		border: 1.5px solid var(--text-dritt);
		border-radius: 50%;
		color: var(--text-auf-voll);
	}
	.punkt.an {
		border-color: var(--akzent-voll);
		background: var(--akzent-voll);
	}
	.punkt i {
		width: 11px;
		height: 2.5px;
		border-radius: 2px;
		background: currentColor;
	}
	.neu {
		margin-top: var(--raum-4);
	}
</style>
