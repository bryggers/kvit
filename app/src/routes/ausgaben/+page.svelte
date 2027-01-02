<script lang="ts">
	/**
	 * Was auf den Rechnungen und Belegen eines Jahres zusammenkommt: im Ganzen,
	 * Monat für Monat, was regelmäßig abgeht und wohin das meiste ging. Ein Tipp
	 * auf eine Säule zeigt nur diesen Monat, ein zweiter wieder das Jahr.
	 *
	 * Das ist kein Haushaltsbuch: Es zählt, was in der Ablage liegt. Der Satz
	 * unter der Summe sagt das jedes Mal.
	 */
	import { goto } from '$app/navigation';
	import { ansagen } from '#lib/ansage';
	import EinstellungenKnopf from '#lib/components/EinstellungenKnopf.svelte';
	import Leer from '#lib/components/Leer.svelte';
	import Saeulen from '#lib/components/Saeulen.svelte';
	import Seite from '#lib/components/Seite.svelte';
	import Symbol from '#lib/components/Symbol.svelte';
	import { absender_href } from '#lib/woher';

	let { data } = $props();
	const s = $derived(data.seite);
	const adresse = (jahr: string, monat: string | null) => `/ausgaben?jahr=${jahr}${monat ? `&monat=${monat.slice(5)}` : ''}`;
	const fuss = $derived([s?.vergleich, s?.zurueck && `${s.zurueck} kamen zurück und sind schon abgezogen.`, s?.dazu.length && `Dazu ${s.dazu.join(' und ')}.`].filter(Boolean).join(' '));
	const hier = $derived(s ? adresse(s.jahr, s.monat) : '/ausgaben');
	/** Mehr als ein paar will selten jemand sehen. Ein anderes Jahr fängt wieder kurz an. */
	const KURZ = 8;
	const belege = (n: number) => (n === 1 ? 'ein Beleg' : `${n} Belege`);
	let alle_von = $state('');
	const wohin = $derived(s ? (alle_von === hier ? s.wohin : s.wohin.slice(0, KURZ)) : []);

	/** Worauf jemand schon getippt hat, während die Zahlen dazu noch kommen. */
	let zielt = $state.raw<{ jahr: string; monat: string | null } | null>(null);
	const jahr = $derived(zielt ? zielt.jahr : (s?.jahr ?? ''));
	const monat = $derived(zielt ? zielt.monat : (s?.monat ?? null));
	/** Es gilt das gewählte Jahr, auch wenn die Säulen noch die vom alten sind. */
	const waehlen = (wert: string) => {
		const m = `${jahr}-${wert.slice(5)}`;
		void zeigen(jahr, m === monat ? null : m);
	};
	async function zeigen(jahr: string, monat: string | null) {
		const dieses = (zielt = { jahr, monat });
		await goto(adresse(jahr, monat), { replace: true, reset: false }).catch(() => undefined);
		if (zielt !== dieses) return;
		zielt = null;
		if (data.seite) ansagen(`${data.seite.name}: ${data.seite.betrag}.`);
	}
</script>

<svelte:head><title>Ausgaben – Kvit</title></svelte:head>

<Seite titel="Ausgaben" breit>
	{#snippet rechts()}<EinstellungenKnopf />{/snippet}

	{#if data.fehler}
		<p class="zusammenfassung">{data.fehler}</p>
	{:else if s && s.jahre.length}
		<div class="jahre" role="group" aria-label="Jahr">
			{#each s.jahre as j (j)}<button type="button" aria-pressed={j === jahr} onclick={() => void zeigen(j, null)}>{j}</button>{/each}
		</div>

		<div class="ergebnis" aria-busy={zielt !== null}>
			<div class="spalten">
				<div>
					<section class="gruppe">
						<div class="liste karte">
							<p class="wann">{s.monat ? s.name : 'Zusammen'}</p>
							<p class="gross">{s.betrag}</p>
							<p class="worte">aus {s.zahl === 1 ? 'einem Beleg' : `${s.zahl} Rechnungen und Belegen`} in der Ablage</p>
							<Saeulen saeulen={s.saeulen} waehrung={s.waehrung} gewaehlt={jahr === s.jahr ? monat : null} onwahl={waehlen} name="{s.jahr}, Monat für Monat" />
						</div>
						{#if fuss}<p class="fuss">{fuss}</p>{/if}
					</section>

					{#if s.regelmaessig.length}
						<section class="gruppe">
							<h2 class="kopf">Regelmäßig</h2>
							<ul class="liste" style:--trenner-links="16px">
								{#each s.regelmaessig as r (`${r.schluessel} ${r.wann}`)}
									<li>
										<a class="zeile" href={absender_href(r.schluessel, hier)}>
											<span class="inhalt">
												<span class="haupt">{r.name}</span>
												<span class="neben">{r.wann}{#if r.anders}, <span class:teurer={r.anders.teurer}>{r.anders.text}</span>{/if}</span>
											</span>
											<span class="wert betrag">{r.betrag}</span>
											<span class="winkel"><Symbol name="winkel-rechts" groesse="0.9em" /></span>
										</a>
									</li>
								{/each}
							</ul>
							{#if s.im_monat}<p class="fuss">Zusammen rund {s.im_monat} im Monat.</p>{/if}
						</section>
					{/if}
				</div>

				<section class="gruppe">
					<h2 class="kopf">Wohin</h2>
					<ul class="liste" style:--trenner-links="16px">
						{#each wohin as w (w.schluessel)}
							<li>
								<a class="zeile" href={absender_href(w.schluessel, hier)} aria-label="{w.name}, {w.betrag}, {belege(w.zahl)}">
									<span class="inhalt">
										<span class="kopfzeile"><span class="haupt">{w.name}</span><span class="betrag">{w.betrag}</span></span>
										<span class="balken" aria-hidden="true"><i style:width="{Math.max(0.6, w.anteil * 100)}%"></i></span>
										<span class="neben">{belege(w.zahl)}</span>
									</span>
									<span class="winkel"><Symbol name="winkel-rechts" groesse="0.9em" /></span>
								</a>
							</li>
						{/each}
						{#if s.wohin.length > wohin.length}
							<li><button type="button" class="zeile knopf" onclick={() => (alle_von = hier)}>Alle {s.wohin.length} zeigen</button></li>
						{/if}
					</ul>
				</section>
			</div>
		</div>
	{:else}
		<Leer symbol="ausgaben" titel="Noch nichts zu zählen" text="Sobald Rechnungen oder Belege mit einem Betrag in der Ablage liegen, stehen sie hier zusammengezählt." />
	{/if}
</Seite>

<style>
	.jahre {
		display: flex;
		flex: none;
		gap: var(--raum-2);
		margin: -6px calc(-1 * var(--seitenrand)) calc(var(--raum-4) - 6px);
		padding: 6px var(--seitenrand);
		overflow-x: auto;
		scrollbar-width: none;
	}
	.jahre button {
		position: relative;
		flex: none;
		min-height: 34px;
		padding: 0 var(--raum-3);
		border: 0;
		border-radius: var(--radius-rund);
		background: var(--flaeche);
		color: var(--text);
		font: inherit;
		font-size: var(--unterzeile);
		font-variant-numeric: tabular-nums;
		cursor: pointer;
		-webkit-tap-highlight-color: transparent;
	}
	/* Trefffläche 44 pt, auch wenn die Kapsel kleiner aussieht. */
	.jahre button::after {
		content: '';
		position: absolute;
		inset: -5px 0;
	}
	.jahre button[aria-pressed='true'] {
		background: var(--akzent-voll);
		color: var(--text-auf-voll);
		font-weight: 600;
	}
	.karte {
		padding: var(--raum-4);
	}
	.wann {
		font-size: var(--unterzeile);
		font-weight: 600;
		color: var(--text-zweit);
	}
	.gross {
		font-size: var(--gross-titel);
		font-weight: 700;
		line-height: 1.15;
		letter-spacing: -0.015em;
	}
	.worte {
		margin: var(--raum-1) 0 var(--raum-3);
		font-size: var(--unterzeile);
		color: var(--text-zweit);
	}
	.inhalt > span {
		display: block;
	}
	.zeile .betrag {
		flex: none;
		color: var(--text);
		font-variant-numeric: tabular-nums;
	}
	.neben span {
		/* „seit März 3,90 € teurer“ bleibt beisammen. */
		display: inline-block;
	}
	.teurer {
		color: var(--schwere-warnung);
		font-weight: 600;
	}
	.inhalt > .kopfzeile {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 10px;
	}
	.kopfzeile > .haupt {
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.balken {
		height: 6px;
		margin: 5px 0 4px;
		border-radius: 0 3px 3px 0;
		background: color-mix(in srgb, var(--diagramm) 12%, transparent);
		overflow: hidden;
	}
	.balken i {
		display: block;
		height: 100%;
		border-radius: 0 3px 3px 0;
		background: var(--diagramm);
	}
	@media (min-width: 1100px) and (min-height: 500px) {
		.spalten {
			display: grid;
			grid-template-columns: minmax(0, 1fr) minmax(0, 400px);
			gap: var(--raum-5);
			align-items: start;
		}
	}
</style>
