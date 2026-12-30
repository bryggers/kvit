/** Der ganze Bestand als Zeilen: nach Monat, eingegrenzt, gesucht, oder alles von einem Absender. */
import { MERKMALE, OHNE_FILTER, ist_offen, zeit_name, type Auswahl, type Filter, type Gewaehlt, type Summe, type Wahl } from '#lib/ablage';
import { geld, tag_im_monat, tag_kurz, titel_kuerzen, type Zeile } from '#lib/dokument';
import { tag_schluessel } from '#lib/zeit';
import { gruppe_name, vertraulich } from './arten';
import { empfaenger, summe } from './ausgaben';
import type { Dokument } from './db/schema';
import type { Person } from './dokumente';
import * as pl from './paperless';
import { auswahl, betrag_hier, gefiltert, sichtbare, themen_aus, type Eintrag } from './register';
import { fundstelle, im_text_zeigen, suchen, type Fundstelle } from './suche';

/** `gruppe`: unter welcher Überschrift, „2026-12“ oder „2026“. */
export type Ablagezeile = Zeile & { gruppe: string };
export type Trefferzeile = Zeile & { stelle: Fundstelle | null };
export type Listenseite = { zahl: number; weiter: boolean; zeilen: Ablagezeile[] };

/** Der Betrag für eine Zeile oder Mitteilung. Lohn und anderes Vertrauliche steht dort nie mit Betrag. */
export function betrag_zeigen(d: Parameters<typeof betrag_hier>[0]): string | null {
	const { geld: g } = betrag_hier(d);
	return g && geld(g.betrag, g.waehrung);
}

/** Eine Summe mitten im Titel, mit oder ohne Klammern und Währung. Ein Datum („31.12.26“) ist keine. */
const SUMME = /[([]?\s*(?:€|EUR|CHF|USD|\$|£)?\s?(?<![\d.,])(?!\d{1,2}\.\d{1,2}\.(?:\d{4}|\d{2})(?!\d))\d[\d.,'’ ]*[.,]\d{2}(?!\d|[.,]\d)\s?(?:€|EUR|CHF|USD|\$|£)?\s*[)\]]?/g;

/** Der Titel als zweite Zeile (titel_kuerzen). Bei Vertraulichem auch ohne eine Summe, die jemand hineingeschrieben hat. */
export function zweite_zeile(titel: string, absender: string | null, art: string | null): string {
	const kurz = titel_kuerzen(titel, absender).trim();
	// Kein Titel, oder er sagt nur noch einmal, von wem es kommt.
	const t = !kurz || kurz.toLowerCase() === absender?.toLowerCase() ? (art ?? 'Dokument') : kurz;
	return vertraulich(art) ? t.replace(SUMME, ' ').replace(/\s+/g, ' ').replace(/[\s:–-]+$/, '').trim() || (art ?? '') : t;
}

/** Worum es geht. Hat Kvit es nicht selbst gelesen, sagt der Titel aus Paperless mehr als „Rechnung“ oder „Dokument“. Ein Kassenbon heißt „Einkauf“, den liest Kvit vom Bild. */
export const worum = (d: Pick<Dokument, 'kurz' | 'gelesenMit' | 'titel' | 'absender' | 'art'>) =>
	d.kurz && d.kurz !== 'Dokument' && (d.kurz === 'Einkauf' || !/^regel:(ohne-text|keine-ki)$/.test(d.gelesenMit ?? '')) ? d.kurz : zweite_zeile(d.titel, d.absender, d.art);

const namen = (e: Eintrag, s: pl.Stammdaten) => ({ absender: (e.absender && s.absender.get(e.absender)) || null, art: e.art === null ? null : (s.arten.get(e.art) ?? pl.UNBEKANNTER_TYP) });
function zeile(e: Eintrag, s: pl.Stammdaten, wann: (tag: string) => string): Zeile {
	const { absender, art } = namen(e, s);
	return { id: e.id, name: absender ?? 'Ohne Absender', unter: zweite_zeile(e.titel, absender, art), betrag: e.geld ? geld(e.geld.betrag, e.geld.waehrung) : null, marke: { text: wann(e.datum), ton: '' } };
}

/* ------------------------------------------------------------------ */
/* Eine Liste                                                          */
/* ------------------------------------------------------------------ */

/** So viele Zeilen kommen auf einmal, die nächsten beim Rollen. */
const JE_SEITE = 50;
/** Liegt je Monat weniger da, wäre jede zweite Zeile eine Überschrift. Dann stehen die Dokumente unter ihrem Jahr. */
const JE_MONAT = 2.5;
/** `alle` entscheidet über die Überschriften, damit sie beim Rollen dieselben bleiben. */
function zeilen_von(alle: Eintrag[], stueck: Eintrag[], s: pl.Stammdaten): Ablagezeile[] {
	const stellen = alle.length / new Set(alle.map((e) => e.datum.slice(0, 7))).size < JE_MONAT ? 4 : 7;
	return stueck.map((e) => ({ ...zeile(e, s, tag_im_monat), gruppe: e.datum.slice(0, stellen) }));
}
const seite_von = (liste: Eintrag[], s: pl.Stammdaten, seite: number): Listenseite => ({ zahl: liste.length, weiter: liste.length > seite * JE_SEITE, zeilen: zeilen_von(liste, liste.slice((seite - 1) * JE_SEITE, seite * JE_SEITE), s) });

/** `von`: nur, was von diesem Absender oder über einen Zahlungsdienst an ihn ging (ausgaben.ts › empfaenger). */
async function eingegrenzt(p: Person, f: Filter, von?: string) {
	const { liste, s } = await sichtbare(p);
	const wer = von === undefined ? null : empfaenger(liste, s);
	const grund = wer === null ? liste : liste.filter((e) => wer.get(e.id)?.schluessel === von);
	return { grund, liste: gefiltert(grund, f, s), s, wer };
}

export async function liste_weiter(p: Person, f: Filter, seite: number, von?: string): Promise<Listenseite> {
	const { liste, s } = await eingegrenzt(p, f, von);
	return seite_von(liste, s, seite);
}

/** Mehr auf einmal auszuwählen hätte niemand mehr im Blick. */
const HOECHSTENS_AUSGEWAEHLT = 200;
/** Für „Alle“ beim Auswählen: die ganze Liste, nicht nur, was schon geladen ist. */
export async function liste_ganz(p: Person, f: Filter, von?: string): Promise<{ zahl: number; dokumente: Pick<Zeile, 'id' | 'name' | 'unter'>[] }> {
	const { liste, s } = await eingegrenzt(p, f, von);
	return { zahl: liste.length, dokumente: liste.length > HOECHSTENS_AUSGEWAEHLT ? [] : liste.map((e) => zeile(e, s, tag_im_monat)).map(({ id, name, unter }) => ({ id, name, unter })) };
}

/** Dorthin, wo es dem Datum nach hingehört. Liefert, an welcher Stelle es jetzt steht. */
function einfuegen(l: Eintrag[], e: Eintrag): number {
	const danach = l.findIndex((x) => x.datum < e.datum || (x.datum === e.datum && x.id < e.id));
	const hier = danach < 0 ? l.length : danach;
	l.splice(hier, 0, e);
	return hier;
}

/** So viele stehen neben einem Beleg davor und danach, in ganzen Blöcken: Beim Weitergehen bleibt die Liste meist dieselbe. */
const BLOCK = 60;
export async function umgebung(p: Person, f: Filter, id: number, von?: string): Promise<Ablagezeile[]> {
	const { grund, liste, s } = await eingegrenzt(p, f, von);
	let hier = liste.findIndex((e) => e.id === id);
	if (hier < 0) {
		// Eben hat jemand den Absender eingetragen, und es passt nicht mehr zum Filter. Solange man es ansieht, bleibt es an seinem Platz:
		// Sonst wäre die ganze Liste weg, und mit den Pfeiltasten ginge es nicht weiter.
		const e = grund.find((x) => x.id === id) ?? (await sichtbare(p)).liste.find((x) => x.id === id);
		if (!e || !liste.length) return [];
		hier = einfuegen(liste, e);
	}
	const ab = Math.max(0, Math.floor(hier / BLOCK) - 1) * BLOCK;
	return zeilen_von(liste, liste.slice(ab, ab + 3 * BLOCK), s);
}

/** Was außerdem dazugehört, zum Antippen am Beleg: alles vom selben Absender, alles zum selben Thema. */
export type Verwandtes = { absender: { schluessel: string; name: string; zahl: number } | null; themen: Wahl[] };
export async function verwandtes(p: Person, id: number): Promise<Verwandtes> {
	const { liste, s } = await sichtbare(p);
	const e = liste.find((x) => x.id === id);
	if (!e) return { absender: null, themen: [] };
	const [wer, themen] = [empfaenger(liste, s), themen_aus(s)];
	const seiner = wer.get(id);
	const zahl = seiner ? [...wer.values()].filter((x) => x.schluessel === seiner.schluessel).length : 0;
	return {
		absender: seiner && zahl > 1 ? { ...seiner, zahl } : null,
		themen: e.themen.filter((t) => themen.has(t)).map((t) => ({ wert: String(t), name: themen.get(t)!, zahl: liste.filter((x) => x.themen.includes(t)).length })).sort((a, b) => a.name.localeCompare(b.name, 'de'))
	};
}

/** Was gewählt ist, beim Namen, aber nur, wenn diese Person etwas davon sieht: Die Nummer in der Adresse kann jeder ändern. */
function gewaehlt(f: Filter, w: Auswahl): Gewaehlt {
	const aus: Gewaehlt = {};
	for (const m of MERKMALE) {
		if (f[m] === null) continue;
		const wert = String(f[m]);
		aus[m] = m === 'zeit' ? zeit_name(wert) : (w[m].find((x: Wahl) => x.wert === wert)?.name ?? (m === 'art' ? gruppe_name(wert) : null) ?? 'Nichts davon');
	}
	return aus;
}

export type Liste = Listenseite & { filter: Filter; gewaehlt: Gewaehlt; auswahl: Auswahl; summe: Summe | null };
/** Das erste Stück samt allem, was darübersteht. */
export async function liste_laden(p: Person, f: Filter, von?: string): Promise<Liste> {
	const { grund, liste, s } = await eingegrenzt(p, f, von);
	const w = auswahl(grund, f, s);
	return { ...seite_von(liste, s, 1), filter: f, gewaehlt: gewaehlt(f, w), auswahl: w, summe: ist_offen(f) && von === undefined ? null : summe(gefiltert(grund, { ...f, zeit: null }, s), s, f.zeit) };
}

/** Wie der heißt, von dem die Liste handelt. `null`, wenn diese Person nichts von ihm sieht. */
export async function absender_name(p: Person, von: string): Promise<string | null> {
	const { grund, wer } = await eingegrenzt(p, OHNE_FILTER, von);
	return grund.length ? wer!.get(grund[0].id)!.name : null;
}

/* ------------------------------------------------------------------ */
/* Suchen                                                              */
/* ------------------------------------------------------------------ */

export type Gefunden = {
	zahl: number;
	/** In Absender, Titel oder Angaben. */
	vorn: Trefferzeile[];
	/** Nur im Text. */
	im_text: Trefferzeile[];
	/** Weitere, die nicht mehr dabei sind. */
	mehr: number;
	/** Absender, deren Name passt, zum Antippen. */
	absender: { schluessel: string; name: string; zahl: number }[];
	ohne_text: boolean;
	/** Lauter kurze Worte, der Text blieb außen vor. */
	zu_kurz: boolean;
	auswahl: Auswahl;
	gewaehlt: Gewaehlt;
};
/** Mehr Treffer liest niemand durch. Dann hilft ein Wort mehr. */
const HOECHSTENS_TREFFER = 100;

/**
 * `neben`: für die Liste neben diesem Beleg. Fundstellen braucht es dort nicht, aber der Beleg steht immer darin, auch wenn ihn
 * eben jemand berichtigt hat und die Worte nicht mehr passen (wie in `umgebung`).
 */
export async function gefunden(p: Person, q: string, f: Filter, neben?: number): Promise<Gefunden> {
	const { liste, ohne_filter, vorn, im_text, worte, s, ohne_text, zu_kurz } = await suchen(p, q, f);
	const heute = tag_schluessel(new Date());
	const [a, b] = [vorn.slice(0, HOECHSTENS_TREFFER), im_text.slice(0, Math.max(0, HOECHSTENS_TREFFER - vorn.length))];
	const dieser = neben === undefined || [...a, ...b].some((e) => e.id === neben) ? undefined : liste.find((e) => e.id === neben);
	if (dieser && a.length + b.length) einfuegen(im_text.includes(dieser) || !a.length ? b : a, dieser);
	// Steht alles schon in Absender und Titel, sagte die Fundstelle nur dasselbe noch einmal. Und zu Vertraulichem steht nie ein Stück Text da, es wäre schnell das Gehalt.
	const lesbar = b.filter((e) => !vertraulich(namen(e, s).art)).map((e) => e.id);
	const texte = neben === undefined ? await pl.texte(lesbar).catch(() => new Map<number, string>()) : new Map<number, string>();
	const als_zeile = (e: Eintrag): Trefferzeile => ({ ...zeile(e, s, (tag) => tag_kurz(tag, heute)), stelle: texte.has(e.id) ? fundstelle(texte.get(e.id)!, im_text_zeigen(worte)) : null });
	const w = auswahl(ohne_filter, f, s);
	const zahl = vorn.length + im_text.length;
	return { zahl, vorn: a.map(als_zeile), im_text: b.map(als_zeile), mehr: Math.max(0, zahl - a.length - b.length), absender: passende_absender(liste, vorn, worte, s), ohne_text, zu_kurz, auswahl: w, gewaehlt: gewaehlt(f, w) };
}

/** Steht jedes Wort im Namen eines Absenders, will man vielleicht einfach alles von ihm. Wer wer ist, sagt der ganze Bestand: Ein Titel allein kürzt den Namen vielleicht ab. */
function passende_absender(liste: Eintrag[], vorn: Eintrag[], worte: string[], s: pl.Stammdaten): Gefunden['absender'] {
	const [alle, gefunden, aus] = [empfaenger(liste, s), new Set(vorn.map((e) => e.id)), new Map<string, { schluessel: string; name: string; zahl: number }>()];
	for (const [id, wer] of alle) if (gefunden.has(id) && worte.every((t) => wer.schluessel.replaceAll('-', ' ').includes(t))) aus.set(wer.schluessel, { ...wer, zahl: 0 });
	if (aus.size) for (const wer of alle.values()) if (aus.has(wer.schluessel)) aus.get(wer.schluessel)!.zahl++;
	return [...aus.values()].sort((x, y) => y.zahl - x.zahl || x.name.localeCompare(y.name, 'de')).slice(0, 3);
}
