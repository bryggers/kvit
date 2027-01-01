/** Eine widerrufbare Lesefreigabe für den Haushalt. Nur beim manuellen Anlegen sieht der Browser den Schlüssel. */
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { tag_schluessel } from '#lib/zeit';
import { vertraulich } from './arten';
import { db } from './db';
import { dokument, merker } from './db/schema';
import { ist_offen, merker_lesen, vorhanden, type Wer } from './dokumente';
import { darf_einrichten, superuser_merken } from './einrichten';
import { EingabeFehler } from './fehler';
import { paperless_stand } from './metriken';
import { betrag_hier, gemeinsam_im_register } from './register';
import { zugang_nummer } from './zugang';

const NAME = 'homeassistant';
const abdruck = (text: string) => createHash('sha256').update(text).digest();
type Freigabe = { id: string; hash: string; betraege: boolean };
type Stand = { instanz: string; freigabe: Freigabe | null };

async function lesen(): Promise<Stand | null> {
	const wert = await merker_lesen(NAME);
	return wert ? JSON.parse(wert) : null;
}

export async function ha_einstellung() {
	const f = (await lesen())?.freigabe;
	return f ? { id: f.id, betraege: f.betraege } : null;
}

let widerrufe = 0;
export const ha_stand = () => zugang_nummer() + '/' + widerrufe;

/** Neue Rechte nur mit aktueller Auskunft. Einschränken und widerrufen geht auch bei einem Ausfall. */
export async function ha_rechte(p: Wer, frisch: boolean) {
	if (frisch) {
		await superuser_merken(true).catch(() => {
			throw new EingabeFehler('Kvit kann deine Rechte in Paperless gerade nicht prüfen. Versuche es später erneut.', 503);
		});
	}
	if (!(await darf_einrichten(p))) throw new EingabeFehler('Das kann nur, wer in Paperless Superuser ist.', 403);
}

const geaendert = () => new EingabeFehler('Die Freigabe hat sich geändert. Öffne die Einstellungen noch einmal.', 409);

export async function ha_aendern(was: 'anlegen' | 'trennen' | 'betraege', id: string, betraege: boolean, stand = ha_stand()) {
	const vorher = await lesen();
	if (stand !== ha_stand()) throw geaendert();
	const neu: Stand = { instanz: vorher?.instanz ?? randomUUID(), freigabe: null };
	let schluessel: string | undefined;
	if (was === 'anlegen') {
		if (vorher?.freigabe) throw geaendert();
		schluessel = 'kvit_ha_' + randomBytes(32).toString('base64url');
		neu.freigabe = { id: randomUUID(), hash: abdruck(schluessel).toString('hex'), betraege };
	} else {
		// Ein altes Blatt darf keinem inzwischen neu ausgestellten Schlüssel Beträge freigeben.
		if (!vorher?.freigabe || vorher.freigabe.id !== id) throw geaendert();
		if (was === 'betraege') neu.freigabe = { ...vorher.freigabe, betraege };
	}
	const wert = JSON.stringify(neu);
	const erfolg = vorher
		? await db.update(merker).set({ wert, am: new Date() }).where(and(eq(merker.name, NAME), eq(merker.wert, JSON.stringify(vorher)))).returning({ name: merker.name })
		: await db.insert(merker).values({ name: NAME, wert }).onConflictDoNothing().returning({ name: merker.name });
	if (!erfolg.length) throw geaendert();
	if (was === 'trennen') widerrufe++;
	return { schluessel };
}

export async function ha_freigabe(schluessel: string) {
	if (!/^kvit_ha_[a-zA-Z0-9_-]{43}$/.test(schluessel)) return null;
	const s = await lesen();
	if (!s?.freigabe || !timingSafeEqual(abdruck(schluessel), Buffer.from(s.freigabe.hash, 'hex'))) return null;
	return { instanz_id: s.instanz, betraege: s.freigabe.betraege };
}

/** Bei einem fehlenden oder alten Abgleich ist unbekannt, was noch gemeinsam ist. */
function aktueller_abgleich() {
	const { am, fehler } = paperless_stand();
	if (!am || fehler !== null) return null;
	const alter = Date.now() - am.getTime();
	return alter >= 0 && alter < 5 * 60_000 ? am : null;
}

export async function ha_uebersicht(betraege: boolean) {
	const abgleich = aktueller_abgleich();
	if (!abgleich) return null;
	const verbindung = zugang_nummer();
	const gemeinsam = await gemeinsam_im_register();
	const liste = await db
		.select({
			id: dokument.id,
			art: dokument.art,
			besitzer: dokument.besitzer,
			aufgabe: dokument.aufgabe,
			faellig: dokument.faellig,
			betrag: dokument.betrag,
			waehrung: dokument.waehrung
		})
		.from(dokument)
		.where(and(ist_offen, vorhanden, isNull(dokument.besitzer), isNull(dokument.doppeltVon)));
	if (verbindung !== zugang_nummer() || !aktueller_abgleich()) return null;
	let rechnungen = 0, antworten = 0, ohne_betrag = 0;
	const fristen = new Map<string, number>();
	const rechnungsfristen = new Map<string, number>();
	const antwortfristen = new Map<string, number>();
	const summen = new Map<string, number>();
	for (const d of liste) {
		if (!gemeinsam(d.id) || vertraulich(d.art) || (d.aufgabe !== 'antworten' && d.aufgabe !== 'ueberweisen')) continue;
		if (d.faellig) {
			const gruppe = d.aufgabe === 'antworten' ? antwortfristen : rechnungsfristen;
			gruppe.set(d.faellig, (gruppe.get(d.faellig) ?? 0) + 1);
			fristen.set(d.faellig, (fristen.get(d.faellig) ?? 0) + 1);
		}
		if (d.aufgabe === 'antworten') {
			antworten++;
			continue;
		}
		rechnungen++;
		if (!betraege) continue;
		const { geld } = betrag_hier(d);
		if (!geld || !/^[A-Z]{3}$/.test(geld.waehrung)) {
			ohne_betrag++;
			continue;
		}
		// Die Datenbank führt zwei Nachkommastellen. Erst in Hundertstel umrechnen, dann addieren.
		const summe = (summen.get(geld.waehrung) ?? 0) + Math.round(geld.betrag * 100);
		if (!Number.isSafeInteger(summe)) return null;
		summen.set(geld.waehrung, summe);
	}
	return {
		heute: tag_schluessel(new Date()), abgleich_am: abgleich.toISOString(), rechnungen, antworten,
		fristen: Object.fromEntries(fristen),
		rechnungsfristen: Object.fromEntries(rechnungsfristen),
		antwortfristen: Object.fromEntries(antwortfristen),
		...(betraege ? { betraege: { summen: Object.fromEntries(summen), ohne_betrag } } : {})
	};
}
