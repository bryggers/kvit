<script lang="ts">
	import { enhance } from '$app/forms';
	import Anmeldeseite from '#lib/components/Anmeldeseite.svelte';
	import Schalter from '#lib/components/Schalter.svelte';
	import { nach_safari } from '#lib/nach_safari';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();
	let sendet = $state(false);
	let kopiert = $state('');
	const marketplace = 'https://my.home-assistant.io/redirect/marketplace_repository/?owner=bryggers&repository=kvit-homeassistant&category=integration';

	async function kopieren() {
		if (!data.adresse) return;
		try {
			await navigator.clipboard.writeText(data.adresse);
			kopiert = 'Adresse kopiert';
		} catch {
			kopiert = 'Zum Kopieren die Adresse lange drücken und markieren.';
		}
	}
</script>

{#if form?.erlaubt !== undefined}
	<Anmeldeseite titel={form.erlaubt ? 'Zugriff erlaubt' : 'Anfrage abgelehnt'} symbol={form.erlaubt ? 'haken' : 'kreuz'}
		text={form.erlaubt ? 'Kehre zu Home Assistant zurück und bestätige dort, um Kvit zu verbinden.' : 'Home Assistant hat keinen Zugriff erhalten.'}>
		<a class="neben" href="/">Zurück zu Kvit</a>
	</Anmeldeseite>
{:else if data.zustand === 'gesperrt'}
	<Anmeldeseite symbol="kvit" titel="Paperless-Superuser erforderlich" text="Melde dich in Kvit mit einem Konto an, das in Paperless Superuser ist.">
		<a class="neben" href="/">Zurück zu Kvit</a>
	</Anmeldeseite>
{:else if data.zustand === 'verbunden'}
	<Anmeldeseite symbol="kvit" titel="Zugriff bereits erlaubt" text="Kvit erlaubt eine Verbindung zu Home Assistant. Wenn du sie ersetzen möchtest, widerrufe zuerst den bisherigen Schlüssel unter „Verbindungen › Home Assistant“.">
		<a class="haupt" href="/einstellungen">Einstellungen öffnen</a>
		<a class="neben" href="/">Zurück zu Kvit</a>
	</Anmeldeseite>
{:else if data.anfrage}
	<Anmeldeseite symbol="kvit" titel="Home Assistant verbinden?" text="Home Assistant sieht, wie viele gemeinsame Rechnungen und Antworten offen sind und wann sie fällig werden. Persönliche und vertrauliche Belege bleiben in Kvit.">
		<strong class="zahl">{data.anfrage.zahl}</strong>
		<p>Erlaube den Zugriff nur, wenn du die Einrichtung selbst gestartet hast und Home Assistant dieselbe Zahl zeigt.</p>
		<form method="POST" use:enhance={() => {
			sendet = true;
			return async ({ update }) => {
				try { await update(); } finally { sendet = false; }
			};
		}}>
			<input type="hidden" name="id" value={data.anfrage.id} />
			<input type="hidden" name="zahl" value={data.anfrage.zahl} />
			<Schalter name="betraege" text="Summen je Währung teilen" disabled={sendet} />
			<p class="klein">Bei einer einzelnen Rechnung verrät die Summe ihren Betrag. Home Assistant kann frühere Werte im Verlauf behalten.</p>
			<button class="haupt" name="wahl" value="ja" disabled={sendet}>Erlauben</button>
			<button class="neben" name="wahl" value="nein" disabled={sendet}>Ablehnen</button>
		</form>
		{#if form?.fehler}<p class="meldung" role="alert">{form.fehler}</p>{/if}
	</Anmeldeseite>
{:else}
	<Anmeldeseite symbol="kvit" titel="Home Assistant verbinden" text="Installiere die Integration für Kvit im Marketplace.">
		<a class="haupt" href={marketplace} target="_blank" rel="noopener noreferrer external" onclick={nach_safari}>Im Marketplace öffnen</a>
		{#if data.adresse}
			<p>Gib in Home Assistant die Adresse von Kvit ein und lass das Schlüsselfeld leer.</p>
			<strong class="adresse">{data.adresse}</strong>
			<button class="neben" type="button" onclick={kopieren}>Adresse kopieren</button>
			{#if kopiert}<p class="klein" role="status">{kopiert}</p>{/if}
		{:else}
			<p>Gib in Home Assistant die IP-Adresse deines Servers samt Port ein. Die Adresse dieses Geräts funktioniert nur hier. Lass das Schlüsselfeld leer.</p>
		{/if}
		<p>Öffne den Link in Home Assistant oder gib hier die sechsstellige Zahl ein.</p>
		{#if data.mitCode || form?.fehler}<p class="meldung" role="alert">{form?.fehler ?? 'Diese Zahl gilt nicht mehr. Prüfe sie oder beginne in Home Assistant erneut.'}</p>{/if}
		<form method="GET">
			<input aria-label="Zahl aus Home Assistant" name="code" inputmode="numeric" pattern={'[0-9]{6}'} maxlength="6" required placeholder="123456" autocomplete="off" />
			<button class="neben">Zahl prüfen</button>
		</form>
		<a class="klein" href="/einstellungen">Zurück zu den Einstellungen</a>
	</Anmeldeseite>
{/if}

<style>
	p { font-size: var(--unterzeile); }
	.zahl { font-size: 2rem; font-variant-numeric: tabular-nums; letter-spacing: 0.1em; }
	.adresse { overflow-wrap: anywhere; user-select: text; -webkit-user-select: text; }
	input[name="code"] {
		width: 100%; min-height: var(--zeile); border: 1px solid var(--text-dritt);
		border-radius: var(--raum-2); color: var(--text); background: var(--flaeche);
		text-align: center; font: inherit; letter-spacing: 0.12em;
	}
</style>
