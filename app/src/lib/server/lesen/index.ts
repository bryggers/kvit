/** Auf die festen Regeln folgen je nach Einrichtung die KI oder die
 * Zahlungsdaten aus dem Original. Für beides gilt die Prüfung am Beleg. */
import { tag_schluessel } from '#lib/zeit';
import { geht_an_ki, ist_rechnung } from '../arten';
import { namen, vom_selben_absender, type PlDokument } from '../paperless';
import { ki_bereit, mit_ki } from './ki';
import { pruefen, zahlung_pruefen } from './pruefen';
import { nach_regel } from './regeln';
import { strukturiert } from './struktur';
import { glatt, ibans_finden, tage_zwischen } from './text';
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
	const text = glatt((d.content ?? '').slice(0, TEXT_HOECHSTENS));
	const regel = nach_regel(text, d.created);
	if (regel) return pruefen(regel.fund, text, { tag: d.created, heute, gelesenMit: `regel:${regel.name}` });
	if (!geht_an_ki(art)) return ohne(art!, 'keine', 'regel:ohne-ki');
	const mit_ki_lesen = ki_bereit('dokument');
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

/** So viel davon gehen die Regeln durch, rund sechzig Seiten. Im Anhang einer Mail kann ein Text von mehreren Megabyte stecken. */
const TEXT_HOECHSTENS = 200_000;

export type IbanVergleich = { stand: 'gleich' | 'anders' | 'erste'; zuletzt: string | null };

/** So lange muss eine IBAN hier liegen, damit sie eine andere widerlegt. */
const BEWAEHRT_TAGE = 25;

/**
 * Hatte dieser Absender die IBAN schon einmal? Eine neue ist oft harmlos
 * (Bankwechsel, anderer Schornsteinfeger), aber auch der übliche Trick bei
 * gefälschten Rechnungen. Kvit sagt es dazu.
 *
 * Wer fälscht, schickt vielleicht vorweg einen Brief mit seinem Konto. Liegt eine
 * andere IBAN schon länger da, genügt deshalb nichts Frisches als Gegenbeweis. Es
 * zählt der Tag, an dem es hier ankam: Das Datum auf dem Blatt wählt der Absender.
 */
export async function iban_vergleichen(d: PlDokument, iban: string): Promise<IbanVergleich> {
	/** Verglichen wird mit allem. Gehört der andere Beleg nur jemand anderem, bleibt ungenannt, wann er kam. */
	const wann = (f: PlDokument) => (f.owner === null || f.owner === d.owner ? f.created : null);
	let [neulich, bewaehrt, andere]: (PlDokument | null)[] = [null, null, null];
	for (const f of await vom_selben_absender(d)) {
		const da = ibans_finden(f.content ?? '');
		const lange_da = tage_zwischen(f.added.slice(0, 10), d.added.slice(0, 10)) >= BEWAEHRT_TAGE;
		if (da.includes(iban)) {
			if (lange_da) return { stand: 'gleich', zuletzt: wann(f) };
			neulich ??= f;
		} else if (da.length > 0) {
			andere ??= f;
			if (lange_da) bewaehrt ??= f;
		}
	}
	if (bewaehrt) return { stand: 'anders', zuletzt: wann(bewaehrt) };
	if (neulich) return { stand: 'gleich', zuletzt: wann(neulich) };
	return andere ? { stand: 'anders', zuletzt: wann(andere) } : { stand: 'erste', zuletzt: null };
}
