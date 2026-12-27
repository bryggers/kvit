<script lang="ts">
	/**
	 * Anmelden mit dem Konto aus Paperless. Wer dort einen zweiten Faktor
	 * hat, bekommt nach Name und Passwort das Feld für den Code. Mit OpenID
	 * Connect kommt niemand hierher: Der Server leitet gleich weiter.
	 */
	import { enhance } from '$app/forms';
	import { eingabe } from '#lib/eingabe';
	import { befristen } from '#lib/frist';
	import { am_netz, keine_verbindung } from '#lib/netz';
	import Anmeldeseite from '#lib/components/Anmeldeseite.svelte';
	import Feld from '#lib/components/Feld.svelte';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();
	let sendet = $state(false);
	let formular = $state<HTMLFormElement>();
	/** Der Finger soll nicht erst suchen: Erscheint das Feld für den Code, steht der Cursor darin. */
	$effect(() => {
		if (form?.code) formular?.querySelector<HTMLInputElement>('input[name=code]')?.focus();
	});
</script>

<Anmeldeseite titel="Anmelden" text="Mit deinem Konto aus Paperless.">
	<form
		method="POST"
		bind:this={formular}
		use:eingabe
		use:enhance={(e) => {
			sendet = true;
			// Kvit fragt bei Paperless nach, und das darf zehn Sekunden brauchen, manchmal zweimal.
			befristen(e, 25_000);
			return async ({ result, update }) => {
				if (result.type === 'error' && am_netz(result.error)) keine_verbindung();
				else await update({ reset: false });
				sendet = false;
			};
		}}
	>
		<input type="hidden" name="weiter" value={data.weiter} />
		<Feld label="Benutzername" name="benutzername" wert={form?.name ?? ''} autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" required />
		<Feld label="Passwort" name="passwort" type="password" autocomplete="current-password" enterkeyhint={form?.code ? 'next' : 'go'} required />
		{#if form?.code}
			<Feld label="Code" name="code" hinweis="Aus der App, mit der du dich auch in Paperless anmeldest." inputmode="numeric" autocomplete="one-time-code" enterkeyhint="go" required />
		{/if}
		{#if form?.fehler}
			<p class="meldung" role="alert">{form.fehler}</p>
		{/if}
		<button type="submit" class="haupt" disabled={sendet}>Anmelden</button>
	</form>
</Anmeldeseite>
