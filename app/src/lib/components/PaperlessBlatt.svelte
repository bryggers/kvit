<script lang="ts">
	/**
	 * Adresse und Token von Paperless ändern. „Verbinden“ prüft beides und
	 * sichert nur, wenn dort dieselben Dokumente liegen (server/einrichten.ts).
	 * Der gesicherte Token kommt nie zurück in den Browser.
	 *
	 * „Mein Profil“ und „API-Authentifizierungstoken“ heißen in der deutschen
	 * Oberfläche von Paperless-ngx 3.6 wörtlich so.
	 */
	import Formblatt from './Formblatt.svelte';
	import { aktion } from '#lib/aktion';
	import { hinweis_zeigen } from '#lib/hinweis.svelte';
	import { selbe_adresse } from '#lib/zugang';

	let {
		offen,
		zugang,
		onschliessen,
		ongeaendert
	}: { offen: boolean; zugang: { url: string; link: string | null }; onschliessen: () => void; ongeaendert: () => Promise<unknown> } = $props();

	let adresse = $state('');
	let token = $state('');
	let link = $state('');
	let fehler = $state<string | null>(null);
	let sendet = $state(false);

	/** Zählt mit jedem Öffnen: Wer abbricht, während Kvit noch prüft, und es neu aufmacht, soll nicht das neue Blatt verlieren. */
	let mal = 0;
	let war_offen = false;
	$effect.pre(() => {
		if (offen && !war_offen) {
			mal++;
			adresse = zugang.url;
			link = zugang.link ?? '';
			token = '';
			fehler = null;
		}
		war_offen = offen;
	});

	const ADRESSE = { class: 'blatt-feld', type: 'url', inputmode: 'url', autocapitalize: 'none', autocorrect: 'off', spellcheck: false, autocomplete: 'off' } as const;

	/** Den bisherigen Token bekommt nur die bisherige Adresse. */
	const token_bleibt = $derived(selbe_adresse(adresse, zugang.url));

	/** Paperless darf sich Zeit lassen, bis zu acht Sekunden je Anfrage. */
	const FRIST_MS = 60_000;

	async function verbinden(e: SubmitEvent) {
		e.preventDefault();
		if (sendet) return;
		sendet = true;
		fehler = null;
		const dieses = mal;
		const r = await aktion('/einstellungen?/paperless', { url: adresse, token, link }, FRIST_MS);
		if (r.ok) {
			await ongeaendert();
			if (dieses === mal) onschliessen();
			hinweis_zeigen({ text: 'Paperless verbunden.' });
		} else if (dieses === mal) fehler = r.fehler;
		sendet = false;
	}
</script>

<Formblatt fragt {offen} ruht="unveraendert" titel="Paperless" {onschliessen}>
	{#snippet links(weg)}
		<button type="button" class="kopfknopf" onclick={weg}>Abbrechen</button>
	{/snippet}
	{#snippet rechts()}
		<button type="submit" form="paperless" class="kopfknopf fett" aria-disabled={sendet}>{sendet ? 'Prüft …' : 'Verbinden'}</button>
	{/snippet}

	<form id="paperless" onsubmit={verbinden} oninput={() => (fehler = null)} novalidate>
		<div class="blatt-karte">
			<label class="blatt-zeile">
				<span>Adresse</span>
				<input {...ADRESSE} bind:value={adresse} placeholder="https://paperless.example.org" />
			</label>
			<label class="blatt-zeile">
				<span>Token</span>
				<input class="blatt-feld" type="password" bind:value={token} placeholder={token_bleibt ? 'unverändert' : 'neu eingeben'} autocomplete="off" />
			</label>
		</div>
		{#if fehler}
			<p class="blatt-fussnote blatt-fehler" role="alert">{fehler}</p>
		{:else}
			<p class="blatt-fussnote">„Verbinden“ prüft beides und sichert erst, wenn dort dieselben Dokumente liegen wie bisher.</p>
		{/if}

		<div class="blatt-karte">
			<label class="blatt-zeile">
				<span>Im Browser</span>
				<input {...ADRESSE} bind:value={link} placeholder="dieselbe Adresse" />
			</label>
		</div>
		<p class="blatt-fussnote">Nur nötig, wenn du Paperless im Browser unter einer anderen Adresse öffnest als Kvit.</p>

		<h3 class="blatt-kopf">Woher der Token kommt</h3>
		<div class="blatt-karte">
			<ol class="anleitung">
				<li>In Paperless als Superuser anmelden, am besten mit einem eigenen Konto „kvit“.</li>
				<li>Oben rechts auf den Namen tippen, dann auf <strong>Mein Profil</strong>.</li>
				<li>Das <strong>API-Authentifizierungstoken</strong> kopieren und oben einsetzen. Ist das Feld leer, erzeugt es der runde Pfeil daneben.</li>
			</ol>
		</div>
		<p class="blatt-fussnote">Nur ein Superuser sieht auch, was anderen gehört. Mit einem eigenen Konto steht in Paperless im Verlauf, was Kvit geändert hat.</p>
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
</style>
