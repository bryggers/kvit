<script lang="ts">
	/**
	 * Inhalt der Einstellungen: was gemeldet wird, Mitteilungen auf diesem
	 * Gerät (an/aus, Nachtruhe, Probe), die eigenen Geräte, Verbindungen
	 * (ändern kann sie nur, wer in Paperless Superuser ist) und Abmelden.
	 * Aufgebaut wie die iOS-Einstellungen (gruppierte Listen).
	 * Steht als Seite (/einstellungen, iPad und Mac) und im Blatt vom
	 * Profilbild aus (iPhone, EinstellungenBlatt.svelte). `neu_laden` holt
	 * nach einer Änderung frische Daten.
	 */
	import type { EinstellungenDaten } from '#lib/einstellungen';
	import { untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import PaperlessBlatt from './PaperlessBlatt.svelte';
	import Plakette from './Plakette.svelte';
	import Symbol from './Symbol.svelte';
	import Schalter from './Schalter.svelte';
	import StyrBlatt from './StyrBlatt.svelte';
	import { erreichbar } from '#lib/erreichbar';
	import { neues_ansagen } from '#lib/neues.svelte';
	import { am_netz, keine_verbindung, NICHT_ERREICHT } from '#lib/netz';
	import {
		abmelden,
		als_app_installiert,
		anmelden,
		eigener_endpunkt,
		probe_senden,
		ruhe_einstellen,
		umfang_einstellen,
		vom_konto_abmelden,
		zustand_lesen,
		zustand_vermutet
	} from '#lib/push';
	import { EIN_SATZ } from '#lib/vorlesen';
	import { vor, zeitpunkt } from '#lib/zeit';

	let { data, neu_laden }: { data: EinstellungenDaten; neu_laden: () => Promise<unknown> } = $props();

	const bekannt = () => data.geraete.map((g) => g.endpunkt);
	const vermutet = untrack(() => zustand_vermutet(data.push_bereit, bekannt()));
	let zustand = $state(vermutet.zustand);
	let endpunkt = $state(vermutet.endpunkt);
	/** Bis der Browser geantwortet hat, ist es nur vermutet. So lange lässt sich nichts umschalten. */
	let steht_fest = $state(false);
	const installiert = typeof window === 'undefined' || als_app_installiert();
	let meldung = $state<string | null>(null);
	neues_ansagen(() => meldung);
	let beschaeftigt = $state(false);

	const dieses = $derived(data.geraete.find((g) => g.endpunkt === endpunkt) ?? null);
	let ruhe_an = $state(false);
	let ruhe_von = $state(22);
	let ruhe_bis = $state(7);
	/** Was bei Kvit für dieses Gerät gilt. */
	function ruhe_zeigen() {
		if (!dieses) return;
		ruhe_an = dieses.ruhe !== null;
		if (dieses.ruhe) {
			ruhe_von = dieses.ruhe.von;
			ruhe_bis = dieses.ruhe.bis;
		}
	}
	$effect(ruhe_zeigen);
	const STUNDEN = Array.from({ length: 24 }, (_, h) => h);
	async function ruhe_speichern() {
		// Nicht gespeichert: Dann zeigt der Schalter wieder, was wirklich gilt. Sonst klingelt es nachts trotzdem.
		if (!(await speichern(() => ruhe_einstellen(ruhe_an ? { von: ruhe_von, bis: ruhe_bis } : null)))) ruhe_zeigen();
	}

	let lauf = 0;
	async function lesen() {
		const meiner = ++lauf;
		try {
			const [z, hier] = [await zustand_lesen(data.push_bereit, bekannt()), await eigener_endpunkt()];
			// Kam inzwischen ein frischerer Stand, gilt der.
			if (meiner !== lauf) return;
			zustand = z;
			endpunkt = hier;
		} catch {
			// Der Browser sagt es gerade nicht. Es bleibt bei der Vermutung, und umschalten lässt es sich trotzdem.
		}
		steht_fest = true;
	}
	// Gleich zu Anfang und immer, wenn der Stand vom Server neu ist: Kennt Kvit das Gerät nicht mehr, springt der Schalter um.
	$effect(() => {
		void data.geraete;
		untrack(() => void lesen());
	});

	/** Der Browser meldet Netzfehler auf Englisch („Load failed“). */
	const sagen = (f: unknown) => (am_netz(f) ? NICHT_ERREICHT : (f as Error).message);
	/** Nach einem Fehler: Kam nur die Antwort nicht an, hat Kvit es vielleicht doch gespeichert. */
	const nachsehen = async () => void ((await erreichbar()) && (await neu_laden()));

	/** `false`, wenn es nicht geklappt hat: Dann springt der Schalter zurück. */
	async function umschalten(an: boolean): Promise<boolean> {
		beschaeftigt = true;
		meldung = null;
		try {
			zustand = an ? await anmelden(data.push_schluessel ?? '', bekannt()) : await abmelden();
			endpunkt = await eigener_endpunkt();
			await neu_laden();
			if (zustand === 'verweigert') meldung = 'Mitteilungen sind in den Systemeinstellungen für Kvit verboten.';
		} catch (f) {
			meldung = sagen(f);
			await nachsehen();
			await lesen();
		} finally {
			beschaeftigt = false;
		}
		return (zustand === 'an') === an;
	}

	let davor: Promise<unknown> = Promise.resolve();
	/** `false`, wenn es nicht geklappt hat. Eins nach dem anderen: Wer schnell hin und her schaltet, bekommt, was er zuletzt wählte. */
	function speichern(tun: () => Promise<unknown>): Promise<boolean> {
		const dieses = davor.then(() => speichern_jetzt(tun));
		davor = dieses;
		return dieses;
	}
	async function speichern_jetzt(tun: () => Promise<unknown>): Promise<boolean> {
		meldung = null;
		try {
			await tun();
			await neu_laden();
			return true;
		} catch (f) {
			meldung = sagen(f);
			await nachsehen();
			return false;
		}
	}

	async function probe() {
		beschaeftigt = true;
		meldung = null;
		try {
			const n = await probe_senden();
			meldung = n > 0 ? `Probe an ${n} ${n === 1 ? 'Gerät' : 'Geräte'} geschickt.` : 'Kein Gerät hat die Probe angenommen.';
			await neu_laden();
		} catch (f) {
			meldung = sagen(f);
		} finally {
			beschaeftigt = false;
		}
	}

	let paperless_offen = $state(false);
	let styr_offen = $state(false);

	let meldet_ab = false;
	async function abmelden_vom_konto() {
		if (meldet_ab) return;
		meldet_ab = true;
		const ab = await vom_konto_abmelden();
		if (ab) {
			// Ganz neu laden: Kommt die Seite nicht, stünde hier sonst weiter, was nur Angemeldete sehen.
			location.replace('/abgemeldet');
			return;
		}
		meldet_ab = false;
		keine_verbindung();
	}
</script>

<!-- Kontokarte oben wie in den Einstellungen von iOS: Bild, Name,
     darunter klein, woher das Konto kommt. -->
<section class="gruppe">
	<div class="liste">
		<div class="zeile konto">
			<Plakette anzeigename={data.benutzer?.anzeigename} bildUrl={data.benutzer?.bild ?? null} groesse={60} />
			<div class="inhalt" {...EIN_SATZ}>
				<div class="konto-name">{data.benutzer?.anzeigename}</div>
				<div class="konto-neben">{data.anbieter ? `${data.anbieter} · ` : ''}{data.benutzer?.benutzername}</div>
			</div>
		</div>
	</div>
</section>

<section class="gruppe">
	<h2>Was du mitbekommst</h2>
	<ul class="liste">
		{#snippet wahl(wert: 'alles' | 'offen', text: string)}
			<li>
				<button type="button" class="zeile wahl" role="radio" aria-checked={data.umfang === wert} onclick={() => void speichern(() => umfang_einstellen(wert))}>
					<span class="haupt">{text}</span>{#if data.umfang === wert}<span class="haken"><Symbol name="haken" groesse="1.15em" /></span>{/if}
				</button>
			</li>
		{/snippet}
		{@render wahl('alles', 'Jedes neue Dokument')}
		{@render wahl('offen', 'Nur, wenn etwas zu tun ist')}
	</ul>
	<p class="fuss">
		Gilt für alle deine Geräte.{data.andere.length ? ` Hakst du etwas Offenes ab, erfährt es ${data.andere.join(' und ')}, und umgekehrt.` : ''}
	</p>
</section>

<section class="gruppe">
	<h2>Mitteilungen auf diesem Gerät</h2>
	{#if zustand === 'unmoeglich'}
		<div class="liste hinweis">
			{#if !installiert}
				<p><strong>Erst zum Home-Bildschirm hinzufügen.</strong></p>
				<p>
					Auf dem iPhone kommen Mitteilungen nur in der installierten Fassung an: in Safari unten auf
					<em>Teilen</em> tippen, dann <em>Zum Home-Bildschirm</em>. Danach Kvit von dort öffnen und hier
					einschalten.
				</p>
			{:else}
				<p>Dieser Browser kann keine Mitteilungen empfangen.</p>
			{/if}
		</div>
	{:else if zustand === 'nicht_eingerichtet'}
		<div class="liste hinweis"><p>Auf dem Server fehlen die Schlüssel für Mitteilungen (VAPID_PUBLIC_KEY und VAPID_PRIVATE_KEY).</p></div>
	{:else}
		<ul class="liste" inert={!steht_fest}>
			<li>
				<Schalter
					text="Mitteilungen"
					checked={zustand === 'an'}
					disabled={beschaeftigt || zustand === 'verweigert'}
					onchange={umschalten}
				/>
			</li>
			{#if zustand === 'an' && dieses}
				<li>
					<Schalter text="Nachtruhe" bind:checked={ruhe_an} onchange={ruhe_speichern} />
				</li>
				{#if ruhe_an}
					<li>
						<label class="zeile stunde">
							<span class="haupt" aria-hidden="true">Von</span>
							<select aria-label="Nachtruhe von" bind:value={ruhe_von} onchange={ruhe_speichern}>
								{#each STUNDEN as h (h)}<option value={h}>{h} Uhr</option>{/each}
							</select>
						</label>
					</li>
					<li>
						<label class="zeile stunde">
							<span class="haupt" aria-hidden="true">Bis</span>
							<select aria-label="Nachtruhe bis" bind:value={ruhe_bis} onchange={ruhe_speichern}>
								{#each STUNDEN as h (h)}<option value={h}>{h} Uhr</option>{/each}
							</select>
						</label>
					</li>
				{/if}
				<li>
					<button class="zeile knopf" type="button" disabled={beschaeftigt} onclick={probe}>
						Probe senden
					</button>
				</li>
			{/if}
		</ul>
		<p class="fuss">
			{#if zustand === 'verweigert'}
				Verboten in den Systemeinstellungen: Mitteilungen › Kvit.
			{:else if zustand === 'an'}
				Was in der Nachtruhe kommt, fasst morgens eine Mitteilung zusammen. Ist etwas abgehakt, verschwindet seine Mitteilung wieder.
			{:else}
				Neue Dokumente kommen dann als Mitteilung auf dieses Gerät.
			{/if}
		</p>
	{/if}
	{#if meldung}<p class="fuss meldung">{meldung}</p>{/if}
</section>

{#if data.geraete.length > 0}
	<section class="gruppe">
		<h2>Meine Geräte</h2>
		<ul class="liste" style:--trenner-links="52px">
			{#each data.geraete as g (g.id)}
				<li>
					<div class="zeile">
						<span class="geraet-symbol">
							<Symbol name={g.name === 'Mac' || g.name === 'Windows' ? 'rechner' : 'geraet'} groesse="1.5em" />
						</span>
						<div class="inhalt" {...EIN_SATZ}>
							<div class="haupt">
								{g.name}{#if g.endpunkt === endpunkt}<span class="dieses">{' · dieses Gerät'}</span>{/if}
							</div>
							<div class="neben">
								{g.ruhe ? `Ruhe ${g.ruhe.von} bis ${g.ruhe.bis} Uhr · ` : ''}
								{g.zuletzt ? `zuletzt ${vor(g.zuletzt)}` : `seit ${zeitpunkt(g.angelegt)}`}
							</div>
							{#if g.fehler}<div class="neben fehler">Letzter Fehler: {g.fehler}</div>{/if}
						</div>
					</div>
				</li>
			{/each}
		</ul>
	</section>
{/if}

<section class="gruppe">
	<h2>Verbindungen</h2>
	<ul class="liste">
		<li>
			{#if data.zugang}
				<button class="zeile" type="button" onclick={() => (paperless_offen = true)}>
					<span class="haupt">Paperless</span>
					<span class="wert" class:fehler={data.paperless_fehler}>{data.paperless}</span>
					<span class="winkel"><Symbol name="winkel-rechts" groesse="1em" /></span>
				</button>
			{:else}
				<div class="zeile" {...EIN_SATZ}><span class="haupt">Paperless</span><span class="wert" class:fehler={data.paperless_fehler}>{data.paperless}</span></div>
			{/if}
		</li>
		{#if data.styr_zugang}
			<li>
				<button class="zeile" type="button" onclick={() => (styr_offen = true)}>
					<span class="haupt">Styr</span>
					<span class="wert" class:fehler={data.styr === 'gestört'}>{data.styr ?? 'nicht verbunden'}</span>
					<span class="winkel"><Symbol name="winkel-rechts" groesse="1em" /></span>
				</button>
			</li>
		{:else if data.styr}
			<li><div class="zeile" {...EIN_SATZ}><span class="haupt">Styr</span><span class="wert" class:fehler={data.styr === 'gestört'}>{data.styr}</span></div></li>
		{/if}
		<li><div class="zeile" {...EIN_SATZ}><span class="haupt">Belege liest</span><span class="wert">{data.ki}</span></div></li>
	</ul>
</section>

<section class="gruppe">
	<h2>Konto</h2>
	<ul class="liste">
		<li>
			<button class="zeile knopf zerstoerend" type="button" onclick={abmelden_vom_konto}>Abmelden</button>
		</li>
	</ul>
	<p class="fuss">Abmelden trägt dieses Gerät auch für Mitteilungen aus.</p>
</section>

<p class="fassung">Kvit {data.version}</p>

{#if data.zugang}<PaperlessBlatt offen={paperless_offen} zugang={data.zugang} onschliessen={() => (paperless_offen = false)} ongeaendert={neu_laden} />{/if}
{#if data.styr_zugang}<StyrBlatt offen={styr_offen} styr={data.styr_zugang.stand} onschliessen={() => (styr_offen = false)} ongeaendert={neu_laden} />{/if}

<style>
	/* Stunde wählen: der Wert rechts wie in den iOS-Einstellungen, die
	   Auswahl selbst ist das Rad des Systems. */
	.stunde select {
		-webkit-appearance: none;
		appearance: none;
		border: none;
		background: none;
		color: var(--text-zweit);
		font: inherit;
		font-size: max(16px, 1em);
		text-align: right;
		text-align-last: right;
		padding: 0;
		cursor: pointer;
	}

	.stunde {
		cursor: pointer;
	}

	.hinweis {
		padding: var(--raum-3) var(--raum-4);
		display: flex;
		flex-direction: column;
		gap: var(--raum-2);
		font-size: var(--hinweis);
	}

	.geraet-symbol {
		color: var(--text-zweit);
		display: inline-flex;
	}

	.dieses {
		color: var(--text-zweit);
	}

	.fehler {
		color: var(--rot);
	}

	.meldung {
		color: var(--text);
	}

	.fassung {
		text-align: center;
		font-size: var(--fussnote);
		color: var(--text-zweit);
	}

	.wahl {
		font: inherit;
		color: var(--text);
		cursor: pointer;
	}

	/* Der Haken bleibt am Rand stehen, auch wenn der Text über mehrere Zeilen geht. */
	@container style(--ab-ax1: 1px) {
		.zeile.wahl {
			padding-right: calc(1.15em + 2 * var(--raum-3));
		}

		.wahl .haken {
			position: absolute;
			inset-block: 0;
			right: var(--raum-3);
			height: fit-content;
			margin-block: auto;
		}
	}

	.wahl .haken {
		color: var(--akzent);
	}

	.konto {
		padding-block: var(--raum-3);
	}

	.konto-name {
		font-size: var(--titel-3);
		font-weight: 600;
		overflow-wrap: anywhere;
	}

	.konto-neben {
		font-size: var(--unterzeile);
		color: var(--text-zweit);
		overflow-wrap: anywhere;
	}
</style>
