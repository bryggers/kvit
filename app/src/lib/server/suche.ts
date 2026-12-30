/**
 * Die Suche. Jedes Wort muss vorkommen, egal wo: im Absender, im Titel, in der
 * Art, im Thema, als Jahr, als Betrag oder irgendwo im Text. Wortteile genügen,
 * denn im Deutschen steht das Gesuchte gern mitten im Wort.
 *
 * Was in den Angaben steht, weiß das Register. Nach dem Text fragt Kvit
 * Paperless, je Wort einmal, und nur nach den Nummern.
 */
import { gefaltet, type Filter } from '#lib/ablage';
import type { Stelle } from '#lib/dokument';
import { betrag_eingabe } from './lesen/text';
import * as pl from './paperless';
import { gefiltert, sichtbare, type Eintrag } from './register';
import type { Wer } from './dokumente';
import { gesuchte_stellen } from './seiten';

/** Mehr tippt niemand, und jedes kostet eine Frage an Paperless. */
const HOECHSTENS_WORTE = 8;
/** Kürzeres steht in fast jedem Text, mitten in anderen Wörtern. Steht nur solches da, zählt es in Absender, Titel und Angaben. */
const TEXT_AB = 3;
/** Was davon im Text zu zeigen lohnt: „tv“ auch in „Mitverwaltung“ hervorzuheben, hilft niemandem. */
export const im_text_zeigen = (worte: string[]): string[] => worte.filter((w) => w.length >= TEXT_AB);

/** „38,20 €“ ist ein Wort, ob mit oder ohne Lücke. Satzzeichen am Rand zählen nicht, nur ein Tag behält seinen Punkt: „24.12.“ */
function wort(w: string): string {
	const nackt = w.replace(/^(?:[„“"'(]|[€$£](?=\d)|eur(?=\d))+/, '').replace(/["'“”)?!;:,]+$/, '');
	const ohne_waehrung = nackt.replace(/(?<=\d)(?:€|\$|£|eur|euro|usd)$/, '');
	return /^\d{1,2}\.\d{1,2}\.$/.test(ohne_waehrung) ? ohne_waehrung : ohne_waehrung.replace(/[.,]+$/, '');
}
export const suchworte = (q: string): string[] => [...new Set(gefaltet(q).split(/\s+/).map(wort).filter((w) => w && !/^[€$£]|^(?:eur|euro|usd)$/.test(w)))].slice(0, HOECHSTENS_WORTE);

/** Was zuletzt gesucht wurde: Beim Weitertippen ist nur das letzte Wort neu. */
const gemerkt = new Map<string, { am: number; ids: Promise<Set<number>> }>();
const MERKZEIT_MS = 60_000;
function im_text(wort: string): Promise<Set<number>> {
	for (const [w, x] of gemerkt) if (Date.now() - x.am > MERKZEIT_MS) gemerkt.delete(w);
	let da = gemerkt.get(wort);
	if (!da) {
		const ids = pl.mit_wort(wort).then((l) => new Set(l));
		gemerkt.set(wort, (da = { am: Date.now(), ids }));
		ids.catch(() => gemerkt.delete(wort));
	}
	return da.ids;
}
export const suche_vergessen = () => gemerkt.clear();

/** Steht das Wort in den Angaben? Ein Betrag nur ganz: „12“ soll nicht jeden mit 12 Cent finden. */
function in_angaben(wort: string, s: pl.Stammdaten): (e: Eintrag) => boolean {
	const enthaelt = (m: Map<number, string>) => new Set([...m].filter(([, n]) => gefaltet(n).includes(wort)).map(([id]) => id));
	const [absender, arten, themen] = [enthaelt(s.absender), enthaelt(s.arten), enthaelt(s.themen)];
	const betrag = /^\d+(?:[.,]\d{1,2})?$|^\d{1,3}(?:\.\d{3})+(?:,\d{2})?$/.test(wort) ? betrag_eingabe(wort) : null;
	const ganz = betrag !== null && /[.,]\d{2}$/.test(wort);
	const tag = wort.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})?$/);
	const datum = tag && `${tag[3] ?? ''}-${tag[2].padStart(2, '0')}-${tag[1].padStart(2, '0')}`;
	return (e) =>
		(e.absender !== null && absender.has(e.absender)) ||
		(e.art !== null && arten.has(e.art)) ||
		e.themen.some((t) => themen.has(t)) ||
		gefaltet(e.titel).includes(wort) ||
		(/^(?:19|20)\d\d$/.test(wort) && e.datum.startsWith(wort)) ||
		(datum !== null && e.datum.endsWith(datum)) ||
		(betrag !== null && e.geld !== null && (ganz ? Math.abs(e.geld.betrag) === betrag : Math.floor(Math.abs(e.geld.betrag)) === betrag));
}

export type Treffer = {
	/** Alles, was diese Person sieht. */
	liste: Eintrag[];
	/** Was die Worte finden, ehe die Filter gelten: Daraus lässt sich noch wählen. */
	ohne_filter: Eintrag[];
	/** Alle Worte stehen in Absender, Titel oder Angaben. Das Jüngste zuerst. */
	vorn: Eintrag[];
	/** Mindestens eins steht nur im Text. */
	im_text: Eintrag[];
	worte: string[];
	s: pl.Stammdaten;
	/** Paperless antwortete nicht: Gesucht ist dann nur in den Angaben. */
	ohne_text: boolean;
	/** Lauter kurze Worte: Auch dann ist nur in den Angaben gesucht. */
	zu_kurz: boolean;
};

export async function suchen(p: Wer, q: string, f: Filter): Promise<Treffer> {
	const { liste, s } = await sichtbare(p);
	const worte = suchworte(q);
	if (worte.length === 0) return { liste, ohne_filter: [], vorn: [], im_text: [], worte, s, ohne_text: false, zu_kurz: false };
	const zu_kurz = !im_text_zeigen(worte).length;
	let ohne_text = false;
	const je_wort = await Promise.all(
		worte.map(async (w) => {
			const text = zu_kurz ? new Set<number>() : await im_text(w).catch((x) => ((ohne_text = true), console.error('[suche]', (x as Error).message), new Set<number>()));
			return { angaben: in_angaben(w, s), text };
		})
	);
	const [ohne_filter, nur_im_text] = [[] as Eintrag[], new Set<number>()];
	for (const e of liste) {
		let alle_vorn = true;
		const passt = je_wort.every(({ angaben, text }) => {
			if (angaben(e)) return true;
			alle_vorn = false;
			return text.has(e.id);
		});
		if (!passt) continue;
		ohne_filter.push(e);
		if (!alle_vorn) nur_im_text.add(e.id);
	}
	const treffer = gefiltert(ohne_filter, f, s);
	return { liste, ohne_filter, vorn: treffer.filter((e) => !nur_im_text.has(e.id)), im_text: treffer.filter((e) => nur_im_text.has(e.id)), worte, s, ohne_text, zu_kurz };
}

/** Kam jemand aus der Suche, ist auf dem Papier gelb, wonach er gesucht hat. Klappt das nicht, fehlt nur die Farbe. */
export async function stellen_zur_suche(id: number, von: string): Promise<Stelle[]> {
	if (!von.startsWith('/suche?')) return [];
	const q = new URLSearchParams(von.slice('/suche?'.length)).get('q') ?? '';
	return gesuchte_stellen(id, im_text_zeigen(suchworte(q))).catch(() => []);
}

/* ------------------------------------------------------------------ */
/* Die Fundstelle                                                      */
/* ------------------------------------------------------------------ */

/** Ein Stück Text um den ersten Fund. `fett`: Das ist gemeint. */
export type Fundstelle = { text: string; fett: boolean }[];
const DAVOR = 28;
const LAENGE = 120;

/** Wie `gefaltet`, aber jeder Buchstabe weiß noch, wo er im Original stand: „ß“ wird zu zweien. */
function mit_stellen(text: string): { glatt: string; wo: number[] } {
	let glatt = '';
	const wo: number[] = [];
	/** Endet `glatt` auf ein Leerzeichen? Danach zu fragen, setzte den ganzen Text jedes Mal neu zusammen, und ein dicker Vertrag dauerte Sekunden. */
	let leer = true;
	let i = 0;
	for (const z of text) {
		const g = /\s/.test(z) ? ' ' : gefaltet(z);
		// Umbrüche und Lücken der Texterkennung zählen als ein Leerzeichen.
		if (g !== ' ' || !leer) {
			glatt += g;
			if (g) leer = g.endsWith(' ');
			for (let k = 0; k < g.length; k++) wo.push(i);
		}
		i += z.length;
	}
	return { glatt, wo };
}

export function fundstelle(text: string, worte: string[]): Fundstelle | null {
	const { glatt, wo } = mit_stellen(text);
	const funde = worte.map((w) => ({ w, ab: glatt.indexOf(w) })).filter((x) => x.ab >= 0);
	if (!funde.length) return null;
	// Das längste Wort sagt am meisten; „2025“ steht auch in der Kopfzeile.
	const erster = funde.sort((a, b) => b.w.length - a.w.length)[0].ab;
	// Ein, zwei Wörter vom Textanfang entfernt beginnt sie gleich dort: „…“ statt eines Worts spart nichts.
	let von = erster - DAVOR < 14 ? 0 : erster - DAVOR;
	if (von > 0) von = glatt.indexOf(' ', von) + 1 || von;
	if (von > erster) von = erster;
	const bis = Math.min(glatt.length, von + LAENGE);
	const marken: [number, number][] = [];
	for (const w of worte) for (let i = glatt.indexOf(w, von); i >= 0 && i + w.length <= bis; i = glatt.indexOf(w, i + w.length)) marken.push([i, i + w.length]);
	marken.sort((a, b) => a[0] - b[0]);
	const original = (a: number, b: number) => text.slice(wo[a], b < wo.length ? wo[b] : undefined).replace(/\s+/g, ' ');
	const aus: Fundstelle = [];
	let hier = von;
	for (const [a, b] of marken) {
		if (a < hier) continue;
		if (a > hier) aus.push({ text: original(hier, a), fett: false });
		aus.push({ text: original(a, b), fett: true });
		hier = b;
	}
	if (hier < bis) aus.push({ text: original(hier, bis), fett: false });
	if (von > 0) aus.unshift({ text: aus[0].fett ? '… ' : `… ${aus.shift()!.text}`, fett: false });
	return aus;
}
