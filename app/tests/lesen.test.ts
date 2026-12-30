import { describe, expect, test } from 'vitest';
import { betrag_im_titel, frist_marke, geld, titel_kuerzen } from '#lib/dokument';
import { ausschnitt } from '#lib/ausschnitt';
import { girocode, girocode_text } from '#lib/server/girocode';
import { ALT_NACH_TAGEN, pruefen, zweck_pruefen } from '#lib/server/lesen/pruefen';
import { nach_regel } from '#lib/server/lesen/regeln';
import { betrag_eingabe, betrag_steht_da, betraege_finden, ibans_finden, iban_gueltig, iban_schoen, tag_steht_da, tage_finden, zahl_lesen } from '#lib/server/lesen/text';
import { mitteilung_erinnerung, mitteilung_neu } from '#lib/server/melden';
import type { Dokument } from '#lib/server/db/schema';
import type { Rohfund } from '#lib/server/lesen/typen';
import { massstab, suchen, type Lauf } from '#lib/server/seiten';
import { IBANS } from '../werkzeuge/probewelt/welt';

/** Beispiel aus der Fachliteratur, kein echtes Konto. */
const IBAN = 'DE89370400440532013000';

describe('Text', () => {
	test('Beträge, deutsch und englisch', () => {
		expect(['1.234,56', '1,234.56', '53,13', '1234.56', '12 345,00'].map(zahl_lesen)).toEqual([1234.56, 1234.56, 53.13, 1234.56, 12345]);
		expect(zahl_lesen('17.12.2026')).toBeNull();
		expect(betraege_finden('Netto 44,65 EUR, Datum 17.12.2026, Summe 1.053,13 €').map((f) => f.wert)).toEqual([44.65, 1053.13]);
	});
	test('ein Betrag muss wirklich dastehen', () => {
		expect(betrag_steht_da('Endbetrag 53,13 EUR', 53.13)).toBe(true);
		expect(betrag_steht_da('Endbetrag 153,13 EUR', 53.13)).toBe(false);
		expect(betrag_steht_da('Bitte zahlen Sie 150,- €', 150)).toBe(true);
	});

	test('Schweizer Schreibweise, ohne dass ein Wochentag zum Betrag wird', () => {
		expect(["1'234.50", '1’234.50', "12'345'678.90"].map(zahl_lesen)).toEqual([1234.5, 1234.5, 12345678.9]);
		expect(betraege_finden("Total CHF 1'234.50 inkl. MWST 92.45").map((f) => f.wert)).toEqual([1234.5, 92.45]);
		expect(betrag_steht_da("Total CHF 1'234.50", 1234.5)).toBe(true);
		expect(betrag_steht_da("Total CHF 1'234.50", 234.5)).toBe(false);
		expect([betrag_steht_da("Rechnungsbetrag CHF 1'500.–", 1500), betrag_steht_da('CHF 80.-- zahlbar', 80), betrag_steht_da('zahlbar bis Fr. 18. Dezember', 18)]).toEqual([true, true, false]);
		expect(["1'234.50", "CHF 1'234", 'Fr. 80.50', "12'34"].map(betrag_eingabe)).toEqual([1234.5, 1234, 80.5, null]);	});
	test('runde Beträge in allen Schreibweisen', () => {
		for (const t of ['1.500 €', '1500 EUR', '1 500 Euro', 'EUR 1.500', '€ 1500,-', '1.500,-- €', '1.500,00']) expect(betrag_steht_da(`Abschlag ${t} bis Montag`, 1500), t).toBe(true);
		for (const t of ['11.500 €', '1.500,50 €', 'EUR 1.500,50', 'EUR 15000', '1500 Stück', 'Europa 1500', 'Friseur 1500', 'Monteur 1500 Stunden', '1500 Europaletten']) expect(betrag_steht_da(`Abschlag ${t} bis Montag`, 1500), t).toBe(false);
	});
	test('Tage in allen Schreibweisen', () => {
		expect(tage_finden('bis 02.01.2027, am 15. Januar 2027, 2027-02-03, 1.3.27, due March 1, 2026').sort()).toEqual(['2026-03-01', '2027-01-02', '2027-01-15', '2027-02-03', '2027-03-01']);
		expect(tage_finden('31.02.2027')).toEqual([]);
		expect(tag_steht_da('Anmeldung bis zum 15. Januar', '2027-01-15')).toBe(true);
		expect(tag_steht_da('Anmeldung bis zum 15. Januar', '2027-01-16')).toBe(false);
	});
	test('IBAN: Prüfziffer, Leerzeichen, kaputte Ziffern', () => {
		expect(iban_gueltig(IBAN)).toBe(true);
		expect(iban_gueltig('DE89370400440532013001')).toBe(false);
		expect(ibans_finden('IBAN DE89 3704 0044 0532 0130 00 BIC COBADEFFXXX')).toEqual([IBAN]);
		expect(ibans_finden('IBAN DE8937040044 053201 3000')).toEqual([IBAN]);
		expect(ibans_finden('Konto DE89 3704 0044 0532 0130 01')).toEqual([]);
		expect(iban_schoen(IBAN)).toBe('DE89 3704 0044 0532 0130 00');
		expect(Object.values(IBANS).every(iban_gueltig)).toBe(true);
	});

	test('aus jedem Land im SEPA-Raum: die Muster aus dem IBAN-Verzeichnis', () => {
		const muster = `AD1200012030200359100100 AL47212110090000000235698741 AT611904300234573201 BE68539007547034 BG80BNBG96611020345678 CH9300762011623852957 CY17002001280000001200527600
			CZ6508000000192000145399 DE89370400440532013000 DK5000400440116243 EE382200221020145685 ES9121000418450200051332 FI2112345600000785 FO6264600001631634 FR1420041010050500013M02606
			GB29NWBK60161331926819 GI75NWBK000000007099453 GL8964710001000206 GR1601101250000000012300695 HR1210010051863000160 HU42117730161111101800000000 IE29AIBK93115212345678
			IS140159260076545510730339 IT60X0542811101000000123456 LI21088100002324013AA LT121000011101001000 LU280019400644750000 LV80BANK0000435195001 MC5811222000010123456789030
			MD24AG000225100013104168 ME25505000012345678951 MK07250120000058984 MT84MALT011000012345MTLCAST001S NL91ABNA0417164300 NO9386011117947 PL61109010140000071219812874
			PT50000201231234567890154 RO49AAAA1B31007593840000 RS35260005601001611379 SE4550000000058398257466 SI56263300012039086 SK3112000000198742637541 SM86U0322509800000000270100 VA59001123000012345678`.split(/\s+/);
		expect(muster).toHaveLength(44);
		expect(muster.filter((x) => !iban_gueltig(x))).toEqual([]);
		expect(muster.filter((x) => ibans_finden(`Bitte auf IBAN ${iban_schoen(x)} überweisen`)[0] !== x)).toEqual([]);
		// Außerhalb gilt weiter nichts, und eine Rechnungsnummer wird nicht dazu.
		expect(ibans_finden('TR330006100519786457841326 BR1500000000000010932840814P2 NO 12 3456 RE 2026 1187')).toEqual([]);
	});
	test('Zweck: jede Nummer muss dastehen, eine Postleitzahl ist keine', () => {
		expect(zweck_pruefen('Kd-Nr 20817 Beleg-Nr 26-304', 'Kundennummer: 20817 Belegnummer 26-304')).toBe('Kd-Nr 20817 Beleg-Nr 26-304');
		expect(zweck_pruefen('RE-999', 'Rechnung RE-118')).toBeNull();
		expect(zweck_pruefen('DE-12345', 'DE-12345 Musterdorf')).toBeNull();
		expect(zweck_pruefen('Kd-Nr und Beleg-Nr', 'Kd-Nr und Beleg-Nr angeben')).toBeNull();
	});
});

describe('Feste Regeln', () => {
	test('PayPal, Lastschrift, Fremdwährung', () => {
		const p = nach_regel('Hallo! Sie haben 6,99 € EUR an Schreibwaren Ahrens gezahlt Wir buchen', '2026-12-19');
		expect(p?.fund).toMatchObject({ kurz: 'Schreibwaren Ahrens', betrag: 6.99, waehrung: 'EUR', zahlweise: 'bezahlt' });
		expect(nach_regel('Sie haben 12,00 $ USD an Example Inc. gezahlt', '2026-12-19')?.fund.waehrung).toBe('USD');
		const n = nach_regel('Unsere Forderung in Höhe von 43,85 EUR ziehen wir per SEPA-Lastschrift (Mandat 1)', '2026-11-30');
		expect(n?.fund).toMatchObject({ kurz: 'Rechnung November', betrag: 43.85, zahlweise: 'abbuchung' });
	});
	test('passt der Satz nicht genau, gilt keine Regel', () => {
		expect(nach_regel('Unsere Forderung in Höhe von 43,85 EUR überweisen Sie bitte', '2026-11-30')).toBeNull();
	});
});

const fund = (f: Partial<Rohfund>): Rohfund => ({ kurz: 'Rechnung', zahlweise: 'ueberweisen', betrag: 53.13, waehrung: 'EUR', wortlaut: { betrag: '53,13 EUR' }, ...f });
const TEXT = `Rechnung RE-118 vom 17.12.2026 Endbetrag 53,13 EUR zahlbar bis 02.01.2027 IBAN ${IBAN}`;
const o = { tag: '2026-12-17', heute: '2026-12-20', gelesenMit: 'ki' };

describe('Prüfung', () => {
	test('eine stimmige Rechnung kommt unter Offen', () => {
		expect(pruefen(fund({ faellig: '2027-01-02', iban: IBAN, zweck: 'RE-118' }), TEXT, o)).toMatchObject({ aufgabe: 'ueberweisen', betrag: 53.13, faellig: '2027-01-02', iban: IBAN, zweck: 'RE-118', zweifel: [] });
	});
	test('ein erfundener Betrag führt zu „unklar“, nicht zu einer Aufgabe', () => {
		const g = pruefen(fund({ betrag: 93.14 }), TEXT, o);
		expect(g).toMatchObject({ aufgabe: null, betrag: null, zahlweise: 'unklar' });
		expect(g.zweifel[0]).toContain('Betrag');
	});
	test('eine erfundene IBAN fällt weg, die einzige im Text springt ein', () => {
		expect(pruefen(fund({ iban: IBANS.feger }), TEXT, o).iban).toBe(IBAN);
		expect(pruefen(fund({ iban: IBANS.feger }), 'Endbetrag 53,13 EUR', o)).toMatchObject({ iban: null, aufgabe: 'ueberweisen' });
	});
	test('die einzige IBAN springt nicht ein, wenn es die des Kunden ist', () => {
		const text = 'Rechnung RE-118 Endbetrag 53,13 EUR bitte überweisen.';
		for (const satz of ['Ihr Konto für Erstattungen:', 'Ihre Bankverbindung laut Mandat 4711:', 'Guthaben überweisen wir Ihnen als Gutschrift auf']) {
			for (const iban of [IBAN, iban_schoen(IBAN)]) expect(pruefen(fund({ iban: null }), `${text} ${satz} ${iban}`, o), satz).toMatchObject({ iban: null, aufgabe: 'ueberweisen' });
		}
		expect(pruefen(fund({ iban: null }), `${text} Bankverbindung: ${iban_schoen(IBAN)}`, o).iban).toBe(IBAN);
	});
	test('zwei IBANs im Text: Es gilt die genannte, geraten wird nie', () => {
		const text = `${TEXT} Ihr Konto ${iban_schoen(IBANS.tier)}`;
		for (const iban of [IBAN, iban_schoen(IBAN), IBAN.toLowerCase()]) expect(pruefen(fund({ iban }), text, o).iban).toBe(IBAN);
		expect(pruefen(fund({ iban: IBANS.tier }), text, o).iban).toBe(IBANS.tier);
		for (const iban of [null, '', IBANS.feger, `${IBAN.slice(0, -1)}1`]) {
			expect(pruefen(fund({ iban }), text, o), String(iban)).toMatchObject({ iban: null, aufgabe: 'ueberweisen', zweifel: [expect.stringContaining('IBAN')] });
		}
	});
	test('nur eine Überweisung hat Empfänger, IBAN und Zweck', () => {
		const alles = { iban: IBAN, bic: 'COBADEFFXXX', zweck: 'RE-118', empfaenger: 'Lüders' };
		expect(pruefen(fund(alles), `${TEXT} BIC COBA DE FF XXX`, o)).toMatchObject(alles);
		// Eine BIC, die nicht dasteht, wiese die Bank im GiroCode ab.
		expect(pruefen(fund(alles), TEXT, o).bic).toBeNull();
		for (const zahlweise of ['abbuchung', 'bezahlt', 'gutschrift', 'keine', 'unklar'] as const) {
			expect(pruefen(fund({ ...alles, zahlweise }), `${TEXT} Mandat, Quittung`, o), zahlweise).toMatchObject({ zahlweise, aufgabe: null, faellig: null, iban: null, bic: null, zweck: null, empfaenger: null });
		}
		expect(pruefen(fund({ ...alles, bic: 'unsinn' }), TEXT, o).bic).toBeNull();
	});
	test('unmögliche Fristen gelten nicht', () => {
		for (const frist_tage of [-1, 121, 9999]) expect(pruefen(fund({ frist_tage }), TEXT, o).faellig, String(frist_tage)).toBeNull();
		expect(pruefen(fund({ frist_tage: 120 }), TEXT, o).faellig).toBe('2027-04-16');
		// Eine Frist vor dem Beleg oder in Jahren ist ein Lesefehler, keine Frist.
		for (const [tag, da] of [['2026-12-01', '01.12.2026'], ['2029-01-02', '02.01.2029'], ['2026-02-30', '30.02.2026']]) {
			expect(pruefen(fund({ faellig: tag }), `${TEXT} zahlbar bis ${da}`, o), tag).toMatchObject({ faellig: null, zweifel: expect.arrayContaining([expect.stringContaining('Frist')]) });
		}
	});
	test('eine alte Rechnung, deren Frist noch kommt, ist trotzdem zu bezahlen', () => {
		const text = 'Beitragsrechnung RE-4711 Endbetrag 53,13 EUR bitte bis 15.01.2027 überweisen';
		const spaet = { ...o, tag: '2026-11-20', heute: '2027-01-08' };
		expect(pruefen(fund({ faellig: '2027-01-15' }), text, spaet)).toMatchObject({ aufgabe: 'ueberweisen', faellig: '2027-01-15' });
		expect(pruefen(fund({ frist_tage: 60 }), text, spaet)).toMatchObject({ aufgabe: 'ueberweisen', faellig: '2027-01-19' });
		// Ist sie schon vorbei oder heißt es nur „sofort“, bleibt es bei: alt, also längst bezahlt.
		expect(pruefen(fund({ frist_tage: 14 }), text, spaet).aufgabe).toBeNull();
		expect(pruefen(fund({ frist_tage: 0 }), text, spaet).aufgabe).toBeNull();
	});
	test('eine alte Rechnung behält ihre Frist, auch wenn sie nicht unter „Offen“ steht', () => {
		expect(pruefen(fund({ faellig: '2027-01-02' }), TEXT, { ...o, heute: '2027-03-01' })).toMatchObject({ aufgabe: null, faellig: '2027-01-02' });
	});
	test('eine Frist zum Antworten, die lange vorbei ist, macht keine Aufgabe', () => {
		const brief = (tag: string, da: string) => pruefen(fund({ zahlweise: 'keine', betrag: null, antwort: 'Formular zurückschicken', faellig: tag }), `Bitte bis ${da} zurückschicken`, { ...o, heute: '2027-01-20' }).aufgabe;
		expect(brief('2027-01-14', '14.01.2027')).toBe('antworten');
		expect(brief('2027-01-05', '05.01.2027')).toBeNull();
	});
	test('Anmelden mit Kostenbeitrag: Die offene Zahlung steht nicht im Weg, eine Abbuchung bleibt eine', () => {
		const brief = (zahlweise: Rohfund['zahlweise']) => pruefen(fund({ zahlweise, antwort: 'Zum Ausflug anmelden', faellig: '2027-01-02' }), `${TEXT} Wer ein Mandat erteilt hat, braucht nichts zu tun.`, o);
		expect(brief('unklar')).toMatchObject({ aufgabe: 'antworten', zahlweise: 'keine' });
		expect(brief('abbuchung')).toMatchObject({ aufgabe: 'antworten', zahlweise: 'abbuchung' });
	});
	test('eine Frist, die nicht dasteht, gilt nicht', () => {
		expect(pruefen(fund({ faellig: '2027-01-05' }), TEXT, o)).toMatchObject({ faellig: null, aufgabe: 'ueberweisen' });
	});
	test('Frist in Tagen zählt ab dem Belegdatum, „sofort“ ab dem Ankommen', () => {
		expect(pruefen(fund({ frist_tage: 14 }), TEXT, o).faellig).toBe('2026-12-31');
		expect(pruefen(fund({ frist_tage: 0 }), TEXT, o).faellig).toBe('2026-12-20');
	});
	test('Behauptet die KI, es werde abgebucht oder sei bezahlt, muss etwas davon dastehen. Sonst verschwände eine offene Rechnung', () => {
		const lesen = (zahlweise: Rohfund['zahlweise'], text: string) => pruefen(fund({ zahlweise }), text, o);
		const offen = ['Zahlbar bis 08.01.2027 ohne Abzug. 53,13 EUR', 'Bitte überweisen Sie 53,13 EUR auf unser Konto', 'Zahlungsziel 14 Tage, 53,13 EUR',
			'Bitte überweisen Sie 53,13 EUR bis 10.01.2027. Neue Kurse buchen Sie bei uns ab Januar.', 'Auf unserem Konto ist noch nichts eingegangen. Bitte überweisen Sie 53,13 EUR.'];
		for (const text of offen) {
			expect(lesen('abbuchung', text), text).toMatchObject({ zahlweise: 'unklar', aufgabe: null, zweifel: ['Von einer Abbuchung steht nichts im Dokument.'] });
			expect(lesen('bezahlt', text), text).toMatchObject({ zahlweise: 'unklar', aufgabe: null, zweifel: ['Dass schon bezahlt ist, steht nicht im Dokument.'] });
			expect(lesen('keine', text).zahlweise, text).toBe('keine');
		}
		// Spricht etwas dafür, oder bittet das Dokument um gar nichts, gilt, was die KI sagt.
		for (const text of [
			'Zahlbar bis 08.01.2027. Den Betrag von 53,13 EUR ziehen wir von Ihrem Konto ein.',
			'Zahlungsziel 14 Tage, wird im Rahmen Ihres SEPA-Mandats eingezogen. 53,13 EUR',
			'Keine Überweisung nötig, wir belasten Ihr Konto mit 53,13 EUR.',
			'Wir ziehen den Betrag von 53,13 EUR am 05.01.2027 von Ihrem Konto ein. Bitte nicht selbst überweisen.',
			'53,13 EUR. Den Betrag buchen wir in den nächsten Tagen von Ihrem Konto ab. Eine Überweisung ist nicht nötig.',
			'Beløbet 53,13 EUR trækkes via Betalingsservice'
		]) expect(lesen('abbuchung', text), text).toMatchObject({ zahlweise: 'abbuchung', zweifel: [] });
		for (const text of ['Zahlungsziel sofort. Vielen Dank für Ihre Zahlung mit PayPal, 53,13 EUR', 'Zahlbar bis 08.01.2027. Betrag 53,13 EUR dankend erhalten.', 'EC-Karte 53,13 EUR, zahlbar sofort', 'Zahlungsart: Sofortüberweisung, 53,13 EUR', 'Summe 53,13 EUR'])
			expect(lesen('bezahlt', text), text).toMatchObject({ zahlweise: 'bezahlt', zweifel: [] });
	});
	test('widerspricht der Text, sieht ein Mensch nach', () => {
		expect(pruefen(fund({}), `${TEXT} Den Betrag buchen wir per SEPA-Lastschrift ab.`, o)).toMatchObject({ zahlweise: 'unklar', aufgabe: null });
		expect(pruefen(fund({}), `${TEXT} Rechnung bereits bezahlt.`, o)).toMatchObject({ zahlweise: 'unklar', aufgabe: null });
	});
	test('Werbung für das Lastschriftverfahren ist keine Abbuchung', () => {
		const text = `${TEXT} Bitte überweisen Sie den Betrag. Möchten Sie am bequemen Lastschriftverfahren teilnehmen?`;
		expect(pruefen(fund({ wortlaut: { zahlung: 'Bitte überweisen Sie den Betrag' } }), text, o).aufgabe).toBe('ueberweisen');
	});
	test('alte Post beim Einscannen wird keine Aufgabe', () => {
		const heute = new Date(Date.parse(o.tag) + (ALT_NACH_TAGEN + 1) * 86_400_000).toISOString().slice(0, 10);
		expect(pruefen(fund({}), TEXT, { ...o, heute })).toMatchObject({ aufgabe: null, zahlweise: 'ueberweisen' });
	});
	test('antworten nur mit einer Frist', () => {
		const brief = fund({ zahlweise: 'keine', betrag: null, antwort: 'Zum Ausflug anmelden.' });
		expect(pruefen(brief, 'Bitte meldet euch an', o).aufgabe).toBeNull();
		expect(pruefen({ ...brief, faellig: '2027-01-15' }, 'Bitte bis 15.01.2027 anmelden', o)).toMatchObject({ aufgabe: 'antworten', aufgabeText: 'Zum Ausflug anmelden', faellig: '2027-01-15' });
	});
});

describe('Seite und Worte', () => {
	const l = (text: string, x: number, y: number): Lauf => ({ text, x, y, b: text.length * 0.01, h: 0.015 });
	test('Fundstellen: auch über mehrere Läufe und mit anderen Leerzeichen', () => {
		const laeufe = [l('Rechnungs', 0.1, 0.5), l('betrag', 0.2, 0.5), l('53,13', 0.8, 0.5), l('EUR', 0.86, 0.5), l('IBAN DE89 3704', 0.1, 0.9)];
		const [f] = suchen(laeufe, '53,13 EUR');
		expect(f.davor).toMatch(/rechnungsbetrag$/);
		expect(f.rechtecke).toHaveLength(1);
		expect(f.rechtecke[0]).toMatchObject({ x: 0.8, y: 0.5 });
		expect(suchen(laeufe, 'DE893704')[0].rechtecke[0].x).toBeCloseTo(0.15);
		expect(suchen(laeufe, '99,99 EUR')).toEqual([]);
	});
	test('der Ausschnitt zeigt den Betrag und bleibt auf der Seite', () => {
		const a = ausschnitt([{ was: 'betrag', seite: 2, x: 0.85, y: 0.95, b: 0.1, h: 0.015 }]);
		expect(a.seite).toBe(2);
		expect(a.x + a.b).toBeLessThanOrEqual(1.0001);
		expect(a.y + a.h).toBeLessThanOrEqual(1.0001);
		expect(ausschnitt([]).seite).toBe(1);
	});
	test('Titel, Betrag im Titel, Fristen', () => {
		expect(titel_kuerzen('NordNetz: Rechnung für 11/2026 (43,85 €)', 'NordNetz')).toBe('Rechnung für 11/2026');
		expect(titel_kuerzen('NordNetz', 'NordNetz')).toBe('NordNetz');
		expect(betrag_im_titel('Rechnung 2026 (1.234,00 €)')).toEqual({ betrag: 1234, waehrung: 'EUR' });
		expect(['Jahresabo (57,83 $)', 'Zahlung 21,60 GBP', 'Guthaben 46,70 USD', 'Kabel 2,50 m', 'Rechnung 21.12.2026'].map(betrag_im_titel)).toEqual([{ betrag: 57.83, waehrung: 'USD' }, { betrag: 21.6, waehrung: 'GBP' }, { betrag: 46.7, waehrung: 'USD' }, null, null]);
		// Was aus der zweiten Zeile verschwindet, muss daneben als Betrag stehen.
		expect(titel_kuerzen('Wolke: Jahresabo (57,83 $)', 'Wolke')).toBe('Jahresabo');
		expect(titel_kuerzen('Wolke: Kabel (2,50 m)', 'Wolke')).toBe('Kabel (2,50 m)');
		expect(['2026-12-20', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-28', '2027-01-15', null].map((f) => frist_marke(f, '2026-12-23'))).toEqual([
			{ text: 'seit 3\u00a0Tagen', ton: 'rot' },
			{ text: 'seit gestern', ton: 'rot' },
			{ text: 'heute', ton: 'or' },
			{ text: 'morgen', ton: 'or' },
			{ text: 'bis 28. Dez.', ton: 'or' },
			{ text: 'bis 15. Jan.', ton: '' },
			{ text: 'ohne Frist', ton: '' }
		]);
		expect(geld(53.13).replace(/\s/g, ' ')).toBe('53,13 €');
	});
	const beleg = (d: Partial<Dokument>) => ({ id: 1, titel: 'Brief', absender: 'Gemeinde', art: 'Brief', kurz: null, betrag: null, waehrung: 'EUR', aufgabe: 'antworten', faellig: '2026-12-26', stand: 'gelesen', zahlweise: 'keine', ...d }) as Dokument;
	test('Erinnern: Hauptwörter bleiben groß, der Rest geht klein weiter', () => {
		const text = (aufgabeText: string | null) => mitteilung_erinnerung(beleg({ aufgabeText }), '2026-12-23').text;
		expect(['Unterlagen einreichen', 'Zählerstand melden', 'Zum Ausflug anmelden', 'Den Termin bestätigen', 'Über Änderungen informieren', 'Antworten', null].map(text)).toEqual([
			'Noch 3 Tage Zeit: Unterlagen einreichen.',
			'Noch 3 Tage Zeit: Zählerstand melden.',
			'Noch 3 Tage Zeit: zum Ausflug anmelden.',
			'Noch 3 Tage Zeit: den Termin bestätigen.',
			'Noch 3 Tage Zeit: über Änderungen informieren.',
			'Noch 3 Tage Zeit: antworten.',
			'Noch 3 Tage Zeit: antworten.'
		]);
	});
	test('Mitteilung: ein Punkt am Ende, nicht zwei', () => {
		const text = (kurz: string) => mitteilung_neu(beleg({ kurz, aufgabe: null, zweifel: [] })).text;
		expect(['Elternbrief', 'Ihre Rechnung ist da!', '3 Mahlzeiten Box…'].map(text)).toEqual(['Elternbrief.', 'Ihre Rechnung ist da!', '3 Mahlzeiten Box…']);
	});
	test('ein langer Kassenbon bleibt zeichenbar', () => {
		expect(massstab(595, 842, 1500)).toBeCloseTo(1500 / 595);
		for (const [b, h] of [[227, 2300], [227, 9000], [100, 100_000], [3000, 9000]]) {
			const m = massstab(b, h, 1500);
			expect(h * m).toBeLessThanOrEqual(16_000);
			expect(b * m * h * m).toBeLessThanOrEqual(24_000_001);
		}
	});
	test('GiroCode nach Standard', () => {
		expect(girocode_text({ empfaenger: 'Müller & Söhne', iban: iban_schoen(IBAN), bic: null, betrag: 53.1, zweck: 'RE-118' }).split('\n')).toEqual(['BCD', '002', '1', 'SCT', '', 'Müller & Söhne', IBAN, 'EUR53.10', '', '', 'RE-118']);
	});
	test('Ein GiroCode wird nie größer als erlaubt und schneidet kein Zeichen durch', () => {
		const lang = { empfaenger: 'Ü'.repeat(90), iban: IBAN, bic: 'ABCDDEFFXXX', betrag: 999_999_999.99, zweck: 'ä'.repeat(200) };
		const zeilen = girocode_text(lang).split('\n');
		expect(new TextEncoder().encode(girocode_text(lang)).length).toBeLessThanOrEqual(331);
		expect([zeilen.length, zeilen[5].length, zeilen[7]]).toEqual([11, 70, 'EUR999999999.99']);
		expect(zeilen[10].length).toBeGreaterThan(40);
		expect(girocode(lang)!.n).toBeLessThanOrEqual(17 + 4 * 13);
		const mit_bild = girocode_text({ ...lang, empfaenger: 'Anna', zweck: `${'x'.repeat(139)}🎄🎄` }).split('\n')[10];
		expect([mit_bild.isWellFormed(), [...mit_bild].length]).toEqual([true, 140]);
	});
	test('Ohne Empfänger oder Betrag gibt es keinen GiroCode', () => {
		const u = { empfaenger: 'Anna', iban: IBAN, bic: null, betrag: 5, zweck: null };
		expect(girocode(u)).not.toBeNull();
		for (const x of [{ empfaenger: '  ' }, { betrag: 0 }, { betrag: 0.001 }, { betrag: 1e9 }]) expect(girocode({ ...u, ...x })).toBeNull();
	});
});
