/**
 * Feste Regeln für Belege, deren Wortlaut immer gleich ist. Sie brauchen
 * keine KI und irren nicht: Passt der Satz nicht genau, gilt die Regel
 * nicht, und das Dokument geht den normalen Weg.
 */
import { MONATSNAMEN, zahl_lesen } from './text';
import type { Rohfund } from './typen';

type Regel = { name: string; lesen: (text: string, tag: string) => Rohfund | null };

const monat = (tag: string) => MONATSNAMEN[Number(tag.slice(5, 7)) - 1];

/** „3 Mahlzeiten Box...“ und „HelloFresh Deutschla...“ kürzt PayPal selbst. */
const sauber = (s: string) => s.replace(/\s*\.{3}$/, '…').replace(/\s+/g, ' ').trim();

export const REGELN: Regel[] = [
	{
		name: 'lastschrift-forderung',
		lesen(text, tag) {
			const m = text.match(/Unsere Forderung in Höhe von ([\d.,]+) EUR ziehen wir per SEPA-Lastschrift/);
			const betrag = m && zahl_lesen(m[1]);
			if (!m || !betrag) return null;
			return { kurz: `Rechnung ${monat(tag)}`, zahlweise: 'abbuchung', betrag, waehrung: 'EUR', wortlaut: { betrag: `${m[1]} EUR`, zahlung: m[0] } };
		}
	},
	{
		name: 'lastschrift-brutto',
		lesen(text) {
			const m = text.match(/Gesamt Brutto ([\d.,]+)/);
			const satz = text.match(/Wir ziehen den Rechnungsbetrag per SEPA-Lastschrift/);
			const betrag = m && zahl_lesen(m[1]);
			if (!m || !satz || !betrag) return null;
			const domain = text.match(/(?<![a-z0-9äöüß.-])([a-z0-9äöüß-]{1,63}(?:\.[a-z0-9-]{1,63}){0,8}\.[a-z]{2,63})\s+[\d.,]+\s+\d{2}\.\d{2}\.\d{4}-/i);
			return {
				kurz: domain ? `Rechnung ${domain[1]}` : 'Rechnung',
				zahlweise: 'abbuchung',
				betrag,
				waehrung: 'EUR',
				wortlaut: { betrag: m[0], zahlung: satz[0] }
			};
		}
	},
	{
		name: 'paypal',
		lesen(text) {
			const m = text.match(/Sie haben ([\d.,]+) (?:€|\$|£)?\s?([A-Z]{3}) an (.{2,60}?) (?:gezahlt|gesendet)/);
			const betrag = m && zahl_lesen(m[1]);
			if (!m || !betrag) return null;
			return { kurz: sauber(m[3]), zahlweise: 'bezahlt', betrag, waehrung: m[2], wortlaut: { betrag: m[1], zahlung: m[0] } };
		}
	}
];

export function nach_regel(text: string, tag: string): { name: string; fund: Rohfund } | null {
	for (const r of REGELN) {
		const fund = r.lesen(text, tag);
		if (fund) return { name: r.name, fund };
	}
	return null;
}
