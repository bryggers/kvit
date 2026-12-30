<script lang="ts">
	/**
	 * Was noch zu tun ist, nach Frist. Der Kreis hakt ab, für den ganzen
	 * Haushalt; die andere Person erfährt es nach kurzer Bedenkzeit.
	 * Daneben „Erledigt“: was wann von wem.
	 */
	import { cubicOut } from 'svelte/easing';
	import { slide } from 'svelte/transition';
	import { erledigen, erledigt_stand, HAKEN_MS, nachruecken } from '#lib/abhaken';
	import DokumentZeile from '#lib/components/DokumentZeile.svelte';
	import EinstellungenKnopf from '#lib/components/EinstellungenKnopf.svelte';
	import Gruppenkopf from '#lib/components/Gruppenkopf.svelte';
	import Leer from '#lib/components/Leer.svelte';
	import ListenEnde from '#lib/components/ListenEnde.svelte';
	import Seite from '#lib/components/Seite.svelte';
	import Wischzeile from '#lib/components/Wischzeile.svelte';
	import { zusammen } from '#lib/dokument';
	import { Nachschub } from '#lib/nachschub.svelte';

	let { data } = $props();
	type Dok = (typeof data.gruppen)[number]['zeilen'][number];
	const erledigt = new Nachschub<(typeof data.erledigt)[number]>({
		zu: () => 'erledigt',
		erstes: () => ({ zeilen: data.erledigt, weiter: data.weiter }),
		stelle: (z) => z.stelle,
		schluessel: (z) => z.id,
		async holen(vor, bis) {
			const r = await fetch(`/offen/mehr?${new URLSearchParams({ vor, ...(bis === undefined ? {} : { bis: bis ?? '' }) })}`);
			if (!r.ok) throw new Error(String(r.status));
			return r.json();
		}
	});

	const gruppen = $derived(data.gruppen.map((g) => ({ ...g, zeilen: g.zeilen.filter((z) => erledigt_stand(z.id) !== 'weg') })).filter((g) => g.zeilen.length));
	const gezeigt = nachruecken();
	$effect.pre(() => gezeigt(gruppen.flatMap((g) => g.zeilen.map((z) => z.id))));
	const ruhig = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
	const gleiten = { duration: ruhig ? 0 : 280, easing: cubicOut };
	/** Aus den Zeilen, die dastehen: Was abgehakt ist, zählt sofort nicht mehr mit. */
	const { summe, ohne_betrag, antworten } = $derived(zusammen(gruppen.flatMap((g) => g.zeilen)));
	const satz = $derived(
		[
			summe && `${summe} zu überweisen`,
			ohne_betrag && (ohne_betrag === 1 ? '1 Überweisung ohne Betrag' : `${ohne_betrag} Überweisungen ohne Betrag`),
			antworten && (antworten === 1 ? '1 Antwort' : `${antworten} Antworten`)
		]
			.filter(Boolean)
			.join(', ')
	);
	const wort = (d: Dok) => (d.aufgabe === 'ueberweisen' ? 'Überwiesen' : 'Erledigt');
</script>

<svelte:head><title>Offen – Kvit</title></svelte:head>

<Seite titel="Offen">
	{#snippet rechts()}<EinstellungenKnopf />{/snippet}

	<nav class="segmente" aria-label="Ansicht">
		<a href="/offen" aria-current={data.ansicht === 'offen' ? 'page' : undefined} data-sveltekit-replacestate>Offen</a>
		<a href="/offen?ansicht=erledigt" aria-current={data.ansicht === 'erledigt' ? 'page' : undefined} data-sveltekit-replacestate>Erledigt</a>
	</nav>

	{#if data.ansicht === 'erledigt'}
		{#if erledigt.zeilen.length === 0}
			<Leer titel="Noch nichts erledigt" text="Was du oder jemand anderes abhakt, steht dann hier." />
		{:else}
			<ul class="liste" style:--trenner-links="64px">
				{#each erledigt.zeilen as d (d.id)}<li><DokumentZeile z={d} von="/offen" /></li>{/each}
			</ul>
			<ListenEnde liste={erledigt} />
		{/if}
	{:else}
		{#if gruppen.length === 0}
			{#if data.unklar}
				<Leer symbol="neu" titel="Bitte ansehen" text={`${data.unklar === 1 ? 'Ein neues Dokument konnte' : `${data.unklar} neue Dokumente konnte`} Kvit nicht lesen. Ob dort etwas zu überweisen ist, siehst du unter „Neu“.`} />
			{:else}
				<Leer titel="Nichts offen" text="Keine Rechnung zu überweisen, kein Brief zu beantworten." />
			{/if}
		{:else}
			<p class="zusammenfassung">{satz}.</p>
		{/if}
		{#each gruppen as g (g.name)}
			<section class="gruppe" transition:slide={gleiten}>
				<Gruppenkopf titel={g.name} zahl={g.zeilen.length} />
				<ul class="liste" style:--trenner-links="64px">
					{#each g.zeilen as d (d.id)}
						<li transition:slide={gleiten}>
							<Wischzeile doppelt rechts={{ beschriftung: wort(d), farbe: 'var(--akzent-voll)', ausfuehren: () => erledigen(d) }}>
								<DokumentZeile z={d} von="/offen" haken={wort(d)} stand={erledigt_stand(d.id)} onhaken={() => erledigen(d, { zeigen: HAKEN_MS })} />
							</Wischzeile>
						</li>
					{/each}
				</ul>
			</section>
		{/each}
	{/if}
</Seite>
