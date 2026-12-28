<script lang="ts">
	/**
	 * Woraus sich wählen lässt, wenn man die Ablage eingrenzt: Absender von A bis
	 * Z mit Suche, Arten nach Menge, Jahre als Raster, Themen. Hinter jedem Namen
	 * steht, wie viel dann übrig bleibt. Ein Tipp wählt und schließt.
	 */
	import { eingegrenzt, nach_buchstaben, type Merkmal, type Wahl } from '#lib/ablage';
	import { kreuz, suchfeld } from '#lib/eingabe';
	import { zuletzt } from '#lib/zuletzt.svelte';
	import Formblatt from './Formblatt.svelte';
	import Symbol from './Symbol.svelte';

	let { merkmal, liste, wert, onwahl, onschliessen }: { merkmal: Merkmal | null; liste: Wahl[]; wert: string | null; onwahl: (m: Merkmal, w: Wahl | null) => void; onschliessen: () => void } = $props();

	const TITEL: Record<Merkmal, string> = { absender: 'Absender', art: 'Art', zeit: 'Jahr', thema: 'Thema' };
	const ALLE: Record<Merkmal, string> = { absender: 'Alle Absender', art: 'Alle Arten', zeit: 'Alle Jahre', thema: 'Alle Themen' };
	/** Ab so vielen lohnt ein Suchfeld. */
	const SUCHE_AB = 12;
	/** Und so viele der häufigsten stehen dann obenan. */
	const HAEUFIG = 5;

	/** Beim Hinausfahren steht noch da, was zu wählen war. */
	const gezeigt = zuletzt(() => (merkmal ? { merkmal, liste, wert } : null));
	const g = $derived(gezeigt.wert);
	let suche = $state('');
	$effect.pre(() => {
		if (merkmal) suche = '';
	});

	/** „Ohne Absender“ und „Ohne Art“ stehen am Ende, nicht unter O. */
	const ohne = $derived((g?.liste ?? []).filter((w) => w.wert === '0' || w.wert === 'typ-0'));
	const mit = $derived((g?.liste ?? []).filter((w) => !ohne.includes(w)));
	const lang = $derived(mit.length >= SUCHE_AB && g?.merkmal !== 'zeit');
	const treffer = $derived(lang && suche.trim() ? eingegrenzt(mit, suche) : null);
	const haeufig = $derived(lang && g?.merkmal === 'absender' && !treffer ? [...mit].sort((a, b) => b.zahl - a.zahl).slice(0, HAEUFIG) : []);
	const dokumente = (n: number) => `${n.toLocaleString('de-DE')} ${n === 1 ? 'Dokument' : 'Dokumente'}`;
	const waehlen = (w: Wahl | null) => g && onwahl(g.merkmal, w);
</script>

{#snippet zeile(w: Wahl)}
	<button type="button" class="blatt-knopfzeile blatt-zeile" aria-pressed={w.wert === g?.wert} aria-label="{w.name}, {dokumente(w.zahl)}" onclick={() => waehlen(w)}>
		<span class="name">{w.name}</span>
		<span class="zahl">{w.zahl.toLocaleString('de-DE')}</span>
		<!-- Der Platz bleibt nur frei, wenn irgendwo ein Haken steht. -->
		{#if g?.wert}<span class="haken">{#if w.wert === g.wert}<Symbol name="haken" groesse="1.1em" />{/if}</span>{/if}
	</button>
{/snippet}

<Formblatt offen={merkmal !== null} titel={g ? TITEL[g.merkmal] : ''} klein={!lang} {onschliessen}>
	{#snippet links()}<button type="button" class="kopfknopf" onclick={onschliessen}>Abbrechen</button>{/snippet}
	{#snippet rechts()}{#if g?.wert}<button type="button" class="kopfknopf" onclick={() => waehlen(null)}>Alle</button>{/if}{/snippet}

	{#if g}
		{#if lang}
			<search class="suchfeld">
				<Symbol name="suche" groesse="1.05em" />
				<input type="search" bind:value={suche} placeholder="{TITEL[g.merkmal]} suchen" aria-label="{TITEL[g.merkmal]} suchen" autocomplete="off" autocorrect="off" spellcheck="false" autocapitalize="none" enterkeyhint="search" use:suchfeld={() => (suche = '')} />
				{#if suche}<button type="button" class="leeren" aria-label="Suche leeren" use:kreuz onclick={() => (suche = '')}><Symbol name="leeren" groesse="1.05em" /></button>{/if}
			</search>
		{/if}

		{#if g.merkmal === 'zeit'}
			<div class="blatt-karte raster">
				{#each g.liste as w (w.wert)}
					<button type="button" class="jahr" aria-pressed={g.wert?.startsWith(w.wert)} aria-label="{w.name}, {dokumente(w.zahl)}" onclick={() => waehlen(w)}>
						<b>{w.name}</b><span>{w.zahl.toLocaleString('de-DE')}</span>
					</button>
				{/each}
			</div>
		{:else if treffer}
			{#if treffer.length}
				<div class="blatt-karte">{#each treffer as w (w.wert)}{@render zeile(w)}{/each}</div>
			{:else}
				<p class="leer">Keinen gefunden.</p>
			{/if}
		{:else if lang && g.merkmal === 'absender'}
			<h3 class="blatt-kopf">Die häufigsten</h3>
			<div class="blatt-karte">{#each haeufig as w (w.wert)}{@render zeile(w)}{/each}</div>
			{#each nach_buchstaben(mit) as b (b.buchstabe)}
				<h3 class="blatt-kopf">{b.buchstabe}</h3>
				<div class="blatt-karte">{#each b.liste as w (w.wert)}{@render zeile(w)}{/each}</div>
			{/each}
		{:else if mit.length}
			<div class="blatt-karte">{#each mit as w (w.wert)}{@render zeile(w)}{/each}</div>
		{:else if !ohne.length}
			<p class="leer">Hier gibt es keine zur Auswahl.</p>
		{/if}
		{#if ohne.length && !treffer}
			<div class="blatt-karte">{#each ohne as w (w.wert)}{@render zeile(w)}{/each}</div>
		{/if}
		{#if g.wert}<p class="nur-vorlesen">Gewählt. Oben „Alle“ zeigt wieder {ALLE[g.merkmal]}.</p>{/if}
	{/if}
</Formblatt>

<style>
	.name {
		flex: 1;
		min-width: 0;
		text-align: left;
		overflow-wrap: anywhere;
	}
	.zahl {
		flex: none;
		color: var(--text-zweit);
		font-variant-numeric: tabular-nums;
	}
	.haken {
		flex: none;
		width: 1.1em;
		margin-left: calc(-1 * var(--raum-2));
		color: var(--akzent);
	}
	[aria-pressed='true'] .name {
		font-weight: 600;
	}
	/* Vier nebeneinander, mit 8 px Rand: Was darin liegt, ist zur Karte konzentrisch. */
	.raster {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(max(72px, 4.4em), 1fr));
		gap: var(--raum-2);
		padding: var(--raum-2);
	}
	.jahr {
		display: grid;
		justify-items: center;
		align-content: center;
		gap: 1px;
		min-height: 56px;
		padding: var(--raum-1);
		border: 0;
		border-radius: var(--radius-innen);
		background: color-mix(in srgb, var(--text) 5%, transparent);
		color: var(--text);
		cursor: pointer;
		font-variant-numeric: tabular-nums;
	}
	.jahr b {
		font-weight: 600;
	}
	.jahr span {
		font-size: var(--fussnote);
		color: var(--text-zweit);
	}
	.jahr[aria-pressed='true'] {
		background: var(--akzent-voll);
		color: var(--text-auf-voll);
	}
	.jahr[aria-pressed='true'] span {
		color: inherit;
	}
	.leer {
		padding: var(--raum-5) var(--raum-4);
		text-align: center;
		color: var(--text-zweit);
	}
	.suchfeld {
		margin-bottom: 0;
	}
	.suchfeld + .raster,
	.suchfeld + .blatt-karte {
		margin-top: var(--raum-4);
	}
</style>
