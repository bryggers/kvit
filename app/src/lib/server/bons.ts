/**
 * Kassenbons: erkennen, lesen und in Styr einräumen.
 *
 * Ein Schritt in jedem Lauf (takt.ts), nach dem gewöhnlichen Lesen und vor dem
 * Melden, damit in der Mitteilung schon steht, wie viel einzuräumen ist. Ohne
 * Verbindung zu Styr geschieht nichts davon: Kein Bild geht an die KI für
 * Artikel, die niemand braucht.
 *
 * Kvit weiß, was auf dem Bon steht, Styr weiß, was das im Vorrat ist und was
 * davon schon eingeräumt wurde. Deshalb fragt die Seite des Belegs Styr jedes
 * Mal, und hier steht nur, wer zuletzt eingeräumt hat.
 *
 * Von selbst geht nur hinaus, was allen gehört. Einen Beleg, der in Paperless
 * einer Person gehört, räumt nur sie ein, mit einem Tipp: Styr zeigt seinen
 * Vorrat dem ganzen Haushalt, und vielleicht ist ein Geschenk dabei.
 */
import { and, asc, eq, exists, gte, inArray, isNotNull, isNull, lt, ne, not, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { BONERKENNUNG, KI_NUR_BONS } from '$app/env/private';
import { tag_mit_monat } from '#lib/dokument';
import { menge_text, type Einkauf, type EinkaufZeile, type Wissen } from '#lib/styr';
import { tag_schluessel, zeitpunkt } from '#lib/zeit';
import { ist_beleg, ist_rechnung, vertraulich } from './arten';
import { db } from './db';
import { benutzer, bon, dokument, type Bon, type Dokument } from './db/schema';
import { gesehen_setzen, ist_gesehen, vom_bon_ergaenzen, vorhanden, vorname, zahlung_unklar, type Person } from './dokumente';
import { EingabeFehler } from './fehler';
import { bon_lesen } from './lesen/bon';
import { bon_aus_text } from './lesen/bontext';
import { ki_bereit } from './lesen/ki';
import { tage_zwischen } from './lesen/text';
import { melden } from './live';
import { eines as aus_paperless, erreichbar, namen, PaperlessFehler, type PlDokument } from './paperless';
import { im_papierkorb } from './papierkorb';
import { HOECHSTENS_BONSEITEN, seite_form, streifen, type Seitenform } from './seiten';
import { kassenbon, styr_stand, styr_wieder_da, styr_zugang, StyrFehler, verhalten, type Verhalten } from './styr';

const TAG = 86_400_000;
/** So weit zurück sieht Kvit nach Bons, etwa wenn Styr erst heute verbunden wurde. */
const FRISCH_TAGE = 7;
/** So lange wartet ein Bon darauf, dass Styr wieder antwortet. */
const WARTEN_TAGE = 14;
/** Was sich nicht lesen ließ, versucht Kvit nach einer Minute wieder, dann nach zwei, vier, bis zu einmal am Tag. Nach zwei Wochen sind es so viele Versuche. */
const HOECHSTENS_VERSUCHE = 24;
const wieder_dran = (jetzt: Date) => sql`(${bon.versuche} = 0 or ${bon.versuchtAm} + interval '1 minute' * least(power(2, ${bon.versuche} - 1), 1440) <= ${jetzt.toISOString()}::timestamptz)`;
/** So lange kennt Kvit einen Bon noch, dessen Beleg jemand gelöscht hat. */
const WIEDERERKENNEN_TAGE = 30;
/** Älter als das ist vom Einkauf kaum noch alles da. Von selbst räumt Kvit so einen Bon nicht mehr ein. */
export const SELBST_BIS_TAGE = 3;
/** Danach ist erst einmal das Melden dran. */
const LESEN_HOECHSTENS_MS = 90_000;

/** Das Original, solange es das noch gibt und alle es sehen, die auch diesen Beleg sehen. */
const original = alias(dokument, 'original');
const gilt_als_original = and(eq(original.fehlt, false), eq(original.id, bon.doppeltVon), or(isNull(original.besitzer), eq(original.besitzer, dokument.besitzer)));

/**
 * Eins nach dem anderen, je Beleg: Während jemand einräumt, legt kein neues
 * Lesen andere Zeilennummern darunter. Ein Prozess, also genügt der Speicher.
 */
const reihen = new Map<number, Promise<unknown>>();
function der_reihe_nach<T>(id: number, tun: () => Promise<T>): Promise<T> {
	const p = (reihen.get(id) ?? Promise.resolve()).then(tun);
	const ende = p.then(
		() => undefined,
		() => undefined
	);
	reihen.set(id, ende);
	void ende.then(() => reihen.get(id) === ende && reihen.delete(id));
	return p;
}

/* ------------------------------------------------------------------ */
/* Erkennen                                                            */
/* ------------------------------------------------------------------ */

const LADEN = /\b(?:edeka|e[ -]?center|rewe|nahkauf|aldi|lidl|netto|penny|kaufland|norma|famila|combi|marktkauf|globus|tegut|hit|real|budni|rossmann|dm|alnatura|denns?|spar|billa|hofer|migros|coop|getränkemarkt|supermarkt|drogerie(?:markt)?)\b/i;
const HEISST_SO = /kassen(?:bon|beleg|zettel)|\bbon\b|\beinkauf\b|supermarkt|lebensmittel/i;
/** Im Bonmodus reicht ein schmaler Scan oder „Einkauf“ im Titel allein nicht aus. */
const BONNAME = /\b(?:kassen(?:bons?|beleg|zettel)|bon)\b/i;
const KASSE = /\bkassen(?:bon|beleg|zettel)\b|\bbon[- ]?(?:nr|nummer)|\btse\b|\bsumme\s+(?:eur|€)|dank f(?:ü|u|ue)r (?:ihren|deinen|den) einkauf|\d,\d{2}\s*(?:€\s*)?[AB]\b/i;
/** Was auf fast jedem Bon steht und auf kaum einer Rechnung alles zugleich. */
const MERKMALE = [
	/\bkassen(?:bon|beleg|zettel)\b/i,
	/\bbon[- ]?(?:nr|nummer)/i,
	/\btse\b|\btransaktion/i,
	/\bes bediente\b|\bbediener/i,
	/\bgirocard\b|\bkartenzahlung\b|\bterminal\b|k-u-n-d-e-n-b-e-l-e-g/i,
	/\br(?:ü|u|ue)ckgeld\b|\bzur(?:ü|u|ue)ck\b|\bbar(?:geld)?\b/i,
	/\bsumme\s+(?:eur|€)|\bzu zahlen\b|\bzwi(?:schen|\.)?\s?summe\b/i,
	/\b(?:posten|artikel)\b/i,
	/dank f(?:ü|u|ue)r (?:ihren|deinen|den) einkauf/i,
	/\d,\d{2}\s*(?:€\s*)?[AB12]\b/
];
const GENUG = 3;
const bontext = (text: string) => MERKMALE.filter((m) => m.test(text)).length >= GENUG;

/** Eine Rechnung, die noch zu überweisen ist, ist keiner, und PayPal schickt nur Zahlungen. */
const sicher_keiner = (d: Pick<Dokument, 'aufgabe' | 'gelesenMit'>) => d.aufgabe !== null || (!!d.gelesenMit?.startsWith('regel:') && !['regel:ohne-text', 'regel:keine-ki'].includes(d.gelesenMit));

/**
 * Lohnt es, das Bild anzusehen? Lieber einmal zu oft, das kostet den Bruchteil
 * eines Cents. Ob es einer ist, sagt danach die KI. Auf den Text allein ist
 * kein Verlass: Von einem Foto liest die Texterkennung manchmal gar nichts.
 */
export function vielleicht_bon(d: Pick<Dokument, 'titel' | 'kurz' | 'absender' | 'art' | 'aufgabe' | 'gelesenMit'>, text: string, seite: Seitenform | null): boolean {
	if (sicher_keiner(d)) return false;
	// Schmal wie ein Bon, oder viel länger als ein Blatt: Eine Scan-App schneidet auf das Papier zu, und dann stimmen die Maße nicht.
	if (seite && (seite.verhaeltnis > 1.7 || (seite.breite_mm !== null && seite.breite_mm < 100 && seite.verhaeltnis > 1))) return true;
	if (bontext(text)) return true;
	return HEISST_SO.test(`${d.titel} ${d.kurz ?? ''} ${d.art ?? ''}`) || (ist_beleg(d.art) && LADEN.test(`${d.absender ?? ''} ${d.titel}`));
}

/** Eine IBAN steht auch bei Lastschrift auf dem Bon. Die Artikel darf Kvit lesen, als bezahlt gilt er dadurch nicht. */
const ZAHLUNGSAUFFORDERUNG = /überweis|ueberweis|zahlbar (?:bis|innerhalb)|zahlungsziel|fällig am/i;
const iban = (text: string) => /\biban\b/i.test(text);
const noch_zu_zahlen = (text: string) => iban(text) || ZAHLUNGSAUFFORDERUNG.test(text);

/* ------------------------------------------------------------------ */
/* Lesen                                                               */
/* ------------------------------------------------------------------ */

export async function bons_lesen(jetzt = new Date()): Promise<number> {
	await belege_ergaenzen();
	await aufraeumen(jetzt);
	if (BONERKENNUNG === 'aus' || !(await styr_zugang())) return 0;
	// Stand irgendwo „antwortet gerade nicht“, laden die offenen Seiten neu, sobald Styr wieder da ist.
	if (await styr_wieder_da()) melden();
	const vor = (tage: number) => new Date(jetzt.getTime() - tage * TAG);
	const ging_nicht = and(lt(bon.versuche, HOECHSTENS_VERSUCHE), wieder_dran(jetzt));
	const fehlt_noch = or(
		and(inArray(bon.stand, ['gescheitert', 'unklar']), ging_nicht),
		ki_bereit() ? and(eq(bon.stand, 'pruefen'), gte(dokument.hinzugefuegtAm, vor(FRISCH_TAGE))) : undefined,
		and(eq(bon.stand, 'wartet'), gte(bon.versuchtAm, vor(WARTEN_TAGE))),
		// Gelesen, aber Styr hat noch nicht dazu gesagt, was das ist. Ein zweiter Scan ist erst dran, wenn es den ersten nicht mehr gibt.
		and(eq(bon.stand, 'gelesen'), isNull(bon.abgeglichenAm), isNull(original.id), ging_nicht)
	);
	const offen = await db
		.select({ d: dokument, b: bon })
		.from(dokument)
		.leftJoin(bon, eq(bon.dokumentId, dokument.id))
		.leftJoin(original, gilt_als_original)
		.where(and(vorhanden, inArray(dokument.stand, ['gelesen', 'ungelesen']), or(and(isNull(bon.dokumentId), gte(dokument.hinzugefuegtAm, vor(FRISCH_TAGE))), fehlt_noch)))
		// Was klemmt oder wartet, hält Neues nicht auf.
		.orderBy(sql`coalesce(${bon.versuche}, 0)`, sql`${bon.dokumentId} is not null`, asc(dokument.id))
		.limit(20);
	if (offen.length === 0) return 0;
	/** Einmal fragen genügt: Ist Styr weg, ist es das für alle. Dann merkt sich Kvit nur, was darauf wartet. */
	const wissen = await kassenbon<Wissen>('wissen').catch(() => null);
	const beginn = Date.now();
	let neu = 0;
	for (const { d, b } of offen) {
		if (Date.now() - beginn > LESEN_HOECHSTENS_MS) break;
		// Was gerade in den Papierkorb kommt, ruht (papierkorb.ts).
		if (im_papierkorb(d.id) || (!wissen && b)) continue;
		try {
			if (b?.stand === 'gelesen') await mit_styr_abgleichen(d.id, jetzt);
			else if ((await einlesen(d, jetzt, false, wissen)) === 'keiner') continue;
			neu++;
		} catch (f) {
			if (f instanceof AllesWeg) break;
			console.error(`[bon] ${d.id} nicht gelesen:`, (f as Error).message);
		}
	}
	if (neu) melden();
	return neu;
}

/** Styr oder Paperless antwortet überhaupt nicht: Das liegt nicht an diesem Bon und zählt nicht als Versuch. */
class AllesWeg extends Error {}
const alles_weg = async (f: unknown) => (f instanceof StyrFehler && !(await kassenbon('wissen').catch(() => null))) || (f instanceof PaperlessFehler && !(await erreichbar()));

type Ausgang = 'gelesen' | 'keiner' | 'behalten' | 'wartet';
const liest = new Map<number, Promise<Ausgang>>();
/** Zwei zugleich für denselben Beleg wären doppelt bezahlt. */
function einlesen(d: Dokument, jetzt: Date, gefragt: boolean, wissen?: Wissen | null): Promise<Ausgang> {
	let p = liest.get(d.id);
	if (!p) liest.set(d.id, (p = lesen_und_sichern(d, jetzt, gefragt, wissen).finally(() => liest.delete(d.id))));
	return p;
}

const bon_zu = async (id: number): Promise<Bon | undefined> => (await db.select().from(bon).where(eq(bon.dokumentId, id)))[0];

function kurzer_bon(d: Dokument, p: PlDokument, art: string | null): boolean {
	if (sicher_keiner(d) || p.page_count !== 1 || (art && !ist_beleg(art))) return false;
	const text = p.content ?? '';
	if (noch_zu_zahlen(text) || !/\b(?:gesamt(?:betrag|summe)?|summe|total|zu zahlen|endbetrag)\b/i.test(text)) return false;
	return /\b(?:kassenbon|kassenbeleg|bon[- ]?nr|tse|rückgeld)\b/i.test(text) ||
		((ist_beleg(art) || LADEN.test(text.slice(0, 180))) && /\b(?:bar|girocard|kartenzahlung)\b/i.test(text));
}

/** Sieht der Beleg nach einem Kassenbon aus? Seine Datei holt Kvit nur, wenn es darauf ankommt. */
async function sieht_so_aus(d: Dokument, p: PlDokument, art: string | null): Promise<boolean> {
	if (sicher_keiner(d) || (p.page_count ?? 1) > HOECHSTENS_BONSEITEN) return false;
	if (KI_NUR_BONS || !ki_bereit()) {
		const text = p.content ?? '';
		if (p.page_count !== 1) return false;
		const eindeutig = KASSE.test(text) && bontext(text);
		return eindeutig || (!iban(text) && (BONNAME.test(p.title) || BONNAME.test(art ?? '')));
	}
	const form = await seite_form(d.id).catch((f) => {
		// Gibt Paperless sie gerade nicht her, ist es später noch einmal dran. Lässt sie sich nicht öffnen, entscheidet der Text.
		if (f instanceof PaperlessFehler) throw f;
		return null;
	});
	return vielleicht_bon({ ...d, art }, p.content ?? '', form);
}

/**
 * `gefragt`: Jemand hat es selbst verlangt, dann zählt nicht, wonach es
 * aussieht. `wissen`: was Styr kennt, `null`, wenn es gerade nicht antwortet.
 * `behalten`: Es bleibt bei den Artikeln, die schon dastehen. Die ersetzt nur
 * ein neues Ergebnis, nie ein Fehlschlag.
 */
async function lesen_und_sichern(d: Dokument, jetzt: Date, verlangt: boolean, wissen?: Wissen | null): Promise<Ausgang> {
	const vorher = await bon_zu(d.id);
	const gut = vorher?.stand === 'gelesen';
	const gefragt = verlangt || (vorher?.gefragt === true && !gut);
	const sichern = async (werte: Omit<typeof bon.$inferInsert, 'dokumentId'>) => {
		const leer = { laden: null, tag: null, uhrzeit: null, summe: null, waehrung: null, stimmt: false, stornoOffen: false, bezahlt: false, posten: [], doppeltVon: null, nummer: null, bereit: 0, abgeglichenAm: null, eingeraeumt: false, eingeraeumtAm: null, eingeraeumtVon: null };
		// Ein Tipp im lokalen Modus ist keine Freigabe für einen später eingerichteten Bildanbieter.
		const alles = { ...leer, versuche: 0, versuchtAm: jetzt, gefragt: gefragt && ki_bereit(), ...werte };
		await db.insert(bon).values({ dokumentId: d.id, ...alles }).onConflictDoUpdate({ target: bon.dokumentId, set: alles });
	};
	const keiner = async (): Promise<Ausgang> => (gut ? 'behalten' : (await sichern({ stand: 'keiner' }), 'keiner'));
	const wartet = async (): Promise<Ausgang> => (gut ? 'behalten' : (await sichern({ stand: 'wartet' }), 'wartet'));
	/** Solange Kvit nicht weiß, ob es überhaupt ein Bon ist, sagt es auch nicht, die Artikel ließen sich nicht lesen. */
	let sicher_einer = gefragt;
	try {
		// Frisch aus Paperless: Vielleicht hat es dort eben jemand zu Lohn erklärt oder für sich genommen.
		const p = await aus_paperless(d.id);
		if (!p) return gut ? 'behalten' : 'keiner';
		const { art } = await namen(p);
		if (vertraulich(d.art) || vertraulich(art)) return await keiner();
		if (KI_NUR_BONS || !ki_bereit()) {
			if (sicher_keiner(d) || (art && !ist_beleg(art)) || (d.art && !ist_beleg(d.art))) return await keiner();
			if (ZAHLUNGSAUFFORDERUNG.test(p.content ?? '')) return await keiner();
		}
		const bild_erlaubt = gefragt || await sieht_so_aus(d, p, art);
		// Ein kurzer Bon kann für den lokalen Abgleich reichen, ohne ein Bild freizugeben.
		if (!bild_erlaubt && !kurzer_bon(d, p, art)) return await keiner();
		sicher_einer = true;
		if (wissen === null) return await wartet();
		const w = wissen ?? (await kassenbon<Wissen>('wissen'));
		// Eben getrennt: Dann geht auch kein Bild mehr hinaus.
		if (!w || !(await styr_zugang())) throw new StyrFehler('Styr ist nicht mehr verbunden.', 0);
		const namen_im_vorrat = w.lebensmittel.map((l) => l.name);
		let g = bon_aus_text(p.content ?? '', namen_im_vorrat);
		if (!g) {
			if (!ki_bereit()) {
				if (gut) return 'behalten';
				await sichern({ stand: 'pruefen' });
				return 'keiner';
			}
			if (!bild_erlaubt) return await keiner();
			g = await bon_lesen(await streifen(d.id), p.title, namen_im_vorrat);
		}
		if (!g || g.posten.length === 0) return await keiner();

		// Ein verlesenes Jahr ließe Styr am falschen Tag nach dem Einkauf suchen.
		const heute = tag_schluessel(jetzt);
		const tag = g.tag && tage_zwischen(g.tag, heute) >= -1 && tage_zwischen(g.tag, heute) <= 400 ? g.tag : null;
		const ausgang = await der_reihe_nach(d.id, async (): Promise<Ausgang> => {
			if (gut && (await schon_etwas_eingeraeumt(d))) return 'behalten';
			// Eben gelesen, denn das Lesen dauert: Vielleicht hat es inzwischen jemand eingeräumt und wieder zurückgenommen.
			const bisher = await bon_zu(d.id);
			await sichern({
				stand: 'gelesen',
				laden: g.laden,
				tag,
				uhrzeit: g.uhrzeit,
				summe: g.summe,
				waehrung: g.waehrung,
				stimmt: g.stimmt,
				bezahlt: g.stimmt && g.summe !== null && g.waehrung !== null && !ist_rechnung(art) && !noch_zu_zahlen(p.content ?? ''),
				posten: g.posten,
				stornoOffen: g.unklar,
				vonSelbst: bisher?.vonSelbst ?? true,
				doppeltVon: await schon_da(d, tag, g.uhrzeit, g.summe)
			});
			return 'gelesen';
		});
		await belege_ergaenzen(d.id);
		if (ausgang === 'behalten') return ausgang;
	} catch (f) {
		if (await alles_weg(f)) {
			if (gefragt && !gut && (await styr_zugang())) await wartet();
			throw new AllesWeg((f as Error).message);
		}
		if (!gut) await sichern({ stand: sicher_einer ? 'gescheitert' : 'unklar', versuche: (vorher?.versuche ?? 0) + 1 });
		throw f;
	}
	// Ab hier ist er gelesen. Klemmt Styr, holt es ein späterer Lauf nach.
	await mit_styr_abgleichen(d.id, jetzt).catch((f) => console.warn(`[bon] ${d.id}: Styr hat noch nicht geantwortet:`, (f as Error).message));
	return 'gelesen';
}

/** Der Beleg zum Bon ist bezahlt und hat dessen Betrag, wenn er selbst keinen fand. In jedem Lauf, denn auch ein neu gelesener Beleg findet vielleicht wieder keinen. */
async function belege_ergaenzen(id?: number): Promise<void> {
	const l = await db
		.select({ id: bon.dokumentId, summe: bon.summe, waehrung: bon.waehrung })
		.from(bon)
		.innerJoin(dokument, and(vorhanden, eq(dokument.id, bon.dokumentId)))
		.where(and(eq(bon.stand, 'gelesen'), eq(bon.bezahlt, true), zahlung_unklar, id === undefined ? undefined : eq(bon.dokumentId, id)));
	// Hakt es bei einem, sind die anderen trotzdem dran, und die Bons danach auch.
	for (const x of l) await vom_bon_ergaenzen(x.id, x.summe!, x.waehrung!).catch((f) => console.error(`[bon] ${x.id}: Beleg nicht ergänzt:`, (f as Error).message));
	if (l.length) melden();
}

/**
 * Bons, deren Beleg gelöscht ist. Was eingeräumt ist oder jemand zurückgenommen
 * hat, merkt sich Kvit noch eine Weile: Wer denselben besser noch einmal
 * einscannt, soll nichts doppelt einräumen und nichts wiederfinden, was er
 * nicht wollte.
 */
async function aufraeumen(jetzt: Date): Promise<void> {
	const gibt_es = exists(db.select({ x: dokument.id }).from(dokument).where(eq(dokument.id, bon.dokumentId)));
	await db.update(bon).set({ geloeschtAm: jetzt }).where(and(isNull(bon.geloeschtAm), not(gibt_es)));
	// Aus dem Papierkorb zurück.
	await db.update(bon).set({ geloeschtAm: null, besitzer: null }).where(and(isNotNull(bon.geloeschtAm), gibt_es));
	const zu_merken = and(eq(bon.stand, 'gelesen'), or(eq(bon.eingeraeumt, true), eq(bon.vonSelbst, false), and(isNull(bon.abgeglichenAm), isNull(bon.doppeltVon))));
	await db.delete(bon).where(and(isNotNull(bon.geloeschtAm), or(lt(bon.geloeschtAm, new Date(jetzt.getTime() - WIEDERERKENNEN_TAGE * TAG)), not(zu_merken!))));
}

/** Dann behalten die Zeilen ihre Nummern, sonst buchte Styr sie noch einmal. Das weiß nur Styr sicher: Vielleicht ging eine Antwort verloren. */
async function schon_etwas_eingeraeumt(d: Dokument): Promise<boolean> {
	const b = await bon_zu(d.id);
	return b?.stand === 'gelesen' && etwas_eingeraeumt(b, d);
}
async function etwas_eingeraeumt(b: Bon, d: Dokument): Promise<boolean> {
	// An einem gelöschten steht es vielleicht noch, obwohl es am zweiten längst jemand zurückgenommen hat.
	if (b.eingeraeumt && b.geloeschtAm === null) return true;
	return (await kassenbon<Antwort>('abgleichen', fuer_styr(b, d)))?.eingeraeumt ?? b.eingeraeumt;
}

/**
 * Denselben Bon noch einmal eingescannt? Tag, Uhrzeit auf die Minute und Summe
 * genügen. Am besten einer, dessen Beleg es noch gibt, sonst einer von vor dem
 * Löschen. Was der anderen Person allein gehört, verrät Kvit nicht.
 */
async function schon_da(d: Pick<Dokument, 'id' | 'besitzer'>, tag: string | null, uhrzeit: string | null, summe: number | null): Promise<number | null> {
	if (!tag || !uhrzeit || summe === null) return null;
	const wem = sql`coalesce(${dokument.besitzer}, ${bon.besitzer})`;
	// Was schon als zweiter Scan von diesem hier gilt, ist nicht sein erster.
	const nicht_von_hier = or(isNull(bon.doppeltVon), ne(bon.doppeltVon, d.id));
	const [x] = await db
		.select({ id: bon.dokumentId })
		.from(bon)
		.leftJoin(dokument, eq(dokument.id, bon.dokumentId))
		.where(and(or(isNull(dokument.id), vorhanden), ne(bon.dokumentId, d.id), nicht_von_hier, eq(bon.stand, 'gelesen'), eq(bon.tag, tag), eq(bon.uhrzeit, uhrzeit), eq(bon.summe, summe), or(isNull(wem), d.besitzer === null ? undefined : eq(wem, d.besitzer))))
		.orderBy(sql`${dokument.id} is null`, sql`${bon.doppeltVon} is not null`, asc(bon.dokumentId))
		.limit(1);
	return x?.id ?? null;
}

/** Unter dieser Nummer kennt Styr den Bon. */
const nummer = (b: Pick<Bon, 'dokumentId' | 'nummer'>) => b.nummer ?? b.dokumentId;
/** Alle Scans, die Styr unter dieser Nummer kennt. */
const derselbe = (b: Bon) => sql`coalesce(${bon.nummer}, ${bon.dokumentId}) = ${nummer(b)}`;
/** Vom selben Tag und über dieselbe Summe: vielleicht derselbe Einkauf. Die Uhrzeit sagt nichts, sie ist am ehesten verlesen. */
const vielleicht_derselbe = (b: Bon) =>
	and(eq(bon.stand, 'gelesen'), sql`coalesce(${bon.nummer}, ${bon.doppeltVon}, ${bon.dokumentId}) <> ${b.nummer ?? b.doppeltVon ?? b.dokumentId}`, eq(bon.tag, b.tag!), eq(bon.summe, b.summe!));

/** „Artikel lesen“ und „Noch einmal lesen“ am Beleg. Was dabei nicht ging, steht als Satz da. */
export async function bon_neu_lesen(d: Dokument, gefragt: boolean): Promise<void> {
	try {
		if (BONERKENNUNG === 'aus' || !(await styr_zugang())) {
			if (gefragt) throw new EingabeFehler(BONERKENNUNG === 'aus' ? 'Die Bonerkennung ist ausgeschaltet.' : 'Verbinde zuerst Styr in den Einstellungen.', 422);
			return;
		}
		const da = await bon_zu(d.id);
		if (da?.stand === 'gelesen' && da.eingeraeumt) return;
		const ausgang = await einlesen(d, new Date(), gefragt).finally(melden);
		if (gefragt && ausgang === 'keiner') throw new EingabeFehler(!ki_bereit() ? TEXT_UNKLAR : 'Kvit findet darauf keine Artikel.', 422);
	} finally {
		// Der Beleg selbst ist eben neu gelesen worden. Fand sich dabei kein Betrag, weiß ihn der Bon noch.
		await belege_ergaenzen(d.id);
	}
}

/* ------------------------------------------------------------------ */
/* Mit Styr                                                            */
/* ------------------------------------------------------------------ */

/** Was Styr zu einer Zeile sagt (dort lib/server/kassenbon.ts › Abgleich). */
type Abgleich = { nr: number; stand: EinkaufZeile['stand']; sicher: boolean; lebensmittel: { name: string } | null; menge: number | null; einheit: string | null; ort: string | null; schon: number; auf_der_liste: boolean };
/** `eingeraeumt`: Von diesem Bon ist schon etwas eingeräumt. */
type Antwort = { posten: Abgleich[]; eingeraeumt: boolean };

/**
 * Der Bon, wie Styr ihn bekommt: ohne Preise. Blumen und Tragetaschen gehen
 * ohne Namen mit, dann rät Styr nichts dazu, erkennt sie aber wieder, wenn sie
 * jemand einmal zugeordnet hat.
 */
const fuer_styr = (b: Bon, d: Pick<Dokument, 'datum' | 'hinzugefuegtAm'>) => ({
	beleg: `kvit:${nummer(b)}`,
	laden: b.laden,
	// Ohne lesbaren Tag gilt der aus Paperless, aber keiner, der erst noch kommt: Den nimmt Styr nicht an.
	tag: b.tag ?? (d.datum <= tag_schluessel(new Date()) ? d.datum : tag_schluessel(d.hinzugefuegtAm)),
	uhrzeit: b.tag ? b.uhrzeit : null,
	zeilen: b.posten.map(({ nr, text, name, vorschlag, anzahl, gewicht, packung, ware }) => ({ nr, text, name: ware ? name : null, vorschlag: ware ? vorschlag : null, anzahl, gewicht, packung }))
});

const zaehlen = (posten: Abgleich[]) => posten.filter((p) => p.stand === 'bereit').length;

/** Wer eingeräumt hat, weiß Kvit nicht, oder es ist nichts eingeräumt. */
const NIEMAND = { eingeraeumtAm: null, eingeraeumtVon: null };
/** Was Styr sagt, gilt: wie viel noch einzuräumen ist und ob überhaupt etwas eingeräumt ist. Wer es war, weiß nur Kvit. */
const laut_styr = (r: Antwort) => ({ bereit: zaehlen(r.posten), eingeraeumt: r.eingeraeumt, abgeglichenAm: new Date(), ...(r.eingeraeumt ? {} : NIEMAND) });
async function uebernehmen(b: Bon, r: Antwort, wer: Partial<Pick<Bon, 'eingeraeumtAm' | 'eingeraeumtVon'>> = {}): Promise<void> {
	await db.update(bon).set({ ...wer, ...laut_styr(r), versuche: 0 }).where(eq(bon.dokumentId, b.dokumentId));
	await allen_sagen(b, r);
}
/** Auch an den anderen Scans desselben Bons, gelöscht oder nicht: Für Styr ist es einer. */
const allen_sagen = (b: Bon, r: Antwort) => db.update(bon).set({ eingeraeumt: r.eingeraeumt, ...(r.eingeraeumt ? {} : NIEMAND) }).where(and(derselbe(b), ne(bon.dokumentId, b.dokumentId)));
/**
 * Beim Ansehen: Es gilt auch für die Listen, außer es hat inzwischen jemand
 * etwas getan. Hat Styr noch nichts dazu gesagt, ist der nächste Lauf dran,
 * denn er räumt vielleicht von selbst ein.
 */
async function mitnehmen(b: Bon, r: Antwort): Promise<Bon> {
	const neu = laut_styr(r);
	if (b.abgeglichenAm && (b.bereit !== neu.bereit || b.eingeraeumt !== neu.eingeraeumt)) {
		const [x] = await db.update(bon).set(neu).where(and(eq(bon.dokumentId, b.dokumentId), eq(bon.abgeglichenAm, b.abgeglichenAm))).returning();
		if (x) await allen_sagen(x, r);
	}
	return { ...b, ...neu };
}

/** Bon, Beleg und das Original dazu, frisch. */
async function gelesener(id: number): Promise<{ b: Bon; d: Dokument; original: number | null } | null> {
	const [x] = await db.select({ b: bon, d: dokument, original: original.id }).from(bon).innerJoin(dokument, and(vorhanden, eq(dokument.id, bon.dokumentId))).leftJoin(original, gilt_als_original).where(and(eq(bon.dokumentId, id), eq(bon.stand, 'gelesen')));
	return x ?? null;
}

/**
 * Ein zweiter Scan, dessen ersten es nicht mehr gibt oder nur noch eine Person
 * sieht. Ist vom ersten etwas eingeräumt, geht es unter dessen Nummer und mit
 * dessen Zeilen weiter, denn so kennt Styr sie, auch wenn der zweite besser
 * gelesen ist. Sonst steht er für sich. Das entscheidet sich erst hier und
 * nicht schon beim Lesen: Bis dahin liest den ersten vielleicht jemand neu.
 */
async function fuer_sich<X extends { b: Bon; d: Dokument; original: number | null }>(x: X): Promise<X> {
	const { b, d } = x;
	if (x.original !== null || b.doppeltVon === null) return x;
	const erster = await bon_zu(b.doppeltVon);
	const nur_verdeckt = erster !== undefined && erster.geloeschtAm === null && (await db.$count(dokument, eq(dokument.id, b.doppeltVon))) > 0;
	const vonSelbst = b.vonSelbst && (erster?.vonSelbst ?? true);
	let werte: Partial<Bon>;
	if (erster?.stand === 'gelesen' && (nur_verdeckt || (await etwas_eingeraeumt(erster, d)))) {
		werte = { nummer: nummer(erster), laden: erster.laden, tag: erster.tag, uhrzeit: erster.uhrzeit, stimmt: erster.stimmt, stornoOffen: erster.stornoOffen, posten: erster.posten, vonSelbst };
		// Wer es war, nur einmal und nur, wenn der erste allen gehörte.
		if (b.nummer === null && !nur_verdeckt && !erster.besitzer) Object.assign(werte, { eingeraeumtAm: erster.eingeraeumtAm, eingeraeumtVon: erster.eingeraeumtVon });
	} else if (b.nummer !== null) return x; // Den ersten hat Kvit längst vergessen, seine Zeilen stehen hier.
	else werte = { doppeltVon: null, vonSelbst };
	if (Object.entries(werte).every(([k, v]) => JSON.stringify(b[k as keyof Bon]) === JSON.stringify(v))) return x;
	const [neu] = await db.update(bon).set(werte).where(eq(bon.dokumentId, b.dokumentId)).returning();
	return { ...x, b: neu ?? b };
}

/** Nach dem Lesen, und solange Styr nicht geantwortet hat, mit jedem Lauf: von selbst einräumen, wenn es so eingestellt ist, sonst nur zählen. */
const mit_styr_abgleichen = (id: number, jetzt: Date): Promise<void> =>
	der_reihe_nach(id, async () => {
		const x = await gelesener(id);
		if (!x || x.b.abgeglichenAm || x.original) return;
		try {
			const { b, d } = await fuer_sich(x);
			const v = await verhalten();
			if (v.selbst && (await darf_von_selbst(b, d, jetzt))) return void (await buchen(b, d, v, null));
			const r = await kassenbon<Antwort>('abgleichen', fuer_styr(b, d));
			if (r) await uebernehmen(b, r);
		} catch (f) {
			if (await alles_weg(f)) throw new AllesWeg((f as Error).message);
			// Nur bei diesem Bon geht es nicht: Die anderen sind trotzdem dran, und dieser später noch einmal.
			await db.update(bon).set({ versuche: x.b.versuche + 1, versuchtAm: jetzt }).where(eq(bon.dokumentId, id));
			throw f;
		}
	});

/**
 * Von selbst nur, was auf den Cent aufgeht, von einem Tag, den Kvit wirklich
 * gelesen hat und der nicht lange her ist, und was allen gehört. Nahm es
 * schon einmal jemand zurück, dann nie wieder. Ist bei einem Storno unklar,
 * was wirklich in der Tasche war, auch nicht. Liegt vielleicht derselbe
 * Einkauf schon vor, egal wem er gehört und ob es den Beleg noch gibt, soll
 * ihn jemand ansehen.
 */
async function darf_von_selbst(b: Bon, d: Dokument, jetzt: Date): Promise<boolean> {
	if (!b.vonSelbst || !b.stimmt || b.stornoOffen || !b.tag || d.besitzer !== null || tage_zwischen(b.tag, tag_schluessel(jetzt)) > SELBST_BIS_TAGE) return false;
	if (await db.$count(bon, vielleicht_derselbe(b))) return false;
	// Bis zum nächsten Nachziehen weiß Kvit es nicht, wenn ihn dort eben jemand für sich nimmt.
	const p = await aus_paperless(d.id);
	return p !== null && p.owner === null;
}

type Eingeraeumt = Antwort & { gebucht: number; zeilen: number[] };
/** `p`: wer getippt hat. Ohne räumt Kvit von selbst ein, dann nur, was schon einmal jemand bestätigt hat. */
async function buchen(b: Bon, d: Dokument, v: Verhalten, p: Person | null): Promise<Eingeraeumt | null> {
	const bisher = { eingeraeumtAm: b.eingeraeumtAm, eingeraeumtVon: b.eingeraeumtVon };
	const jetzt = { eingeraeumtAm: new Date(), eingeraeumtVon: p?.id ?? null };
	const setzen = (werte: Partial<Bon>) => db.update(bon).set(werte).where(eq(bon.dokumentId, b.dokumentId));
	// Erst vermerken, dann fragen: Bucht Styr, und die Antwort geht verloren, steht trotzdem da, wer es war. Bis Styr es bestätigt, gilt es
	// als nicht abgeglichen. War vorher schon etwas eingeräumt, oder ist das offen, wüsste danach niemand, ob dieser Tipp noch etwas tat.
	const offen = b.eingeraeumt || b.abgeglichenAm === null;
	await setzen({ ...(offen ? NIEMAND : jetzt), abgeglichenAm: null, versuche: 0, versuchtAm: new Date() });
	const r = await kassenbon<Eingeraeumt>('einraeumen', { ...fuer_styr(b, d), nur_sichere: p === null, liste: v.liste, person: p?.benutzername ?? null }, 15_000).catch(async (f) => {
		// Abgelehnt heißt: sicher nichts gebucht.
		if (f instanceof StyrFehler && f.abgelehnt) await setzen({ ...bisher, abgeglichenAm: b.abgeglichenAm });
		throw f;
	});
	// Wer nichts mehr einzuräumen fand, war es auch nicht.
	if (r) await uebernehmen(b, r, r.zeilen.length ? jetzt : bisher);
	else await setzen({ ...bisher, abgeglichenAm: b.abgeglichenAm });
	return r;
}

/** Der Bon zu einem Beleg, den diese Person sehen darf (routes/dokument prüft das vorher). */
async function holen(id: number) {
	const x = await gelesener(id);
	if (!x) throw new EingabeFehler('Auf diesem Beleg stehen keine Artikel.', 404);
	return mit_styr(() => fuer_sich(x));
}

/** Was Styr nicht kann oder nicht annimmt, steht als Satz auf der Seite. */
async function mit_styr<T>(tun: () => Promise<T | null>): Promise<T> {
	try {
		const r = await tun();
		if (r === null) throw new EingabeFehler('Styr ist nicht mehr verbunden.', 409);
		return r;
	} catch (f) {
		if (f instanceof StyrFehler) throw new EingabeFehler(f.message, f.status === 400 ? 400 : 503);
		throw f;
	}
}

/** Was ein Tipp getan hat. „Rückgängig“ nennt genau das wieder: diese Zeilen, und ob der Beleg dabei von „Neu“ verschwand. */
export type Getan = { gebucht: number; zeilen: number[]; neu: boolean };

/** „Einräumen“ am Beleg. Wer das tut, hat ihn auch gesehen. */
export async function einraeumen(id: number, p: Person): Promise<Getan> {
	const neu = !(await ist_gesehen(id, p));
	const r = await der_reihe_nach(id, async () => {
		const x = await holen(id);
		if (x.original) throw new EingabeFehler('Diesen Bon gibt es schon einmal.', 409);
		const v = await verhalten();
		return mit_styr(() => buchen(x.b, x.d, v, p));
	});
	await gesehen_setzen([id], true, p);
	melden();
	return { gebucht: r.gebucht, zeilen: r.zeilen, neu };
}

/**
 * Welche Zeile gemeint ist: `text` stand dort, als jemand tippte. Ist der Bon
 * seitdem neu gelesen, trägt die Nummer vielleicht etwas anderes, und Styr
 * merkte sich Möhren als Butter.
 */
type Zeilenwahl = { nr: number; text: string | null };
function pruefen(b: Bon, { nr, text }: Zeilenwahl) {
	if (b.posten.find((z) => z.nr === nr)?.text !== text) throw new EingabeFehler('Der Bon wurde inzwischen neu gelesen. Bitte noch einmal ansehen.', 409);
}

/** Was eine Zeile in Styr ist, von einem Menschen gesagt. `lebensmittel: null`: kommt nie in den Vorrat. */
export async function zuordnen(id: number, z: Zeilenwahl, w: { lebensmittel: string | null; menge: string | null; ort: string | null }, p: Person): Promise<void> {
	await der_reihe_nach(id, async () => {
		const { b, d } = await holen(id);
		pruefen(b, z);
		const { liste } = await verhalten();
		await uebernehmen(b, await mit_styr(() => kassenbon<Antwort>('merken', { ...fuer_styr(b, d), nr: z.nr, ...w, liste, person: p.benutzername }, 15_000)));
	});
	melden();
}

/** Rückgängig zum Plus: Die Zeile ist wieder so unbekannt wie vorher. */
export async function vergessen(id: number, z: Zeilenwahl): Promise<void> {
	await der_reihe_nach(id, async () => {
		const { b, d } = await holen(id);
		pruefen(b, z);
		await uebernehmen(b, await mit_styr(() => kassenbon<Antwort>('vergessen', { ...fuer_styr(b, d), nr: z.nr }, 15_000)));
	});
	melden();
}

/** Zurück, was dieser Bon in Styr eingeräumt hat: alles, oder nur, was ein Tipp getan hat. */
export async function ausraeumen(id: number, getan: Pick<Getan, 'zeilen' | 'neu'> | null, p: Person): Promise<void> {
	await der_reihe_nach(id, async () => {
		const { b, d } = await holen(id);
		// Danach räumt Kvit ihn nicht mehr von selbst ein, auch nicht nach „Noch einmal lesen“. Bleibt etwas eingeräumt, war es jemand davor.
		await db.update(bon).set({ abgeglichenAm: null, versuche: 0, versuchtAm: new Date(), ...NIEMAND }).where(eq(bon.dokumentId, id));
		// Auch an einem gelöschten ersten Scan, sonst erbte es ein dritter nicht.
		await db.update(bon).set({ vonSelbst: false }).where(derselbe(b));
		await mit_styr(() => kassenbon<{ zurueckgenommen: number }>('zuruecknehmen', { beleg: fuer_styr(b, d).beleg, ...(getan ? { zeilen: getan.zeilen } : {}) }, 15_000));
		const r = await kassenbon<Antwort>('abgleichen', fuer_styr(b, d)).catch(() => null);
		if (r) await uebernehmen(b, r);
	});
	if (getan?.neu) await gesehen_setzen([id], false, p);
	melden();
}

/* ------------------------------------------------------------------ */
/* Zeigen                                                              */
/* ------------------------------------------------------------------ */

const kilo = (kg: number) => `${String(kg).replace('.', ',')} kg`;

/** „Anna hat eingeräumt: 18:42“. `null`, solange nichts eingeräumt ist oder es niemand sicher weiß. */
async function wer_eingeraeumt(b: Bon, p: Person): Promise<string | null> {
	if (!b.eingeraeumt || !b.abgeglichenAm) return null;
	if (!b.eingeraeumtAm) return 'Ist eingeräumt.';
	const [wer] = b.eingeraeumtVon && b.eingeraeumtVon !== p.id ? await db.select({ anzeigename: benutzer.anzeigename }).from(benutzer).where(eq(benutzer.id, b.eingeraeumtVon)) : [];
	const satz = b.eingeraeumtVon === null ? 'Von selbst eingeräumt' : b.eingeraeumtVon === p.id ? 'Du hast eingeräumt' : `${wer ? vorname(wer) : 'Jemand'} hat eingeräumt`;
	return `${satz}: ${zeitpunkt(b.eingeraeumtAm)}`;
}

/** Was sofort dasteht, ehe Styr geantwortet hat. */
export async function eingeraeumt_satz(id: number, p: Person): Promise<string | null> {
	const x = (await styr_zugang()) && (await gelesener(id));
	return x && !x.original ? wer_eingeraeumt(x.b, p) : null;
}

const kam = (o: { id: number; am: Date }) => ({ id: o.id, am: tag_mit_monat(tag_schluessel(o.am), tag_schluessel(new Date())) });

/**
 * Bei gleichem Tag und gleicher Summe sagt Kvit nur, dass es derselbe sein
 * könnte, das sieht ein Mensch: am späteren von beiden, oder wenn der andere
 * schon eingeräumt ist, vielleicht auch nur, weil Styrs Antwort verloren ging.
 * Von dem weiß Kvit auch noch, wenn sein Beleg gelöscht ist (`id: null`). Was
 * der anderen Person gehört, verrät es nicht.
 */
async function vielleicht_schon_da(b: Bon, d: Dokument): Promise<Einkauf['vielleicht']> {
	if (!b.tag || b.summe === null || b.eingeraeumt) return null;
	const wem = sql`coalesce(${dokument.besitzer}, ${bon.besitzer})`;
	const drin = or(eq(bon.eingeraeumt, true), and(isNull(bon.abgeglichenAm), isNotNull(bon.eingeraeumtAm)));
	const [x] = await db
		.select({ id: dokument.id, am: dokument.hinzugefuegtAm })
		.from(bon)
		.leftJoin(dokument, eq(dokument.id, bon.dokumentId))
		.where(and(or(isNull(dokument.id), vorhanden), vielleicht_derselbe(b), or(and(isNotNull(dokument.id), lt(bon.dokumentId, b.dokumentId)), drin), or(isNull(wem), d.besitzer === null ? undefined : eq(wem, d.besitzer))))
		.orderBy(sql`${dokument.id} is null`, asc(bon.dokumentId))
		.limit(1);
	return x ? (x.id !== null && x.am !== null ? kam({ id: x.id, am: x.am }) : { id: null }) : null;
}

/** Für die Seite des Belegs. `null`: kein Kassenbon, oder Styr ist nicht verbunden. */
export async function einkauf(id: number, p: Person): Promise<Einkauf | null> {
	if (!(await styr_zugang())) return null;
	let x = await gelesener(id);
	if (!x) return null;
	const { liste } = await verhalten();
	const kopf = (b: Bon): Einkauf => ({ laden: b.laden, stimmt: b.stimmt, doppelt: null, vielleicht: null, eingeraeumt: null, fehler: null, liste, zeilen: [] });
	if (x.original) {
		const [o] = await db.select({ id: dokument.id, am: dokument.hinzugefuegtAm }).from(dokument).where(eq(dokument.id, x.original));
		if (o) return { ...kopf(x.b), doppelt: kam(o) };
	}
	let r: Antwort | null;
	try {
		x = await fuer_sich(x);
		r = await kassenbon<Antwort>('abgleichen', fuer_styr(x.b, x.d));
	} catch (f) {
		if (!(f instanceof StyrFehler)) throw f;
		// Ob etwas eingeräumt ist, weiß gerade niemand sicher. Dann steht es auch nicht da.
		return { ...kopf(x.b), fehler: f.message };
	}
	if (!r) return null;
	const b = await mitnehmen(x.b, r);
	const je = new Map(r.posten.map((a) => [a.nr, a]));
	const zeilen = b.posten.flatMap((z): EinkaufZeile[] => {
		const a = je.get(z.nr);
		if (!a) return [];
		const text = (m: number | null) => (m === null || a.einheit === null ? '' : menge_text(m, a.einheit));
		return [
			{
				nr: z.nr,
				text: z.text,
				name: a.lebensmittel?.name ?? z.name,
				gedruckt: `${z.anzahl > 1 ? `${z.anzahl} × ` : ''}${z.text}${z.gewicht ? `, ${kilo(z.gewicht)}` : ''}`,
				// Was niemand auf Vorrat hat, steht bei dem, was draußen bleibt, bis es jemand anders sagt.
				stand: a.stand === 'neu' && !z.ware ? 'ohne' : a.stand,
				sicher: a.sicher,
				menge: text(a.menge),
				einheit: a.einheit,
				schon: a.schon > 0 ? text(a.schon) : null,
				ort: a.ort,
				gewicht: z.gewicht,
				auf_der_liste: a.auf_der_liste
			}
		];
	});
	return { ...kopf(b), vielleicht: await vielleicht_schon_da(b, x.d), eingeraeumt: await wer_eingeraeumt(b, p), zeilen };
}

/** Lebensmittel und Orte für die Auswahl. */
export const styr_wissen = () => mit_styr(() => kassenbon<Wissen>('wissen'));

export type Bonmarke = {
	/** Ist Styr verbunden? Ohne kennt Kvit nur noch den Laden. */
	verbunden: boolean;
	/** Die Kette, wie sie auf dem Bon steht. Paperless kennt sie oft nicht als Absender. */
	laden: string | null;
	doppelt: boolean;
	/** Wie viele Zeilen noch einzuräumen sind. */
	bereit: number;
	eingeraeumt: boolean;
};
/** Wartet er darauf, dass jemand einräumt? Dann ist etwas zu tun, und die Marke ist orange. */
export const einzuraeumen = (b: Bonmarke | undefined): boolean => !!b && b.bereit > 0 && !b.eingeraeumt && !b.doppelt;
/** Was es zu diesen Belegen zu sagen gibt, wenn sie Kassenbons sind, für Listen und Mitteilungen. */
export async function bon_marken(ids: number[]): Promise<Map<number, Bonmarke>> {
	if (ids.length === 0) return new Map();
	const verbunden = (await styr_zugang()) !== null;
	const l = await db
		.select({ id: bon.dokumentId, laden: bon.laden, original: original.id, bereit: bon.bereit, eingeraeumt: bon.eingeraeumt, abgeglichen: bon.abgeglichenAm })
		.from(bon)
		.innerJoin(dokument, and(vorhanden, eq(dokument.id, bon.dokumentId)))
		.leftJoin(original, gilt_als_original)
		.where(and(inArray(bon.dokumentId, ids), eq(bon.stand, 'gelesen')));
	// Solange Styr es nicht bestätigt hat, steht nur der Laden da.
	return new Map(l.map((x) => [x.id, { verbunden, laden: x.laden, doppelt: x.original !== null, bereit: verbunden && x.abgeglichen ? x.bereit : 0, eingeraeumt: verbunden && x.abgeglichen !== null && x.eingeraeumt }]));
}

/** Lässt sich an diesem Beleg „Artikel lesen“ anbieten? Nur, wo ein Bon sein könnte und Kvit keinen erkannt hat. */
export async function koennte_bon_sein(d: Dokument): Promise<boolean> {
	if (d.aufgabe !== null || vertraulich(d.art) || BONERKENNUNG === 'aus' || !(await styr_zugang())) return false;
	if (sicher_keiner(d) || ((KI_NUR_BONS || !ki_bereit()) && d.art && !ist_beleg(d.art))) return false;
	if (!(ist_beleg(d.art) || d.art === null || d.zahlweise === 'unklar')) return false;
	const b = await bon_zu(d.id);
	return !b || (b.stand !== 'gelesen' && !wartet_noch(b));
}
const wartet_noch = (b: Bon) => b.stand === 'wartet' && Date.now() - b.versuchtAm.getTime() < WARTEN_TAGE * TAG;

const TEXT_UNKLAR = 'Kvit konnte Artikel und Summe im Paperless-Text nicht sicher zuordnen. Prüfe den Text in Paperless und tippe danach auf „Artikel lesen“.';

/** Ließ sich der Bon noch nicht lesen, steht das am Beleg, solange Kvit es noch versucht. Sonst sähe es aus, als wäre es keiner. */
export async function noch_ungelesen(id: number): Promise<string | null> {
	if (BONERKENNUNG === 'aus') return null;
	const b = (await styr_zugang()) && (await bon_zu(id));
	if (!b) return null;
	if (b.stand === 'pruefen') return TEXT_UNKLAR;
	const styr = (await styr_stand())?.fehler;
	if (wartet_noch(b) && styr) return `${styr} Kvit liest die Artikel, sobald es wieder geht.`;
	return wartet_noch(b) || (b.stand === 'gescheitert' && b.versuche < HOECHSTENS_VERSUCHE) ? 'Die Artikel ließen sich noch nicht lesen. Kvit versucht es weiter.' : null;
}
