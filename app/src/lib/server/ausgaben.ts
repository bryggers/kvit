/**
 * Was auf Rechnungen und Belegen zusammenkommt. Kvit addiert nur, was dort
 * steht, und zählt jede Zahlung einmal:
 *
 * - Der Beleg eines Zahlungsdienstes und die Rechnung des Ladens sind dieselbe
 *   Zahlung. Der Dienst selbst ist nie der, der das Geld bekam.
 * - Ebenso dieselbe Rechnung per Mail und mit der Post und die Quittung dazu.
 * - Eine Rückzahlung geht vom Kauf ab. Liegt der nicht hier, zählt sie nicht:
 *   Sonst machte die Erstattung für etwas, dessen Rechnung nie jemand abgelegt
 *   hat, alles andere billiger.
 * - Eine Mahnung wiederholt nur, was die Rechnung schon sagt. Kommt eine Gebühr
 *   dazu, gilt der höhere Betrag.
 *
 * Angebote, Bescheide und Verträge zählen nicht: Was dort steht, hat vielleicht
 * nie jemand bezahlt. Vertrauliches hat hier gar keinen Betrag (register.ts).
 */
import { gefaltet, zeit_name, type Saeule, type Summe } from '#lib/ablage';
import { geld, titel_kuerzen } from '#lib/dokument';
import { OHNE_ABSENDER } from '#lib/woher';
import { ist_beleg, ist_rechnung } from './arten';
import type { Stammdaten } from './paperless';
import type { Eintrag } from './register';

/* ------------------------------------------------------------------ */
/* Wer das Geld bekam                                                  */
/* ------------------------------------------------------------------ */

/** Wer nur weiterleitet, auch als „PayPal (Europe) S.à r.l. et Cie, S.C.A.“. Wohin, steht im Titel. */
const DIENST = /^(?:paypal|klarna|giropay|amazon-pay(?:ments)?|stripe|wero)(?:-|$)/;
/** Was an einem Firmennamen nichts unterscheidet. „Becker GmbH“ und „Becker“ sind derselbe Laden. */
const RECHTSFORM = /\b(?:gmbh|mbh|co|kg|kgaa|ag|ohg|gbr|ug|haftungsbeschrankt|e k|e v|ev|ek|se|s a r l|s c a|s a|sa|sarl|sca|et cie|inc|llc|ltd|limited|ab|aps|b v|bv|corp|deutschland|germany|europe)\b/g;
const ENDUNG = /\.(?:com|de|net|org|eu|io|shop|co\.uk|at|ch)\b/g;

/** Woran Kvit denselben Empfänger wiedererkennt, zugleich seine Adresse in der App. */
export function schluessel(name: string): string {
	const glatt = gefaltet(name).replace(ENDUNG, ' ').replace(/&/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
	const kurz = glatt.replace(RECHTSFORM, ' ').trim();
	// Ein Name ganz ohne lateinische Buchstaben, etwa auf Griechisch. Ohne Eigenes wären alle solchen derselbe.
	if (!glatt && name.trim()) return `name-${[...name].reduce((h, z) => (h * 31 + z.codePointAt(0)!) >>> 0, 7).toString(36)}`;
	return (kurz || glatt).replace(/ +/g, '-').slice(0, 80);
}

/** Beträge und Tage, wo auch immer im Titel, und alles in Klammern. */
const GELD_UND_TAG = /\(.*?(?:\)|$)|(?<![\d.,])\d{1,3}(?:\.?\d{3})*,\d{2}(?!\d)|€|\$|£|(?<!\p{L})(?:EUR|USD|GBP|CHF)(?!\p{L})|\d{4}-\d\d-\d\d|\d{1,2}\.\d{1,2}\.\d{2,4}/gu;
/** Was ein Titel über die Zahlung sagt, bevor oder nachdem der Name kommt: „Beleg für Ihre Zahlung an …“, „… -Zahlung“. */
const UEBER_DIE_ZAHLUNG = String.raw`(?:zahlungs?|kauf)?belege?|quittung|zahlung|paypal-?zahlung|lastschrift(?:verfahren)?|einkauf|kauf|bestellung|r[uü]ckzahlung|r[uü]ckerstattung|erstattung|gutschrift|für ihre|ihre|zahlbar in \d+ tagen|nach \d+ tagen|receipt|payment|refund|purchase|your|for`;
const VORN = new RegExp(String.raw`^(?:${UEBER_DIE_ZAHLUNG})(?!\p{L})`, 'iu');
const HINTEN = new RegExp(String.raw`[\s-]+(?:${UEBER_DIE_ZAHLUNG})$`, 'iu');
const AN = /^(?:über\s+)?(?:an|von|bei|to|from|at)\s+/iu;
const RAND = /^[\s:,.–-]+|[\s:,–-]+$/gu;
/** „Klangwelle AB“ heißt für jeden Klangwelle. Nur bei Namen aus einem Titel, einen Absender nennt Kvit, wie er in Paperless heißt. */
const FIRMA_HINTEN = /(?:,?\s+(?:GmbH|gGmbH|mbH|AG|AB|SE|KG|OHG|GbR|UG|Inc\.?|Ltd\.?|Limited|LLC|B\.?\s?V\.?|S\.?\s?[aà]\.?\s?r\.?\s?l\.?|e\.\s?K\.?|e\.\s?V\.?|&|\+|Co\.?\s?KG|Co\.?))+$/iu;

/** Wohin eine Zahlung ging, aus dem Titel des Belegs. `null`, wenn es dort nicht steht. */
export function empfaenger_im_titel(titel: string, dienst: string): string | null {
	// Der Absender heißt vielleicht „PayPal (Europe) S.à r.l.“, im Titel steht nur „PayPal: …“.
	let t = titel_kuerzen(titel_kuerzen(titel, dienst), dienst.match(/^\p{L}+/u)?.[0] ?? dienst).replace(GELD_UND_TAG, ' ').replace(/\s+/g, ' ').replace(RAND, '');
	let davon = false;
	// Vorn Wort für Wort weg, bis der Name kommt. „An der Mühle“ ist einer, wenn davor nichts von einer Zahlung stand.
	for (let vorher = ''; vorher !== t; ) {
		vorher = t;
		if (VORN.test(t)) [t, davon] = [t.replace(VORN, '').replace(RAND, ''), true];
		else if (davon) t = t.replace(AN, '');
	}
	t = t.replace(HINTEN, '').split(/,\s|\s[–-]\s|:\s/)[0].replace(/-\d{1,3}$/, '').replace(/\s+über$/iu, '').replace(RAND, '');
	const name = t.replace(FIRMA_HINTEN, '').replace(RAND, '') || t;
	return name.length <= 60 && /\p{L}{2}/u.test(name) ? name : null;
}

export type Empfaenger = { schluessel: string; name: string };
type Namen = Pick<Stammdaten, 'absender'>;
/** `geraten`: Der Name kommt aus einem Titel, dort ist er manchmal abgeschnitten. */
const gemerkt = new Map<string, Empfaenger & { geraten: boolean }>();
function einer(e: Pick<Eintrag, 'titel' | 'absender'>, s: Namen) {
	const wer = e.absender === null ? undefined : s.absender.get(e.absender);
	if (!wer) return null;
	const merke = DIENST.test(schluessel(wer)) ? `${wer}\n${e.titel}` : wer;
	let da = gemerkt.get(merke);
	if (!da) {
		const aus_titel = merke === wer ? null : empfaenger_im_titel(e.titel, wer);
		if (gemerkt.size > 20_000) gemerkt.clear();
		gemerkt.set(merke, (da = { schluessel: schluessel(aus_titel ?? wer), name: aus_titel ?? wer, geraten: aus_titel !== null }));
	}
	return da;
}
const ueber_dienst = (e: Eintrag, s: Namen) => e.absender !== null && DIENST.test(schluessel(s.absender.get(e.absender) ?? ''));

/** So viel muss vom Namen dastehen, ehe „gartentrau“ zu „Gartentraum“ gehört. */
const ANFANG = 6;
/**
 * Wer je Dokument gemeint ist. Titel schneiden Namen gern ab oder lassen den
 * Bindestrich weg: Fängt einer wie ein anderer an, ist er derselbe. Zwei
 * Absender, die es in Paperless wirklich gibt, bleiben dabei immer zwei.
 */
export function empfaenger(liste: Eintrag[], s: Namen): Map<number, Empfaenger> {
	const je = new Map<number, Empfaenger & { geraten: boolean }>();
	for (const e of liste) {
		const wer = einer(e, s);
		if (wer) je.set(e.id, wer);
	}
	const feste = new Set([...je.values()].filter((x) => !x.geraten).map((x) => x.schluessel));
	/** Dem Anfang nach, ohne Bindestriche. Wer wie ein anderer anfängt, steht gleich hinter ihm. */
	const alle = [...new Set([...je.values()].map((x) => x.schluessel))].map((k) => ({ k, eng: k.replaceAll('-', '') })).sort((a, b) => (a.eng < b.eng ? -1 : a.eng > b.eng ? 1 : 0));
	const gleich = new Map<string, string>();
	for (let [i, kurz] = [1, 0]; i < alle.length; i++) {
		const [da, dieser] = [alle[kurz], alle[i]];
		if (da.eng.length >= ANFANG && dieser.eng.startsWith(da.eng)) {
			let laengere = 0;
			while (alle[kurz + laengere + 1]?.eng.startsWith(da.eng)) laengere++;
			const l = alle.slice(kurz, kurz + laengere + 1);
			/** Jeder setzt den davor nur fort. Bei „Müller Bau“ und „Müller Elektro“ sagt „Müller“ nicht, wer gemeint ist. */
			const eine_reihe = l.every((x, n) => n === 0 || x.eng.startsWith(l[n - 1].eng));
			if (!feste.has(dieser.k) && (feste.has(da.k) || eine_reihe)) {
				gleich.set(dieser.k, da.k);
				continue;
			}
			// Diesen gibt es in Paperless, der kürzere steht nur in einem Titel: Dann ist er abgeschnitten.
			if (feste.has(dieser.k) && !feste.has(da.k) && eine_reihe && l.filter((x) => feste.has(x.k)).length === 1) gleich.set(da.k, dieser.k);
		}
		kurz = i;
	}
	const ende = (k: string): string => (gleich.has(k) ? ende(gleich.get(k)!) : k);
	const namen = Map.groupBy(je.values(), (x) => ende(x.schluessel));
	const heisst = new Map([...namen].map(([k, l]) => [k, haeufigster((l.some((x) => !x.geraten) ? l.filter((x) => !x.geraten) : l).map((x) => x.name))]));
	return new Map([...je].map(([id, x]) => {
		const k = ende(x.schluessel);
		return [id, { schluessel: k, name: heisst.get(k)! }];
	}));
}
function haeufigster(l: string[]): string {
	const m = new Map<string, number>();
	for (const n of l) m.set(n, (m.get(n) ?? 0) + 1);
	return [...m].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length || a[0].localeCompare(b[0]))[0][0];
}

/* ------------------------------------------------------------------ */
/* Was zählt                                                           */
/* ------------------------------------------------------------------ */

/** Eine Zahlung. Von `betrag` ist schon abgezogen, was zurückkam. */
export type Zahlung = { id: number; datum: string; wer: Empfaenger; betrag: number; zurueck: number; waehrung: string };

const ZURUECK = /r[uü]ckzahl|r[uü]ckerstatt|gutschrift|erstattung|storno|refund|credit note/i;
/** So nennt eine Mahnung oder Gutschrift, worum es geht: „zu Rechnung 7702“, „für Ihre Bestellung 998“, „zu RE-7702“. */
const BEZUG = /(?<!\p{L})(?:(?:zu|zur|zum|für|auf)\s+(?:\p{L}+\s+)?(?:rechnung|bestellung|auftrag|kauf|beleg)|zu\s+(?:\p{L}{1,4}[-.\s]*){0,3}\d{3})/iu;
const MAHNUNG = /mahnung|zahlungserinnerung/i;
/** So weit liegen die Rechnung des Ladens und der Beleg über die Zahlung höchstens auseinander: Manche kommt erst mit der Lieferung, manche wird erst später bezahlt. */
const PAAR_TAGE = 21;
/** So nah beieinander genügt derselbe Betrag auf den Cent. Danach muss auch der Name passen. */
const NAH_TAGE = 3;
/** Eine Mahnung gehört höchstens so lange zu ihrer Rechnung (dokumente.ts). */
const MAHNUNG_TAGE = 180;
/** Und um so viel darf sie mit Gebühren höher sein: ein Viertel, mindestens aber 25 €. */
const gebuehr = (rechnung: number) => Math.max(2500, rechnung / 4);
/** So lange nach dem Kauf kommt Geld zurück. */
const ZURUECK_TAGE = 400;
const OHNE: Empfaenger = { schluessel: OHNE_ABSENDER, name: 'Ohne Absender' };

/** In Cent, sonst fehlt nach hundert Belegen einer. */
const cent = (x: number) => Math.round(x * 100);
/** Tage als Zahl, jeden nur einmal ausgerechnet: Hier wird hunderttausendfach verglichen, und so lange stünde der Server für alle. */
const tagzahlen = new Map<string, number>();
function tagzahl(datum: string): number {
	let t = tagzahlen.get(datum);
	if (t === undefined) tagzahlen.set(datum, (t = Math.round(Date.parse(`${datum}T00:00:00Z`) / 86_400_000)));
	return t;
}
const tage_bis = (von: string, bis: string) => tagzahl(bis) - tagzahl(von);
const GELDZEICHEN = String.raw`(?:€|\$|£|(?<!\p{L})(?:EUR|Euro|USD|GBP|CHF)(?!\p{L}))`;
/** Beträge und volle Tage. „2026-01-001“ ist keiner, sondern eine Rechnungsnummer. */
const BETRAG_ODER_TAG = new RegExp(String.raw`(?:${GELDZEICHEN}\s?)?(?<![\d.,])\d{1,3}(?:\.?\d{3})*,\d{2}(?!\d)(?:\s?${GELDZEICHEN})?|${GELDZEICHEN}\s?\d[\d.]*|\d[\d.]*\s?${GELDZEICHEN}(?!\s?\d)|\d{4}-\d\d-\d\d(?![\d-])|(?<!\d)\d{1,2}\.\d{1,2}\.\d{2,4}(?!\d)|\d+(?:[.,]\d+)?\s?%`, 'giu');
/** Wie Zeitpunkte in Dateinamen stehen: „20260105143012“, „20260105_1430“, auch der Tag allein. */
const ZEITPUNKT = /(?<!\d)(?:19|20)\d\d(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])(?:[_-]?(?:[01]\d|2[0-3])[0-5]\d(?:[0-5]\d)?)?(?!\d)/g;
/** Was vor einer Nummer stehen kann. Die des Kunden steht auf jeder seiner Rechnungen und zählt nicht. */
const VOR_DER_NUMMER = (was: string) => new RegExp(String.raw`(?<!\p{L})(?:${was})[-\s.]*(?:nummer|nr|konto|konten)?[.:]*\s*[#(]?\s*(?:\p{L}{1,3}[-\s]?)?$`, 'iu');
const VOM_KUNDEN = VOR_DER_NUMMER('kunden?|kd|vertrags?|versicherungs?|mitglieds?|police|z[aä]hler');
const VOM_KAUF = VOR_DER_NUMMER('bestell(?:ung)?s?|auftrags?|order');
const VON_DER_RECHNUNG = VOR_DER_NUMMER('rechnungs?(?:kopie)?|re|rg|invoice');
const VOM_BELEG = VOR_DER_NUMMER('(?:zahlungs|kauf|kassen)?belegs?|quittungs?|receipt');
/** `null`: Es steht nicht dabei, was sie zählt. */
type Nummer = { nr: string; art: 'rechnung' | 'bestellung' | 'beleg' | null };
const nummern_von = new Map<string, Nummer[]>();
/**
 * Rechnungs- und Bestellnummern im Titel, ohne die Buchstaben davor: „RE-7702“
 * und „7702“ sind dieselbe. Steht nicht dabei, was sie ist, braucht sie vier
 * Ziffern, sonst wäre auch „125 mm“ eine. Ein Jahr allein ist keine, „2048GB“
 * und was fast nur aus Buchstaben besteht auch nicht, und ein Zeitpunkt nur,
 * wenn „Rechnung“ oder dergleichen davorsteht.
 */
function nummern(titel: string): Nummer[] {
	let l = nummern_von.get(titel);
	if (!l) {
		if (nummern_von.size > 20_000) nummern_von.clear();
		const zahl = (w: string, was: RegExp) => w.match(was)?.length ?? 0;
		// Manche Texterkennung schreibt weiche oder feste Trennstriche.
		const art_von = (davor: string) => (VOM_KAUF.test(davor) ? 'bestellung' : VON_DER_RECHNUNG.test(davor) ? 'rechnung' : VOM_BELEG.test(davor) ? 'beleg' : null);
		const t = titel
			.replace(/[\u00ad\u2010\u2011]/g, '-')
			.replace(BETRAG_ODER_TAG, ' ')
			.replace(ZEITPUNKT, (z, ab: number, ganz: string) => (art_von(ganz.slice(Math.max(0, ab - 30), ab)) ? z : ' '));
		l = [...t.matchAll(/[\p{L}\d]+(?:[-/.][\p{L}\d]+)*/gu)].flatMap((m): Nummer[] => {
			const nr = m[0].toUpperCase().replace(/^\D+/, '');
			const davor = t.slice(Math.max(0, m.index - 30), m.index) + m[0].match(/^\D*/)![0];
			const art = art_von(davor);
			if (zahl(nr, /\d/g) < Math.max(art ? 3 : 4, zahl(nr, /\p{L}/gu)) || /^(?:(?:19|20)\d\d|\d+\p{L}{1,4})$/u.test(nr) || VOM_KUNDEN.test(davor)) return [];
			return [{ nr, art }];
		});
		nummern_von.set(titel, l);
	}
	return l;
}
/** „2026-7702“ und „7702“ auch, „17702“ nicht. */
const selbe_nummer = (a: string, b: string): boolean => (a.length < b.length ? selbe_nummer(b, a) : a.endsWith(b) && !/\d/.test(a.at(-b.length - 1) ?? ''));
/**
 * Was zwei Reihen von Nummern sagen. Die einer Rechnung ist nie die einer
 * Bestellung, eine ohne Namen kann jede sein. Bleibt auf beiden Seiten eine
 * übrig, die dasselbe zählt, sind es zwei Papiere, auch wenn sie eine andere
 * gemeinsam haben: zwei Rechnungen zu einer Bestellung, zwei Gutschriften zu
 * einer Rechnung. `null`: Es lässt sich nicht vergleichen.
 */
function nummern_vergleichen(a: Nummer[], b: Nummer[]): 'gleich' | 'andere' | null {
	const uebrig = (l: Nummer[], andere: Nummer[]) => l.filter((x) => !andere.some((y) => (x.art === y.art || x.art === null || y.art === null) && selbe_nummer(x.nr, y.nr)));
	const [nur_a, nur_b] = [uebrig(a, b), uebrig(b, a)];
	// Ohne Namen ist es am ehesten eine Rechnung.
	const zaehlt = (x: Nummer) => x.art ?? 'rechnung';
	if (nur_a.some((x) => nur_b.some((y) => zaehlt(x) === zaehlt(y)))) return 'andere';
	return nur_a.length < a.length ? 'gleich' : null;
}
/** Worauf sich eine Mahnung oder Gutschrift bezieht: „Gutschrift 8801 zu Rechnung 7702“ meint 7702, nicht ihre eigene Nummer. Sonst `null`. */
function bezug(titel: string): Nummer[] | null {
	const ab = titel.search(BEZUG);
	const [erste] = ab < 0 ? [] : nummern(titel.slice(ab));
	return erste ? [erste] : null;
}

/** Damit fangen viele an, die nichts miteinander zu tun haben. */
const ALLERWELT = /^(?:auto(?:haus)?|buch(?:handlung|laden)|(?:tier|zahn)?arzt(?:praxis)?|praxis|apotheke|b(?:ä|a)ckerei|restaurant|pizzeria|gasthaus|hotel|musikschule|schule|stadt(?:werke)?|gemeinde|verein|kanzlei|elektro|optik|versand|online|shop|haus|m(?:ö|o)bel(?:haus)?|baumarkt|garten(?:center)?)$/;
const FUELLWORT = /^(?:der|die|das|am|an|im|in|bei|und|von|zum|zur|the|of|and|by)$/;
/**
 * Sind zwei Namen derselbe Laden? „Gartentraum Handels GmbH“ und „Gartentraum
 * Versand“ schon, „Kabelkiste Versand“ nicht: Es zählt, womit der Name anfängt,
 * oder dass der kürzere ganz im längeren steht.
 */
function selber_name(a: string, b: string): boolean {
	const worte = (name: string) => schluessel(name).split('-').filter((w) => w && !FUELLWORT.test(w));
	const [kurz, lang] = [worte(a), worte(b)].sort((x, y) => x.length - y.length);
	if (!kurz.length) return schluessel(a) === schluessel(b);
	/** „Regenjacke24“ und „Regenjacke“. */
	const passt = (x: string, y: string) => x === y || (Math.min(x.length, y.length) > 4 && (x.startsWith(y) || y.startsWith(x)));
	return (kurz[0].length > 3 && !ALLERWELT.test(kurz[0]) && !ALLERWELT.test(lang[0]) && passt(kurz[0], lang[0])) || kurz.every((x) => lang.some((y) => passt(x, y)));
}

/**
 * Alle Zahlungen in dieser Liste, jede einmal, das Jüngste zuerst wie die Liste
 * selbst. In dieser Reihenfolge, denn jeder Schritt baut auf dem davor auf:
 * dasselbe Papier noch einmal, Mahnungen, Belege der Zahlungsdienste,
 * Rückzahlungen. Stehen in zwei Titeln Nummern, entscheiden sie.
 */
export function zahlungen(liste: Eintrag[], s: Pick<Stammdaten, 'absender' | 'arten'>, wer = empfaenger(liste, s)): Zahlung[] {
	const art = (e: Eintrag) => (e.art === null ? null : s.arten.get(e.art));
	// Kvit kennt manche schon als Kopie (dokumente.ts › doppeltVon).
	const zaehlbar = liste.filter((e) => !e.kopie && e.geld !== null && e.geld.betrag !== 0 && (ist_rechnung(art(e)) || ist_beleg(art(e))));
	const zurueck = new Set(zaehlbar.filter((e) => e.geld!.betrag < 0 || ZURUECK.test(e.titel)).map((e) => e.id));
	const kam_zurueck = (e: Eintrag) => zurueck.has(e.id);
	const mahnungen = new Set(zaehlbar.filter((e) => !kam_zurueck(e) && MAHNUNG.test(`${art(e) ?? ''} ${e.titel}`)).map((e) => e.id));
	const hoehe = (e: Eintrag) => cent(Math.abs(e.geld!.betrag));
	const quittung = (e: Eintrag) => ist_beleg(art(e));
	const aelteste_zuerst = [...zaehlbar].reverse();
	const doppelt = new Set<number>();
	const noch_da = (e: Eintrag) => !doppelt.has(e.id);

	/* 1. Dieselbe Rechnung per Mail und mit der Post, die Quittung dazu. Es bleibt die Rechnung, mit den Nummern aller: Vielleicht steht nur auf der Kopie eine. */
	const nr = new Map(zaehlbar.map((e) => [e.id, nummern(e.titel)]));
	const nummer = (a: Eintrag, b: Eintrag) => nummern_vergleichen(nr.get(a.id)!, nr.get(b.id)!);
	/** Meint diese Mahnung oder Gutschrift (`m`) diese Rechnung? */
	const gemeint = (r: { id: number }, m: Eintrag) => nummern_vergleichen(nr.get(r.id)!, bezug(m.titel) ?? nr.get(m.id)!);
	const geht_auf_in = (weg: Eintrag, r: Eintrag) => {
		doppelt.add(weg.id);
		const eigene = nr.get(r.id)!;
		nr.set(r.id, [...eigene, ...nr.get(weg.id)!.filter((n) => !eigene.some((x) => x.art === n.art && x.nr === n.nr))]);
	};
	for (const l of Map.groupBy(aelteste_zuerst.filter((e) => e.absender !== null && !mahnungen.has(e.id)), (e) => `${e.absender} ${e.geld!.waehrung}${hoehe(e)} ${kam_zurueck(e)} ${einer(e, s)?.schluessel}`).values()) {
		let nah: Eintrag[] = [];
		for (const e of l) {
			nah = nah.filter((r) => tage_bis(r.datum, e.datum) <= NAH_TAGE);
			const i = nah.findIndex((r) => nummer(r, e) !== 'andere' && (r.datum === e.datum || quittung(r) !== quittung(e) || nummer(r, e) === 'gleich'));
			if (i < 0) nah.push(e);
			else if (quittung(nah[i]) && !quittung(e)) {
				geht_auf_in(nah[i], e);
				nah[i] = e;
			} else geht_auf_in(e, nah[i]);
		}
	}

	/* 2. Mahnungen: Sie wiederholen die Rechnung, mit Gebühr ist es mehr. */
	const gemahnt = new Map<number, Eintrag[]>();
	const mit_gebuehren = (e: Eintrag) => Math.max(hoehe(e), ...(gemahnt.get(e.id) ?? []).map(hoehe));
	const je_absender = Map.groupBy(aelteste_zuerst.filter((e) => e.absender !== null && noch_da(e) && !kam_zurueck(e)), (e) => e.absender);
	for (const m of aelteste_zuerst.filter((e) => mahnungen.has(e.id))) {
		const mehr_als = (r: Eintrag) => hoehe(m) - hoehe(r);
		const mit_gebuehr = (r: Eintrag) => mehr_als(r) >= 0 && mehr_als(r) <= gebuehr(hoehe(r));
		const rechnung = (je_absender.get(m.absender) ?? [])
			.filter((r) => r !== m && noch_da(r) && r.geld!.waehrung === m.geld!.waehrung && tage_bis(r.datum, m.datum) >= 0 && tage_bis(r.datum, m.datum) <= MAHNUNG_TAGE && (!mahnungen.has(r.id) || tage_bis(r.datum, m.datum) > 0 || r.id < m.id))
			.map((r) => ({ r, n: gemeint(r, m), passt: mit_gebuehr(r) }))
			.filter(({ n, passt }) => n === 'gleich' || (n === null && passt))
			// Dieselbe Nummer, dann der passende Betrag, davon der nächste darunter, dann die jüngste.
			.sort((x, y) => Number(y.n === 'gleich') - Number(x.n === 'gleich') || Number(y.passt) - Number(x.passt) || hoehe(y.r) - hoehe(x.r) || y.r.datum.localeCompare(x.r.datum))[0]?.r;
		if (!rechnung) continue;
		doppelt.add(m.id);
		// Viel mehr ist keine Gebühr: Dann mahnt sie vielleicht mehreres zusammen an.
		if (mit_gebuehr(rechnung)) gemahnt.set(rechnung.id, [...(gemahnt.get(rechnung.id) ?? []), m]);
	}

	/* 3. Der Beleg des Zahlungsdienstes und die Rechnung des Ladens. */
	const [belege, rechnungen] = [aelteste_zuerst.filter((e) => noch_da(e) && ueber_dienst(e, s)), aelteste_zuerst.filter((e) => noch_da(e) && !ueber_dienst(e, s))];
	// Bezahlt ist vielleicht erst die Mahnung, dann mit Gebühr.
	const zu_zahlen = Map.groupBy(rechnungen.flatMap((r) => [r, ...(gemahnt.get(r.id) ?? [])].map((m) => ({ r, tag: tagzahl(m.datum), betrag: `${m.geld!.waehrung}${hoehe(m)}` }))), (x) => x.betrag);
	const laden = (r: Eintrag) => s.absender.get(r.absender ?? -1) ?? '';
	/** Nennen beide eine Rechnung oder Bestellung, entscheidet das. Eine Nummer ohne Namen ist beim Dienst meist die der Zahlung und zählt hier nicht. */
	const beim_namen = (b: Eintrag, r: Eintrag) => nummern_vergleichen(nr.get(b.id)!.filter((x) => x.art), nr.get(r.id)!.filter((x) => x.art));
	const passende = (b: Eintrag, tage: number, laeden: (r: Eintrag) => boolean): Eintrag[] =>
		(zu_zahlen.get(`${b.geld!.waehrung}${hoehe(b)}`) ?? []).filter((x) => Math.abs(x.tag - tagzahl(b.datum)) <= tage && kam_zurueck(x.r) === kam_zurueck(b) && laeden(x.r) && beim_namen(b, x.r) !== 'andere').map((x) => x.r);
	type Vergeben = { b: Eintrag; l: Eintrag[] };
	const vergeben = new Map<number, Vergeben>();
	/** Gehört die Rechnung schon zu einem anderen Beleg, rückt der auf eine andere, wenn er kann. Sonst bliebe bei gleichen Beträgen kurz nacheinander einer übrig. */
	const unterbringen = (x: Vergeben, gesehen = new Set<number>()): boolean =>
		x.l.some((r) => {
			if (gesehen.has(r.id) || gesehen.size > 200) return false;
			gesehen.add(r.id);
			const da = vergeben.get(r.id);
			if (da && !unterbringen(da, gesehen)) return false;
			vergeben.set(r.id, x);
			return true;
		});
	const verteilen = (l: (b: Eintrag) => Eintrag[], diese = belege) => {
		// Es zählt die Rechnung: Sie sagt, von wem und wofür.
		for (const b of diese.filter(noch_da)) if (unterbringen({ b, l: l(b) })) doppelt.add(b.id);
	};
	verteilen((b) => passende(b, PAAR_TAGE, (r) => selber_name(wer.get(b.id)!.name, laden(r))));
	/*
	 * Heißt der Laden auf seiner Rechnung anders, muss es fast derselbe Tag sein, und die beiden müssen auch sonst zusammengehören:
	 * Passt höchstens hin und wieder einer von Dutzenden, kosten nur zwei Abos dasselbe. Passt es immer wieder, ist es derselbe Laden.
	 * Steht auf einem von beiden gar kein Name, entscheidet allein der Tag.
	 *
	 * Eine Rückzahlung unter anderem Namen gehört nur dazu, wenn es beim Kauf auch so war. Sonst erstattet ein zweiter Laden zufällig dasselbe.
	 * Nennen beide dieselbe Rechnung, ist es immer klar.
	 */
	const paar = (b: Eintrag, r: Eintrag) => `${wer.get(b.id)!.schluessel} ${r.absender}`;
	const treffer = new Map<string, number>();
	for (const b of belege.filter(noch_da)) for (const p of new Set(passende(b, NAH_TAGE, (r) => !vergeben.has(r.id)).map((r) => paar(b, r)))) treffer.set(p, (treffer.get(p) ?? 0) + 1);
	const an = Map.groupBy(belege, (b) => wer.get(b.id)!.schluessel);
	const von_ihm = Map.groupBy(rechnungen, (r) => r.absender);
	const beim_kauf = new Set<string>();
	const nummer_gleich = (b: Eintrag, r: Eintrag) => beim_namen(b, r) === 'gleich';
	const gehoeren_zusammen = (b: Eintrag, r: Eintrag) =>
		nummer_gleich(b, r) || (kam_zurueck(b) ? beim_kauf.has(paar(b, r)) : (treffer.get(paar(b, r)) ?? 0) * 2 >= Math.min(an.get(wer.get(b.id)!.schluessel)!.length, von_ihm.get(r.absender)!.length));
	const ohne_namen = (b: Eintrag, r: Eintrag) => r.absender === null || !einer(b, s)!.geraten;
	for (const diese of [belege.filter((b) => !kam_zurueck(b)), belege.filter(kam_zurueck)]) {
		verteilen((b) => passende(b, NAH_TAGE, (r) => ohne_namen(b, r) || gehoeren_zusammen(b, r)), diese);
		verteilen((b) => passende(b, PAAR_TAGE, (r) => !ohne_namen(b, r) && gehoeren_zusammen(b, r) && (nummer_gleich(b, r) || treffer.get(paar(b, r))! >= 3)), diese);
		for (const [id, x] of vergeben) beim_kauf.add(paar(x.b, x.l.find((r) => r.id === id)!));
	}

	/* 4. Was zurückkam, geht vom Kauf ab. */
	const einmal = zaehlbar.filter(noch_da);
	const kaeufe = einmal.filter((e) => !kam_zurueck(e)).map((e) => ({ id: e.id, datum: e.datum, wer: wer.get(e.id) ?? OHNE, betrag: mit_gebuehren(e) / 100, zurueck: 0, waehrung: e.geld!.waehrung }));
	const von = Map.groupBy(kaeufe, (k) => k.wer.schluessel);
	const gehoert_dazu = (k: Zahlung, r: Eintrag) => k.waehrung === r.geld!.waehrung && cent(k.betrag) >= hoehe(r) && tage_bis(k.datum, r.datum) >= -NAH_TAGE && tage_bis(k.datum, r.datum) <= ZURUECK_TAGE;
	// „Gutschrift 8801“ trägt vielleicht nur ihre eigene Nummer. Nennt sie eine Rechnung, gehört sie zu keiner anderen.
	const fuer_einen_anderen = (k: Zahlung, r: Eintrag) => bezug(r.titel) !== null && gemeint(k, r) === 'andere';
	const eindeutig = (k: Zahlung, r: Eintrag) => 2 * Number(gemeint(k, r) === 'gleich') + Number(cent(k.betrag) === hoehe(r));
	// Erst, was dieselbe Nummer oder genau den Betrag hat. Sonst wäre für eine volle Rückzahlung vielleicht nichts mehr übrig, weil eine kleine schon davon abging.
	for (const sicher of [true, false]) {
		for (const r of einmal.filter((e) => kam_zurueck(e) && noch_da(e)).reverse()) {
			// Sonst der letzte Kauf davor, der groß genug war.
			const kauf = (von.get((wer.get(r.id) ?? OHNE).schluessel) ?? [])
				.filter((k) => gehoert_dazu(k, r) && !fuer_einen_anderen(k, r) && (!sicher || eindeutig(k, r) > 0))
				.sort((x, y) => eindeutig(y, r) - eindeutig(x, r) || y.datum.localeCompare(x.datum))[0];
			if (!kauf) continue;
			doppelt.add(r.id);
			kauf.betrag = (cent(kauf.betrag) - hoehe(r)) / 100;
			kauf.zurueck = (cent(kauf.zurueck) + hoehe(r)) / 100;
		}
	}
	return kaeufe;
}

/* ------------------------------------------------------------------ */
/* Zusammenzählen                                                      */
/* ------------------------------------------------------------------ */

export const summe_von = (l: Zahlung[]) => l.reduce((s, z) => s + cent(z.betrag), 0) / 100;

/** Was in anderen Währungen dasteht, lässt sich nicht dazuzählen und steht daneben: „57,83 $“. */
export const andere_waehrungen = (l: Zahlung[], waehrung: string): string[] => [...Map.groupBy(l.filter((z) => z.waehrung !== waehrung), (z) => z.waehrung)].sort(([a], [b]) => a.localeCompare(b)).map(([w, x]) => geld(summe_von(x), w));
/** Die Währung, in der das meiste steht. */
export const hauptwaehrung = (l: Zahlung[]): string => [...Map.groupBy(l, (z) => z.waehrung)].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))[0]?.[0] ?? 'EUR';

const MONATE = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
/** Was ganz zurückkam, ist nicht ausgegeben. */
export const bezahlt = (l: Zahlung[]) => l.filter((z) => z.betrag > 0).length;
export const zurueck_von = (l: Zahlung[]) => l.reduce((s, z) => s + cent(z.zurueck), 0) / 100;
const saeule = (wert: string, kurz: string, l: Zahlung[] = []): Saeule => ({ wert, kurz, name: zeit_name(wert), betrag: summe_von(l), zahl: bezahlt(l) });

/** Alle zwölf Monate, auch die leeren: Eine Lücke ist auch eine Auskunft. */
export function je_monat(l: Zahlung[], jahr: string): Saeule[] {
	const je = Map.groupBy(l, (z) => z.datum.slice(0, 7));
	return MONATE.map((kurz, i) => {
		const m = `${jahr}-${String(i + 1).padStart(2, '0')}`;
		return saeule(m, kurz, je.get(m));
	});
}

/** Vom ersten bis zum letzten Jahr ohne Lücke, höchstens die jüngsten zwölf. */
export function je_jahr(l: Zahlung[]): Saeule[] {
	if (!l.length) return [];
	const je = Map.groupBy(l, (z) => z.datum.slice(0, 4));
	// Ein verlesenes Jahr, etwa 2062, schöbe sonst alle anderen aus dem Bild.
	const naechstes = new Date().getFullYear() + 1;
	const [jahre, fern] = [[...je.keys()].map(Number).filter((j) => j <= naechstes), [...je.keys()].map(Number)];
	const [bis, ab] = [Math.max(...(jahre.length ? jahre : fern)), Math.min(...fern)];
	return Array.from({ length: Math.min(12, bis - ab + 1) }, (_, i) => String(Math.max(ab, bis - 11) + i)).map((j) => saeule(j, j.slice(2), je.get(j)));
}

/**
 * Für die Karte über einer eingegrenzten Liste. `null`, solange es nichts zusammenzuzählen gibt. `liste` ist nicht nach der Zeit
 * eingegrenzt: Beleg und Rechnung, Kauf und Rückzahlung liegen manchmal in zwei Monaten oder Jahren.
 */
export function summe(liste: Eintrag[], s: Pick<Stammdaten, 'absender' | 'arten'>, zeit: string | null): Summe | null {
	const jede = zahlungen(liste, s);
	// Über alle Jahre dieselbe, sonst wechselte sie von einem Jahr zum nächsten.
	const waehrung = hauptwaehrung(jede);
	const alle = jede.filter((z) => zeit === null || z.datum.startsWith(zeit));
	const l = alle.filter((z) => z.waehrung === waehrung);
	if (bezahlt(l) < 2) return null;
	const saeulen = zeit === null ? je_jahr(l) : zeit.length === 4 ? je_monat(l, zeit) : [];
	return { betrag: summe_von(l), waehrung, zahl: bezahlt(l), zurueck: zurueck_von(l), dazu: andere_waehrungen(alle, waehrung), saeulen: saeulen.filter((x) => x.zahl).length > 1 ? saeulen : [] };
}

export type Rang = Empfaenger & { betrag: number; zahl: number };
/** Wohin das meiste ging. */
export const je_empfaenger = (l: Zahlung[]): Rang[] =>
	[...Map.groupBy(l, (z) => z.wer.schluessel).values()]
		.map((x) => ({ ...x[0].wer, betrag: summe_von(x), zahl: bezahlt(x) }))
		.filter((r) => r.zahl > 0)
		.sort((a, b) => b.betrag - a.betrag || a.name.localeCompare(b.name, 'de'));

/* ------------------------------------------------------------------ */
/* Was regelmäßig abgeht                                               */
/* ------------------------------------------------------------------ */

export type Takt = 'monatlich' | 'zweimonatlich' | 'vierteljährlich' | 'halbjährlich' | 'jährlich';
/** `spaet`: So viele Tage nach dem letzten Mal läuft es wohl nicht mehr. */
const TAKTE: { takt: Takt; von: number; bis: number; monate: number; mindestens: number; spaet: number }[] = [
	{ takt: 'monatlich', von: 26, bis: 38, monate: 1, mindestens: 4, spaet: 50 },
	{ takt: 'zweimonatlich', von: 55, bis: 68, monate: 2, mindestens: 4, spaet: 90 },
	{ takt: 'vierteljährlich', von: 82, bis: 101, monate: 3, mindestens: 4, spaet: 130 },
	{ takt: 'halbjährlich', von: 170, bis: 196, monate: 6, mindestens: 3, spaet: 230 },
	{ takt: 'jährlich', von: 345, bis: 385, monate: 12, mindestens: 3, spaet: 430 }
];
/** So viel darf sich der Betrag von einem Mal zum nächsten ändern. Mehr, dann ist es vermutlich etwas anderes vom selben Absender. */
const AENDERUNG = 0.35;

export type Regelmaessig = Empfaenger & {
	takt: Takt;
	/** Zusammen, wenn es mehrere sind: zwei Abos beim selben Anbieter. */
	betrag: number;
	posten: number;
	waehrung: string;
	/** Auf den Monat gerechnet. */
	im_monat: number;
	zuletzt: string;
	/** Um wie viel es im letzten Jahr teurer (oder billiger) wurde und seit wann. */
	anders: { um: number; seit: string } | null;
};

/**
 * Was immer wieder kommt: vom selben Empfänger, im selben Abstand, in ähnlicher
 * Höhe, mindestens drei- oder viermal. Weniger wäre geraten. Auch was schon
 * ausgelaufen ist, muss Kvit dabei erkennen: Zwölf Monate eines alten Abos
 * sähen sonst aus wie zwölf Jahresverträge. Zu sehen ist nur, was noch läuft.
 */
export function regelmaessig(l: Zahlung[], heute: string): Regelmaessig[] {
	const aus: Regelmaessig[] = [];
	for (const x of Map.groupBy(l.filter((z) => z.betrag > 0 && z.datum <= heute), (z) => z.wer.schluessel).values()) {
		const alle = x.map((z) => ({ z, tag: tagzahl(z.datum), cent: cent(z.betrag), benutzt: false })).sort((a, b) => a.tag - b.tag || a.z.id - b.z.id);
		for (const t of TAKTE) {
			const laufend: Zahlung[][] = [];
			// Von hinten: Es zählt der Betrag, der jetzt gilt.
			for (let i = alle.length - 1; i >= 0; i--) {
				if (alle[i].benutzt) continue;
				const kette = kette_bis(alle, i, t);
				if (kette.length < t.mindestens || !im_takt(kette, t) || !verlaesslich(kette, alle)) continue;
				for (const m of kette) m.benutzt = true;
				if (tagzahl(heute) - kette.at(-1)!.tag <= t.spaet) laufend.push(kette.map((m) => m.z));
			}
			if (!laufend.length) continue;
			const letzte = laufend.map((k) => k.at(-1)!);
			const betrag = summe_von(letzte);
			aus.push({ ...letzte[0].wer, takt: t.takt, betrag, posten: laufend.length, waehrung: letzte[0].waehrung, im_monat: betrag / t.monate, zuletzt: letzte.map((z) => z.datum).sort().at(-1)!, anders: laufend.length === 1 ? preis_anders(laufend[0], heute) : null });
		}
	}
	// Erst alles Monatliche, dann das Seltenere: Dann stehen die Beträge untereinander in einer Reihe, die man versteht.
	const rang = (r: Regelmaessig) => TAKTE.findIndex((t) => t.takt === r.takt);
	return aus.sort((a, b) => rang(a) - rang(b) || b.betrag - a.betrag || a.name.localeCompare(b.name, 'de'));
}

/** Eine Zahlung in der Reihe ihres Empfängers, das Älteste zuerst. `benutzt`: gehört schon zu einer Kette. */
type Mal = { z: Zahlung; tag: number; cent: number; benutzt: boolean };

/** Von hier aus immer das Mal davor. Fehlt eins, weil es niemand abgelegt hat, geht es bei gleichem Betrag trotzdem weiter. */
function kette_bis(alle: Mal[], ab: number, t: (typeof TAKTE)[number]): Mal[] {
	const kette = [alle[ab]];
	for (let i = ab; ; ) {
		const danach = alle[i];
		let davor = -1;
		/** Lieber der einfache Abstand als der doppelte, lieber derselbe Betrag, dann das Nächste. */
		let rang = 4;
		// Weiter zurück als zweimal den Abstand liegt nichts mehr, das passt.
		for (let k = i - 1; k >= 0 && danach.tag - alle[k].tag <= 2 * t.bis; k--) {
			const m = alle[k];
			const tage = danach.tag - m.tag;
			if (tage < t.von || m.benutzt || Math.abs(m.z.betrag - danach.z.betrag) > danach.z.betrag * AENDERUNG || m.z.waehrung !== danach.z.waehrung) continue;
			const gleich = m.cent === danach.cent;
			const r = tage <= t.bis ? (gleich ? 0 : 1) : gleich && tage >= 2 * t.von ? 2 : 4;
			// Von hinten durchgesehen, ist bei gleichem Rang das erste schon das nächste.
			if (r < rang) [davor, rang] = [k, r];
			if (rang === 0) break;
		}
		if (davor < 0) return kette.reverse();
		kette.push(alle[davor]);
		i = davor;
	}
}

/** Fehlen darf eins hin und wieder. Fehlte jedes zweite, ist es ein anderer Takt: alle sechs Monate, nicht alle drei. */
const im_takt = (kette: Mal[], t: (typeof TAKTE)[number]) => kette.slice(1).filter((m, i) => m.tag - kette[i].tag <= t.bis).length >= (kette.length - 1) * 0.6;

/** Bei wem man alles Mögliche kauft, passen zufällig vier Beträge in eine Reihe. Es zählt, wenn sie fast immer gleich sind oder fast alles von ihm dazugehört. */
function verlaesslich(kette: Mal[], alle: Mal[]): boolean {
	const gleich = kette.slice(1).filter((m, i) => m.cent === kette[i].cent).length;
	if (gleich >= (kette.length - 1) * 0.6) return true;
	const [von, bis] = [kette[0].tag, kette.at(-1)!.tag];
	return kette.length >= alle.filter((m) => m.tag >= von && m.tag <= bis).length * 0.6;
}

/** Schwankt der Betrag ohnehin jedes Mal, etwa beim Strom, ist das keine Preiserhöhung. */
function preis_anders(kette: Zahlung[], heute: string): Regelmaessig['anders'] {
	const jetzt = kette.at(-1)!.betrag;
	const seit = kette.findLastIndex((z) => cent(z.betrag) !== cent(jetzt)) + 1;
	if (seit === 0 || tage_bis(kette[seit].datum, heute) > 366) return null;
	const davor = kette.slice(0, seit);
	const fest = davor.length >= 2 ? cent(davor.at(-1)!.betrag) === cent(davor.at(-2)!.betrag) : kette.length - seit >= 2;
	return fest ? { um: (cent(jetzt) - cent(davor.at(-1)!.betrag)) / 100, seit: kette[seit].datum } : null;
}
