/** Liest Kassenzeilen aus Paperless. Ist die Zuordnung nicht eindeutig, bleibt der Bon zur Prüfung offen. */
import { bon_kennung, bon_pruefen, packung_lesen, type BonGelesen, type Fund } from './bon';
import { tage_finden } from './text';

type Zeile = Fund['zeilen'][number];
type Menge = { anzahl: number; gewicht_kg: number | null; cent: number | null };

const ENDE = /^(?:gesamt(?:betrag|summe)?|endbetrag|end-?summe|summe|total|zu zahlen|zahlbetrag|bar zu zahlen)\b\s*[:=]*\s*(?:eur|€)?\s*$/i;
const PREIS = /(?:^|\s|:|€)(-?\s*\d{1,5}[,.]\d{2})(-?)\s*(?:€|eur)?\s*([AB12])?$/i;
const MENGE = /(?:^|\s)(\d+(?:[,.]\d+)?)\s*(kg|g|stk\.?|st\.?|stück|be)?\s*[x×*à@]\s*(\d{1,5}[,.]\d{2})\s*(?:ep|eur|€)?\s*(?:\/\s*(?:kg|stk\.?))?$/i;
const VORNE = /^(\d+(?:[,.]\d+)?)\s*(kg|g|stk\.?|st\.?|stück)?\s*[x×*à@]\s*(\d{1,5}[,.]\d{2})\s+(?=\p{L})/iu;
const UNLESERLICH = /\d[,.][?\dOIl]{2}\s*[AB]?$|\d\s*(?:[x×*@]\s*[\dOIl]|st(?:k|ück)\.?\s*$)/i;
const PACKUNG = /(?:^|\s)((?:\d+\s*[x×]\s*)?\d+(?:[.,]\d+)?\s*(?:kg|g|gr|ml|cl|l|ltr|liter|gramm|er))$/i;
const ZAHLUNG = /^(?:bar(?:geld)?|gegeben|gezahlt|bezahlt|rückgeld|zurück|zahlung|karte|kartenzahlung|ec[- ]?karte|girocard|visa|mastercard|maestro|terminal|mwst|ust|steuer|netto|brutto|rabatte gesamt|ersparnis|zwischensumme|betrag|bon[- ]?nr)\b/i;
const zahl = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.'));
const cent = (s: string) => Math.round(100 * zahl(s));

/** „3 x 0,69“ und „0,750 kg x 2,00 EUR/kg“. Der errechnete Preis muss zur Artikelzeile passen. */
function menge(m: RegExpMatchArray): Menge {
	const n = zahl(m[1]);
	const gewicht = /^(?:kg|g)$/i.test(m[2] ?? '');
	const kg = n / (m[2]?.toLowerCase() === 'g' ? 1000 : 1);
	return { anzahl: gewicht ? 1 : n, gewicht_kg: gewicht ? kg : null, cent: Math.round((gewicht ? kg : n) * cent(m[3])) };
}

function passt(m: Menge, z: Zeile) {
	return Number.isInteger(m.anzahl) && m.anzahl > 0 && m.anzahl < 1000 &&
		(m.gewicht_kg === null || (m.gewicht_kg >= 0.001 && m.gewicht_kg < 100)) &&
		(m.cent === null || m.cent === Math.round(z.preis * 100));
}

function artikel(rohdruck: string, preis: number, namen: Map<string, string>): Zeile | null {
	let text = rohdruck.replace(/^\d{6,14}\s+/, '').trim();
	const mal = text.match(MENGE) ?? text.match(VORNE);
	const stueck = text.match(/(?:^|\s)(\d+)\s*(?:stk\.?|st\.?|stück)$/i) ?? text.match(/^(\d+)\s*[x×*]\s+/i);
	const angabe = mal ?? stueck;
	if (angabe) text = text.replace(angabe[0], ' ').trim();
	if (!/\p{L}/u.test(text) || text.length > 80 || ZAHLUNG.test(text)) return null;
	const art = /\b(?:pfand|leergut)|pfand\b/i.test(text) ? 'pfand'
		: /\b(?:rabatt|coupon|bonus|gutschein|nachlass|ersparnis)|rabatt\b/i.test(text) ? 'rabatt'
		: /storno/i.test(text) ? 'storno' : 'ware';
	if ((art === 'ware' && preis <= 0) || (['rabatt', 'storno'].includes(art) && preis >= 0)) return null;
	const packung = text.match(PACKUNG);
	if (packung && !packung_lesen(packung[1])) return null;
	const name = packung ? text.slice(0, packung.index).trim() : text;
	// Ungeklärte Stückzahlen und weitere Preise nicht als Bestandteil des Namens übernehmen.
	if (!name || /\d\s*[x×*@]|\d\s*(?:stk\.?|stück)\b|\d[,.]\d\d(?!\d|\s*%)/i.test(name)) return null;
	const m = mal ? menge(mal) : { anzahl: stueck ? +stueck[1] : 1, gewicht_kg: null, cent: null };
	const bekannt = namen.get(bon_kennung(name)) ?? null;
	const z: Zeile = { text, preis, art, anzahl: m.anzahl, gewicht_kg: m.gewicht_kg, packung: packung?.[1] ?? null, name: bekannt ?? name, bekannt };
	return passt(m, z) ? z : null;
}

export function bon_aus_text(text: string, bekannt: string[]): BonGelesen | null {
	if (!text || text.length > 60_000) return null;
	const zeilen = text.normalize('NFKC').replace(/[−–]/g, '-').split(/[\r\n]+/).map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
	if (zeilen.length > 900 || zeilen.some((z) => z.length > 250)) return null;
	const namen = new Map(bekannt.map((name) => [bon_kennung(name), name]));
	const posten = new Map<number, Zeile>();
	const mengen = new Map<number, Menge>();
	let summe: number | null = null;
	for (let i = 0; i < zeilen.length; i++) {
		const s = zeilen[i];
		const mal = s.match(MENGE);
		if (mal?.index === 0 && summe === null) {
			mengen.set(i, menge(mal));
			continue;
		}
		const p = s.match(PREIS);
		if (!p) {
			// Eine beschädigte Preis- oder Mengenzeile nicht stillschweigend übergehen.
			if (summe === null && (posten.size || /^\d+\s*(?:kg|g|stk\.?|be)?\s*[x×*@]/i.test(s)) && UNLESERLICH.test(s) && !/^\d+[.,]\d\d\b/.test(zeilen[i + 1] ?? '')) return null;
			continue;
		}
		const beschriftung = s.slice(0, p.index).trim() || zeilen[i - 1] || '';
		if (p[2] && p[1].includes('-')) return null;
		const preis = (p[2] ? -1 : 1) * cent(p[1]) / 100;
		if (ENDE.test(beschriftung)) {
			if (summe !== null || preis <= 0 || p[2]) return null;
			summe = preis;
			continue;
		}
		if (summe !== null) {
			// Nach dem Zahlbetrag folgen Zahlung und Steuern. Weitere Ware macht die Summe zweifelhaft.
			if (!ZAHLUNG.test(beschriftung) && !/\b(?:mwst|ust|netto|brutto|steuer)\b|%/i.test(beschriftung) && artikel(beschriftung, preis, namen)) return null;
			continue;
		}
		const z = artikel(beschriftung, preis, namen);
		if (!z || posten.size >= 300) return null;
		posten.set(i, z);
	}
	if (!summe || !posten.size) return null;
	const zugeordnet = new Set<Zeile>();
	for (const [i, m] of mengen) {
		const treffer = [posten.get(i - 1), posten.get(i + 1)].filter((z): z is Zeile => !!z && passt(m, z));
		if (treffer.length !== 1) return null;
		const z = treffer[0];
		if (zugeordnet.has(z) || z.anzahl !== 1 || z.gewicht_kg !== null) return null;
		zugeordnet.add(z);
		z.anzahl = m.anzahl;
		z.gewicht_kg = m.gewicht_kg;
	}
	const kopf = zeilen[0];
	const laden = /\p{L}/u.test(kopf) && !/\b(?:kassenbon|beleg|bon|quittung|kassenzettel)\b|\d[.,]\d\d/i.test(kopf) && kopf.length <= 40 ? kopf : null;
	const tage = tage_finden(text);
	const uhrzeit = text.match(/\b([01]?\d|2[0-3]):[0-5]\d\b/)?.[0] ?? null;
	const waehrung = text.match(/\b(?:EUR|CHF|DKK|USD|GBP)\b/i)?.[0] ?? (text.includes('€') ? 'EUR' : null);
	const bon = bon_pruefen({ kassenbon: true, laden, tag: tage.length === 1 ? tage[0] : null, uhrzeit, summe, waehrung, zeilen: [...posten.values()] }, bekannt);
	return bon.stimmt && !bon.unklar && bon.posten.length && bon.posten.every((p) => p.anzahl < 1000) ? bon : null;
}
