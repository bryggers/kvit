/**
 * Kassenbon und Vorrat, für Server und Oberfläche gleich: wie eine Zeile
 * heißt und was mit ihr ist. Was Styr dazu weiß, holt server/bons.ts.
 */
import { adressen_lesen } from './zugang';

/** „styr.example.org/vorrat“ → „https://styr.example.org“, denn unter einem Pfad wohnt Styr nie. `null`: Das ist keine Adresse. */
export const adresse_glatt = (roh: string): string | null => adressen_lesen(roh).at(-1) ?? null;

/**
 * Was Styr zu einer Zeile sagt (dort lib/server/kassenbon.ts):
 * - `bereit`: kommt beim Einräumen in den Vorrat.
 * - `menge_fehlt`: Was es ist, steht fest, aber nicht, wie viel.
 * - `neu`: steht nicht im Vorrat.
 * - `ohne`: kommt nie in den Vorrat, das hat jemand so gesagt.
 * - `eingeraeumt`: lag schon im Vorrat, ehe der Bon kam.
 * - `gebucht`: von diesem Bon eingeräumt.
 */
export type Bonstand = 'bereit' | 'menge_fehlt' | 'neu' | 'ohne' | 'eingeraeumt' | 'gebucht';

/** Eine Zeile des Bons, wie die Oberfläche sie zeigt. */
export type EinkaufZeile = {
	nr: number;
	/** Wörtlich wie auf dem Bon. Geht beim Zuordnen wieder mit, damit es die richtige Zeile trifft. */
	text: string;
	/** Wie es in Styr heißt, sonst, was Kvit gelesen hat. */
	name: string;
	/** „2 × G&G SPAGHETTI“ */
	gedruckt: string;
	stand: Bonstand;
	/** Hat jemand bestätigt. Sonst ist es vermutet. */
	sicher: boolean;
	/** „1000 g“. Bei `neu` ein Vorschlag, bei `menge_fehlt` leer. */
	menge: string;
	/** Worin Styr es führt. Wer nur „6“ tippt, meint das. */
	einheit: string | null;
	/** „1 l“: So viel lag schon im Vorrat. */
	schon: string | null;
	ort: string | null;
	/** Gewogen, in kg. Führt Styr es in g, sagt der Bon die Menge. */
	gewicht: number | null;
	auf_der_liste: boolean;
};

export type Einkauf = {
	/** „EDEKA“ */
	laden: string | null;
	/** Die Preise ergeben die Summe. */
	stimmt: boolean;
	/** Derselbe Bon liegt schon vor. */
	doppelt: { id: number; am: string } | null;
	/** Vielleicht liegt er schon vor: derselbe Tag, dieselbe Summe. Ohne `id` ist er eingeräumt, und seinen Beleg gibt es nicht mehr. */
	vielleicht: { id: number; am: string } | { id: null } | null;
	/** „Anna hat eingeräumt: 18:42“ */
	eingeraeumt: string | null;
	/** Warum gerade keine Zeile zu sehen ist, in einem Satz. */
	fehler: string | null;
	/** Gekauftes geht auch von der Einkaufsliste (Einstellungen › Styr). */
	liste: boolean;
	zeilen: EinkaufZeile[];
};

/** Es kam gar keine Liste. Auch das muss dastehen, sonst hieße es für immer „Styr sieht nach …“. */
export const OHNE_LISTE: Einkauf = { laden: null, stimmt: true, doppelt: null, vielleicht: null, eingeraeumt: null, fehler: 'Das ließ sich gerade nicht laden.', liste: true, zeilen: [] };

/** Was Styr kennt, für die Auswahl. */
export type Wissen = { lebensmittel: { name: string; einheit: string }[]; orte: { schluessel: string; name: string }[] };

/** „1 Sache“, „17 Sachen“ */
export const sachen = (n: number) => (n === 1 ? '1 Sache' : `${n} Sachen`);

const MEHRZAHL = new Map(Object.entries({ Packung: 'Packungen', Karton: 'Kartons', Kiste: 'Kisten', Dose: 'Dosen', Glas: 'Gläser', Flasche: 'Flaschen', Tüte: 'Tüten', Schale: 'Schalen', Tafel: 'Tafeln', Rolle: 'Rollen', Netz: 'Netze', Kopf: 'Köpfe', Stange: 'Stangen', Kasten: 'Kästen' }));
/** 2, „Packung“ → „2 Packungen“, 0.5, „l“ → „0,5 l“. Wie in Styr. */
export function menge_text(menge: number, einheit: string): string {
	return `${String(Number(menge.toFixed(2))).replace('.', ',')} ${menge === 1 ? einheit : (MEHRZAHL.get(einheit) ?? einheit)}`;
}

/**
 * Eine Zahl ohne Einheit meint die, in der Styr es führt: „6“ sind 6 Stück,
 * nicht 6 Packungen. Bei Gewicht und Volumen ist es nicht zu sagen, „1“ meint
 * dort die Packung und „500“ die Gramm: Dann `null`, und jemand sagt es dazu.
 */
export function menge_eingabe(getippt: string, einheit: string | null): string | null {
	const t = getippt.trim().replace(/\s+/g, ' ');
	if (!/^\d+(?:[.,]\d+)?$/.test(t)) return t;
	return einheit && !['g', 'kg', 'ml', 'l'].includes(einheit) ? `${t} ${einheit}` : null;
}

/** Klein, ohne Umlaute und Zeichen: „Käse, geschnitten“ findet, wer „kase ges“ tippt. */
const falten = (s: string) => s.toLocaleLowerCase('de').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, ' ').trim();
/** Was zum Getippten passt: erst, was so beginnt, dann, was es als Wort enthält, dann der Rest. */
export function passende(getippt: string, namen: string[], hoechstens = 5): string[] {
	const t = falten(getippt);
	if (!t) return [];
	const rang = (n: string) => (n.startsWith(t) ? 0 : n.includes(` ${t}`) ? 1 : n.includes(t) ? 2 : 3);
	return namen
		.map((name) => ({ name, r: rang(falten(name)) }))
		.filter((x) => x.r < 3)
		.sort((a, b) => a.r - b.r || a.name.length - b.name.length || a.name.localeCompare(b.name, 'de'))
		.slice(0, hoechstens)
		.map((x) => x.name);
}
