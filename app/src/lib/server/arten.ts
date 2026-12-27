/**
 * Dokumenttypen heißen in jedem Paperless anders: „Rechnung“, „Rechnungen“,
 * „Invoice“. Hier steht, welche Namen dieselbe Sache meinen. Daran hängen
 * die Knöpfe der Ablage, ob eine Rechnung ohne KI „bitte ansehen“ heißt,
 * und was vertraulich bleibt.
 *
 * Geraten wird nicht: Ein Typ gehört nur dazu, wenn sein ganzer Name hier
 * steht. Alle anderen behalten ihren Namen und bekommen in der Ablage einen
 * eigenen Knopf, solange Platz ist. Nur bei Lohn genügt der Wortstamm
 * (`LOHN`): Lieber bleibt dort etwas zu viel im Haus.
 */
import { KI_OHNE } from '$app/env/private';
import { UNBEKANNTER_TYP, type Stammdaten } from './paperless';

const GRUPPEN = {
	rechnungen: {
		name: 'Rechnungen',
		typen: ['rechnung', 'rechnungen', 'eingangsrechnung', 'eingangsrechnungen', 'faktura', 'mahnung', 'mahnungen', 'zahlungserinnerung', 'zahlungserinnerungen', 'invoice', 'invoices', 'bill', 'bills']
	},
	belege: {
		name: 'Belege',
		typen: ['beleg', 'belege', 'quittung', 'quittungen', 'kassenbon', 'kassenbons', 'kassenzettel', 'kaufbeleg', 'kaufbelege', 'zahlungsbeleg', 'zahlungsbelege', 'receipt', 'receipts']
	},
	briefe: {
		name: 'Briefe',
		typen: ['brief', 'briefe', 'schreiben', 'post', 'korrespondenz', 'bescheid', 'bescheide', 'formular', 'formulare', 'letter', 'letters', 'correspondence', 'form', 'forms']
	},
	vertraege: {
		name: 'Verträge',
		typen: ['vertrag', 'verträge', 'versicherung', 'versicherungen', 'versicherungsunterlage', 'versicherungsunterlagen', 'versicherungsschein', 'versicherungspolice', 'police', 'angebot', 'angebote', 'kostenvoranschlag', 'kostenvoranschläge', 'contract', 'contracts', 'insurance', 'offer', 'offers', 'quote', 'quotes']
	},
	/** Hier zählt der Wortstamm, siehe `LOHN`. */
	lohn: { name: 'Lohn', typen: [] }
} as const;
type Gruppe = keyof typeof GRUPPEN;

/** „Lohnabrechnung“, „Lohn 2026“, „Gehaltsunterlagen“, „Dienstbezüge“, „Pay slip“, aber nicht „Belohnung“ und nicht die „Entgeltaufstellung“ der Bank. */
const LOHN = /(?<!be)l[oö]hn|geh[aä]lt|bezüge|besoldung|salär|(?:entgelt|verdienst)[\p{L} ]*(?:abrechnung|zettel|streifen|nachweis|mitteilung|bescheinigung)|pay ?(?:slip|stub|roll|check)|salar(?:y|ies)|(?<!\p{L})wages?(?!\p{L})/u;

const glatt = (s: string) => s.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const gehoert = (art: string | null | undefined, g: Gruppe) => !!art && ((GRUPPEN[g].typen as readonly string[]).includes(glatt(art)) || (g === 'lohn' && LOHN.test(glatt(art))));

export const ist_rechnung = (art: string | null | undefined) => gehoert(art, 'rechnungen');
export const ist_beleg = (art: string | null | undefined) => gehoert(art, 'belege');

const steht_in = (liste: string[], art: string) => liste.some((x) => glatt(x) === glatt(art));

/** Steht nie mit Betrag in einer Zeile oder Mitteilung: Lohn und was in KI_OHNE steht. Auch ein Typ, dessen Namen Kvit in Paperless nicht lesen darf: Es könnte Lohn sein. */
export const vertraulich = (art: string | null | undefined): boolean => !!art && (art === UNBEKANNTER_TYP || gehoert(art, 'lohn') || steht_in(KI_OHNE, art));

/**
 * Darf der Text dieses Typs an die KI? Nichts Vertrauliches. KI_OHNE nennt
 * dabei nur, was zum Lohn dazukommt: Wer „Arztbrief“ einträgt, soll nicht
 * unbemerkt die Lohnabrechnungen freigeben. Das tut nur ein ausdrückliches
 * „keine“. Ein Dokument ohne Typ geht hinaus.
 */
export const geht_an_ki = (art: string | null | undefined): boolean => !vertraulich(art) || (KI_OHNE.length === 1 && glatt(KI_OHNE[0]) === 'keine');

/* ------------------------------------------------------------------ */
/* Die Knöpfe der Ablage                                               */
/* ------------------------------------------------------------------ */

/** So viele stehen neben „Alle“. Mehr sieht am iPhone niemand, der nicht lange wischt. */
export const KNOEPFE = 5;
type Arten = Pick<Stammdaten, 'arten' | 'arten_zahl'>;
export type Knopf = { wert: string; name: string };

/** Zuerst die Gruppen, die es in diesem Paperless gibt, dann die häufigsten übrigen Typen, ein paar mehr als nötig: Wer was davon sieht, entscheidet `ablage_knoepfe`. Was leer ist, steht nicht da. */
export function knoepfe(s: Arten): Knopf[] {
	const zahl = (id: number) => s.arten_zahl.get(id) ?? 0;
	const da = [...s.arten].filter(([id]) => zahl(id) > 0);
	const gruppen = (Object.keys(GRUPPEN) as Gruppe[]).filter((g) => da.some(([, n]) => gehoert(n, g)));
	const eigene = da.filter(([, n]) => !gruppen.some((g) => gehoert(n, g))).sort((a, b) => zahl(b[0]) - zahl(a[0]) || a[1].localeCompare(b[1], 'de'));
	return [...gruppen.map((g) => ({ wert: g, name: GRUPPEN[g].name })), ...eigene.map(([id, name]) => ({ wert: `typ-${id}`, name }))].slice(0, gruppen.length >= KNOEPFE ? KNOEPFE : 2 * KNOEPFE);
}

/** Der Filter aus der Adresse: eine Gruppe oder ein einzelner Typ. Alles andere gibt es nicht. */
export const filter_lesen = (x: string | null): string | null => (x !== null && (Object.hasOwn(GRUPPEN, x) || /^typ-\d{1,9}$/.test(x)) ? x : null);

/** Welche Dokumenttypen zu einem Filter gehören. Leer, wenn es in Paperless keinen davon gibt. */
export function arten_zu(filter: string, s: Pick<Stammdaten, 'arten'>): number[] {
	if (Object.hasOwn(GRUPPEN, filter)) return [...s.arten].filter(([, n]) => gehoert(n, filter as Gruppe)).map(([id]) => id);
	const id = Number(filter.slice('typ-'.length));
	return s.arten.has(id) ? [id] : [];
}
