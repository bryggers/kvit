<script lang="ts">
	/**
	 * Rahmen: fünf Bereiche in einer Tab-Leiste (tab-bars.md): Neu, Offen,
	 * Ablage, Ausgaben und Suche. Einstellungen hängen am Profilbild oben
	 * rechts der Seiten (am iPhone als Blatt), nicht als Tab.
	 *
	 * Am iPhone schwebt die Leiste als Kapsel über dem Inhalt (Glas), die Suche
	 * daneben als eigener Kreis, wie in iOS 27. Noch ein Tipp darauf führt ins
	 * Feld. Wird ausgewählt (lib/auswahl.svelte.ts), macht beides der Leiste
	 * mit dem Platz, was sich mit den Dokumenten tun lässt. Ab
	 * 768 × 500 px steht eine feste Seitenleiste an der Kante: bis 1099 px
	 * schmal mit Symbol und kleinem Namen, darüber 240 px mit Namen,
	 * einklappbar (ctrl ⌘ S, Cookie `kvit_seitenleiste`). Unten das Profil,
	 * das die Einstellungen als Seite öffnet.
	 *
	 * Damit es sich flüssig anfühlt:
	 * - Der Tab springt beim Tippen um, nicht erst, wenn der Server
	 *   geantwortet hat (`navigating.to`), und die Linse gleitet hin.
	 * - Daten laden schon beim Aufsetzen des Fingers (app.html), der Code
	 *   aller Bereiche gleich nach dem Start.
	 * - Ein Beleg schiebt sich von rechts herein, Zurück schiebt zurück
	 *   (lib/uebergang.ts).
	 * - Der gewählte Tab noch einmal: nach oben bzw. zurück an den Anfang.
	 * - Die Kapsel wird beim Runterscrollen kleiner (lib/kapsel.ts), der
	 *   Inhalt läuft unten weich aus.
	 *
	 * Live: Ein Ereigniskanal (`/live`) meldet Änderungen, dann lädt die
	 * Seite ihre Daten neu (lib/nachlader.ts). Kommt die App aus dem
	 * Hintergrund, ebenso. Dabei verschwinden Mitteilungen zu allem, was
	 * inzwischen abgehakt ist.
	 */
	import '../app.css';
	import { flushSync, onMount, untrack } from 'svelte';
	import { fly } from 'svelte/transition';
	import { navigating, page } from '$app/state';
	import { afterNavigate, beforeNavigate, goto, onNavigate, preloadCode } from '$app/navigation';
	import Symbol from '#lib/components/Symbol.svelte';
	import Aktualisieren from '#lib/components/Aktualisieren.svelte';
	import Auswahlleiste from '#lib/components/Auswahlleiste.svelte';
	import Hinweis from '#lib/components/Hinweis.svelte';
	import HinzufuegenBlatt from '#lib/components/HinzufuegenBlatt.svelte';
	import EinstellungenBlatt from '#lib/components/EinstellungenBlatt.svelte';
	import Klopft from '#lib/components/Klopft.svelte';
	import Plakette from '#lib/components/Plakette.svelte';
	import { nach_tipp_sehen } from '#lib/angetippt';
	import { auswahl } from '#lib/auswahl.svelte';
	import { aufgesetzt, doppelklick, gehalten } from '#lib/doppelklick';
	import { nicht_oeffnen } from '#lib/fallen';
	import { suchziel } from '#lib/eingabe';
	import { fokus_bewahren } from '#lib/fokus';
	import { bereich_getippt, bewegung_zu_ende, laeuft, tipp_weiterreichen, uebergang } from '#lib/uebergang';
	import { verlasse, wieder_da, wo_war, zurueck_zur_liste } from '#lib/wo_war';
	import { ort as ort_von } from '#lib/ebenen';
	import { fahrt } from '#lib/fahrt';
	import { zeile_halten, zeile_loslassen } from '#lib/zeile';
	import { merken, verlassen } from '#lib/verlauf.svelte';
	import { neue_fassung } from '#lib/neue_fassung';
	import { blaetter_zu, blatt_zuerst, ueber_den_einstellungen } from '#lib/zurueck';
	import { kapsel_gross, kapsel_rollen } from '#lib/kapsel';
	import { erreichbar } from '#lib/erreichbar';
	import { nur_gemeintes } from '#lib/gemeint';
	import { hinweis_zeigen } from '#lib/hinweis.svelte';
	import { leitung } from '#lib/leitung';
	import { mitteilungen_aufraeumen, zahl_am_symbol } from '#lib/mitteilungen';
	import { gemeldet, gewechselt, verpasst } from '#lib/nachladen';
	import { keine_verbindung } from '#lib/netz';
	import { neues_ansagen } from '#lib/neues.svelte';
	import { geht_los, seite_da, start_merken, wechsel_absichern } from '#lib/seitenwechsel';
	import { begleiten } from '#lib/still';
	import type { Symbolname } from '#lib/symbole';
	import { bereich_von } from '#lib/woher';
	import { zeitpunkt } from '#lib/zeit';

	let { data, children } = $props();

	const TABS: { href: string; text: string; symbol: Symbolname }[] = [
		{ href: '/neu', text: 'Neu', symbol: 'neu' },
		{ href: '/offen', text: 'Offen', symbol: 'offen' },
		{ href: '/ablage', text: 'Ablage', symbol: 'ablage' },
		{ href: '/ausgaben', text: 'Ausgaben', symbol: 'ausgaben' },
		{ href: '/suche', text: 'Suche', symbol: 'suche' }
	];

	const ohne_leiste = $derived(['/abgemeldet', '/home-assistant'].includes(page.url.pathname) || !data.benutzer);

	/** Zu welchem Tab gehört eine Adresse? Ein Beleg zu dem, von dem man kam. */
	const tab_von = (url: { pathname: string; search: string }): string | undefined => bereich_von(url.pathname + url.search) ?? undefined;
	// Schon während des Ladens das Ziel zeigen: Der Finger soll sofort sehen,
	// dass der Tipp ankam.
	const aktiver_tab = $derived(tab_von(navigating.to?.url ?? page.url));
	const stelle = $derived(TABS.findIndex((t) => t.href === aktiver_tab));
	const SUCHE = TABS.length - 1;

	/*
	 * Seitenleiste ab 1100 px offen oder eingeklappt; das Gerät merkt es
	 * sich im Cookie, damit die Seite gleich richtig erscheint.
	 */
	let seitenleiste = $state<'auf' | 'zu'>(untrack(() => data.seitenleiste) === 'zu' ? 'zu' : 'auf');
	const breit = () => matchMedia('(min-width: 1100px) and (min-height: 500px)').matches;

	function seitenleiste_umschalten() {
		const neu = seitenleiste === 'auf' ? 'zu' : 'auf';
		const sicher = location.protocol === 'https:' ? '; secure' : '';
		document.cookie = `kvit_seitenleiste=${neu}; path=/; max-age=31536000; samesite=lax${sicher}`;
		const doc = document as Document & { startViewTransition?: (f: () => void) => unknown };
		if (!doc.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) {
			seitenleiste = neu;
			return;
		}
		doc.startViewTransition(() => flushSync(() => (seitenleiste = neu)));
	}

	const in_einstellungen = $derived(page.url.pathname.startsWith('/einstellungen'));

	beforeNavigate((weg) => {
		if (!blatt_zuerst(weg)) neue_fassung(weg, erreichbar);
	});
	beforeNavigate((weg) => {
		zeile_halten(weg);
		if (weg.from) verlasse(tab_von(weg.from.url), ort_von(weg.from.url) + weg.from.url.search);
	});
	/* Einen Augenblick später: Erst dann hört SvelteKit auf Verweise. */
	onMount(() => void setTimeout(() => window.nachholen?.()));
	onMount(() => {
		window.addEventListener('popstate', ueber_den_einstellungen, true);
		return () => window.removeEventListener('popstate', ueber_den_einstellungen, true);
	});

	onNavigate((nav) => {
		verlassen(!!page.state.einstellungen);
		// Das ganze Dokument geht oben auf. Steht der Betrag auf einer späteren Seite, wäre dort nichts von ihm zu sehen.
		return uebergang(nav, (n, wohin) => fahrt(n, wohin, (bild) => bild.endsWith(':1')));
	});
	afterNavigate((nav) => {
		zeile_loslassen(nav);
		const y = nav.to && wieder_da(ort_von(nav.to.url));
		if (y) window.scrollTo(0, y);
		const { from, to } = nav;
		merken(nav);
		gewechselt();
		if (to) seite_da(to.url);
		if (from?.url.pathname !== to?.url.pathname) void bewegung_zu_ende().then(() => (kapsel = kapsel_gross(window.scrollY)));
	});

	/** Der gewählte Tab noch einmal: aus der Tiefe an den Anfang, oben nach oben (tab-bars.md). */
	function tab_tippen(e: MouseEvent, ziel: string) {
		if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
		bereich_getippt(ziel, aktiver_tab === ziel);
		if (aktiver_tab !== ziel) {
			// Dorthin, wo man in diesem Bereich zuletzt war.
			const s = wo_war(ziel);
			if (!s) return;
			e.preventDefault();
			zurueck_zur_liste(s.href);
			// Vielleicht gibt es sie inzwischen nicht mehr, dann an den Anfang des Bereichs.
			void goto(s.href).then(() => (page.error ? goto(ziel, { replace: true }) : window.scrollTo(0, s.y)));
			return;
		}
		e.preventDefault();
		if (page.url.pathname !== ziel) {
			void goto(ziel);
			return;
		}
		// Ins Suchfeld, und zwar noch im selben Tipp: Nur dann öffnet iOS die Tastatur.
		const feld = ziel === '/suche' && document.querySelector<HTMLInputElement>('main input[type="search"]');
		if (feld) {
			feld.focus();
			feld.select();
		}
		const ruhig = matchMedia('(prefers-reduced-motion: reduce)').matches;
		window.scrollTo({ top: 0, behavior: ruhig ? 'auto' : 'smooth' });
	}

	/* Die Kapsel schrumpft beim Runterscrollen und wächst beim Hochscrollen. */
	let kapsel = $state.raw(kapsel_gross(0));
	onMount(() => {
		const rollen = () => {
			// Beim Wechsel springt die Seite nach oben. Das hat niemand gerollt.
			if (laeuft()) return;
			const seite = document.documentElement;
			kapsel = kapsel_rollen(kapsel, window.scrollY, seite.scrollHeight - window.innerHeight);
		};
		window.addEventListener('scroll', rollen, { passive: true });
		return () => window.removeEventListener('scroll', rollen);
	});

	// Code der Bereiche gleich laden, dann wartet ein Tab nur noch auf Daten.
	onMount(() => {
		if (!data.benutzer) return;
		const leise = () => {
			for (const p of ['/neu', '/offen', '/ablage', '/ausgaben', '/suche', '/absender/[wer]', '/dokument/[id]', '/dokument/[id]/seiten', '/einstellungen'] as const) void preloadCode(p).catch(() => {});
		};
		const ric = (window as Window & { requestIdleCallback?: (f: () => void) => void }).requestIdleCallback;
		if (ric) ric(leise);
		else setTimeout(leise, 300);
	});

	/*
	 * WebKit-Startfehler: Beim Start der
	 * Home-Bildschirm-App sitzt die feste Kapsel erst nach dem ersten
	 * Scrollen richtig. Darum nach dem Start und nach jeder Rückkehr
	 * einmal unsichtbar um einen Pixel hin und zurück scrollen.
	 */
	onMount(() => {
		const anstossen = () =>
			requestAnimationFrame(() => {
				const y = window.scrollY;
				window.scrollTo(0, y + 1);
				window.scrollTo(0, y);
			});
		const sichtbar = () => document.visibilityState === 'visible' && anstossen();
		anstossen();
		const spaet = setTimeout(anstossen, 400);
		window.addEventListener('pageshow', anstossen);
		document.addEventListener('visibilitychange', sichtbar);
		return () => {
			clearTimeout(spaet);
			window.removeEventListener('pageshow', anstossen);
			document.removeEventListener('visibilitychange', sichtbar);
		};
	});

	/** Dorthin, wovon eine Mitteilung handelt. Was gerade offen ist, geht vorher zu. */
	const hingehen = async (ziel: string) => void ((await blaetter_zu()) && (await goto(ziel)));

	// Verschluckt iOS den Tipp auf eine Mitteilung, bietet Kvit sie selbst an.
	$effect(() => {
		if (angemeldet) return nach_tipp_sehen(hingehen);
	});

	/* Tipp auf eine Mitteilung, während Kvit schon offen ist (service-worker.ts). */
	onMount(() => {
		if (!('serviceWorker' in navigator)) return;
		const nachricht = (e: MessageEvent) => {
			const d = e.data as { art?: string; pfad?: string } | null;
			if (d?.art === 'oeffnen' && typeof d.pfad === 'string' && d.pfad.startsWith('/')) void hingehen(d.pfad);
		};
		navigator.serviceWorker.addEventListener('message', nachricht);
		return () => navigator.serviceWorker.removeEventListener('message', nachricht);
	});

	/*
	 * Am Mac und am iPad mit Tastatur: 1 bis 5 und ⌘1 bis ⌘5 wechseln die
	 * Bereiche, / führt in die Suche, ⌘F in die Suche im Blatt
	 * oder auf der Seite (sonst bleibt es die Suche des Browsers). ctrl ⌘ S blendet
	 * die Seitenleiste ein und aus.
	 */
	function ins_suchfeld() {
		document.documentElement.classList.remove('zeiger');
		const feld = document.querySelector<HTMLInputElement>('main input[type="search"]');
		feld?.focus();
		feld?.select();
	}
	/** Wer schon in der Suche ist, will ins Feld und nicht alles von vorn. */
	function zum_bereich(i: number) {
		const { href } = TABS[i];
		if (href === '/suche' && page.url.pathname === href) ins_suchfeld();
		else void goto(href);
	}
	function taste(e: KeyboardEvent) {
		// „/“ liegt auf einer deutschen Tastatur auf ⇧7.
		if (e.altKey || (e.shiftKey && e.key !== '/') || e.defaultPrevented || ohne_leiste) return;
		if (e.metaKey !== e.ctrlKey && e.key.toLowerCase() === 'f') {
			const feld = suchziel(!page.state.einstellungen);
			if (!feld) return;
			e.preventDefault();
			document.documentElement.classList.remove('zeiger');
			feld.focus();
			feld.select();
			return;
		}
		if (document.querySelector('dialog[open]') || page.state.einstellungen) return;
		if (e.metaKey && e.ctrlKey) {
			if (e.key.toLowerCase() === 's' && breit()) {
				e.preventDefault();
				seitenleiste_umschalten();
			}
			return;
		}
		if (e.metaKey || e.ctrlKey) {
			const i = ['1', '2', '3', '4', '5'].indexOf(e.key);
			if (i >= 0) {
				e.preventDefault();
				zum_bereich(i);
			}
			return;
		}
		const ziel = e.target as HTMLElement;
		if (ziel.closest('input, textarea, select, [contenteditable], dialog[open]') || page.state.einstellungen) return;
		const i = ['1', '2', '3', '4', '5'].indexOf(e.key);
		if (i >= 0) {
			e.preventDefault();
			zum_bereich(i);
		} else if (e.key === '/') {
			e.preventDefault();
			if (page.url.pathname === '/suche') ins_suchfeld();
			else void goto('/suche').then(ins_suchfeld);
		}
	}

	/* Ist das Netz weg, steht nach dem Tipp da, was dort zuletzt stand, oder Kvit bleibt, wo es ist. Auch, wenn das VPN aus ist und jemand auf eine Mitteilung tippt. */
	onMount(() => {
		wechsel_absichern({
			erreichbar,
			von_vorhin: (um) => {
				hinweis_zeigen({ text: `Keine Verbindung – Stand: ${zeitpunkt(um)}.` });
				verpasst();
			},
			geblieben: () => keine_verbindung()
		});
		return start_merken(begleiten());
	});
	$effect(() => {
		if (navigating.to) geht_los(navigating.to.url);
	});
	onMount(nur_gemeintes);
	// Geht die Zeile, auf der VoiceOver steht, bekommt die nächste den Fokus.
	onMount(fokus_bewahren);

	/** „Keine Live-Verbindung“, sobald sie ein paar Sekunden weg ist (lib/leitung.ts). */
	let band = $state(false);
	neues_ansagen(() => band && 'Keine Live-Verbindung.');

	const angemeldet = $derived(data.benutzer !== null);
	$effect(() => {
		if (!angemeldet) return;
		return leitung({ gemeldet, verpasst, steht: (ja) => (band = !ja) });
	});

	// Die Zahl am App-Symbol stimmt auch nach dem Öffnen (Badging API, iOS
	// ab 16.4 nur in der installierten Fassung). Und was abgehakt ist, egal
	// von wem und auf welchem Gerät, verschwindet aus der Mitteilungszentrale.
	// Abgemeldet bleibt von beidem nichts zurück.
	$effect(() => {
		zahl_am_symbol(data.benutzer?.umfang === 'offen' ? data.zahlen.offen : data.zahlen.neu);
		void mitteilungen_aufraeumen(data.gilt);
	});

	/** Zahl am Tab: Neues in der Farbe der App, Offenes rot, sobald etwas heute dran oder überfällig ist. */
	const plakette = (href: string) =>
		href === '/neu' ? { n: data.zahlen.neu, rot: false, sagt: 'neu' } : href === '/offen' ? { n: data.zahlen.dringend, rot: true, sagt: 'dringend' } : { n: 0, rot: false, sagt: '' };
	const zahl_leise = (href: string) => (href === '/neu' ? data.zahlen.neu : href === '/offen' ? data.zahlen.offen : 0);
</script>

<svelte:window
	onkeydown={taste}
	onclickcapture={(e) => {
		doppelklick(e);
		if (!e.defaultPrevented) tipp_weiterreichen(e);
	}}
	ondragover={nicht_oeffnen}
	ondrop={nicht_oeffnen}
	onpointerdowncapture={(e) => {
		aufgesetzt(e);
		document.documentElement.classList.add('zeiger');
	}}
	onkeydowncapture={(e) => {
		gehalten(e);
		// Fokusrahmen nur für die Tastatur (app.css, `html.zeiger`).
		if (e.key === 'Tab' || e.key.startsWith('Arrow')) document.documentElement.classList.remove('zeiger');
	}}
/>

<div class="geruest" class:ohne-navigation={ohne_leiste} data-seitenleiste={seitenleiste}>
	<div class="inhalt">
		{@render children()}
		{#if data.benutzer}<Aktualisieren />{/if}
	</div>

	{#if data.benutzer}<Hinweis />{/if}

	{#if !ohne_leiste}
		<!-- Weicher Rand unten hinter der Kapsel: Inhalt blendet aus, statt
		     hart an sie zu stoßen (scroll-views.md › Scroll edge effects). -->
		<!-- Drei Lagen nebeneinander, nicht ineinander: Sonst verlöre die Unschärfe beim Seitenwechsel ihren Hintergrund (app.css, „Bewegung“). -->
		<div class="rand-unten" aria-hidden="true"></div>
		<div class="rand-unten fein" aria-hidden="true"></div>
		<div class="rand-unten weich" aria-hidden="true"></div>
		{#if band}
			<p class="getrennt" transition:fly={{ y: 12, duration: 220 }}>
				<Symbol name="ohne-netz" groesse="1em" /> Keine Live-Verbindung
			</p>
		{/if}
		<!-- Im Dokument nach dem Inhalt: VoiceOver und Tab beginnen oben auf der Seite und nicht bei
		     der Leiste unten. Ab 768 px steht sie trotzdem links davon (`grid-area`). -->
		<nav
			class="navigation glas"
			class:klein={kapsel.klein}
			class:ohne-linse={stelle < 0 || stelle === SUCHE}
			class:weg={auswahl.an}
			style:--i={Math.max(stelle, 0)}
			aria-label="Bereiche"
		>
			<div class="kopf">
				<!-- Nur in der offenen Seitenleiste: der Name der App oben, wie
				     in Mail am iPad (sidebars.md). -->
				<p class="app-name" aria-hidden="true">Kvit</p>
				<button
					type="button"
					class="umschalter"
					aria-label={seitenleiste === 'auf' ? 'Seitenleiste ausblenden' : 'Seitenleiste einblenden'}
					aria-expanded={seitenleiste === 'auf'}
					title={seitenleiste === 'auf' ? 'Seitenleiste ausblenden (ctrl ⌘ S)' : 'Seitenleiste einblenden (ctrl ⌘ S)'}
					onclick={seitenleiste_umschalten}
				>
					<Symbol name="seitenleiste" groesse="1.35em" />
				</button>
			</div>
			<div class="tabs">
				<!-- Die Linse gleitet hinter den gewählten Tab (tab-bars.md). -->
				<span class="linse" aria-hidden="true"></span>
				{#each TABS as t (t.href)}
					{@const gewaehlt = aktiver_tab === t.href}
					{@const p = plakette(t.href)}
					<!-- Vorgelesen wird erst der Name, dann die Zahl: Sie steht im Symbol, also davor. -->
					<a
						href={t.href}
						class:nur-weit={t.href === '/suche'}
						aria-current={gewaehlt ? 'page' : undefined}
						aria-label={p.n > 0 ? `${t.text}, ${p.n} ${p.sagt}` : t.text}
						class:gewaehlt
						onclick={(e) => tab_tippen(e, t.href)}
					>
						<span class="symbol" aria-hidden="true">
							<Symbol name={t.symbol} gefuellt={gewaehlt} groesse="1.5em" />
							{#if p.n > 0}
								<span class="zahl" class:kritisch={p.rot}>{p.n}</span>
							{/if}
						</span>
						<span class="text" aria-hidden="true">{t.text}</span>
						{#if zahl_leise(t.href) > 0}
							<!-- In der Seitenleiste grau und rechtsbündig wie in Mail (sidebars.md). -->
							<span class="zahl-leise" aria-hidden="true">{zahl_leise(t.href)}</span>
						{/if}
					</a>
				{/each}
			</div>
			<!-- Ab 768 px das Profil unten; am iPhone steht es oben rechts auf der Seite. -->
			{#if data.benutzer}
				{@const vorname = data.benutzer.anzeigename.split(' ')[0]}
				<a
					class="profil"
					class:gewaehlt={in_einstellungen}
					href="/einstellungen"
					aria-label="Angemeldet als {data.benutzer.anzeigename}. Einstellungen"
					aria-current={in_einstellungen ? 'page' : undefined}
				>
					<Plakette anzeigename={data.benutzer.anzeigename} bildUrl={data.benutzer.bild ?? null} groesse={28} />
					<span class="text" aria-hidden="true">{vorname}<span class="nachname">{data.benutzer.anzeigename.slice(vorname.length)}</span></span>
				</a>
			{/if}
		</nav>
		<!-- Die Suche für sich, aus eigenem Glas: In der Kapsel läge ihre Unschärfe über deren Grund statt über der Seite. -->
		<a class="suchkreis glas" class:klein={kapsel.klein} class:weg={auswahl.an} class:gewaehlt={stelle === SUCHE} href="/suche" aria-label="Suche" aria-current={stelle === SUCHE ? 'page' : undefined} onclick={(e) => tab_tippen(e, '/suche')}>
			<Symbol name="suche" groesse="26px" />
		</a>
		{#if auswahl.an}<Auswahlleiste nur_lesen={data.nur_lesen} />{/if}
	{/if}

	{#if data.benutzer}
		<EinstellungenBlatt />
		{#if !data.nur_lesen}<HinzufuegenBlatt />{/if}
		<Klopft bonquelle={data.bonquelle} gaeste={data.klopft} />
	{/if}
</div>

<style>
	.geruest {
		min-height: 100dvh;
		display: grid;
		/* Platz, den die Seitenleiste links belegt; Blätter, Hinweis und
		   Aktualisieren rechnen damit. */
		--seitenleiste-platz: 0px;
	}

	.inhalt {
		min-width: 0;
		/* Der Grund der Titelleiste reicht über die Spalte hinaus;
		   `clip` schneidet ihn am Rand ab, ohne einen eigenen
		   Scrollbereich zu öffnen, an dem `sticky` hängen bliebe. */
		overflow-x: clip;
	}

	.navigation a {
		position: relative;
		display: flex;
		align-items: center;
		color: var(--text);
		text-decoration: none;
		min-width: var(--treffflaeche);
		-webkit-tap-highlight-color: transparent;
		transition: color 0.2s ease;
	}

	.navigation a.gewaehlt {
		color: var(--akzent);
	}

	.tabs {
		position: relative;
	}

	/* Die Linse: neutral, gleitet mit leichtem Nachfedern zum neuen Tab. */
	.linse {
		position: absolute;
		pointer-events: none;
		border-radius: var(--radius-rund);
		background: var(--linse);
		transition:
			left 0.42s cubic-bezier(0.3, 1.45, 0.5, 1),
			opacity 0.2s ease;
	}

	.ohne-linse .linse {
		opacity: 0;
	}

	.kopf {
		display: contents;
	}

	.app-name,
	.umschalter,
	.zahl-leise,
	.navigation .profil {
		display: none;
	}

	.umschalter {
		place-items: center;
		flex: 0 0 auto;
		width: var(--treffflaeche);
		height: var(--treffflaeche);
		padding: 0;
		border: 0;
		border-radius: 50%;
		background: none;
		color: var(--text-zweit);
		cursor: pointer;
		-webkit-tap-highlight-color: transparent;
	}

	.umschalter:active {
		opacity: 0.6;
	}

	/* Beschriftung nur für VoiceOver, wo nur Symbole stehen (iPhone). */
	.navigation .text {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}

	.symbol {
		position: relative;
		display: inline-flex;
		transition: transform 0.12s ease;
	}

	@media (prefers-reduced-motion: reduce) {
		.navigation,
		.linse {
			transition: none;
		}
	}

	/* ---------- Kompakt: Tab-Kapsel unten (iPhone, auch quer) ---------- */
	@media (max-width: 767.98px), (max-height: 499.98px) {
		.navigation {
			position: fixed;
			z-index: 20;
			/* Mit Rändern in die Mitte, nicht mit `transform`: Auf einem iPhone wirkte das einmal doppelt, und die halbe Leiste lag neben dem Schirm. */
			left: 0;
			/* Vier Bereiche in der Kapsel, daneben der Kreis: Zusammen stehen sie in der Mitte. */
			right: var(--kreis);
			margin-inline: auto;
			bottom: var(--kapsel-unten);
			height: var(--kapsel-hoehe);
			width: var(--kapsel-breite);
			padding: 4px;
			border-radius: var(--radius-rund);
			box-sizing: border-box;
			transform-origin: calc((var(--kapsel-breite) + var(--kreis)) / 2) 100%;
			transition:
				transform 0.28s cubic-bezier(0.3, 0.9, 0.4, 1),
				opacity 0.18s ease,
				visibility 0s;
		}

		.geruest {
			--kreis: calc(var(--kapsel-hoehe) + var(--raum-2));
			--kapsel-breite: min(calc(100vw - 2 * var(--seitenrand) - var(--kreis)), 300px);
		}

		.suchkreis {
			position: fixed;
			z-index: 20;
			left: calc(50% + (var(--kapsel-breite) + var(--kreis)) / 2 - var(--kapsel-hoehe));
			bottom: var(--kapsel-unten);
			display: grid;
			place-items: center;
			width: var(--kapsel-hoehe);
			height: var(--kapsel-hoehe);
			border-radius: 50%;
			color: var(--text);
			-webkit-tap-highlight-color: transparent;
			/* Beide schrumpfen auf dieselbe Mitte zu, sonst ginge zwischen ihnen eine Lücke auf. */
			transform-origin: calc((var(--kreis) - var(--kapsel-breite)) / 2 - var(--raum-2)) 100%;
			transition:
				transform 0.28s cubic-bezier(0.3, 0.9, 0.4, 1),
				opacity 0.18s ease,
				color 0.2s ease,
				visibility 0s;
		}
		.suchkreis::before {
			content: '';
			position: absolute;
			inset: 4px;
			border-radius: inherit;
			background: var(--linse);
			opacity: 0;
			transition: opacity 0.2s ease;
		}
		.suchkreis.gewaehlt {
			color: var(--akzent);
		}
		.suchkreis.gewaehlt::before {
			opacity: 1;
		}
		.suchkreis > :global(svg) {
			position: relative;
		}
		.suchkreis:active > :global(svg) {
			transform: scale(0.9);
		}
		.suchkreis.klein {
			transform: scale(0.84);
		}

		/* Solange ausgewählt wird, steht dort die Leiste mit dem, was sich tun lässt. */
		.navigation.weg,
		.suchkreis.weg {
			opacity: 0;
			visibility: hidden;
			transition-delay: 0s, 0s, 0s, 0.18s;
		}

		.tabs .nur-weit {
			display: none;
		}

		/* Beim Runterscrollen kleiner, als Ganzes skaliert. */
		.navigation.klein {
			transform: scale(0.84);
		}

		@media (prefers-reduced-motion: reduce) {
			.navigation.klein,
			.suchkreis.klein {
				transform: none;
			}
		}

		.tabs {
			display: grid;
			grid-template-columns: repeat(4, 1fr);
			height: 100%;
		}

		.linse {
			top: 0;
			bottom: 0;
			left: calc(var(--i) * 100% / 4);
			width: calc(100% / 4);
		}

		.tabs a {
			flex-direction: column;
			justify-content: center;
			gap: 1px;
			border-radius: var(--radius-rund);
		}

		/* Trefffläche über die ganze Höhe der Kapsel, auch wenn sie klein ist. */
		.tabs a::before {
			content: '';
			position: absolute;
			inset: -4px 0;
		}

		.tabs a:focus-visible {
			outline-offset: -2px;
		}

		@media (prefers-reduced-motion: no-preference) {
			.tabs a:active .symbol {
				transform: scale(0.9);
			}
		}

		/* Ohne Wort größer (rund 26 px). */
		.symbol {
			font-size: 17px;
		}

		.zahl {
			position: absolute;
			top: -4px;
			left: calc(100% - 8px);
			min-width: 18px;
			height: 18px;
			padding: 0 5px;
			box-sizing: border-box;
			border-radius: 9px;
			background: var(--akzent-voll);
			color: var(--text-auf-voll);
			font-size: 12px;
			font-weight: 600;
			line-height: 18px;
			text-align: center;
		}

		.zahl.kritisch {
			background: var(--zerstoerend);
			color: #fff;
		}

		.rand-unten {
			position: fixed;
			left: 0;
			right: 0;
			bottom: 0;
			height: calc(var(--kapsel-unten) + var(--kapsel-hoehe) + 3rem);
			z-index: 19;
			pointer-events: none;
		}

		.rand-unten:not(.fein, .weich) {
			background: linear-gradient(
				to top,
				color-mix(in srgb, var(--flaeche-tief) 70%, transparent) 20%,
				transparent 85%
			);
		}

		.rand-unten.fein {
			-webkit-backdrop-filter: blur(3px);
			backdrop-filter: blur(3px);
			-webkit-mask-image: var(--rand-fein);
			mask-image: var(--rand-fein);
		}

		.rand-unten.weich {
			-webkit-backdrop-filter: blur(12px);
			backdrop-filter: blur(12px);
			-webkit-mask-image: var(--rand-weich);
			mask-image: var(--rand-weich);
		}

		.getrennt {
			bottom: calc(var(--kapsel-unten) + var(--kapsel-hoehe) + var(--raum-2));
		}
	}

	@media (hover: hover) and (pointer: fine) {
		.tabs a:not(.gewaehlt):hover {
			color: var(--akzent);
		}
	}

	/* ---------- Weit: feste Seitenleiste (iPad, Mac) ---------- */
	/* Deckend und ohne Glas: Hinter ihr läuft
	   nichts durch. Bis 1099 px schmal (Symbol, kleiner Name, Zahl), darüber
	   oder eingeklappt 240 px mit Namen. */
	@media (min-width: 768px) and (min-height: 500px) {
		.geruest:not(.ohne-navigation) {
			--seitenleiste-platz: calc(84px + env(safe-area-inset-left));
			grid-template-columns: var(--seitenleiste-platz) minmax(0, 1fr);
		}

		.geruest:not(.ohne-navigation) > .inhalt {
			grid-area: 1 / 2;
		}

		.navigation {
			/* Fest, nicht `sticky`: Im Bild eines Seitenwechsels fehlte ihr sonst oben so viel, wie die Seite gerollt ist. */
			position: fixed;
			top: 0;
			left: 0;
			width: var(--seitenleiste-platz);
			box-sizing: border-box;
			display: flex;
			flex-direction: column;
			height: 100dvh;
			overflow-y: auto;
			padding: max(var(--raum-4), env(safe-area-inset-top)) var(--raum-2) var(--raum-4);
			padding-left: calc(var(--raum-2) + env(safe-area-inset-left));
			background: var(--seitengrund);
			border-right: 0.5px solid var(--linie);
			border-radius: 0;
			box-shadow: none;
		}

		/* `.glas` bringt Lichtkante und Schatten mit; hier nicht. */
		.navigation::before,
		.navigation::after {
			display: none;
		}

		.linse,
		.zahl,
		.suchkreis,
		.rand-unten {
			display: none;
		}

		.tabs {
			display: flex;
			flex-direction: column;
			gap: var(--raum-2);
		}

		.navigation a {
			flex-direction: column;
			justify-content: center;
			gap: 3px;
			min-height: 58px;
			border-radius: var(--radius);
			color: var(--text-zweit);
		}

		/* Schmal trägt nur das Symbol die Farbe, in einer flachen Kapsel;
		   der Name steht darunter im Akzent. */
		.tabs a :global(svg) {
			box-sizing: content-box;
			padding: 3px 15px;
			border-radius: var(--radius-rund);
		}

		.navigation a.gewaehlt {
			color: var(--akzent);
		}

		.tabs a.gewaehlt :global(svg) {
			background: var(--akzent-voll);
			color: var(--text-auf-voll);
		}

		.symbol {
			font-size: 15px;
		}

		.navigation .text {
			position: static;
			width: auto;
			height: auto;
			overflow: visible;
			clip-path: none;
			font-size: 0.6875rem;
			font-weight: 500;
		}

		.navigation a.gewaehlt .text {
			font-weight: 650;
		}

		/* Schmal: die Zahl klein an der Ecke des Symbols, auf dem Grund der Leiste. An der Kapsel des gewählten Bereichs spart er sie aus, sonst stünde Grau auf der Farbe. */
		.zahl-leise {
			display: block;
			position: absolute;
			top: -2px;
			left: calc(50% + 13px);
			box-sizing: border-box;
			min-width: 17px;
			padding-inline: 3px;
			border-radius: var(--radius-rund);
			background: var(--seitengrund);
			color: var(--text-zweit);
			font-size: 0.6875rem;
			font-weight: 600;
			line-height: 17px;
			text-align: center;
			font-variant-numeric: tabular-nums;
		}

		/* Das Profil sitzt unten (sidebars.md: dort nichts Wichtiges; die
		   Einstellungen braucht man selten). */
		.navigation .profil {
			display: flex;
			flex: 0 0 auto;
			margin-top: auto;
		}

		.navigation .profil .text {
			max-width: 100%;
			overflow: hidden;
			text-overflow: ellipsis;
			white-space: nowrap;
		}

		/* Schmal ist nur für den Vornamen Platz. */
		.nachname {
			display: none;
		}

		/* Das Bild bekommt statt der Kapsel einen Ring. */
		.navigation .profil.gewaehlt > :global(:first-child) {
			border-radius: 50%;
			box-shadow:
				0 0 0 2px var(--seitengrund),
				0 0 0 4px var(--akzent-voll);
		}

		@media (hover: hover) and (pointer: fine) {
			.tabs a:not(.gewaehlt):hover {
				color: var(--text-zweit);
			}

			.tabs a:not(.gewaehlt):hover :global(svg) {
				background: var(--linse);
			}
		}

		.getrennt {
			left: calc(50% + var(--seitenleiste-platz) / 2);
			bottom: var(--raum-4);
		}
	}

	@media (min-width: 1100px) and (min-height: 500px) {
		.kopf {
			display: flex;
			align-items: center;
			justify-content: center;
			min-height: var(--treffflaeche);
			margin-bottom: var(--raum-2);
		}

		.umschalter {
			display: grid;
		}

		@media (hover: hover) and (pointer: fine) {
			.umschalter:hover {
				background: var(--linse);
			}
		}

		.geruest:not(.ohne-navigation):not([data-seitenleiste='zu']) {
			--seitenleiste-platz: calc(240px + env(safe-area-inset-left));
		}

		.geruest:not([data-seitenleiste='zu']) .navigation {
			padding-left: calc(var(--raum-3) + env(safe-area-inset-left));
			padding-right: var(--raum-3);
		}

		.geruest:not([data-seitenleiste='zu']) .kopf {
			justify-content: space-between;
			padding-left: var(--raum-3);
		}

		.geruest:not([data-seitenleiste='zu']) .app-name {
			display: block;
			margin: 0;
			font-size: var(--titel-1, 1.65em);
			font-weight: 700;
			letter-spacing: -0.01em;
			color: var(--text);
		}

		.geruest:not([data-seitenleiste='zu']) .tabs {
			gap: 2px;
		}

		.geruest:not([data-seitenleiste='zu']) .navigation a {
			flex-direction: row;
			justify-content: flex-start;
			gap: var(--raum-3);
			min-height: var(--treffflaeche);
			padding: var(--raum-2) var(--raum-3);
			border-radius: var(--radius-rund);
			color: var(--text);
		}

		/* Offen ist der Eintrag eine flache Zeile, da trägt sie die Farbe ganz. */
		.geruest:not([data-seitenleiste='zu']) .navigation a.gewaehlt {
			background: var(--akzent-voll);
			color: var(--text-auf-voll);
		}

		.geruest:not([data-seitenleiste='zu']) .tabs a :global(svg) {
			padding: 0;
			border-radius: 0;
			background: none;
		}

		.geruest:not([data-seitenleiste='zu']) .tabs a:not(.gewaehlt) :global(svg) {
			color: var(--text-zweit);
		}

		.geruest:not([data-seitenleiste='zu']) .navigation .profil.gewaehlt > :global(:first-child) {
			box-shadow: 0 0 0 1.5px var(--text-auf-voll);
		}

		.geruest:not([data-seitenleiste='zu']) .navigation .text {
			font-size: var(--koerper);
			font-weight: 500;
		}

		.geruest:not([data-seitenleiste='zu']) .nachname {
			display: inline;
		}

		.geruest:not([data-seitenleiste='zu']) .zahl-leise {
			position: static;
			min-width: 0;
			margin-left: auto;
			padding: 0;
			background: none;
			font-size: var(--unterzeile);
			font-weight: 400;
		}

		.geruest:not([data-seitenleiste='zu']) a.gewaehlt .zahl-leise {
			color: var(--text-auf-voll);
		}

		@media (hover: hover) and (pointer: fine) {
			.geruest:not([data-seitenleiste='zu']) .tabs a:not(.gewaehlt):hover,
			.geruest:not([data-seitenleiste='zu']) .profil:not(.gewaehlt):hover {
				background: var(--linse);
			}

			.geruest:not([data-seitenleiste='zu']) .tabs a:not(.gewaehlt):hover :global(svg) {
				background: none;
			}
		}
	}

	.getrennt {
		position: fixed;
		z-index: 19;
		left: 50%;
		transform: translateX(-50%);
		margin: 0;
		padding: var(--raum-1) var(--raum-3);
		border-radius: var(--radius-rund);
		background: var(--flaeche-hoch);
		box-shadow: var(--schatten-schwebend);
		font-size: var(--fussnote);
		color: var(--text-zweit);
		white-space: nowrap;
	}

	/* Ohne Transparenz: Die Linse bekommt einen Rand im Akzent, damit der
	   gewählte Tab nicht nur an der Farbe hängt. */
	@media (prefers-reduced-transparency: reduce), (prefers-contrast: more) {
		.linse {
			box-shadow: inset 0 0 0 1.5px var(--akzent);
		}

		.rand-unten {
			display: none;
		}
	}
</style>
