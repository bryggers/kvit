/**
 * Beträge, Tage und Bankverbindungen im Text eines Dokuments finden.
 * Reine Funktionen, ohne Netz und Datenbank.
 *
 * Mit ihnen prüft Kvit, was die KI gelesen haben will: Eine IBAN muss
 * rechnerisch stimmen, Betrag und Frist müssen wirklich dastehen.
 */

export const glatt = (s: string) => s.replace(/\s+/g, ' ').trim();

/* ------------------------------------------------------------------ */
/* Beträge                                                             */
/* ------------------------------------------------------------------ */

/** Eine Zahl mit genau zwei Nachkommastellen, geschrieben wie in Deutschland und Österreich, in der Schweiz oder englisch. */
const ZAHL = /(?<![\d.,]|\d['’])(\d{1,3}(?:[.\u00a0 ]\d{3}){1,4},\d{2}|\d{1,3}(?:['’]\d{3}){1,4}[.,]\d{2}|\d{1,3}(?:,\d{3}){1,4}\.\d{2}|\d+[.,]\d{2})(?![\d]|[.,]\d)/g;

/** „1.234,56“, „1'234.56“, „1,234.56“ oder „1234.56“ als Zahl. */
export function zahl_lesen(s: string): number | null {
	const roh = s.replace(/[\s\u00a0'’]/g, '');
	const m = roh.match(/^(\d[\d.,]*)[.,](\d{2})$/);
	if (!m) return null;
	return Number(`${m[1].replace(/[.,]/g, '')}.${m[2]}`);
}

/**
 * Ein Betrag, wie ihn ein Mensch ins Feld tippt: „53,13“, „53,1“, „53“,
 * „1.500“, „1.234,56 €“, „1'234.50“, auch „53.13“. Ein Punkt vor genau
 * drei Ziffern trennt Tausender. Was mehrdeutig ist („12,345“, „0.500“),
 * gilt nicht.
 */
export function betrag_eingabe(s: string): number | null {
	// Ein Strich oben trennt immer Tausender, dann ist der Punkt danach das Komma.
	const roh = s.replace(/€|Euro|EUR|CHF|Fr\./gi, '').replace(/[\s\u00a0]/g, '').replace(/^\d{1,3}(?:['’]\d{3})+(?=[.,]\d{1,2}$|$)/, (x) => x.replace(/['’]/g, ''));
	const deutsch = roh.match(/^([1-9]\d{0,2}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?$/);
	const punkt = roh.match(/^(\d+)\.(\d{1,2})$/);
	const m = deutsch ?? punkt;
	if (!m) return null;
	const wert = Number(`${m[1].replaceAll('.', '')}.${(m[2] ?? '').padEnd(2, '0')}`);
	return wert < 10_000_000_000 ? wert : null;
}

export type Fund = { wert: number; ab: number; bis: number };

export function betraege_finden(text: string): Fund[] {
	const aus: Fund[] = [];
	for (const m of text.matchAll(ZAHL)) {
		const wert = zahl_lesen(m[1]);
		if (wert !== null) aus.push({ wert, ab: m.index, bis: m.index + m[0].length });
	}
	return aus;
}

/** Als eigenes Wort: In „Friseur 25“ steckt keine Währung. */
const WAEHRUNG = String.raw`(?:€|(?<!\p{L})(?:EUR|Euro|CHF)(?!\p{L}))`;

export function betrag_steht_da(text: string, betrag: number): boolean {
	const b = Math.abs(betrag);
	if (betraege_finden(text).some((f) => Math.abs(f.wert - b) < 0.005)) return true;
	if (!Number.isInteger(b)) return false;
	// Runde Beträge stehen auch als „150 €“, „150,- €“, „1.500 €“, „EUR 150“ oder „CHF 1'500.–“ da.
	const zahl = String(b).replace(/\B(?=(?:\d{3})+$)/g, String.raw`[.\s'’]?`);
	const rund = String.raw`(?<![\d.,]|\d['’])${zahl}(?:[.,](?:-{1,2}|–))?`;
	return new RegExp(String.raw`${rund}\s?${WAEHRUNG}|${WAEHRUNG}\s?${rund}(?![\d]|[.,]\d)`, 'iu').test(text);
}

/* ------------------------------------------------------------------ */
/* Tage                                                                */
/* ------------------------------------------------------------------ */

const MONATE = ['januar', 'februar', 'märz', 'april', 'mai', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'dezember'];
const MONATE_EN = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
export const MONATSNAMEN = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];

export function tag_gueltig(j: number, m: number, t: number): string | null {
	const d = new Date(Date.UTC(j, m - 1, t));
	if (d.getUTCFullYear() !== j || d.getUTCMonth() !== m - 1 || d.getUTCDate() !== t) return null;
	return d.toISOString().slice(0, 10);
}

/** Alle Tage im Text als JJJJ-MM-TT: „02.01.2027“, „2. Januar 2027“, „2027-01-02“, „02.01.27“, „January 2, 2027“. */
export function tage_finden(text: string): string[] {
	const aus = new Set<string>();
	const dazu = (j: number, m: number, t: number) => {
		const x = tag_gueltig(j < 100 ? 2000 + j : j, m, t);
		if (x) aus.add(x);
	};
	for (const m of text.matchAll(/(?<!\d)(\d{1,2})\.\s?(\d{1,2})\.\s?(\d{4}|\d{2})(?!\d)/g)) dazu(+m[3], +m[2], +m[1]);
	for (const m of text.matchAll(/(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/g)) dazu(+m[1], +m[2], +m[3]);
	for (const m of text.matchAll(/(?<!\d)(\d{1,2})\.?\s+([A-Za-zäÄ]{3,9})\.?\s+(\d{4})(?!\d)/g)) {
		const wort = m[2].toLowerCase();
		const i = MONATE.findIndex((x) => x === wort || (wort.length >= 3 && x.startsWith(wort)));
		if (i >= 0) dazu(+m[3], i + 1, +m[1]);
	}
	for (const m of text.matchAll(/([A-Za-z]{3,9})\.?\s+(\d{1,2}),\s?(\d{4})(?!\d)/g)) {
		const i = MONATE_EN.findIndex((x) => x.startsWith(m[1].toLowerCase()));
		if (i >= 0) dazu(+m[3], i + 1, +m[2]);
	}
	return [...aus];
}

/** Steht der Tag da? Auch ohne Jahr („bis zum 15. Januar“, „bis 15.01.“). */
export function tag_steht_da(text: string, tag: string): boolean {
	if (tage_finden(text).includes(tag)) return true;
	const [, m, t] = tag.split('-').map(Number);
	const monat = MONATE[m - 1];
	return new RegExp(`(?<!\\d)0?${t}\\.\\s?(?:0?${m}\\.|${monat}\\b)`, 'i').test(text);
}

/**
 * Steht der Tag ohne Jahr da („bis 8. Januar“), hat die KI das Jahr ergänzt, und im Dezember liegt sie damit
 * leicht um eins daneben: Es gilt das Jahr, in dem der Tag `nah` ist. Gibt es keins oder steht eins da, bleibt es dabei.
 */
export function jahr_richten(text: string, tag: string, nah: (tag: string) => boolean): string {
	if (tage_finden(text).includes(tag)) return tag;
	const [j, m, t] = tag.split('-').map(Number);
	return [j, j + 1, j - 1].map((x) => tag_gueltig(x, m, t)).find((x) => x !== null && nah(x)) ?? tag;
}

export function tage_dazu(tag: string, zahl: number): string {
	return new Date(Date.parse(`${tag}T12:00:00Z`) + zahl * 86_400_000).toISOString().slice(0, 10);
}

export const tage_zwischen = (von: string, bis: string) =>
	Math.round((Date.parse(`${bis}T12:00:00Z`) - Date.parse(`${von}T12:00:00Z`)) / 86_400_000);

/* ------------------------------------------------------------------ */
/* Bankverbindung                                                      */
/* ------------------------------------------------------------------ */

/** Wie lang eine IBAN je Land ist, für alle Länder im SEPA-Raum. */
const IBAN_LAENGE: Record<string, number> = {
	AD: 24, AL: 28, AT: 20, BE: 16, BG: 22, CH: 21, CY: 28, CZ: 24, DE: 22, DK: 18, EE: 20, ES: 24, FI: 18, FO: 18, FR: 27, GB: 22, GI: 23, GL: 18, GR: 27, HR: 21, HU: 28,
	IE: 22, IS: 26, IT: 27, LI: 21, LT: 20, LU: 20, LV: 21, MC: 27, MD: 24, ME: 22, MK: 19, MT: 31, NL: 18, NO: 15, PL: 28, PT: 25, RO: 24, RS: 22, SE: 24, SI: 19, SK: 24, SM: 27, VA: 22
};

/** Prüfziffer nach ISO 7064 (Modulo 97). */
export function iban_gueltig(iban: string): boolean {
	const s = iban.replace(/\s/g, '').toUpperCase();
	if (IBAN_LAENGE[s.slice(0, 2)] !== s.length || !/^[A-Z]{2}\d{2}[A-Z0-9]+$/.test(s)) return false;
	let rest = 0;
	for (const z of s.slice(4) + s.slice(0, 4)) {
		const w = z >= 'A' ? String(z.charCodeAt(0) - 55) : z;
		for (const x of w) rest = (rest * 10 + Number(x)) % 97;
	}
	return rest === 1;
}

/** Alle gültigen IBANs im Text, ohne Leerzeichen. Die Texterkennung setzt die Lücken gern falsch. */
export function ibans_finden(text: string): string[] {
	const aus = new Set<string>();
	for (const m of text.matchAll(/(?<![A-Za-z0-9])([A-Z]{2})\s?\d{2}/g)) {
		const laenge = IBAN_LAENGE[m[1]];
		if (!laenge) continue;
		let s = '';
		for (let i = m.index; i < text.length && s.length < laenge && i - m.index < laenge * 2; i++) {
			const z = text[i];
			if (/\s/.test(z)) continue;
			if (!/[A-Z0-9]/.test(z)) break;
			s += z;
		}
		if (iban_gueltig(s)) aus.add(s);
	}
	return [...aus];
}

/** Die 80 Zeichen vor einer IBAN, egal wie sie gesetzt ist: Sie sagen, wessen Konto es ist. */
export function davor(text: string, iban: string): string {
	const ab = text.search(new RegExp([...iban].join(String.raw`\s?`)));
	return ab < 0 ? '' : text.slice(Math.max(0, ab - 80), ab);
}

export const iban_schoen = (iban: string) => iban.replace(/\s/g, '').replace(/(.{4})(?=.)/g, '$1 ');

/** Vergleichbare Fassung von Verwendungszweck oder Rechnungsnummer. */
export const kennung = (s: string | null | undefined) => (s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
