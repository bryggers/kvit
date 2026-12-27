/**
 * Kvit über den Jahreswechsel, mit gestellter Uhr: Datum mit und ohne Jahr, die Gruppen in „Offen“
 * und Fristen ohne Jahr im Brief. Die Erinnerungen stehen in bankarbeitstag.test.ts.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { frist_marke, status_marke, status_satz, tag_kurz, tag_mit_monat } from '#lib/dokument';
import type { Dokument } from '#lib/server/db/schema';
import { pruefen } from '#lib/server/lesen/pruefen';
import type { Rohfund } from '#lib/server/lesen/typen';
import { offen_gruppen, zeile_erledigt } from '#lib/server/zeilen';
import { tag_name, zeitpunkt } from '#lib/zeit';

const um = (zeit: string) => vi.setSystemTime(zeit);
beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'] }));
afterEach(() => void vi.useRealTimers());

describe('Das Jahr steht dabei, wo es sonst ein anderes sein könnte', () => {
	test('erledigt: der letzte Dezember ohne, der davor mit', () => {
		um('2027-01-01T09:00:00+01:00');
		const am = (erledigtAm: string) => zeile_erledigt({ id: 1, absender: 'Muster', betrag: null, waehrung: 'EUR', erledigtAls: 'getan', aufgabe: 'ueberweisen', erledigtAm: new Date(erledigtAm) } as Dokument, 'Anna Muster').marke!.text;
		expect(am('2026-12-30T20:00:00+01:00')).toBe('30. Dez.');
		// Kurz nach Mitternacht erledigt, in UTC noch im alten Jahr.
		expect(am('2027-01-01T00:20:00+01:00')).toBe('1. Jan.');
		expect(am('2025-12-29T20:00:00+01:00')).toBe('29. Dez. 2025');
		expect(zeitpunkt('2025-12-29T20:00:00+01:00').replaceAll('\u00a0', ' ')).toBe('Mo., 29. Dez. 2025, 20:00');
		expect(zeitpunkt('2026-12-30T20:00:00+01:00').replaceAll('\u00a0', ' ')).toBe('Mi., 30. Dez., 20:00');
	});
	test('Fristen: der nächste Januar ohne, der übernächste mit', () => {
		expect(frist_marke('2027-01-15', '2026-12-27').text).toBe('bis 15. Jan.');
		expect(frist_marke('2028-01-15', '2026-12-27').text).toBe('bis 15. Jan. 2028');
		// Am 2. Januar klänge „bis 20. Dez.“, als wäre es vorbei.
		expect(frist_marke('2027-12-20', '2027-01-02').text).toBe('bis 20. Dez. 2027');
		const d = { stand: 'gelesen', art: null, kurz: null, betrag: 5, waehrung: 'EUR', zahlweise: 'ueberweisen', aufgabe: 'ueberweisen', aufgabeText: null, faellig: '2028-01-15' };
		expect(status_satz(d, '2026-12-27')).toBe('Bitte bis 15. Januar 2028 überweisen.');
		expect(status_satz({ ...d, faellig: '2027-01-02' }, '2026-12-27')).toBe('Bitte bis 2. Januar überweisen.');
		expect(status_marke({ ...d, aufgabe: 'antworten' }, '2026-12-27')!.text).toBe('bis 15. Jan. 2028');
	});
	test('dreihundert Tage in beide Richtungen, auch über einen Schalttag', () => {
		for (const [tag, heute, text] of [['2026-03-06', '2026-12-31', '6. März'], ['2026-03-05', '2026-12-31', '6. März'.replace('6.', '5.') + ' 2026'], ['2028-02-29', '2028-12-24', '29. Feb.'], ['2028-02-29', '2028-12-26', '29. Feb. 2028']] as const) expect(tag_kurz(tag, heute), tag).toBe(text);
		expect(tag_mit_monat('2026-12-31', '2027-01-01')).toBe('31. Dezember');
	});
	test('Heute und Gestern über Silvester, und einen Tag nach der Zeitumstellung', () => {
		const n = (d: string, jetzt: string) => tag_name(d, new Date(jetzt));
		expect([n('2026-12-31T23:59:00+01:00', '2027-01-01T00:05:00+01:00'), n('2027-01-01T00:01:00+01:00', '2027-01-01T00:05:00+01:00'), n('2026-12-31T23:59:00+01:00', '2027-01-02T09:00:00+01:00')]).toEqual(['Gestern', 'Heute', 'Do., 31. Dez.']);
		expect([n('2027-03-28T12:00:00+02:00', '2027-03-29T00:30:00+02:00'), n('2027-10-30T12:00:00+02:00', '2027-10-31T23:30:00+01:00')]).toEqual(['Gestern', 'Gestern']);
	});
});

describe('Offen über den Jahreswechsel', () => {
	const beleg = (id: number, faellig: string | null) => ({ id, titel: `${id}`, absender: `${id}`, art: 'Rechnung', betrag: 10, waehrung: 'EUR', aufgabe: 'ueberweisen', faellig, dranVon: null, dranSeit: null }) as Dokument;
	const liste = [beleg(1, '2026-12-31'), beleg(2, '2027-01-01'), beleg(3, '2027-01-07'), beleg(4, '2027-01-08'), beleg(5, null)];
	const anna = { id: 'a', oidcSub: null, benutzername: 'anna', anzeigename: 'Anna Muster', umfang: 'alles', neuAb: new Date(0) } as never;
	const sicht = async (heute: string) => (await offen_gruppen(liste, anna, heute)).map((g) => `${g.name}: ${g.zeilen.map((z) => `${z.name} ${z.marke!.text}`).join(', ')}`);
	test('am 31. Dezember ist nichts überfällig, am 1. Januar nur, was am 31. fällig war', async () => {
		expect(await sicht('2026-12-31')).toEqual(['Diese Woche: 1 heute, 2 morgen, 3 bis 7. Jan.', 'Später: 4 bis 8. Jan., 5 ohne Frist']);
		expect(await sicht('2027-01-01')).toEqual(['Überfällig: 1 seit gestern', 'Diese Woche: 2 heute, 3 bis 7. Jan., 4 bis 8. Jan.', 'Später: 5 ohne Frist']);
	});
});

describe('Eine Frist ohne Jahr, im Dezember geschrieben', () => {
	const o = { tag: '2026-12-17', heute: '2026-12-21', gelesenMit: 'ki' };
	const brief = (faellig: string, text: string, mehr = o) => {
		const f: Rohfund = { kurz: 'Ausflug', zahlweise: 'keine', antwort: 'Zum Ausflug anmelden', faellig, wortlaut: {} };
		const g = pruefen(f, text, mehr);
		return [g.faellig, g.aufgabe, ...g.zweifel];
	};
	test('mit dem falschen Jahr gelesen, zählt der nächste Januar', () => {
		for (const text of ['Bitte bis zum 8. Januar anmelden.', 'Anmeldung bis 08.01. im Sekretariat', 'Rückgabe bis 8.1.']) for (const jahr of [2026, 2027, 2028]) expect(brief(`${jahr}-01-08`, text), `${text} ${jahr}`).toEqual(['2027-01-08', 'antworten']);
		// Erst im neuen Jahr eingescannt, oder das Datum des Belegs ist ein ganz altes aus dem Text.
		expect(brief('2026-01-08', 'Bitte bis zum 8. Januar anmelden.', { ...o, heute: '2027-01-04' })[0]).toBe('2027-01-08');
		expect(brief('2026-01-08', 'Bitte bis zum 8. Januar anmelden.', { ...o, tag: '2024-05-02' })[0]).toBe('2027-01-08');
	});
	test('steht ein Jahr da oder ist der Tag vorbei, wird nichts daraus gemacht', () => {
		const passt_nicht = [null, null, 'Die gelesene Frist passt nicht zum Dokument.'];
		expect(brief('2026-01-08', 'Bitte bis zum 08.01.2026 anmelden.')).toEqual(passt_nicht);
		expect(brief('2026-12-01', 'Der Betrag war bis 1. Dezember zu zahlen.')).toEqual(passt_nicht);
		expect(brief('2026-02-24', 'Die Rechnung war bis 24. Februar zu zahlen.')).toEqual(passt_nicht);
	});
});
