<script lang="ts">
	/**
	 * Was eine Zeile auf dem Kassenbon in Styr ist: welches Lebensmittel, wie
	 * viel, und wohin, wenn es neu in den Vorrat kommt. Styr merkt es sich für
	 * jeden Bon aus demselben Laden. War die Zeile schon eingeräumt, berichtigt
	 * es das mit.
	 *
	 * Die Namen kommen erst, wenn das Blatt aufgeht (routes/dokument/wissen).
	 * Bis dahin und ohne sie lässt sich trotzdem etwas eintragen.
	 */
	import { aktion } from '#lib/aktion';
	import { zurueck_ins_feld } from '#lib/eingabe';
	import { hinweis_zeigen } from '#lib/hinweis.svelte';
	import { nachladen } from '#lib/nachladen';
	import { menge_eingabe, passende, type EinkaufZeile, type Wissen } from '#lib/styr';
	import Formblatt from './Formblatt.svelte';

	let { id, laden, zeile, onschliessen }: { id: number; laden: string | null; zeile: EinkaufZeile | null; onschliessen: () => void } = $props();

	let name = $state('');
	let menge = $state('');
	let ort = $state('');
	let fehler = $state<string | null>(null);
	let sendet = $state(false);
	let wissen = $state.raw<Wissen | null>(null);
	/** Bleibt stehen, bis das Blatt hinausgefahren ist. */
	let gezeigt = $state.raw<EinkaufZeile | null>(null);
	/** Erst wer tippt, sucht. Beim Öffnen steht da, was Styr dafür hält. */
	let getippt = $state(false);
	/** Zählt mit jedem Öffnen: Wer abbricht, während Kvit noch sichert, und eine andere Zeile antippt, soll nicht deren Blatt verlieren. */
	let mal = 0;

	$effect.pre(() => {
		if (!zeile || zeile === gezeigt) return;
		mal++;
		gezeigt = zeile;
		name = zeile.stand === 'ohne' ? '' : zeile.name;
		menge = zeile.menge;
		ort = zeile.ort ?? '';
		fehler = null;
		getippt = false;
		void holen();
	});

	async function holen() {
		if (wissen) return;
		const r = await fetch('/dokument/wissen').catch(() => null);
		if (r?.ok) wissen = ((await r.json().catch(() => null)) as Wissen | null) ?? wissen;
	}

	const gleich = (a: string, b: string) => a.trim().toLocaleLowerCase('de') === b.trim().toLocaleLowerCase('de');
	const namen = $derived(wissen?.lebensmittel.map((l) => l.name) ?? []);
	const vorschlaege = $derived(getippt ? passende(name, namen).filter((n) => n !== name) : []);
	const bekannt = $derived(namen.some((n) => gleich(n, name)));
	/** Wohin, fragt das Blatt nur, wenn es noch keinen Platz hat. */
	const neu = $derived(gezeigt !== null && (gezeigt.stand === 'neu' || gezeigt.stand === 'ohne' || (wissen !== null && !bekannt)));
	/** Bei einem anderen Lebensmittel gilt dessen Einheit. */
	const einheit = $derived(gezeigt && gleich(name, gezeigt.name) ? gezeigt.einheit : (wissen?.lebensmittel.find((l) => gleich(l.name, name))?.einheit ?? null));
	/** Gewogen, und der Vorrat führt es in Gramm: Die Menge steht auf dem Bon. Bei Neuem entscheidet das erst, wer es aufnimmt. */
	const gewogen = $derived(gezeigt?.gewicht != null && !['neu', 'ohne'].includes(gezeigt.stand) && gleich(name, gezeigt.name) && /^k?g$/.test(gezeigt.einheit ?? ''));

	async function senden(felder: Record<string, string>) {
		if (sendet || !gezeigt) return;
		sendet = true;
		fehler = null;
		const [dieses, name] = [mal, gezeigt.name];
		const r = await aktion(`/dokument/${id}?/zuordnen`, { nr: String(gezeigt.nr), text: gezeigt.text, ...felder }, 20_000);
		const noch_da = zeile !== null && dieses === mal;
		if (r.ok) {
			if (noch_da) onschliessen();
			await nachladen();
		} else if (noch_da) fehler = r.fehler;
		// Ist das Blatt schon zu, stünde die Meldung nirgends, und es schiene gesichert.
		else hinweis_zeigen({ text: `${name}: ${r.fehler}` });
		sendet = false;
	}
	function sichern(e: SubmitEvent) {
		e.preventDefault();
		if (!name.trim()) return void (fehler = 'Bitte ein Lebensmittel angeben.');
		if (!menge.trim()) return void (fehler = 'Bitte sagen, wie viel das ist, etwa „6 Stück“.');
		const ganz = menge_eingabe(menge, einheit);
		if (!ganz) return void (fehler = 'Bitte mit Einheit, etwa „500 g“ oder „2 Packungen“.');
		void senden({ lebensmittel: name, menge: ganz, ort: neu ? ort : '' });
	}
</script>

<Formblatt offen={zeile !== null} titel="Zuordnen" fragt {onschliessen} onweg={() => (gezeigt = null)}>
	{#snippet links(weg)}<button type="button" class="kopfknopf" onclick={weg}>Abbrechen</button>{/snippet}
	{#snippet rechts()}<button type="submit" form="zuordnen" class="kopfknopf fett" aria-disabled={sendet}>Sichern</button>{/snippet}

	{#if gezeigt}
		<form id="zuordnen" onsubmit={sichern} oninput={() => (fehler = null)} novalidate>
			<p class="bon">{gezeigt.gedruckt}</p>
			<div class="blatt-karte">
				<label class="blatt-zeile">
					<span>Ist bei uns</span>
					<input class="blatt-feld" type="text" bind:value={name} oninput={() => (getippt = true)} placeholder="Lebensmittel" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="done" />
				</label>
				<label class="blatt-zeile">
					<span>Zusammen</span>
					<input class="blatt-feld" type="text" bind:value={menge} placeholder={gezeigt.einheit ? `6 ${gezeigt.einheit}` : '2 Packungen'} autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="done" readonly={gewogen} />
				</label>
				{#if neu && wissen}
					<label class="blatt-zeile">
						<span>Kommt nach</span>
						<select bind:value={ort}>
							{#each wissen.orte as o (o.schluessel)}<option value={o.schluessel}>{o.name}</option>{/each}
						</select>
					</label>
				{/if}
			</div>
			{#if vorschlaege.length}
				<ul class="liste vorschlaege" style:--trenner-links="16px">
					{#each vorschlaege as v (v)}<li><button type="button" class="zeile" onclick={(e) => ((name = v), (getippt = false), zurueck_ins_feld(e.currentTarget.closest('form')?.querySelector('input')))}>{v}</button></li>{/each}
				</ul>
			{/if}
			{#if fehler}
				<p class="blatt-fussnote blatt-fehler" role="alert">{fehler}</p>
			{:else}
				<p class="blatt-fussnote">
					{#if gewogen}So viel wog es an der Kasse.
					{:else if gezeigt.gewicht}Beim nächsten Mal rechnet Styr nach Gewicht.
					{/if}
					Styr merkt sich das für jeden Bon{laden ? ` von ${laden}` : ''}.
				</p>
			{/if}

			{#if gezeigt.stand !== 'ohne'}
				<div class="blatt-karte">
					<button type="button" class="blatt-knopfzeile" aria-disabled={sendet} onclick={() => void senden({ nie: 'ja' })}>Nie in den Vorrat</button>
				</div>
			{/if}
		</form>
	{/if}
</Formblatt>

<style>
	.bon {
		margin: 0 0 var(--raum-3);
		padding: 0 var(--raum-4);
		font-size: var(--unterzeile);
		color: var(--text-zweit);
		overflow-wrap: anywhere;
	}
	.vorschlaege {
		margin-top: var(--raum-3);
	}
	.vorschlaege button {
		font: inherit;
		color: var(--text);
		cursor: pointer;
	}
</style>
