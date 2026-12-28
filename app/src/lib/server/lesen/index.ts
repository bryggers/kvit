/** Auf die festen Regeln folgen je nach Einrichtung die KI oder die
 * Zahlungsdaten aus dem Original. Für beides gilt die Prüfung am Beleg. */
import { tag_schluessel } from '#lib/zeit';
import { geht_an_ki, ist_rechnung } from '../arten';
import { namen, vom_selben_absender, type PlDokument } from '../paperless';
import { ki_bereit, mit_ki } from './ki';
import { pruefen, zahlung_pruefen } from './pruefen';
import { nach_regel } from './regeln';
import { strukturiert } from './struktur';
import { glatt, ibans_finden } from './text';
import type { Gelesen } from './typen';

export { KiFehler } from './ki';
export type { Gelesen } from './typen';

/** So viel Text geht höchstens an die KI: rund zehn Seiten. Rechnungen sagen alles Wichtige vorn. */
const HOECHSTENS = 30_000;

/** Ohne Regel und ohne KI: Absender und Art stehen da, mehr weiß Kvit nicht. */
const ohne = (kurz: string, zahlweise: Gelesen['zahlweise'], gelesenMit: string): Gelesen => ({
	kurz,
	betrag: null,
	waehrung: 'EUR',
	zahlweise,
	aufgabe: null,
	aufgabeText: null,
	faellig: null,
	empfaenger: null,
	iban: null,
	bic: null,
	zweck: null,
	zweifel: [],
	markieren: [],
	gelesenMit
});

export async function lesen(d: PlDokument, heute = tag_schluessel(new Date())): Promise<Gelesen> {
	const { absender, art } = await namen(d);
	const text = glatt(d.content ?? '');
	const regel = nach_regel(text, d.created);
	if (regel) return pruefen(regel.fund, text, { tag: d.created, heute, gelesenMit: `regel:${regel.name}` });
	if (!geht_an_ki(art)) return ohne(art!, 'keine', 'regel:ohne-ki');
	const mit_ki_lesen = ki_bereit();
	if (!mit_ki_lesen) {
		const struktur = await strukturiert(d, art, text);
		if (struktur) return zahlung_pruefen(struktur.zahlung, struktur.text, { tag: d.created, heute, gelesenMit: `regel:${struktur.quelle}` });
	}
	// Ein leeres Blatt oder ein Foto ohne Text: Da ist nichts zu lesen.
	if (text.length < 40) return ohne(art ?? 'Dokument', 'unklar', 'regel:ohne-text');
	if (!mit_ki_lesen) return ohne(art ?? 'Dokument', ist_rechnung(art) ? 'unklar' : 'keine', 'regel:keine-ki');
	const fund = await mit_ki(text.slice(0, HOECHSTENS), { titel: d.title, absender, art, tag: d.created });
	return pruefen(fund, text, { tag: d.created, heute, gelesenMit: 'ki' });
}

export type IbanVergleich = { stand: 'gleich' | 'anders' | 'erste'; zuletzt: string | null };

/**
 * Hatte dieser Absender die IBAN schon einmal? Eine neue ist oft harmlos
 * (Bankwechsel, anderer Schornsteinfeger), aber auch der übliche Trick bei
 * gefälschten Rechnungen. Kvit sagt es dazu.
 */
export async function iban_vergleichen(d: PlDokument, iban: string): Promise<IbanVergleich> {
	const frueher = await vom_selben_absender(d);
	let andere: string | null = null;
	for (const f of frueher) {
		const da = ibans_finden(f.content ?? '');
		if (da.includes(iban)) return { stand: 'gleich', zuletzt: f.created };
		if (da.length > 0) andere ??= f.created;
	}
	return andere ? { stand: 'anders', zuletzt: andere } : { stand: 'erste', zuletzt: null };
}
