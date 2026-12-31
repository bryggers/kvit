<script lang="ts">
	import { onMount } from 'svelte';
	import { enhance } from '$app/forms';
	import { replaceState } from '$app/navigation';
	import Anmeldeseite from '#lib/components/Anmeldeseite.svelte';
	import Feld from '#lib/components/Feld.svelte';
	import Schalter from '#lib/components/Schalter.svelte';
	import type { ActionData } from './$types';

	let { form }: { form: ActionData } = $props();
	let code = $state('');
	let lesen = $state(true);
	let sendet = $state(false);
	// Ein einmaliger Link im bereits geöffneten Tab ändert nur den Teil nach #.
	// In diesem Fall hängt Svelte die Seite nicht noch einmal ein.
	function link_lesen() {
		const neu = location.hash.slice(1);
		if (!neu) return;
		code = neu;
		replaceState('/einrichten', {});
	}
	onMount(link_lesen);
</script>

<svelte:window onhashchange={link_lesen} />

<Anmeldeseite titel="Paperless verbinden" text="Wo liegen deine Dokumente?" symbol="kvit">
	{#if code}
		<form method="POST" use:enhance={() => {
			sendet = true;
			return async ({ update }) => {
				try { await update({ reset: false }); } finally { sendet = false; }
			};
		}}>
			<input type="hidden" name="code" value={code} />
			<Feld label="Adresse von Paperless" name="adresse" type="url" placeholder="https://papier.example.net" autocapitalize="none" hinweis="In Docker meint localhost den Kvit-Container. Nimm die Adresse, unter der du Paperless von einem anderen Gerät erreichst." required />
			<Feld label="API-Token" name="token" type="password" autocomplete="off" hinweis="Er steht in Paperless unter „Mein Profil“. Ist das Feld leer, erzeugt ihn der runde Pfeil daneben. Nimm ein eigenes Konto für Kvit." required />
			<div class="liste"><Schalter text="Nur lesen" bind:checked={lesen} /></div>
			<input type="hidden" name="lesen" value={lesen ? 'an' : 'aus'} />
			<p class="klein">{lesen ? 'Kvit lässt Paperless unverändert. Gib private Belege für das Konto von Kvit zum Lesen frei.' : 'Kvit darf Dokumente in Paperless ändern.'}</p>
			{#if form?.fehler}<p class="meldung" role="alert">{form.fehler}</p>{/if}
			<button class="haupt" type="submit" disabled={sendet}>Verbindung prüfen</button>
		</form>
	{:else}
		<p>Öffne den einmaligen Link vom Server.</p>
		<code>docker compose exec kvit cat /tmp/kvit-einrichten</code>
	{/if}
</Anmeldeseite>
