<script lang="ts">
	/**
	 * Ein Beleg: der Ausschnitt mit dem Betrag, was zu tun ist, die Angaben.
	 *
	 * Muss überwiesen werden, stehen Empfänger, IBAN, Betrag und Zweck zum
	 * Kopieren da, dazu der GiroCode. Wer die IBAN kopiert oder den Code
	 * öffnet, ist für die andere Person „gerade dran“.
	 *
	 * Berichtigen lässt sich jedes Dokument, auch eines von vor Kvit. Darunter
	 * steht, was noch dazugehört: alles vom selben Absender, alles zum selben
	 * Thema.
	 *
	 * Auf breiten Schirmen (ab 1100 px) stehen daneben die Liste, aus der man
	 * kam, und das ganze Original statt des Ausschnitts, dazu der GiroCode
	 * gleich zum Abscannen. Mit den Pfeiltasten geht es durch die Liste.
	 */
	import { beforeNavigate, goto } from '$app/navigation';
	import { page } from '$app/state';
	import { onMount, tick } from 'svelte';
	import { erledigen, erledigt_stand, gesehen, gesehen_stand } from '#lib/abhaken';
	import { aktion } from '#lib/aktion';
	import { ansagen } from '#lib/ansage';
	import Aktionsblatt from '#lib/components/Aktionsblatt.svelte';
	import Ausschnitt from '#lib/components/Ausschnitt.svelte';
	import Blattbild from '#lib/components/Blattbild.svelte';
	import DokumentZeile from '#lib/components/DokumentZeile.svelte';
	import EinkaufListe from '#lib/components/Einkauf.svelte';
	import Formblatt from '#lib/components/Formblatt.svelte';
	import GiroCode from '#lib/components/GiroCode.svelte';
	import Gruppenkopf from '#lib/components/Gruppenkopf.svelte';
	import Seite from '#lib/components/Seite.svelte';
	import Symbol from '#lib/components/Symbol.svelte';
	import ThemenBlatt from '#lib/components/ThemenBlatt.svelte';
	import { zurueck_ins_feld } from '#lib/eingabe';
	import { spuerbar } from '#lib/haptik';
	import { hinweis, hinweis_zeigen } from '#lib/hinweis.svelte';
	import { frisch, nachladen } from '#lib/nachladen';
	import { nach_safari } from '#lib/nach_safari';
	import { neues_ansagen } from '#lib/neues.svelte';
	import { papierkorb } from '#lib/papierkorb';
	import { teilen } from '#lib/teilen';
	import { frist_marke } from '#lib/dokument';
	import { OHNE_LISTE, sachen, type Einkauf } from '#lib/styr';
	import { absender_vom_beleg, beleg_href, BEREICHE, ist_bereich } from '#lib/woher';
	import { tag_schluessel, uhrzeit } from '#lib/zeit';

	let { data } = $props();
	const davor = $derived(data.von.split('?')[0]);
	/** „‹ Ablage“, oder bei der Seite eines Absenders dessen Name, der über der Liste daneben steht. */
	const zurueck_text = $derived(ist_bereich(davor) ? BEREICHE[davor] : (data.liste?.titel ?? 'Zurück'));
	const frist = $derived(data.offen?.faellig ? frist_marke(data.offen.faellig, tag_schluessel(new Date())) : null);
	const ganz = $derived(beleg_href(data.id, data.von).replace('?', '/seiten?'));

	/** Höhe durch Breite je Seite, kommt nach. Bis neue da sind, gelten die alten: Sonst verschwände das Bild bei jeder Live-Meldung für einen Augenblick. */
	let masse = $state.raw<{ id: number; seiten: number[] } | null>(null);
	/** Bleiben sie aus, steht das Bild so lange danach in der Form eines gewöhnlichen Blattes da. */
	const OHNE_MASSE_MS = 4000;
	$effect(() => {
		const id = data.id;
		const setzen = (seiten: number[]) => (masse = { id, seiten });
		const ohne = () => masse?.id === id || setzen([]);
		let gilt = true;
		const uhr = setTimeout(ohne, OHNE_MASSE_MS);
		data.seiten.then(
			(seiten) => gilt && setzen(seiten),
			() => gilt && ohne()
		);
		return () => {
			gilt = false;
			clearTimeout(uhr);
		};
	});
	const seiten = $derived(masse?.id === data.id ? masse.seiten : null);

	/** Was auf einem Kassenbon steht, kommt auch nach, denn dafür fragt Kvit erst Styr. Bis Neues da ist, gilt das Alte. */
	let bon = $state.raw<{ id: number; e: Einkauf | null } | null>(null);
	$effect(() => {
		const [id, kommt] = [data.id, data.einkauf];
		if (!kommt) return void (bon = null);
		let gilt = true;
		void kommt.then(
			(e) => gilt && (bon = { id, e }),
			() => gilt && (bon = { id, e: OHNE_LISTE })
		);
		return () => (gilt = false);
	});
	const einkauf = $derived(bon?.id === data.id ? bon.e : null);
	const einzuraeumen = $derived(einkauf ? einkauf.zeilen.filter((z) => z.stand === 'bereit').length : data.bereit);
	const eingeraeumt = $derived(einkauf ? einkauf.eingeraeumt : data.eingeraeumt);
	/** So lange wartet ein Knopf nach dem Tippen höchstens auf die neue Liste. Styr hat dafür fünf Sekunden (server/styr.ts). */
	const LISTE_MS = 6000;
	/** Lädt neu und wartet auch auf das, was nachkommt. Sonst stünde „Einräumen“ noch einen Augenblick da und ließe sich noch einmal drücken. */
	async function nachladen_mit_liste() {
		await nachladen();
		await Promise.race([data.einkauf?.catch(() => null), new Promise((r) => setTimeout(r, LISTE_MS))]);
	}

	/** Bei welchem Beleg gerade etwas läuft. Wer inzwischen einen anderen offen hat, soll den abhaken können. */
	let laeuft_bei = $state<number | null>(null);
	const beschaeftigt = $derived(laeuft_bei === data.id);
	let code_offen = $state(false);

	/** Die KI liest den ganzen Beleg noch einmal, einen Kassenbon Zeile für Zeile. Der Server hört nach fünf Minuten auf (server/lesen/bon.ts). */
	const LESEN_FRIST_MS = 330_000;
	/** Führt eine Aktion aus und lädt neu. Der Fehler steht als Hinweis unten. */
	async function tun(ziel: string, felder: Record<string, string> = {}, frist?: number): Promise<boolean> {
		const dieser = (laeuft_bei = data.id);
		const r = await aktion(ziel, felder, frist);
		if (!r.ok) hinweis_zeigen({ text: r.fehler });
		await nachladen();
		if (laeuft_bei === dieser) laeuft_bei = null;
		return r.ok;
	}

	/*
	 * Dieselbe Seite zeigt nacheinander verschiedene Belege: über die Liste
	 * daneben, „Ansehen“ oder einen Tipp auf eine Mitteilung. Was man tut, gilt
	 * dem, bei dem man es tat, auch „Rückgängig“ ein paar Sekunden später.
	 * Deshalb hält jede Aktion ihre Nummer fest, bevor sie wartet.
	 */
	const id = $derived(data.id);
	const hier = $derived(`/dokument/${id}`);
	/** Vielleicht hat man ihn eben in der Liste abgehakt und gleich geöffnet. */
	const ruht = $derived(beschaeftigt || !!erledigt_stand(id) || !!gesehen_stand(id));

	/**
	 * Was die Daten noch nicht wissen: Der Haken ist bestätigt, oder es kam keine
	 * Antwort. Ab da steht es hier, und zum Überweisen lädt nichts mehr ein, auch
	 * wenn frische Daten auf sich warten lassen. Sonst zahlte jemand noch einmal.
	 */
	const haken = $derived(erledigt_stand(id));
	const bestaetigt = $derived(haken === 'bestaetigt' || haken === 'weg');
	const code = $derived((!bestaetigt && data.ueberweisung?.code) || null);
	/** Eben berichtigt, und die Angaben zum Überweisen sind noch die von davor. */
	let ueberholt = $state<number | null>(null);
	const gesperrt = $derived(!!haken || ueberholt === id);

	/*
	 * Was die Bänder oben sagen, ist auch zu hören, wenn es dazukommt, während man liest. Beim
	 * eigenen Haken genügt der Hinweis unten, deshalb schweigt „Das ist erledigt.“ ganz. Dass es
	 * unklar ist, sagt er nur, wenn die Antwort ausblieb, und nicht, wenn das Netz weg ist.
	 */
	const zu = () => id;
	const dran = $derived(data.offen?.dran && `${data.offen.dran.name} ist ${code_offen ? 'auch ' : ''}gerade dran.`);
	neues_ansagen(() => data.erledigt?.text, { zu, schon: () => haken });
	neues_ansagen(() => haken === 'unklar' && 'Ob der Haken ankam, ist noch unklar.', { zu, schon: () => hinweis.aktuell?.text.includes('unklar') });
	neues_ansagen(() => dran, { zu });
	neues_ansagen(() => eingeraeumt, { zu, schon: () => beschaeftigt || hinweis.aktuell?.text.includes('eingeräumt') });
	neues_ansagen(() => einkauf?.fehler, { zu });

	const abhaken = (als: 'getan' | 'unnoetig') => void erledigen({ id, name: data.name, aufgabe: data.offen?.aufgabe ?? null }, { als });
	function gesehen_und_zurueck() {
		const [ziel, beleg] = [data.von, hier];
		void gesehen([{ id, name: data.name }], {
			// Wer inzwischen weitergegangen ist, wird nicht zurückgeholt.
			danach: () => (page.url.pathname === beleg ? goto(ziel, { invalidate: ['app:dokumente'] }) : nachladen())
		});
	}
	/** Zu sehen ist das daran, dass sich die Knöpfe ändern. Wer inzwischen woanders ist, hört nichts davon. */
	async function doch_offen(vorgang?: string) {
		const beleg = hier;
		if ((await tun('/offen?/oeffnen', { id: String(id), ...(vorgang && { vorgang }) })) && page.url.pathname === beleg) ansagen('Steht jetzt unter „Offen“.');
	}
	/** Styr bucht dabei jede Zeile einzeln, und dazwischen liegt noch ein Weg. */
	const STYR_FRIST_MS = 25_000;
	/** Was ein Tipp auf „Einräumen“ getan hat (server/bons.ts). */
	type Getan = { gebucht: number; zeilen: number[]; neu: boolean };
	async function einraeumen() {
		const [beleg, dieser] = [hier, (laeuft_bei = data.id)];
		const r = await aktion<Getan>(`${beleg}?/einraeumen`, {}, STYR_FRIST_MS);
		await nachladen_mit_liste();
		if (laeuft_bei === dieser) laeuft_bei = null;
		if (!r.ok) return hinweis_zeigen({ text: r.fehler });
		hinweis_zeigen({ text: r.daten.gebucht ? `${sachen(r.daten.gebucht)} eingeräumt.` : 'War schon alles eingeräumt.', ...(r.daten.gebucht ? { rueckgaengig: () => void ausraeumen(beleg, r.daten) } : {}) });
	}
	/** „Rückgängig“ gilt dem Bon, bei dem getippt wurde, und nur dem, was dieser Tipp getan hat. Ohne `getan` geht alles zurück. */
	async function ausraeumen(beleg = hier, getan?: Getan) {
		const dieser = beleg === hier ? (laeuft_bei = data.id) : null;
		const r = await aktion(`${beleg}?/ausraeumen`, getan ? { zeilen: getan.zeilen.join(), neu: getan.neu ? 'ja' : '' } : {}, STYR_FRIST_MS);
		await nachladen_mit_liste();
		if (laeuft_bei === dieser) laeuft_bei = null;
		hinweis_zeigen({ text: r.ok ? 'Wieder aus dem Vorrat genommen.' : r.fehler });
	}
	let bon_freigeben = $state(false);
	async function artikel_lesen() {
		bon_freigeben = false;
		const beleg = hier;
		ansagen('Kvit liest den Bon.');
		if ((await tun(`${beleg}?/artikel`, {}, LESEN_FRIST_MS)) && page.url.pathname === beleg) ansagen('Fertig gelesen.');
	}
	async function neu_lesen() {
		const beleg = hier;
		ansagen('Kvit liest den Beleg noch einmal.');
		if ((await tun(`${beleg}?/lesen`, {}, LESEN_FRIST_MS)) && page.url.pathname === beleg) ansagen('Fertig gelesen.');
	}

	async function kopieren(was: string, text: string) {
		const beleg = hier;
		try {
			await navigator.clipboard.writeText(text);
			hinweis_zeigen({ text: `${was} kopiert` });
		} catch {
			return hinweis_zeigen({ text: 'Kopieren ging nicht.' });
		}
		if (was === 'IBAN' && data.offen) void aktion(`${beleg}?/dran`, {});
	}
	function code_zeigen() {
		code_offen = true;
		if (dran) ansagen(dran);
		if (data.offen) void aktion(`${hier}?/dran`, {});
	}

	/* --- Durch die Liste daneben -------------------------------------------- */
	const reihe = $derived(data.liste?.gruppen.flatMap((g) => g.zeilen) ?? []);
	let seitenliste = $state<HTMLElement>();
	const in_der_liste = (nr: number) => seitenliste?.querySelector<HTMLElement>(`a[href^="/dokument/${nr}?"]`);
	/** Rollt nur die Liste, und nur, wenn die Zeile sonst nicht zu sehen wäre. `scrollIntoView` nähme die Seite dahinter mit. */
	function hinrollen(zeile: HTMLElement, mitte: boolean) {
		const r = zeile.getBoundingClientRect();
		const [oben, unten] = [60, innerHeight - 20 - r.height];
		if (r.top >= oben && r.top <= unten) return;
		seitenliste!.scrollTop += r.top - (mitte ? (innerHeight - r.height) / 2 : r.top < oben ? oben : unten);
	}
	/**
	 * Geht es zu einem anderen Beleg, bringt die Seite vielleicht ein anderes Stück der Liste mit. Die Zeile, auf die
	 * man tippte, bleibt trotzdem, wo sie ist. Safari kennt dafür kein `overflow-anchor`. Steht sie außerhalb, rollt sie herein.
	 */
	$effect.pre(() => {
		const nr = data.id;
		void data.liste;
		const vorher = in_der_liste(nr)?.getBoundingClientRect().top;
		void tick().then(() => {
			const zeile = in_der_liste(nr);
			if (!zeile || vorher === undefined || !seitenliste?.clientHeight) return;
			seitenliste.scrollTop += zeile.getBoundingClientRect().top - vorher;
			hinrollen(zeile, false);
		});
	});
	/** Liegt sie beim Aufgehen weiter unten, steht sie in der Mitte. */
	onMount(() => {
		const zeile = in_der_liste(id);
		if (zeile && seitenliste?.clientHeight) hinrollen(zeile, true);
	});
	/** Bis wohin die Pfeiltasten schon gelaufen sind, während der Beleg dazu noch lädt. Sonst zählte schnelles Drücken nur einmal. */
	let zielt = $state<number | null>(null);
	let warte: ReturnType<typeof setTimeout> | undefined;
	beforeNavigate(() => {
		// Geht es inzwischen anderswohin, gilt das.
		if (warte) zielt = null;
		clearTimeout(warte);
		warte = undefined;
	});
	function taste(e: KeyboardEvent) {
		if (!['ArrowDown', 'ArrowUp'].includes(e.key) || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.defaultPrevented || !seitenliste?.clientHeight) return;
		if (document.querySelector('dialog[open]') || (e.target as HTMLElement).closest('input, textarea, select, [contenteditable]')) return;
		const jetzt = reihe.findIndex((z) => z.id === (zielt ?? id));
		const naechste = reihe[jetzt + (e.key === 'ArrowDown' ? 1 : -1)];
		if (jetzt < 0 || !naechste) return;
		e.preventDefault();
		const nr = (zielt = naechste.id);
		const zeile = in_der_liste(nr);
		if (zeile) hinrollen(zeile, false);
		clearTimeout(warte);
		// Gehalten läuft nur die Markierung durch die Liste. Geladen wird, wo sie stehen bleibt.
		warte = setTimeout(() => {
			warte = undefined;
			void goto(beleg_href(nr, data.von), { replace: true, reset: false })
				.catch(() => undefined)
				.then(() => zielt === nr && (zielt = null));
		}, e.repeat ? 140 : 0);
	}

	/* --- Themen und Papierkorb ----------------------------------------------- */
	let themen_offen = $state(false);
	let wegwerfen = $state(false);
	async function in_den_papierkorb() {
		wegwerfen = false;
		const [ziel, beleg, d] = [data.von, hier, { id, name: data.name }];
		// Erst zurück zur Liste: Den Beleg gibt es gleich nicht mehr, und die Seite wiche der Fehlerseite.
		if (page.url.pathname === beleg) await goto(ziel);
		await papierkorb([d]);
	}

	/* --- Angaben berichtigen ------------------------------------------------ */
	/** Absender, Art und Datum führt Paperless, und darauf wartet Kvit hier. */
	const AENDERN_FRIST_MS = 45_000;
	type Feld = 'titel' | 'absender' | 'art' | 'datum' | 'betrag' | 'faellig';
	const TITEL: Record<Feld, string> = { titel: 'Titel', absender: 'Absender', art: 'Art', datum: 'Datum', betrag: 'Betrag', faellig: 'Fällig am' };
	let feld = $state<Feld | null>(null);
	/** Der wievielte Entwurf offen ist. Dasselbe Feld noch einmal ist ein neuer. */
	let entwurf = 0;
	/** Was beim Öffnen im Feld stand. */
	let vorher = '';
	let letztes = $state<Feld>('absender');
	let wert = $state('');
	let meldung = $state<string | null>(null);

	/* Ein Blatt gehört zu dem Beleg, bei dem es aufging. Steht ein anderer da, geht es zu: Sonst landete der getippte Betrag beim falschen. */
	$effect.pre(() => {
		void id;
		feld = null;
		code_offen = themen_offen = wegwerfen = bon_freigeben = false;
	});
	// Hat inzwischen jemand überwiesen, ist der GiroCode weg. Nimmt er es zurück, soll er nicht von selbst wieder aufspringen.
	$effect(() => {
		if (!code || gesperrt) code_offen = false;
	});

	const angaben = $derived(
		(
			[
				['titel', data.angaben.titel],
				['absender', data.angaben.absender],
				['art', data.angaben.art],
				['datum', data.angaben.datum_text],
				...(data.angaben.ohne_betrag ? [] : [['betrag', data.angaben.betrag_text]]),
				...(data.offen || data.angaben.faellig ? [['faellig', data.angaben.faellig_text]] : [])
			] as [Feld, string | null][]
		).map(([f, text]) => ({ f, text }))
	);
	function aendern(f: Feld) {
		entwurf++;
		feld = letztes = f;
		meldung = null;
		const a = data.angaben;
		wert = vorher = f === 'betrag' ? (a.betrag === null ? '' : a.betrag.toFixed(2).replace('.', ',')) : (a[f] ?? '');
	}
	/** `halb`: Von einem Datum fehlt noch ein Teil. Der Browser meldet es als leer, und die Frist wäre weg. */
	async function sichern(halb = false) {
		if (!feld || beschaeftigt) return;
		if (halb) return void (meldung = 'Das Datum ist nicht vollständig.');
		// Nichts geändert: Hat es inzwischen jemand anderes berichtigt, soll das nicht wieder weg sein.
		if (wert.trim() === vorher) return void (feld = null);
		const nr = (laeuft_bei = id);
		const [beleg, name, dieser] = [hier, data.name, entwurf];
		const r = await aktion(`${beleg}?/aendern`, { [feld]: wert }, AENDERN_FRIST_MS);
		if (laeuft_bei === nr) laeuft_bei = null;
		/** Inzwischen kann das Blatt zu sein, oder schon wieder offen, für einen anderen Beleg, ein anderes Feld oder noch einmal dasselbe. */
		const noch_da = feld !== null && entwurf === dieser;
		if (r.ok) {
			if (noch_da) feld = null;
			ueberholt = nr;
			await frisch();
			if (ueberholt === nr) ueberholt = null;
			return;
		}
		// Ist das Blatt schon zu, stünde die Meldung nirgends, und die Änderung schiene gesichert.
		if (noch_da) meldung = r.fehler;
		else hinweis_zeigen({ text: `${name}: ${r.fehler}` });
		if (r.netz) await nachladen();
	}
	const vorschlaege = $derived(
		letztes === 'absender' && wert.trim().length > 0 && wert !== data.angaben.absender
			? data.wahl.absender.filter((a) => a.toLocaleLowerCase('de').includes(wert.trim().toLocaleLowerCase('de'))).slice(0, 6)
			: []
	);
</script>

<svelte:head><title>{data.name} – Kvit</title></svelte:head>
<svelte:window onkeydown={taste} />

<div class="rahmen" class:mit-liste={!!data.liste?.gruppen.length}>
{#if data.liste?.gruppen.length}
	<aside class="nachbarn" aria-label={data.liste.titel} bind:this={seitenliste}>
		<p class="listentitel">{data.liste.titel}</p>
		{#each data.liste.gruppen as g (g.name)}
			<section class="gruppe">
				<!-- Aus der Ablage steht hier nur ein Stück: Eine Zahl daneben wäre falsch. -->
				{#if davor === '/ablage' || !ist_bereich(davor)}<h2 class="kopf">{g.name}</h2>{:else}<Gruppenkopf titel={g.name} zahl={g.zeilen.length} />{/if}
				<ul class="liste" style:--trenner-links="64px">
					{#each g.zeilen as z (z.id)}<li><DokumentZeile {z} von={data.von} gewaehlt={z.id === (zielt ?? data.id)} /></li>{/each}
				</ul>
			</section>
		{/each}
	</aside>
{/if}
<Seite breit zurueck={{ href: data.von, text: zurueck_text }}>
	<!-- `key`, hier und unten: Kommt ein anderer Beleg, während der Finger auf einem Knopf liegt, gälte das Loslassen sonst dem neuen. -->
	{#snippet rechts()}
		{#key data.id}<button type="button" class="leistenknopf" aria-label="Teilen" onclick={() => void teilen([{ id, name: data.name, unter: data.unter }])}><Symbol name="teilen" groesse="1.35em" /></button>{/key}
	{/snippet}

	<h1>{data.name}</h1>
	<p class="unter">
		{data.unter}{#if data.marke}, <span class={data.marke.ton}>{data.marke.text === 'Abbuchung' ? 'wird abgebucht' : data.marke.text}</span>{:else if frist}, <span class={frist.ton}>{frist.text === 'heute' || frist.text === 'morgen' ? `${frist.text} fällig` : frist.ton === 'rot' ? `${frist.text} fällig` : frist.text}</span>{/if}
	</p>

	{#if data.erledigt}
		<p class="band gut"><Symbol name="erledigt" gefuellt groesse="1.3em" /><span>{data.erledigt.text}</span></p>
	{:else if bestaetigt}
		<p class="band gut gleich"><Symbol name="erledigt" gefuellt groesse="1.3em" /><span>Das ist erledigt.</span></p>
	{:else if haken === 'unklar'}
		<p class="band warnung"><Symbol name="info" groesse="1.3em" /><span>Ob der Haken ankam, ist noch unklar.</span></p>
	{/if}
	{#if data.offen?.dran}
		<p class="band warnung"><Symbol name="person" gefuellt groesse="1.3em" /><span>{data.offen.dran.name} ist seit {uhrzeit(data.offen.dran.seit)} gerade dran.</span></p>
	{/if}
	{#if eingeraeumt}
		<p class="band gut"><Symbol name="erledigt" gefuellt groesse="1.3em" /><span>{eingeraeumt}</span></p>
	{/if}
	{#if data.doppelt}
		<p class="band">
			<Symbol name="info" groesse="1.3em" />
			<span>Diese Rechnung kam schon am {data.doppelt.am}{data.doppelt.bezahlt ? ' und ist erledigt' : ''}. <a href={beleg_href(data.doppelt.id, data.von)}>Ansehen</a></span>
		</p>
	{/if}

	<div class="spalten">
	<div class="original">
		{#if seiten}
			<a class="ganz" href={ganz} aria-label="Dokument vergrößern"><Blattbild id={data.id} seite={1} hochkant={seiten[0] ?? 1.414} stellen={data.stellen} /></a>
			{#if seiten.length > 1}<p class="fuss">Seite 1 von {seiten.length}</p>{/if}
		{/if}
	</div>
	<!-- `aria-busy`: Gleich ändern sich die Knöpfe. So lange wartet, was dazu angesagt wird (lib/ansage.ts). -->
	<div class="daten" aria-busy={!!haken && haken !== 'unklar'}>
	{#key data.id}
	<div class="nur-schmal">
		<Ausschnitt id={data.id} stellen={data.stellen} seiten={seiten ?? []} href={ganz} />
	</div>

	<div class="knoepfe">
		{#if einzuraeumen && !data.offen}
			<button type="button" class="voll" use:spuerbar aria-disabled={ruht} onclick={() => ruht || void einraeumen()}><Symbol name="haken" groesse="1.15em" />Einräumen</button>
			{#if !data.gesehen}
				<button type="button" class="ton" use:spuerbar aria-disabled={ruht} onclick={() => ruht || gesehen_und_zurueck()}>Gesehen</button>
			{/if}
		{:else if data.offen}
			<button type="button" class="voll" use:spuerbar aria-disabled={ruht} onclick={() => ruht || abhaken('getan')}>
				<Symbol name="haken" groesse="1.15em" />{data.offen.aufgabe === 'ueberweisen' ? 'Überwiesen' : 'Erledigt'}
			</button>
			{#if code}
				<button type="button" class="ton nur-schmal" disabled={gesperrt} onclick={code_zeigen}><Symbol name="code" groesse="1.15em" />GiroCode</button>
			{/if}
		{:else}
			{#if !data.gesehen}
				<button type="button" class="voll" use:spuerbar aria-disabled={ruht} onclick={() => ruht || gesehen_und_zurueck()}><Symbol name="haken" groesse="1.15em" />Gesehen</button>
			{:else}
				<a class="ton" href={ganz}><Symbol name="blatt" groesse="1.15em" />Ansehen</a>
			{/if}
		{/if}
		{#if data.link}
			<a class="ton" href={data.link} target="_blank" rel="noreferrer" onclick={nach_safari}><Symbol name="extern" groesse="1.15em" />Paperless</a>
		{:else}
			<a class="ton" href={`${hier}/datei?original=1`} target="_blank" rel="noreferrer"><Symbol name="extern" groesse="1.15em" />Original</a>
		{/if}
	</div>

	{#if einkauf}
		<EinkaufListe id={data.id} e={einkauf} von={data.von} />
	{:else if data.einkauf}
		<section class="gruppe gleich">
			<h2>Für den Vorrat</h2>
			<div class="liste warten"><p>Styr sieht nach …</p></div>
		</section>
	{:else if data.artikel_satz}
		<section class="gruppe gleich">
			<h2>Für den Vorrat</h2>
			<div class="liste warten"><p>{data.artikel_satz}</p></div>
		</section>
	{/if}

	{#if data.ueberweisung}
		{@const u = data.ueberweisung}
		<section class="gruppe">
			<h2>Überweisung</h2>
			<ul class="liste felder" style:--trenner-links="16px">
				{#snippet zeile(name: string, text: string | null, kopie: string | null)}
					<li>
						<button type="button" class="zeile" disabled={!kopie || gesperrt} aria-label="{name} kopieren: {text ?? 'nicht gelesen'}" onclick={() => void kopieren(name, kopie!)}>
							<span class="was">{name}</span><span class="wert">{text ?? 'nicht gelesen'}</span>{#if kopie}<span class="kopie"><Symbol name="kopieren" groesse="1.2em" /></span>{/if}
						</button>
					</li>
				{/snippet}
				{@render zeile('Empfänger', u.empfaenger, u.empfaenger)}
				{@render zeile('IBAN', u.iban_text, u.iban)}
				{@render zeile('Betrag', u.betrag_text, u.betrag_kopie)}
				{@render zeile('Zweck', u.zweck, u.zweck)}
			</ul>
			{#if u.vergleich === 'gleich'}
				<p class="fuss pruefung gleich"><Symbol name="sicher" gefuellt groesse="1.25em" /><span>Dieselbe IBAN wie {u.zuletzt ? `auf dem Beleg vom ${u.zuletzt}` : 'früher bei diesem Absender'}</span></p>
			{:else if u.vergleich === 'anders'}
				<p class="fuss pruefung anders"><Symbol name="warnung" gefuellt groesse="1.25em" /><span>Andere IBAN als {u.zuletzt ? `auf dem Beleg vom ${u.zuletzt}` : 'früher bei diesem Absender'}. Vor dem Überweisen prüfen.</span></p>
			{:else if u.vergleich === 'erste'}
				<p class="fuss pruefung"><Symbol name="info" groesse="1.25em" /><span>Erste Rechnung mit IBAN von diesem Absender</span></p>
			{/if}
		</section>
	{/if}

	{#if code}
		<section class="gruppe nur-breit">
			<h2>GiroCode</h2>
			<div class="liste code" class:gesperrt>
				<svg viewBox="-3 -3 {code.n + 6} {code.n + 6}" shape-rendering="crispEdges" role="img" aria-label="GiroCode für {data.name}"><rect x="-3" y="-3" width={code.n + 6} height={code.n + 6} fill="#fff" /><path d={code.pfad} fill="#000" /></svg>
				<p>Mit der Banking-App am iPhone scannen, dann ist alles ausgefüllt.</p>
			</div>
		</section>
	{/if}

	{#if data.zweifel.length}
		<section class="gruppe">
			<div class="liste zweifel">
				{#each data.zweifel as z (z)}<p>{z}</p>{/each}
			</div>
		</section>
	{/if}

	<section class="gruppe">
		<h2>Angaben</h2>
		<ul class="liste felder" style:--trenner-links="16px">
			{#snippet angabe(name: string, text: string | null, leer: string, bearbeiten: (() => void) | null)}
				{#snippet inhalt()}
					<span class="was">{name}</span><span class="wert" class:leer={!text}>{text ?? leer}</span>
				{/snippet}
				<li>
					{#if bearbeiten}
						<button type="button" class="zeile" aria-label="{name} ändern: {text ?? 'leer'}" onclick={bearbeiten}>
							{@render inhalt()}<span class="winkel"><Symbol name="winkel-rechts" groesse="0.9em" /></span>
						</button>
					{:else}
						<div class="zeile">{@render inhalt()}</div>
					{/if}
				</li>
			{/snippet}
			{#each angaben as { f, text } (f)}
				{@const lokal = data.fuehrt && (f === 'betrag' || f === 'faellig')}
				{@render angabe(TITEL[f], text, f === 'betrag' ? 'keiner' : 'fehlt', data.nur_lesen && !lokal ? null : () => aendern(f))}
			{/each}
			{@render angabe('Themen', data.dazu.themen.map((t) => t.name).join(', ') || null, 'keins', data.nur_lesen ? null : () => (themen_offen = true))}
		</ul>
		{#if data.nur_lesen}
			<p class="fuss">
				Nur lesen ist eingeschaltet. Das Dokument bleibt in Paperless unverändert.
				{#if data.einkauf}Beim Einräumen kann Kvit den Vorrat und die Einkaufsliste in Styr ändern.{/if}
			</p>
		{:else}
			<p class="fuss">Stimmt etwas nicht, tippst du es an. Paperless bekommt die Korrektur gleich mit.</p>
		{/if}
	</section>

	{#if data.dazu.absender || data.dazu.themen.length}
		<section class="gruppe">
			<h2>Mehr davon</h2>
			<ul class="liste" style:--trenner-links="52px">
				{#if data.dazu.absender}
					{@const a = data.dazu.absender}
					<li>
						<a class="zeile" href={absender_vom_beleg(a.schluessel, id, data.von)} aria-label="Alles von {a.name}, {a.zahl.toLocaleString('de-DE')} Dokumente">
							<span class="geraet-symbol"><Symbol name="ablage" gefuellt groesse="1.2em" /></span>
							<span class="inhalt"><span class="haupt">Alles von {a.name}</span></span><span class="wert">{a.zahl.toLocaleString('de-DE')}</span><span class="winkel"><Symbol name="winkel-rechts" groesse="0.9em" /></span>
						</a>
					</li>
				{/if}
				{#each data.dazu.themen as t (t.wert)}
					<li>
						<a class="zeile" href="/ablage?thema={t.wert}" aria-label="Thema {t.name}, {t.zahl === 1 ? 'ein Dokument' : `${t.zahl.toLocaleString('de-DE')} Dokumente`}">
							<span class="geraet-symbol"><Symbol name="thema" gefuellt groesse="1.2em" /></span>
							<span class="inhalt"><span class="haupt">Thema {t.name}</span></span><span class="wert">{t.zahl.toLocaleString('de-DE')}</span><span class="winkel"><Symbol name="winkel-rechts" groesse="0.9em" /></span>
						</a>
					</li>
				{/each}
			</ul>
		</section>
	{/if}

	<div class="weiteres">
		{#if data.fuehrt}
			{#if data.offen}
				<button type="button" class="textknopf" aria-disabled={ruht} onclick={() => ruht || abhaken('unnoetig')}>
					{data.offen.aufgabe === 'ueberweisen' ? 'Muss ich nicht überweisen' : 'Nichts zu tun'}
				</button>
			{:else if data.erledigt}
				<button type="button" class="textknopf" aria-disabled={ruht} onclick={() => ruht || void doch_offen(data.erledigt!.vorgang)}>Doch noch offen</button>
			{:else}
				<button type="button" class="textknopf" aria-disabled={ruht} onclick={() => ruht || void doch_offen()}>Muss ich noch überweisen</button>
			{/if}
			{#if einkauf?.eingeraeumt}<button type="button" class="textknopf" aria-disabled={ruht} onclick={() => ruht || void ausraeumen()}>Einräumen zurücknehmen</button>{/if}
			{#if data.artikel_lesen}<button type="button" class="textknopf" aria-disabled={ruht} onclick={() => ruht || (data.ki_nur_bons && data.ki ? (bon_freigeben = true) : void artikel_lesen())}>Artikel lesen</button>{/if}
			<button type="button" class="textknopf" aria-disabled={ruht} onclick={() => ruht || void neu_lesen()}>{beschaeftigt ? 'Einen Moment …' : 'Noch einmal lesen'}</button>
		{/if}
		{#if !data.nur_lesen && !data.offen}<button type="button" class="textknopf rot" onclick={() => (wegwerfen = true)}>In den Papierkorb</button>{/if}
	</div>
	{/key}
	</div>
	</div>
</Seite>
</div>

{#if code && data.ueberweisung}
	<GiroCode bind:offen={code_offen} {code} name={data.name} betrag={data.ueberweisung.betrag_text} dran={data.offen?.dran?.name ?? null} />
{/if}

<Formblatt offen={feld !== null} ruht="unveraendert" tippen={['betrag', 'absender', 'titel'].includes(letztes)} titel={TITEL[letztes]} klein onschliessen={() => (feld = null)}>
	{#snippet links()}<button type="button" class="kopfknopf" onclick={() => (feld = null)}>Abbrechen</button>{/snippet}
	{#snippet rechts()}<button type="submit" form="aendern" class="kopfknopf fett" aria-disabled={beschaeftigt}>Sichern</button>{/snippet}
	<!-- `novalidate`: WebKit hält ein geleertes Datum für ungültig und schickt dann nichts ab, ohne es zu sagen. -->
	<form
		id="aendern"
		novalidate
		oninput={() => (meldung = null)}
		onsubmit={(e) => {
			e.preventDefault();
			void sichern(e.currentTarget.querySelector('input')?.validity.badInput);
		}}
	>
		<div class="blatt-karte">
			<label class="blatt-zeile">
				{#if letztes === 'art'}
					<span>Art</span>
					<select bind:value={wert}>
						{#each data.wahl.arten as a (a)}<option>{a}</option>{/each}
					</select>
				{:else if letztes === 'datum' || letztes === 'faellig'}
					<span>{TITEL[letztes]}</span>
					<input type="date" bind:value={wert} />
				{:else if letztes === 'betrag'}
					<span>Betrag</span>
					<input class="blatt-feld" type="text" inputmode="decimal" bind:value={wert} placeholder="0,00" autocomplete="off" />
				{:else}
					<!-- Ein Absender oder Titel kann lang sein, er bekommt die ganze Zeile. -->
					<span class="nur-vorlesen">{TITEL[letztes]}</span>
					<input class="blatt-feld links" type="text" bind:value={wert} autocomplete="off" autocorrect="off" spellcheck="false" />
				{/if}
			</label>
		</div>
		{#if vorschlaege.length}
			<ul class="liste vorschlaege" style:--trenner-links="16px">
				{#each vorschlaege as v (v)}<li><button type="button" class="zeile" onclick={(e) => ((wert = v), zurueck_ins_feld(e.currentTarget.closest('form')?.querySelector('input')))}>{v}</button></li>{/each}
			</ul>
		{/if}
		{#if meldung}<p class="blatt-fussnote blatt-fehler" role="alert">{meldung}</p>{/if}
		{#if letztes === 'faellig'}<p class="blatt-fussnote">Kvit erinnert drei Tage vorher, am Tag davor und wenn die Frist vorbei ist. Ohne Frist nach zehn Tagen.</p>{/if}
	</form>
</Formblatt>

<ThemenBlatt offen={themen_offen} dokumente={[{ id }]} onschliessen={() => (themen_offen = false)} />
<Aktionsblatt
	offen={bon_freigeben}
	nachricht={`Ist das ein Kassenbon? Reicht der Paperless-Text nicht aus, sendet Kvit die Seiten als Bild, den Titel und die Lebensmittelnamen aus Styr an ${data.ki === 'Eigener Server' ? 'deinen KI-Server' : data.ki}.`}
	aktionen={[{ text: 'Artikel lesen lassen', tun: () => void artikel_lesen() }]}
	onabbrechen={() => (bon_freigeben = false)}
/>
<Aktionsblatt
	offen={wegwerfen}
	nachricht="Das Dokument kommt in den Papierkorb von Paperless. Dort lässt es sich noch eine Weile zurückholen."
	aktionen={[{ text: 'In den Papierkorb', zerstoerend: true, tun: () => void in_den_papierkorb() }]}
	onabbrechen={() => (wegwerfen = false)}
/>

<style>
	.nachbarn,
	.original,
	.nur-breit {
		display: none;
	}
	.code {
		display: grid;
		justify-items: center;
		padding: var(--raum-3);
		text-align: center;
	}
	.code svg {
		width: 168px;
	}
	.code.gesperrt svg {
		opacity: 0.08;
	}
	/* Wie im Blatt (GiroCode.svelte): dunkel auf hell, auch mit „Farben umkehren“. */
	@media (inverted-colors) {
		.code svg {
			filter: invert(1);
		}
	}
	/* Meist sind die Daten im nächsten Augenblick da und sagen es genauer. Der Platz ist dann schon da, und nichts rückt zweimal. */
	.gleich {
		animation: gleich 0s 0.6s both;
	}
	@keyframes gleich {
		from {
			visibility: hidden;
		}
	}
	.code p {
		margin: 6px 0 0;
		font-size: var(--fussnote);
		color: var(--text-zweit);
	}
	h1 {
		margin: 0;
		font-size: var(--titel-1);
		line-height: 1.2;
		letter-spacing: -0.01em;
		overflow-wrap: anywhere;
	}
	.unter {
		margin: 3px 0 var(--raum-4);
		font-size: var(--unterzeile);
		color: var(--text-zweit);
		/* „Scan_2026-12-23_Rechnung…“ schöbe sonst die Spalte mit der IBAN aus dem Bild. */
		overflow-wrap: anywhere;
	}
	.or {
		color: var(--schwere-warnung);
		font-weight: 600;
	}
	.rot {
		color: var(--schwere-kritisch);
		font-weight: 600;
	}
	.gut {
		color: var(--schwere-behoben);
	}
	.gut span {
		color: var(--text);
	}
	.leistenknopf {
		display: grid;
		place-items: center;
		width: var(--treffflaeche);
		height: var(--treffflaeche);
		padding: 0;
		border: 0;
		background: none;
		color: var(--akzent);
		cursor: pointer;
	}
	.knoepfe {
		display: flex;
		flex-wrap: wrap;
		gap: 10px;
		margin: 14px 0 var(--raum-5);
	}
	.knoepfe > * {
		flex: 1 1 7.5em;
	}
	.felder button.zeile {
		cursor: pointer;
		font: inherit;
	}
	.felder button.zeile:disabled {
		cursor: default;
	}
	.was {
		flex: none;
		font-size: var(--unterzeile);
		color: var(--text-zweit);
	}
	.felder .wert {
		flex: 1;
		min-width: 0;
		max-width: none;
		color: var(--text);
		text-align: right;
		overflow-wrap: anywhere;
		font-variant-numeric: tabular-nums;
	}
	.felder .wert.leer {
		color: var(--text-zweit);
	}
	.geraet-symbol {
		flex: none;
		display: grid;
		justify-items: center;
		width: 1.5em;
		color: var(--akzent);
	}
	.kopie {
		flex: none;
		color: var(--akzent);
	}
	/* Passt das längste Wort nicht neben die Bezeichnung, steht der Wert darunter, ab „AX1“ immer (app.css, „Große Schrift“). */
	.felder .zeile {
		flex-wrap: wrap;
		row-gap: 2px;
	}
	.felder .wert {
		flex-basis: min-content;
		overflow-wrap: break-word;
	}
	@container style(--ab-ax1: 1px) {
		.felder .was {
			flex: 1 1 100%;
		}
		.felder .wert {
			text-align: left;
		}
	}
	.pruefung {
		display: flex;
		gap: 6px;
		align-items: flex-start;
	}
	.pruefung.gleich :global(svg) {
		color: var(--schwere-behoben);
	}
	.pruefung.anders {
		color: var(--schwere-warnung);
		font-weight: 600;
	}
	.warten {
		padding: var(--raum-3) var(--raum-4);
		font-size: var(--unterzeile);
		color: var(--text-zweit);
	}
	.warten p {
		margin: 0;
	}
	.zweifel {
		padding: var(--raum-3) var(--raum-4);
		font-size: var(--unterzeile);
	}
	.zweifel p {
		margin: 0;
		overflow-wrap: anywhere;
	}
	.zweifel p + p {
		margin-top: 6px;
	}
	.textknopf.rot {
		font-weight: 400;
	}
	.weiteres {
		margin: calc(-1 * var(--raum-2)) 0 var(--raum-5);
	}
	.vorschlaege {
		margin-top: var(--raum-3);
	}
	.vorschlaege button {
		font: inherit;
		color: var(--text);
		cursor: pointer;
	}

	@media (min-width: 1100px) and (min-height: 500px) {
		.mit-liste {
			display: grid;
			grid-template-columns: 336px minmax(0, 1fr);
		}
		.nachbarn {
			display: block;
			position: sticky;
			top: 0;
			height: 100dvh;
			box-sizing: border-box;
			overflow-y: auto;
			padding: var(--rand-oben) var(--raum-4) var(--raum-5);
			border-right: 1px solid var(--linie);
		}
		.listentitel {
			margin: 6px 0 var(--raum-4);
			font-size: 1.65em;
			font-weight: 700;
			line-height: 1.2;
		}
		.spalten {
			display: grid;
			grid-template-columns: minmax(0, 1fr) 316px;
			gap: var(--raum-5);
			align-items: start;
		}
		.original {
			display: block;
			position: sticky;
			top: calc(var(--rand-oben) + var(--treffflaeche));
		}
		.ganz {
			display: block;
			cursor: zoom-in;
		}
		.nur-schmal {
			display: none;
		}
		.nur-breit {
			display: block;
		}
		.knoepfe {
			margin-top: 0;
		}
		/* In der schmalen Spalte steht die Bezeichnung über dem Wert. */
		.felder .zeile {
			display: grid;
			grid-template-columns: minmax(0, 1fr) auto;
			gap: 0 var(--raum-2);
		}
		.felder .was {
			grid-column: 1;
			font-size: var(--fussnote);
		}
		.felder .wert {
			grid-column: 1;
			text-align: left;
			font-size: var(--hinweis);
		}
		.felder .kopie,
		.felder .winkel {
			grid-column: 2;
			grid-row: 1 / 3;
			align-self: center;
		}
	}

	/* Auf Papier die Angaben, ohne die Liste daneben und ohne das große Bild: Das Original druckt man aus Paperless. */
	@media print {
		.mit-liste,
		.spalten {
			display: block;
		}
		.nachbarn,
		.original {
			display: none;
		}
	}
</style>
