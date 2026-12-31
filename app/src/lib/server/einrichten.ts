/**
 * Adresse und Token von Paperless aus der App heraus ändern (Einstellungen ›
 * Verbindungen). Gesichert wird erst, wenn Paperless damit antwortet und dort
 * dieselben Dokumente liegen wie bisher.
 *
 * Ändern darf das, wer in Paperless Superuser ist: Eigene Rollen hat Kvit
 * nicht, und wer es auf ein anderes Paperless zeigen lässt, könnte allen
 * erfundene Rechnungen vorlegen.
 */
import { adressen_lesen, link_lesen, selbe_adresse } from '#lib/zugang';
import { db } from './db';
import { dokument } from './db/schema';
import { eingang_uebernehmen, ist_konto_von, merken, merker_lesen, type Person, type Wer } from './dokumente';
import { EingabeFehler } from './fehler';
import { paperless_stand } from './metriken';
import { im_eingang, mehrere, pruefen, stammdaten, type Befund } from './paperless';
import { paperless_zugang, zugang_sichern, type Zugang } from './zugang';

/* ------------------------------------------------------------------ */
/* Wer darf                                                            */
/* ------------------------------------------------------------------ */

const SUPERUSER = 'superuser';

/**
 * Hält fest, wer in Paperless Superuser ist, mit jedem Lauf (takt.ts). Gilt
 * der Token eines Tages nicht mehr, kann Kvit nicht mehr nachsehen, und genau
 * dann muss ihn jemand ändern können.
 */
export async function superuser_merken(frisch = false): Promise<void> {
	const namen = JSON.stringify((await stammdaten(frisch)).superuser);
	if (namen !== (await merker_lesen(SUPERUSER))) await merken(SUPERUSER, namen);
}

export async function darf_einrichten(p: Wer): Promise<boolean> {
	const namen = JSON.parse((await merker_lesen(SUPERUSER)) ?? '[]') as string[];
	return namen.some((n) => ist_konto_von(p, n));
}

/**
 * Dasselbe, aber gerade nachgesehen: Wem es in Paperless eben genommen wurde, der soll es hier nicht noch fünf Minuten lang dürfen. Nur, wo jemand
 * eine beliebige Adresse eintragen kann. Es dauert, solange Paperless braucht: Beim Klopfen überholte das Abbrechen sonst das Verbinden.
 */
export async function darf_jetzt(p: Wer): Promise<boolean> {
	if (paperless_stand().fehler === null) await superuser_merken(true).catch(() => undefined);
	return darf_einrichten(p);
}

/* ------------------------------------------------------------------ */
/* Verbinden                                                           */
/* ------------------------------------------------------------------ */

/** Ein Kopfzeilenwert, ohne Umbrüche und Sonderzeichen. Sonst stünde er in der Fehlermeldung von `fetch` und damit im Log. */
const TOKEN = /^[\x21-\x7e]{1,1000}$/;

export async function verbinden(e: { url: string; schluessel: string; link: string }, p: Person): Promise<void> {
	if (!(await darf_jetzt(p))) throw new EingabeFehler('Das kann nur, wer in Paperless Superuser ist.', 403);

	const adressen = adressen_lesen(e.url);
	if (adressen.length === 0) throw new EingabeFehler('Bitte die Adresse von Paperless angeben, etwa https://paperless.example.org.');
	const link = link_lesen(e.link);
	if (e.link && !link) throw new EingabeFehler('„Im Browser“ versteht Kvit nicht. Beispiel: https://paperless.example.org');
	if (e.schluessel && !TOKEN.test(e.schluessel)) throw new EingabeFehler('Im Token stehen Zeichen, die nicht hineingehören. Bitte noch einmal kopieren.');
	const alt = await paperless_zugang();
	// Den bisherigen Token bekommt nur die bisherige Adresse zu sehen, kein vertippter und kein fremder Server.
	const bleibt = selbe_adresse(e.url, alt.url);
	if (!e.schluessel && !bleibt) throw new EingabeFehler('Für eine neue Adresse bitte auch den Token eingeben.');

	let z!: Zugang;
	let befund!: Befund;
	for (const url of bleibt ? [adressen[0]] : adressen) {
		z = { url, schluessel: e.schluessel || alt.schluessel, link };
		befund = await pruefen(z);
		if (!('kein_paperless' in befund)) break;
	}
	if ('fehler' in befund) throw new EingabeFehler(befund.fehler, 422);
	const eingang = await selber_bestand(z, befund.konto);

	await zugang_sichern(z, p.id, (tx) => eingang_uebernehmen(eingang, tx));
	paperless_stand(true);
	console.log(`[paperless] ${p.benutzername} hat die Verbindung geändert: ${z.url}`);
}

/**
 * Haken, Fristen und „erledigt“ hängen an der Nummer eines Dokuments. In einem
 * anderen Paperless trägt dieselbe Nummer irgendein anderes, und was es dort
 * nicht gibt, vergäße Kvit samt allem, was daran hängt.
 *
 * Erkennbar ist derselbe Bestand daran, wann ein Dokument hinzukam, auf die
 * Millisekunde. Das bleibt auch, wenn Paperless auf einen anderen Rechner umzieht.
 * Liefert, was dort im Posteingang liegt.
 */
async function selber_bestand(z: Zugang, konto: { username: string; superuser: boolean }): Promise<number[]> {
	const hier = await db.select({ id: dokument.id, am: dokument.hinzugefuegtAm, fehlt: dokument.fehlt }).from(dokument);
	if (hier.length === 0) throw new EingabeFehler('Kvit führt noch kein Dokument und kann nicht vergleichen, ob es dasselbe Paperless ist. Bitte PAPERLESS_URL und PAPERLESS_TOKEN auf dem Server ändern.', 409);
	const [gefunden, eingang] = await Promise.all([mehrere(hier.map((d) => d.id), z), im_eingang(z)]).catch((f) => {
		console.warn('[paperless] Bestand nicht verglichen:', (f as Error).message);
		throw new EingabeFehler('Kvit konnte dort nicht nachsehen, ob es dasselbe Paperless ist. Bitte noch einmal versuchen.', 422);
	});
	const dort = new Map(gefunden.map((d) => [d.id, new Date(d.added).getTime()]));
	const da = hier.filter((d) => dort.has(d.id));
	const anders = da.some((d) => dort.get(d.id) !== d.am.getTime());
	// Einem eingeschränkten Konto fehlen womöglich nur einzelne Freigaben.
	if (!anders && !konto.superuser && hier.some((d) => !d.fehlt && !dort.has(d.id))) throw new EingabeFehler(`„${konto.username}“ sieht dort nicht alles, was Kvit führt. Prüfe die Lesefreigaben für dieses Konto.`, 422);
	if (anders || da.length === 0) throw new EingabeFehler('Das ist ein anderes Paperless: Dort liegen andere Dokumente, Haken und Erledigtes passten nicht mehr dazu. Es bleibt bei der bisherigen Verbindung.', 409);
	// Eine Kopie von gestern kennt alles bis gestern und nichts danach. Was jemand gelöscht hat, fehlt dagegen mittendrin.
	const bis = Math.max(...da.map((d) => d.am.getTime()));
	if (hier.some((d) => !d.fehlt && d.am.getTime() > bis)) throw new EingabeFehler('Dort fehlt, was zuletzt dazukam. Vermutlich ist das eine ältere Kopie, und Kvit vergäße Offenes und Haken. Es bleibt bei der bisherigen Verbindung.', 409);
	return eingang.map((d) => d.id);
}
