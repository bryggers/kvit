<script lang="ts">
	/**
	 * Verbindung mit Styr: Adresse und Schlüssel, und was mit Kassenbons von
	 * selbst geschieht. „Verbinden“ prüft beides und sichert erst, wenn Styr
	 * antwortet (server/styr.ts). Der gesicherte Schlüssel kommt nie zurück in
	 * den Browser.
	 *
	 * Die Namen der Menüs in der Anleitung sind wörtlich aus Styr übernommen.
	 */
	import { bonhinweis } from '#lib/klopfen';
	import { aktion } from '#lib/aktion';
	import { hinweis_zeigen } from '#lib/hinweis.svelte';
	import { nach_safari } from '#lib/nach_safari';
	import { adresse_glatt } from '#lib/styr';
	import { gelesen, nachfragen } from '#lib/tippen';
	import Formblatt from './Formblatt.svelte';
	import Schalter from './Schalter.svelte';

	type Stand = { url: string; fehler: string | null; selbst: boolean; liste: boolean };
	let { bonquelle, offen, vorschlag = '', styr, onschliessen, ongeaendert }: { bonquelle: string; offen: boolean; /** Unter dieser Adresse hat Styr geantwortet. */ vorschlag?: string; styr: Stand | null; onschliessen: () => void; ongeaendert: () => Promise<unknown> } = $props();

	let adresse = $state('');
	let schluessel = $state('');
	let fehler = $state<string | null>(null);
	let sendet = $state(false);
	let sicher = $state(false);

	/** Zählt mit jedem Öffnen: Wer abbricht, während Kvit noch prüft, und es neu aufmacht, soll nicht das neue Blatt verlieren. */
	let mal = 0;
	let war_offen = false;
	$effect.pre(() => {
		if (offen && !war_offen) {
			mal++;
			adresse = styr?.url ?? vorschlag;
			schluessel = '';
			fehler = null;
			sicher = false;
		}
		war_offen = offen;
	});

	/** Führt gleich auf die richtige Seite drüben, sobald die Adresse steht. */
	const ziel = $derived.by(() => {
		const a = adresse_glatt(adresse);
		return a && `${a}/einstellungen/kurzbefehle`;
	});

	/** Kvit fragt dort zweimal nach und wartet jedes Mal bis zu acht Sekunden. */
	const FRIST_MS = 30_000;
	async function senden(was: 'verbinden' | 'trennen', felder: Record<string, string>, danach: string) {
		if (sendet) return;
		sendet = true;
		fehler = null;
		const dieses = mal;
		const r = await aktion(`/einstellungen?/styr_${was}`, felder, FRIST_MS);
		if (r.ok) {
			await ongeaendert();
			if (dieses === mal) onschliessen();
			hinweis_zeigen({ text: danach });
		} else if (dieses === mal) fehler = r.fehler;
		sendet = false;
	}

	/** Schaltet sofort. Scheitert es, springt der Schalter zurück. */
	const schalten = (was: 'selbst' | 'liste') => async (an: boolean) => {
		const r = await aktion('/einstellungen?/styr_verhalten', { was, an: an ? 'an' : 'aus' });
		fehler = r.ok ? null : r.fehler;
		if (r.ok) await ongeaendert();
		return r.ok;
	};

	function trennen() {
		if (!sicher) sicher = nachfragen();
		else if (gelesen()) void senden('trennen', {}, 'Styr getrennt.');
	}
</script>

<Formblatt fragt {offen} ruht="unveraendert" titel="Styr" {onschliessen}>
	{#snippet links(weg)}<button type="button" class="kopfknopf" onclick={weg}>Abbrechen</button>{/snippet}
	{#snippet rechts()}<button type="submit" form="styr" class="kopfknopf fett" aria-disabled={sendet}>{sendet ? 'Prüft …' : 'Verbinden'}</button>{/snippet}

	<form
		id="styr"
		novalidate
		oninput={() => (fehler = null)}
		onsubmit={(e) => {
			e.preventDefault();
			void senden('verbinden', { url: adresse, schluessel }, 'Styr verbunden.');
		}}
	>
		{#if styr}
			<div class="blatt-karte" data-sofort>
				{#if bonquelle !== 'Aus'}<Schalter text="Bekanntes gleich einräumen" checked={styr.selbst} onchange={schalten('selbst')} />{/if}
				<Schalter text="Von der Einkaufsliste nehmen" checked={styr.liste} onchange={schalten('liste')} />
			</div>
			<p class="blatt-fussnote">
				{bonquelle === 'Aus' ? bonhinweis(bonquelle) : styr.selbst
					? 'Was du schon einmal eingeräumt hast, bucht Kvit gleich nach dem Lesen. Neues wartet auf dich.'
					: 'Kvit liest den Bon, eingeräumt wird erst, wenn du am Beleg tippst.'}
				{styr.liste ? 'Was auf dem Bon steht, verschwindet auch von der Einkaufsliste.' : 'Von der Einkaufsliste geht nur, was dort abgehakt ist.'}
			</p>
		{/if}

		<div class="blatt-karte">
			<label class="blatt-zeile">
				<span>Adresse</span>
				<input class="blatt-feld" type="url" inputmode="url" bind:value={adresse} placeholder="https://styr.example.org" autocapitalize="none" autocorrect="off" spellcheck="false" autocomplete="off" />
			</label>
			<label class="blatt-zeile">
				<span>Schlüssel</span>
				<input class="blatt-feld" type="password" bind:value={schluessel} placeholder={styr && adresse_glatt(adresse) === styr.url ? 'unverändert' : 'styr_…'} autocomplete="off" />
			</label>
		</div>
		{#if fehler}
			<p class="blatt-fussnote blatt-fehler" role="alert">{fehler}</p>
		{:else if styr?.fehler}
			<p class="blatt-fussnote blatt-fehler">{styr.fehler}</p>
		{:else if !styr}
			<p class="blatt-fussnote">Styr führt Einkaufsliste und Vorrat. {bonhinweis(bonquelle)} Styr bekommt keine Beträge und keine Dokumente.</p>
		{/if}

		{#if !styr}
			<h3 class="blatt-kopf">So geht’s</h3>
			<div class="blatt-karte">
				<ol class="anleitung">
					<li>Oben die Adresse eintragen, unter der du Styr öffnest.</li>
					<li>In Styr auf dein Profilbild tippen, dann auf <strong>Siri und Kurzbefehle</strong>.</li>
					<li><strong>Neuer Schlüssel …</strong>, als Name „Kvit“, als Bereich <strong>Haushalt (API v1)</strong>, dann <strong>Anlegen</strong>.</li>
					<li><strong>Schlüssel kopieren</strong> und oben einsetzen. Styr zeigt ihn nur dieses eine Mal.</li>
				</ol>
				{#if ziel}
					<a class="blatt-zeile" href={ziel} target="_blank" rel="noopener noreferrer external" onclick={nach_safari}><span>Seite „Kurzbefehle“</span><span class="auf">Öffnen</span></a>
				{/if}
			</div>
		{:else}
			<div class="blatt-karte">
				<button type="button" class="blatt-knopfzeile blatt-rot" aria-live="polite" aria-disabled={sendet} onclick={trennen}>
					{sicher ? 'Wirklich trennen?' : 'Verbindung trennen'}
				</button>
			</div>
		{/if}
	</form>
</Formblatt>

<style>
	.anleitung {
		margin: 0;
		padding: var(--raum-3) var(--raum-4) var(--raum-3) calc(var(--raum-4) + 1.4em);
		display: grid;
		gap: var(--raum-2);
	}
	.anleitung li::marker {
		color: var(--text-zweit);
		font-variant-numeric: tabular-nums;
	}
	a.blatt-zeile {
		color: var(--text);
		text-decoration: none;
	}
	.auf {
		flex: none;
		color: var(--akzent);
	}
</style>
