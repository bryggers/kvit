import { afterAll, afterEach, beforeEach, expect, test, vi } from 'vitest';
import * as dok from '#lib/server/dokumente';
import { anmelden } from '#lib/server/live';
import { erinnern, neue_melden } from '#lib/server/melden';
import { stammdaten } from '#lib/server/paperless';
import { erledigt_stueck, offen_gruppen } from '#lib/server/zeilen';
import { IBANS, LEER, type Welt } from '../werkzeuge/probewelt/welt';
import { leeren, person, postfach, welt_an, welt_aus } from './hilfe';

const ERLEDIGT = 71;
const FAELLIG = 72;
let w: Welt;
let anna: dok.Person;

beforeEach(async () => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime('2026-12-31T10:00:00+01:00');
	await leeren();
	w = await welt_an();
	w.felder.push({ id: ERLEDIGT, name: 'Erledigt am', data_type: 'date' }, { id: FAELLIG, name: 'Fällig am', data_type: 'date' });
	await stammdaten(true);
	anna = await person('anna');
	await dok.aufnehmen();
});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});
afterAll(welt_aus);

function rechnung(nummer: string, faellig: '2026-12-31' | '2027-01-04', zahlweise: 'ueberweisen' | 'unklar' = 'ueberweisen') {
	const bis = faellig === '2026-12-31' ? '31.12.2026' : '04.01.2027';
	return w.ablegen({
		absender: 'Testwerk Zinnbogen',
		art: 'Rechnung',
		title: `Rechnung ${nummer}`,
		created: '2026-12-29',
		added: '2026-12-31T08:50:00Z',
		content: `Testwerk Zinnbogen\nRechnung ${nummer}\nEndbetrag 71,28 EUR\nBitte bis ${bis} überweisen\nIBAN ${IBANS.feger}`,
		fund: { ...LEER, kurz: 'Rechnung', zahlweise, betrag: 71.28, waehrung: 'EUR', faellig, zahlung_wortlaut: 'überweisen', iban: IBANS.feger, zweck: nummer }
	});
}

async function lesen() {
	await dok.aufnehmen();
	await dok.nachziehen();
	await dok.wartende_lesen();
}

test('eine in Paperless erledigte Rechnung wird beim erneuten Lesen nicht zur Zahlungsaufforderung', async () => {
	const d = rechnung('TEST-201', '2027-01-04', 'unklar');
	await lesen();
	await neue_melden();
	expect(await dok.eines(d.id, anna)).toMatchObject({ stand: 'gelesen', aufgabe: null, gelesenMit: 'ki' });
	postfach.length = 0;

	d.custom_fields.push({ field: ERLEDIGT, value: '2026-12-31' });
	vi.setSystemTime('2027-01-02T10:00:00+01:00');
	d.fund = { ...d.fund!, zahlweise: 'ueberweisen' };
	await dok.nachziehen();
	expect(await dok.neu_lesen(d.id)).toBe(true);
	await neue_melden();

	expect({
		offen: (await dok.offene(anna)).map(({ id }) => id),
		erledigt: (await erledigt_stueck(anna)).zeilen.map(({ id, unter, marke }) => [id, unter, marke?.text]),
		mitteilungen: postfach.map(({ text }) => text)
	}).toEqual({ offen: [], erledigt: [[d.id, 'Überwiesen', '31. Dez.']], mitteilungen: [] });

	await dok.nachziehen();
	expect(await dok.offene(anna)).toEqual([]);
});

test('eine vor Mitternacht abgehakte Rechnung behält den 31. Dezember in Paperless', async () => {
	const d = rechnung('TEST-202', '2026-12-31');
	await lesen();
	vi.setSystemTime('2026-12-31T23:59:59.999+01:00');
	// Beim Versand der Live-Meldung ist der Haken gespeichert. Danach folgt Paperless.
	const abmelden = anmelden(() => vi.setSystemTime('2027-01-01T00:00:00+01:00'));
	try {
		const bezahlt = await dok.erledigen(d.id, 'getan', anna);
		expect(bezahlt?.erledigtAm?.toISOString()).toBe('2026-12-31T22:59:59.999Z');
	} finally {
		abmelden();
	}
	expect(d.custom_fields.find(({ field }) => field === ERLEDIGT)?.value).toBe('2026-12-31');
});

test('am Neujahrstag steht und erinnert nur die unbezahlte Silvesterrechnung', async () => {
	const bezahlt = rechnung('TEST-203', '2026-12-31');
	const offen = rechnung('TEST-204', '2026-12-31');
	await lesen();
	await neue_melden();
	await dok.erledigen(bezahlt.id, 'getan', anna);
	postfach.length = 0;

	vi.setSystemTime('2027-01-01T10:00:00+01:00');
	await dok.nachziehen();
	for (let lauf = 0; lauf < 2; lauf++) await erinnern();
	const gruppen = await offen_gruppen(await dok.offene(anna), anna);
	expect(gruppen.map(({ name, zeilen }) => [name, zeilen.map(({ id, marke }) => [id, marke?.text])])).toEqual([['Überfällig', [[offen.id, 'seit gestern']]]]);
	expect(postfach.map(({ pfad, text }) => [pfad, text])).toEqual([[`/dokument/${offen.id}`, 'Die Frist ist vorbei, noch offen: überweisen.']]);
});

test('nach „Doch noch offen“ übersteht die Frist einen Schreibfehler und den erneuten Abgleich', async () => {
	const d = rechnung('TEST-205', '2027-01-04');
	await lesen();
	const bezahlt = await dok.erledigen(d.id, 'getan', anna);
	expect(bezahlt?.erledigtAm).toBeInstanceOf(Date);
	expect(d.custom_fields).toContainEqual({ field: ERLEDIGT, value: '2026-12-31' });

	vi.setSystemTime('2027-01-01T10:00:00+01:00');
	vi.spyOn(console, 'error').mockImplementation(() => {});
	w.stoerung = (weg) => weg === '/api/documents/bulk_edit/' ? 503 : undefined;
	const wieder_offen = await dok.wieder_oeffnen(d.id, anna, bezahlt!.erledigtAm);
	expect(wieder_offen).toMatchObject({ erledigtAm: null });
	expect(d.custom_fields).toContainEqual({ field: ERLEDIGT, value: '2026-12-31' });

	await dok.nachziehen();
	expect(await dok.neu_lesen(d.id)).toBe(true);
	expect(await dok.offene(anna)).toEqual([expect.objectContaining({ id: d.id, faellig: '2027-01-04' })]);

	w.stoerung = undefined;
	await dok.felder_nachholen();
	await dok.nachziehen();
	expect(await dok.offene(anna)).toEqual([expect.objectContaining({ id: d.id, faellig: '2027-01-04' })]);
	expect(d.custom_fields.find(({ field }) => field === ERLEDIGT)).toBeUndefined();
	expect(d.custom_fields).toContainEqual({ field: FAELLIG, value: '2027-01-04' });
});
