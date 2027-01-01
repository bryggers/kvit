import type { Handle, ServerInit } from '@sveltejs/kit/hooks';
import { json, redirect, type RequestEvent } from '@sveltejs/kit';
import { building, dev } from '$app/env';
import { KI_NUR_BONS, PAPERLESS_URL, SCHEIN_BENUTZER } from '$app/env/private';
import { abgleich_wenn_faellig, alle_wenn_faellig } from '#lib/server/abgleich';
import { anmeldung_konfig } from '#lib/server/anmeldung_konfig';
import { SITZUNGS_COOKIE, benutzer_nach_namen, person_aufnehmen, sitzung_pruefen, sitzungs_cookie_setzen, sitzungs_hash } from '#lib/server/auth';
import { db_schliessen } from '#lib/server/db';
import { klopfschluessel_aufloesen } from '#lib/server/klopfschluessel';
import { ki_konfig } from '#lib/server/lesen/ki_konfig';
import { alle_stroeme_schliessen } from '#lib/server/live';
import { alten_weg_schliessen } from '#lib/server/paperless_konto';
import { log_schuetzen } from '#lib/server/protokoll';
import { push_bereit } from '#lib/server/push';
import { starten, stoppen } from '#lib/server/takt';
import { einmalig, vorbereiten } from '#lib/server/erster_start';
import { nur_lesen } from '#lib/server/lesemodus';
import { zu_gross } from '#lib/server/zu_gross';
import { paperless_zugang } from '#lib/server/zugang';

let beenden_registriert = false;

export const init: ServerInit = async () => {
	if (building) return;
	log_schuetzen();
	// Wirft mit einer Anleitung, wenn niemand hineinkäme.
	const { oidc } = anmeldung_konfig();
	const anmeldung = dev && SCHEIN_BENUTZER ? 'ohne Anmeldung' : oidc ? `Anmeldung über ${oidc.name} (${oidc.issuer})` : 'Anmeldung mit dem Konto aus Paperless';
	console.log(`Kvit: ${anmeldung}.`);
	if (oidc && !oidc.gruppen.length) console.warn(`Kvit: OIDC_GRUPPEN ist leer. Wer bei ${oidc.name} ein Konto hat, sieht alle Belege, die in Paperless niemandem gehören.`);
	const ki = ki_konfig();
	console.log(ki ? `Kvit: ${KI_NUR_BONS ? 'Kassenbons' : 'Belege'} liest ${ki.anbieter}.` : 'Kvit: Belege werden ohne KI gelesen.');
	if (!push_bereit()) console.warn('Kvit: Keine Mitteilungen, es fehlt VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY oder VAPID_SUBJECT.');
	await vorbereiten(() => {
		void paperless_zugang().then(
			(z) => console.log(`Kvit: Paperless unter ${z.url}${z.url === PAPERLESS_URL ? '' : ', aus den Einstellungen'}${nur_lesen() ? ', nur lesend' : ''}.`),
			(f) => console.error('Kvit: Verbindung zu Paperless nicht gelesen:', (f as Error).message)
		);
		void alten_weg_schliessen().catch((f) => console.error('[anmeldung] Alte Sitzungen nicht beendet:', (f as Error).message));
		starten();
	});
	if (beenden_registriert) return;
	beenden_registriert = true;
	// Offene Ereignisströme sofort schließen, sonst wartet der Server beim Beenden 30 s auf sie.
	process.on('SIGTERM', alle_stroeme_schliessen);
	process.on('SIGINT', alle_stroeme_schliessen);
	process.on('sveltekit:shutdown', () => {
		void stoppen().then(db_schliessen).catch((f) => console.error('Kvit: Fehler beim Beenden:', f));
	});
};

/** Wege, die ohne Anmeldung erreichbar sein müssen. */
const offen = [
	'/anmelden',
	'/abmelden',
	'/abgemeldet',
	'/gesundheit',
	// Prüft selbst, wer fragt (METRIK_SCHLUESSEL).
	'/metrics',
	'/manifest.webmanifest',
	// SvelteKit liefert den Service Worker unter diesem Namen aus. Er darf
	// nicht in den Login umgeleitet werden, sonst gibt es keine Mitteilungen.
	'/service-worker.js'
];

const unter = (pfad: string, wurzel: string) => pfad === wurzel || pfad.startsWith(`${wurzel}/`);

/** Niemand rahmt Kvit ein, um einen Tipp auf „Überwiesen“ zu stehlen, und wohin ein Link führt, verrät nicht, von welchem Beleg er kam. */
const SCHUTZ = { 'content-security-policy': "frame-ancestors 'none'", 'x-frame-options': 'DENY', 'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin' };

/**
 * Unter `/api/` spricht Styr von nebenan, ohne Anmeldung (lib/server/klopfen.ts). Bei Styr gehen zwei Dinge ohne Schlüssel: anklopfen und der
 * Wink, dass dort jemand getrennt hat. Geglaubt wird beides nicht, Kvit fragt in Styr nach. Der Schlüssel vom Anklopfen öffnet drei Wege. Alles
 * andere ist auch für Angemeldete zu. Für Home Assistant gilt eine eigene Lesefreigabe.
 */
const OHNE_SCHLUESSEL = /^((GET|POST|DELETE) \/api\/v1\/anklopfen|DELETE \/api\/v1\/verbund\/styr)$/;
const MIT_KLOPFSCHLUESSEL = /^(GET \/api\/v1\/info|POST \/api\/v1\/verbund|DELETE \/api\/v1\/verbund\/styr)$/;
function abweisen(event: RequestEvent): Response | null {
	const nein = (status: number, fehler: string) => json({ fehler }, { status });
	// Home Assistant darf eine Zahl anfordern. Den Zugriff erlaubt erst das angemeldete Formular.
	if (event.request.method === 'POST' && event.url.pathname === '/api/v1/home-assistant' && event.route.id === '/api/v1/home-assistant') return null;
	// Dieser eine Leseweg prüft seinen eigenen Schlüssel. Keine Sitzung und kein Schlüssel von Styr gilt dafür.
	if (event.request.method === 'GET' && event.url.pathname === '/api/v1/homeassistant' && event.route.id === '/api/v1/homeassistant') return null;
	const weg = `${event.request.method} ${event.url.pathname}`;
	// Etwas anderes als „Bearer“ meint nicht Kvit, das setzt vielleicht ein Proxy davor.
	const schluessel = /^Bearer\s+(\S+)$/i.exec(event.request.headers.get('authorization') ?? '')?.[1];
	if (!schluessel) return OHNE_SCHLUESSEL.test(weg) ? null : nein(401, 'Hier geht es nur mit einem Schlüssel.');
	const k = klopfschluessel_aufloesen(schluessel);
	if (!k) return nein(401, 'Dieser Schlüssel gilt nicht (mehr).');
	if (!MIT_KLOPFSCHLUESSEL.test(weg)) return nein(403, 'Dieser Schlüssel taugt nur zum Verbinden.');
	event.locals.klopft = k;
	return null;
}

function schuetzen(antwort: Response): Response {
	for (const [k, w] of Object.entries(SCHUTZ)) if (!antwort.headers.has(k)) antwort.headers.set(k, w);
	return antwort;
}

export const handle: Handle = async ({ event, resolve: weiter }) => {
	// Unter welcher Adresse Kvit sich kennt; AdressHinweis.svelte vergleicht sie mit der im Browser.
	const resolve: typeof weiter = (e) => weiter(e, { transformPageChunk: ({ html }) => html.replace('%kvit.adresse%', e.url.origin) });
	const pfad = event.url.pathname;
	if (einmalig() && pfad !== '/gesundheit') {
		if (event.route?.id === '/einrichten') return schuetzen((await zu_gross(event)) ?? (await resolve(event)));
		redirect(303, '/einrichten');
	}
	if (event.route?.id === '/einrichten') redirect(303, '/anmelden');
	// Auch wenn jemand den Pfad verschlüsselt schreibt (`/%61pi`): SvelteKit findet den Weg trotzdem.
	if (unter(pfad, '/api') || event.route?.id?.startsWith('/api/')) return schuetzen(abweisen(event) ?? (await zu_gross(event)) ?? (await resolve(event)));
	const sitzungs_id = event.cookies.get(SITZUNGS_COOKIE);
	if (dev && SCHEIN_BENUTZER) {
		// Nur in `npm run dev`: angemeldet ohne Anmeldung. Im gebauten Server ist `dev` falsch, dort greift das nie.
		event.locals.benutzer =
			(await benutzer_nach_namen(SCHEIN_BENUTZER)) ??
			(await person_aufnehmen({
				sub: `schein:${SCHEIN_BENUTZER}`,
				benutzername: SCHEIN_BENUTZER,
				anzeigename: SCHEIN_BENUTZER.charAt(0).toUpperCase() + SCHEIN_BENUTZER.slice(1),
				email: null,
				bild_url: null
			}));
	} else if (sitzungs_id) {
		const ergebnis = await sitzung_pruefen(sitzungs_id);
		if (ergebnis) {
			event.locals.benutzer = ergebnis.benutzer;
			event.locals.sitzung = sitzungs_hash(sitzungs_id);
			// Name und Bild vom Anbieter, einmal am Tag im Hintergrund.
			abgleich_wenn_faellig(ergebnis.benutzer);
			alle_wenn_faellig();
			// Rollierende Verlängerung: Wer die App benutzt, bleibt drin.
			if (ergebnis.verlaengert_bis) sitzungs_cookie_setzen(event.cookies, event.url, sitzungs_id);
		} else {
			event.cookies.delete(SITZUNGS_COOKIE, { path: '/' });
		}
	}

	if (!event.locals.benutzer && !offen.some((o) => unter(pfad, o))) {
		// Datenwege der Seiten bekommen 401 statt einer Umleitung.
		if (pfad === '/live' || unter(pfad, '/push') || event.request.headers.get('x-sveltekit-action')) {
			return json({ fehler: 'Nicht angemeldet.' }, { status: 401 });
		}
		redirect(303, `/anmelden?weiter=${encodeURIComponent(pfad + event.url.search)}`);
	}

	return schuetzen((event.locals.benutzer ? null : await zu_gross(event)) ?? (await resolve(event)));
};
