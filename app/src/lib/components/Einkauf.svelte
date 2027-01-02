<script lang="ts">
	/**
	 * Was auf einem Kassenbon steht und was davon in den Vorrat kommt. Styr
	 * sagt zu jeder Zeile, was sie dort ist (server/bons.ts), hier lässt es sich
	 * berichtigen: ein Tipp auf die Zeile öffnet das Blatt dafür.
	 *
	 * Drei Stufen, von oben nach unten: was eingeräumt wird, was Styr nicht im
	 * Vorrat führt (ein Plus nimmt es auf), und eingeklappt, was nie dorthin
	 * soll. Orange ist nur, wo jemand etwas sagen muss.
	 */
	import { aktion } from '#lib/aktion';
	import { spuerbar } from '#lib/haptik';
	import { hinweis_zeigen } from '#lib/hinweis.svelte';
	import { nachladen } from '#lib/nachladen';
	import { neues_ansagen } from '#lib/neues.svelte';
	import type { Einkauf, EinkaufZeile } from '#lib/styr';
	import Symbol from './Symbol.svelte';
	import ZuordnenBlatt from './ZuordnenBlatt.svelte';

	let { id, e, von }: { id: number; e: Einkauf; von: string } = $props();

	neues_ansagen(() => e.doppelt && `Dieser Bon kam schon am ${e.doppelt.am}.`, { zu: () => id });
	const EINGERAEUMT_UND_WEG = 'Vielleicht ist dieser Einkauf schon eingeräumt. Den Beleg dazu gibt es nicht mehr.';
	neues_ansagen(() => e.vielleicht && (e.vielleicht.id === null ? EINGERAEUMT_UND_WEG : `Vielleicht kam dieser Bon schon am ${e.vielleicht.am}.`), { zu: () => id });
	neues_ansagen(() => e.zeilen.length > 0 && !e.stimmt && 'Die Preise ergeben nicht die Summe auf dem Bon.', { zu: () => id });

	const hinein = $derived(e.zeilen.filter((z) => ['bereit', 'menge_fehlt', 'eingeraeumt', 'gebucht'].includes(z.stand)));
	const neu = $derived(e.zeilen.filter((z) => z.stand === 'neu'));
	const draussen = $derived(e.zeilen.filter((z) => z.stand === 'ohne'));
	const vermutete = $derived(hinein.filter((z) => !z.sicher && z.stand === 'bereit').length);
	/** Beim ersten Bon ist alles vermutet, dann sagt es der Satz darunter einmal für alle. Steht Bekanntes daneben, trägt es jede Zeile, die jemand ansehen soll. */
	const einzeln = $derived(vermutete > 0 && hinein.some((z) => z.sicher));
	const unsicher = (z: EinkaufZeile) => einzeln && z.stand === 'bereit' && !z.sicher;
	/** Was der Vorrat nicht führt, geht beim Einräumen trotzdem von der Einkaufsliste. Das steht da, sonst wundert man sich, wo es blieb. */
	const von_der_liste = $derived(e.liste && hinein.some((z) => z.stand === 'bereit') ? [...new Set([...neu, ...draussen].filter((z) => z.auf_der_liste).map((z) => z.name))] : []);
	const UND = new Intl.ListFormat('de');
	/** Ist alles eingeräumt, heißt es auch so. */
	const drin = $derived(hinein.every((z) => z.stand === 'gebucht' || z.stand === 'eingeraeumt'));
	let alle = $state(false);

	/** Welche Zeile das Blatt gerade zeigt. */
	let offen = $state<EinkaufZeile | null>(null);
	/** Bei welchen Zeilen gerade ein Plus unterwegs ist. */
	let unterwegs = $state<number[]>([]);

	/** Nimmt etwas Neues so auf, wie es vorgeschlagen ist. */
	async function aufnehmen(z: EinkaufZeile) {
		if (unterwegs.includes(z.nr)) return;
		unterwegs = [...unterwegs, z.nr];
		const beleg = id;
		const r = await aktion(`/dokument/${beleg}?/zuordnen`, { nr: String(z.nr), text: z.text, lebensmittel: z.name, menge: z.menge, ort: z.ort ?? '' }, 20_000);
		await nachladen();
		unterwegs = unterwegs.filter((n) => n !== z.nr);
		hinweis_zeigen(r.ok ? { text: `${z.name} kommt mit.`, rueckgaengig: () => doch_nicht(beleg, z) } : { text: r.fehler });
	}
	async function doch_nicht(beleg: number, z: EinkaufZeile) {
		const r = await aktion(`/dokument/${beleg}?/vergessen`, { nr: String(z.nr), text: z.text }, 20_000);
		await nachladen();
		hinweis_zeigen({ text: r.ok ? `${z.name} bleibt draußen.` : r.fehler });
	}

	const vorgelesen = (z: EinkaufZeile) =>
		`${z.name}, ${z.stand === 'menge_fehlt' ? 'Menge fehlt' : z.stand === 'gebucht' ? `${z.menge} eingeräumt` : z.stand === 'eingeraeumt' ? 'war schon da' : z.menge}${z.schon && z.stand !== 'eingeraeumt' ? `, ${z.schon} schon da` : ''}${unsicher(z) ? ', vermutet' : ''}. Auf dem Bon: ${z.gedruckt}`;
</script>

{#snippet zeile(z: EinkaufZeile)}
	<button type="button" class="zeile posten" aria-label={vorgelesen(z)} onclick={() => (offen = z)}>
		<span class="worte">
			<span class="name">{z.name}{#if unsicher(z)}<span class="vermutet">vermutet</span>{/if}</span>
			<span class="gedruckt">{z.gedruckt}</span>
		</span>
		<span class="menge" class:or={z.stand === 'menge_fehlt'} class:still={z.stand === 'eingeraeumt' || z.stand === 'neu' || z.stand === 'ohne'}>
			{#if z.stand === 'menge_fehlt'}Wie viel?
			{:else if z.stand === 'eingeraeumt'}schon da
			{:else if z.stand === 'ohne'}{''}
			{:else}{z.menge}{#if z.schon}<span class="schon">{z.schon} schon da</span>{/if}{/if}
		</span>
		{#if z.stand === 'gebucht'}<span class="drin"><Symbol name="haken" groesse="1em" /></span>{:else if z.stand !== 'neu'}<span class="winkel"><Symbol name="winkel-rechts" groesse="0.9em" /></span>{/if}
	</button>
{/snippet}

{#if e.doppelt}
	<p class="band"><Symbol name="info" groesse="1.3em" /><span>Dieser Bon kam schon am {e.doppelt.am}. <a href="/dokument/{e.doppelt.id}?von={von}">Ansehen</a></span></p>
{:else if e.fehler}
	<section class="gruppe">
		<h2>Für den Vorrat</h2>
		<div class="liste satz"><p>{e.fehler}</p></div>
	</section>
{:else if e.zeilen.length}
	{#if e.vielleicht}
		<p class="band">
			<Symbol name="info" groesse="1.3em" />
			<span>{#if e.vielleicht.id === null}{EINGERAEUMT_UND_WEG}{:else}Vielleicht kam dieser Bon schon am {e.vielleicht.am}. <a href="/dokument/{e.vielleicht.id}?von={von}">Ansehen</a>{/if}</span>
		</p>
	{/if}
	{#if !e.stimmt}
		<p class="band warnung"><Symbol name="warnung" gefuellt groesse="1.3em" /><span>Die Preise ergeben nicht die Summe auf dem Bon. Vielleicht fehlt etwas.</span></p>
	{/if}
	{#if hinein.length}
		<section class="gruppe">
			<h2>{drin ? 'Im Vorrat' : 'Für den Vorrat'}</h2>
			<ul class="liste" style:--trenner-links="16px">
				{#each hinein as z (z.nr)}<li>{@render zeile(z)}</li>{/each}
			</ul>
			{#if vermutete}
				<p class="fuss">{einzeln ? 'Vermutetes bitte einmal ansehen.' : 'Das ist noch vermutet.'} Stimmt etwas nicht, tippst du es an. Was du einräumst, weiß Styr beim nächsten Bon.</p>
			{/if}
			{#if von_der_liste.length}
				<p class="fuss">Beim Einräumen {von_der_liste.length === 1 ? 'geht' : 'gehen'} auch {UND.format(von_der_liste)} von der Einkaufsliste.</p>
			{/if}
		</section>
	{/if}
	{#if neu.length}
		<section class="gruppe">
			<h2>Nicht im Vorrat</h2>
			<ul class="liste" style:--trenner-links="16px">
				{#each neu as z (z.nr)}
					<li class="mit-plus">
						{@render zeile(z)}
						<button type="button" class="plus" use:spuerbar aria-disabled={unterwegs.includes(z.nr)} aria-label="{z.name} in den Vorrat aufnehmen" onclick={() => void aufnehmen(z)}><Symbol name="plus" gefuellt groesse="1.5em" /></button>
					</li>
				{/each}
			</ul>
			<p class="fuss">Kommt erst mit, wenn du auf das Plus tippst.</p>
		</section>
	{/if}
	{#if draussen.length}
		<section class="gruppe">
			<ul class="liste" style:--trenner-links="16px">
				<li>
					<button type="button" class="zeile auf" aria-expanded={alle} onclick={() => (alle = !alle)}>
						<span class="haupt">{draussen.length} {draussen.length === 1 ? 'kommt' : 'kommen'} nicht in den Vorrat</span><span class="winkel" class:gedreht={alle}><Symbol name="winkel-rechts" groesse="0.9em" /></span>
					</button>
				</li>
				{#if alle}{#each draussen as z (z.nr)}<li>{@render zeile(z)}</li>{/each}{/if}
			</ul>
		</section>
	{/if}
{/if}

<ZuordnenBlatt {id} laden={e.laden} zeile={offen} onschliessen={() => (offen = null)} />

<style>
	.posten {
		font: inherit;
		color: inherit;
		text-align: left;
		cursor: pointer;
		gap: 10px;
	}
	.worte {
		flex: 1;
		min-width: 0;
		display: grid;
		gap: 1px;
		line-height: 1.3;
	}
	.name {
		overflow-wrap: anywhere;
	}
	.vermutet {
		margin-left: 6px;
		padding: 1px 6px;
		border-radius: 6px;
		background: var(--akzent-leise);
		color: var(--akzent);
		font-size: var(--fussnote);
		white-space: nowrap;
	}
	/* Wie auf dem Bon, damit sich beides vergleichen lässt. */
	.gedruckt {
		font-size: var(--fussnote);
		color: var(--text-zweit);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.menge {
		flex: none;
		max-width: 45%;
		display: grid;
		justify-items: end;
		text-align: right;
		font-variant-numeric: tabular-nums;
		line-height: 1.3;
	}
	.schon {
		font-size: var(--fussnote);
		color: var(--text-zweit);
	}
	.still {
		color: var(--text-zweit);
	}
	.or {
		color: var(--schwere-warnung);
		font-weight: 600;
	}
	.drin {
		flex: none;
		color: var(--schwere-behoben);
	}
	.mit-plus {
		display: flex;
	}
	.mit-plus .posten {
		flex: 1;
		min-width: 0;
		padding-right: 0;
	}
	.plus {
		flex: none;
		display: grid;
		place-items: center;
		width: max(52px, 1.5em + 16px);
		padding: 0;
		border: 0;
		background: none;
		color: var(--akzent);
		cursor: pointer;
	}
	.plus[aria-disabled='true'] {
		opacity: 0.35;
	}
	.auf {
		font: inherit;
		color: inherit;
		cursor: pointer;
	}
	.auf .winkel {
		transition: transform 0.2s;
	}
	.gedreht {
		transform: rotate(90deg);
	}
	.satz {
		padding: var(--raum-3) var(--raum-4);
		font-size: var(--unterzeile);
	}
	.satz p {
		margin: 0;
	}
	/* Große Schrift: Die Menge steht unter dem Namen, sonst bleibt für beide nichts übrig. */
	@container style(--ab-ax1: 1px) {
		.posten {
			flex-wrap: wrap;
		}
		.worte {
			flex-basis: 100%;
		}
		.menge {
			max-width: none;
			justify-items: start;
			text-align: left;
			flex: 1;
		}
		.gedruckt {
			white-space: normal;
		}
	}
</style>
