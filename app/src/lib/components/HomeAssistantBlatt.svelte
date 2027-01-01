<script lang="ts">
	import { aktion } from '#lib/aktion';
	import type { EinstellungenDaten } from '#lib/einstellungen';
	import { gelesen, nachfragen } from '#lib/tippen';
	import Formblatt from './Formblatt.svelte';
	import Schalter from './Schalter.svelte';

	let { offen, freigabe, onschliessen, ongeaendert }: {
		offen: boolean;
		freigabe: EinstellungenDaten['homeassistant'];
		onschliessen: () => void;
		ongeaendert: () => Promise<unknown>;
	} = $props();

	let betraege = $state(false);
	let schluessel = $state('');
	let sendet = $state(false);
	let fehler = $state('');
	let kopiert = $state(false);
	let sicher = $state(false);
	let mal = 0;
	$effect.pre(() => {
		if (!offen) {
			mal++;
			schluessel = fehler = '';
			kopiert = sicher = betraege = false;
		} else betraege = freigabe?.betraege ?? false;
	});

	async function senden(was: 'anlegen' | 'betraege' | 'trennen', an: boolean) {
		if (sendet) return false;
		sendet = true;
		fehler = '';
		const dieses = mal;
		try {
			const r = await aktion<{ schluessel?: string }>('/einstellungen?/homeassistant', { was, id: freigabe?.id ?? '', betraege: an ? 'an' : 'aus' }, 30_000);
			if (dieses === mal) {
				if (!r.ok) fehler = r.fehler;
				else if (was === 'anlegen') schluessel = r.daten.schluessel!;
				else if (was === 'trennen') onschliessen();
			}
			await ongeaendert();
			return r.ok;
		} finally {
			sendet = false;
		}
	}

	async function kopieren() {
		try {
			await navigator.clipboard.writeText(schluessel);
			kopiert = true;
			fehler = '';
		} catch {
			fehler = 'Markiere den Schlüssel im Feld und kopiere ihn von Hand.';
		}
	}
	function widerrufen() {
		if (!sicher) sicher = nachfragen();
		else if (gelesen()) void senden('trennen', false);
	}
</script>

<Formblatt {offen} titel="Home Assistant" {onschliessen}>
	{#snippet rechts()}<button type="button" class="kopfknopf fett" onclick={onschliessen}>Fertig</button>{/snippet}
	<p class="blatt-fussnote">Home Assistant darf lesen, wie viele gemeinsame Rechnungen und Antworten offen sind und wann sie fällig werden. Persönliche und vertrauliche Belege bleiben in Kvit.</p>
	{#if freigabe}
		<div class="blatt-karte">
			<Schalter text="Summen je Währung teilen" bind:checked={betraege} disabled={sendet} onchange={(an) => senden('betraege', an)} />
		</div>
		<p class="blatt-fussnote">Bei einer einzelnen Rechnung verrät die Summe ihren Betrag. Home Assistant kann die Werte im Verlauf speichern. Wenn du die Freigabe beendest, bleiben frühere Werte dort erhalten.</p>
	{/if}
	{#if schluessel}
		<div class="blatt-karte">
			<label class="blatt-zeile">
				<span>Schlüssel</span>
				<input class="blatt-feld" readonly value={schluessel} onfocus={(e) => e.currentTarget.select()} />
			</label>
			<button type="button" class="blatt-knopfzeile" onclick={kopieren}>{kopiert ? 'Kopiert' : 'Schlüssel kopieren'}</button>
		</div>
		<p class="blatt-fussnote">Kvit zeigt den Schlüssel nur einmal. Füge in Home Assistant unter „Geräte & Dienste“ die Integration „Kvit“ hinzu. Gib die Kvit-Adresse und diesen Schlüssel ein.</p>
	{:else if !freigabe}
		<div class="blatt-karte">
			<a class="blatt-zeile einrichten" href="/home-assistant">Integration einrichten</a>
		</div>
		<p class="blatt-fussnote">Vergleiche die Zahl in beiden Apps und erlaube den Zugriff. Summen kannst du beim Verbinden oder später hier freigeben.</p>
		<details>
			<summary>Mit Schlüssel verbinden</summary>
			<p class="blatt-fussnote">Für ältere Versionen oder wenn Home Assistant einen Ersatzschlüssel verlangt.</p>
			<div class="blatt-karte">
				<button type="button" class="blatt-knopfzeile" disabled={sendet} onclick={() => senden('anlegen', false)}>Schlüssel erstellen</button>
			</div>
		</details>
	{:else}
		<p class="blatt-fussnote">Für einen neuen Schlüssel widerrufe zuerst den bisherigen.</p>
	{/if}
	{#if fehler}<p role="alert" class="blatt-fussnote blatt-fehler">{fehler}</p>{/if}
	{#if freigabe}
		<div class="blatt-karte">
			<button type="button" class="blatt-knopfzeile blatt-rot" disabled={sendet} aria-live="polite" onclick={widerrufen}>{sicher ? 'Wirklich widerrufen?' : 'Schlüssel widerrufen'}</button>
		</div>
	{/if}
</Formblatt>

<style>
	a.einrichten {
		color: var(--akzent);
		text-decoration: none;
		font-weight: 600;
	}
	details { margin-top: var(--raum-4); }
	summary {
		padding: var(--raum-3) var(--raum-4);
		cursor: pointer;
		font-size: var(--unterzeile);
		color: var(--text-zweit);
	}
</style>
