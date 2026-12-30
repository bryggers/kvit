/**
 * Worte und Regeln rund um ein Dokument, für Server und Oberfläche
 * gleich: wie es heißt, was damit ist, wann etwas drängt.
 */

/**
 * - `ueberweisen`: Man muss selbst überweisen.
 * - `abbuchung`: Es wird abgebucht (Lastschrift).
 * - `bezahlt`: Ist schon bezahlt, etwa mit PayPal oder Karte.
 * - `gutschrift`: Man bekommt Geld.
 * - `keine`: Es geht um keine Zahlung.
 * - `unklar`: Kvit hat es nicht sicher lesen können.
 */
export type Zahlweise = 'ueberweisen' | 'abbuchung' | 'bezahlt' | 'gutschrift' | 'keine' | 'unklar';
export type Aufgabe = 'ueberweisen' | 'antworten';

/** Was Kvit gelesen hat und wo es steht: Anteile der Seite von 0 bis 1, von oben links. */
/** `suche`: Danach hat jemand gesucht. */
export type Stelle = { was: 'betrag' | 'zahlung' | 'frist' | 'zweck' | 'iban' | 'suche'; seite: number; x: number; y: number; b: number; h: number };

export type Ton = '' | 'or' | 'rot';
export type Marke = { text: string; ton: Ton };

/** Ein Dokument, so weit die Oberfläche es für eine Zeile braucht. */
export type Zeile = {
	id: number;
	name: string;
	unter: string;
	betrag: string | null;
	marke: Marke | null;
};

type Lesbar = {
	stand: string;
	art: string | null;
	kurz: string | null;
	betrag: number | null;
	waehrung: string;
	zahlweise: string | null;
	aufgabe: string | null;
	aufgabeText: string | null;
	faellig: string | null;
	erledigtAls?: string | null;
	erledigtAm?: Date | string | null;
};

const geld_formate = new Map<string, Intl.NumberFormat>();
export function geld(betrag: number, waehrung = 'EUR'): string {
	let f = geld_formate.get(waehrung);
	if (!f) {
		try {
			f = new Intl.NumberFormat('de-DE', { style: 'currency', currency: waehrung });
		} catch {
			f = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });
		}
		geld_formate.set(waehrung, f);
	}
	return f.format(betrag);
}

/** Ohne Cent, für Summen und Diagramme: „1.022 €“. */
export const geld_rund = (betrag: number, waehrung = 'EUR'): string => new Intl.NumberFormat('de-DE', { style: 'currency', currency: waehrung, maximumFractionDigits: 0 }).format(betrag);

export type Geld = { betrag: number; waehrung: string };

/** Was in „Offen“ zusammenkommt. Euro zuerst; Fremdes lässt sich nicht dazuzählen. */
export function zusammen(zeilen: { aufgabe: string | null; geld: Geld | null }[]): { summe: string | null; ohne_betrag: number; antworten: number } {
	const zahlen = zeilen.filter((z) => z.aufgabe === 'ueberweisen');
	const summen = new Map<string, number>([['EUR', 0]]);
	for (const { geld: g } of zahlen) if (g) summen.set(g.waehrung, (summen.get(g.waehrung) ?? 0) + g.betrag);
	return {
		summe: [...summen].filter(([, s]) => s > 0).map(([w, s]) => geld(s, w)).join(' und ') || null,
		ohne_betrag: zahlen.filter((z) => !z.geld).length,
		antworten: zeilen.filter((z) => z.aufgabe === 'antworten').length
	};
}

const kurz_fmt = new Intl.DateTimeFormat('de-DE', { timeZone: 'UTC', day: 'numeric', month: 'short' });
const kurz_jahr_fmt = new Intl.DateTimeFormat('de-DE', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });
const lang_fmt = new Intl.DateTimeFormat('de-DE', { timeZone: 'UTC', day: 'numeric', month: 'long' });
const jahr_fmt = new Intl.DateTimeFormat('de-DE', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' });
const als_tag = (tag: string) => new Date(`${tag}T12:00:00Z`);

/** Tage aus der Datenbank und aus Paperless sind reine Kalendertage (JJJJ-MM-TT), ohne Zeitzone. */
export const tage_bis = (heute: string, tag: string) => Math.round((als_tag(tag).getTime() - als_tag(heute).getTime()) / 86_400_000);
/**
 * Ohne Jahr ist „29. Dez.“ für jeden der letzte und „bis 15. Jan.“ der nächste. Liegt der Tag weiter weg,
 * steht das Jahr dabei. Nicht erst nach zwölf Monaten: Am 2. Januar klänge „bis 20. Dez.“ wie vorbei.
 */
export const JAHR_AB_TAGEN = 300;
const weit_weg = (tag: string, heute: string) => Math.abs(tage_bis(heute, tag)) > JAHR_AB_TAGEN;
/** Ganz ohne Jahr, unter einer Überschrift, die es nennt. */
export const tag_im_monat = (tag: string) => kurz_fmt.format(als_tag(tag));
/** „2. Jan.“, wenn nötig „2. Jan. 2025“. */
export const tag_kurz = (tag: string, heute: string) => (weit_weg(tag, heute) ? kurz_jahr_fmt : kurz_fmt).format(als_tag(tag));
/** „2. Januar“, wenn nötig „2. Januar 2025“. */
export const tag_mit_monat = (tag: string, heute: string) => (weit_weg(tag, heute) ? jahr_fmt : lang_fmt).format(als_tag(tag));
export const tag_mit_jahr = (tag: string) => jahr_fmt.format(als_tag(tag));

/** „heute“, „morgen“, „bis 2. Jan.“, „seit 3 Tagen“. Farbe nur, wenn es drängt. */
export function frist_marke(faellig: string | null, heute: string): Marke {
	if (!faellig) return { text: 'ohne Frist', ton: '' };
	const t = tage_bis(heute, faellig);
	if (t < 0) return { text: t === -1 ? 'seit gestern' : `seit ${-t}\u00a0Tagen`, ton: 'rot' };
	if (t === 0) return { text: 'heute', ton: 'or' };
	if (t === 1) return { text: 'morgen', ton: 'or' };
	return { text: `bis ${tag_kurz(faellig, heute)}`, ton: t <= 7 ? 'or' : '' };
}

/** Das konnte Kvit nicht lesen, oder es weiß nicht, ob etwas zu tun ist. */
export const bitte_ansehen = (d: Pick<Lesbar, 'stand' | 'zahlweise'>) => d.stand === 'ungelesen' || d.zahlweise === 'unklar';

/** Was mit einem neuen Dokument ist, in ein, zwei Wörtern. */
export function status_marke(d: Lesbar, heute: string): Marke | null {
	if (d.stand === 'wartet') return { text: 'wird gelesen', ton: '' };
	if (d.erledigtAm) return { text: d.erledigtAls === 'unnoetig' ? 'nicht nötig' : d.aufgabe === 'ueberweisen' ? 'überwiesen' : 'erledigt', ton: '' };
	if (d.aufgabe === 'ueberweisen') return { text: 'überweisen', ton: 'or' };
	if (d.aufgabe === 'antworten') return { text: d.faellig ? `bis ${tag_kurz(d.faellig, heute)}` : 'antworten', ton: 'or' };
	if (bitte_ansehen(d)) return { text: 'bitte ansehen', ton: 'or' };
	if (d.zahlweise === 'abbuchung') return { text: 'Abbuchung', ton: '' };
	if (d.zahlweise === 'bezahlt') return { text: 'bezahlt', ton: '' };
	if (d.zahlweise === 'gutschrift') return { text: 'Gutschrift', ton: '' };
	return null;
}

/** Derselbe Stand als ganzer Satz, für die Mitteilung und die Seite des Belegs. */
export function status_satz(d: Lesbar, heute: string): string | null {
	if (d.aufgabe === 'ueberweisen') return d.faellig ? `Bitte bis ${tag_mit_monat(d.faellig, heute)} überweisen.` : 'Bitte überweisen.';
	if (d.aufgabe === 'antworten') return `${d.aufgabeText ?? 'Bitte antworten'}${d.faellig ? ` bis ${tag_mit_monat(d.faellig, heute)}` : ''}.`;
	if (bitte_ansehen(d)) return 'Bitte ansehen.';
	if (d.zahlweise === 'abbuchung') return 'Wird abgebucht.';
	if (d.zahlweise === 'bezahlt') return 'Bezahlt.';
	if (d.zahlweise === 'gutschrift') return 'Gutschrift.';
	return null;
}

/**
 * Ein Betrag im Titel, mit Zeichen oder Kürzel der Währung. Beide Muster
 * kennen dieselben Schreibweisen: Aus der zweiten Zeile verschwindet nur,
 * was daneben auch als Betrag steht.
 */
const GELD = String.raw`(\d{1,3}(?:\.\d{3})+,\d{2}|\d+,\d{2})\s?(€|\$|£|(?:EUR|USD|GBP|CHF|DKK|SEK|NOK|PLN|CZK)\b)`;
const BETRAG_IM_TITEL = new RegExp(GELD);
const BETRAG_IN_KLAMMERN = new RegExp(String.raw`\s*\([^()]*${GELD}[^()]*\)\s*$`);
const ZEICHEN: Record<string, string> = { '€': 'EUR', $: 'USD', '£': 'GBP' };

/**
 * Titel aus Paperless als zweite Zeile: ohne den Absender davor und ohne
 * Betrag in Klammern, beides steht schon daneben.
 */
export function titel_kuerzen(titel: string, absender: string | null): string {
	let t = titel.replace(BETRAG_IN_KLAMMERN, '').trim();
	if (absender && t.toLowerCase().startsWith(absender.toLowerCase())) t = t.slice(absender.length).replace(/^[\s:–-]+/, '') || t;
	return t;
}

/** Betrag aus dem Titel („… (43,85 €)“, „… 21,60 GBP“), für Belege von vor Kvit. */
export function betrag_im_titel(titel: string): Geld | null {
	const m = titel.match(BETRAG_IM_TITEL);
	return m ? { betrag: Number(m[1].replaceAll('.', '').replace(',', '.')), waehrung: ZEICHEN[m[2]] ?? m[2] } : null;
}
