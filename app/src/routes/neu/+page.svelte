<script lang="ts">
	/**
	 * Alles, was abgelegt wurde und man selbst noch nicht abgehakt hat, nach
	 * Tagen. Der Kreis rechts (oder Wischen nach links) hakt ab, mit
	 * Rückgängig. Was die andere Person schon erledigt hat, steht trotzdem
	 * da, mit ihrem Namen: Abhaken gilt für jede Person einzeln.
	 */
	import { cubicOut } from 'svelte/easing';
	import { slide } from 'svelte/transition';
	import { gesehen, gesehen_stand, HAKEN_MS, nachruecken } from '#lib/abhaken';
	import DokumentZeile from '#lib/components/DokumentZeile.svelte';
	import EinstellungenKnopf from '#lib/components/EinstellungenKnopf.svelte';
	import HinzufuegenKnopf from '#lib/components/HinzufuegenKnopf.svelte';
	import Gruppenkopf from '#lib/components/Gruppenkopf.svelte';
	import Leer from '#lib/components/Leer.svelte';
	import Seite from '#lib/components/Seite.svelte';
	import Symbol from '#lib/components/Symbol.svelte';
	import Wischzeile from '#lib/components/Wischzeile.svelte';
	import { neues_ansagen } from '#lib/neues.svelte';
	import { tag_name, zeitpunkt } from '#lib/zeit';

	let { data } = $props();
	type Dok = (typeof data.dokumente)[number];

	const dokumente = $derived(data.dokumente.filter((d) => gesehen_stand(d.id) !== 'weg'));
	const tage = $derived.by(() => {
		const aus: { tag: string; name: string; liste: Dok[] }[] = [];
		for (const d of dokumente) {
			let t = aus.at(-1);
			if (t?.tag !== d.tag) aus.push((t = { tag: d.tag, name: tag_name(`${d.tag}T12:00:00Z`, new Date(data.jetzt)), liste: [] }));
			t!.liste.push(d);
		}
		return aus;
	});
	const gezeigt = nachruecken();
	$effect.pre(() => gezeigt(dokumente.map((d) => d.id)));
	const zu_tun = $derived(dokumente.filter((d) => d.zu_tun).length);
	const n = $derived(dokumente.length);
	neues_ansagen(() => data.stoerung !== null && (data.abgewiesen ? 'Paperless kennt den Token von Kvit nicht mehr.' : 'Paperless antwortet nicht.'));

	const ruhig = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
	// Ohne animate:flip: Das nimmt die gehende Zeile sofort aus dem Fluss, und alles darunter springt.
	const gleiten = { duration: ruhig ? 0 : 280, easing: cubicOut };
</script>

<svelte:head><title>Neu – Kvit</title></svelte:head>

<Seite titel="Neu">
	{#snippet rechts()}{#if !data.nur_lesen}<HinzufuegenKnopf />{/if}<EinstellungenKnopf />{/snippet}

	{#if data.stoerung !== null}
		<div class="band warnung">
			<Symbol name="warnung" gefuellt groesse="1.3em" />
			{#if data.abgewiesen}
			<p>Paperless kennt den Token von Kvit nicht mehr. Einen neuen trägt in den <a href="/einstellungen">Einstellungen</a> unter Paperless ein, wer dort Superuser ist.</p>
			{:else}
			<p>Paperless antwortet nicht.{data.stoerung ? ` Stand von ${zeitpunkt(data.stoerung, new Date(data.jetzt))}.` : ''} Kvit holt alles nach, sobald es wieder da ist.</p>
			{/if}
		</div>
	{/if}
	{#if data.ohne_geraet}
		<div class="band">
			<Symbol name="glocke" groesse="1.3em" />
			<p>Noch bekommt kein Gerät Mitteilungen. <a href="/einstellungen">Einschalten</a></p>
		</div>
	{/if}

	{#if n === 0}
		<Leer titel="Alles gesehen" text="Sobald Paperless etwas ablegt, steht es hier." />
	{:else}
		<p class="zusammenfassung">
			{n === 1 ? 'Ein neues Dokument' : `${n} neue Dokumente`}.{zu_tun === 0 ? '' : n === 1 ? ' Es ist etwas zu tun.' : zu_tun === 1 ? ' Bei einem ist etwas zu tun.' : ` Bei ${zu_tun} ist etwas zu tun.`}
		</p>
	{/if}
	{#each tage as t (t.tag)}
		<section class="gruppe" transition:slide={gleiten}>
			<Gruppenkopf titel={t.name} zahl={t.liste.length} />
			<ul class="liste" style:--trenner-links="64px">
				{#each t.liste as d (d.id)}
					<li transition:slide={gleiten}>
						<Wischzeile doppelt rechts={{ beschriftung: 'Gesehen', farbe: 'var(--akzent-voll)', ausfuehren: () => gesehen([d]) }}>
							<DokumentZeile z={d} von="/neu" haken="Gesehen" stand={gesehen_stand(d.id)} onhaken={() => gesehen([d], { zeigen: HAKEN_MS })} />
						</Wischzeile>
					</li>
				{/each}
			</ul>
		</section>
	{/each}
	{#if n > 1}
		<!-- `aria-busy`: Mit den Zeilen geht auch der Knopf. So lange wartet, was dazu angesagt wird (lib/ansage.ts). -->
		<button type="button" class="textknopf" aria-busy={dokumente.some((d) => gesehen_stand(d.id))} onclick={() => void gesehen(dokumente, { zeigen: HAKEN_MS })}>Alle als gesehen markieren</button>
	{/if}
</Seite>
