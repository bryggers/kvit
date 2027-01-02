/** Die Ansicht „Ausgaben“: ein Jahr oder ein Monat, der Vergleich mit dem davor und was jede Person sehen darf. */
import { afterAll, beforeEach, describe, expect, test } from 'vitest';
import type { Person } from '#lib/server/dokumente';
import { OHNE_FILTER } from '#lib/ablage';
import { liste_laden } from '#lib/server/ablage';
import { ausgaben } from '#lib/server/ausgabenseite';
import { stammdaten } from '#lib/server/paperless';
import type { Welt } from '../werkzeuge/probewelt/welt';
import { leeren, person, register_neu, welt_an, welt_aus } from './hilfe';

const HEUTE = '2026-06-15';
let w: Welt;
let anna: Person;
let ben: Person;
const glatt = (x: unknown) => JSON.parse(JSON.stringify(x).replace(/\u00a0/g, ' '));
const seite = async (jahr: string | null = null, monat: string | null = null, p = anna) => glatt(await ausgaben(p, jahr, monat, HEUTE)) as Awaited<ReturnType<typeof ausgaben>>;

beforeEach(async () => {
	await leeren();
	w = await welt_an();
	w.felder.push({ id: 7, name: 'Betrag', data_type: 'monetary' });
	const papier = (created: string, absender: string, betrag: string, mehr: object = {}) => w.ablegen({ title: 'Rechnung', absender, art: 'Rechnung', content: 'x', tags: [], created, custom_fields: [{ field: 7, value: betrag }], ...mehr });
	for (let i = 1; i <= 12; i++) papier(`2025-${String(i).padStart(2, '0')}-10`, 'Filmkiste', 'EUR12.99');
	papier('2025-11-02', 'Becker', 'EUR500.00');
	for (let i = 0; i < 6; i++) papier(`2026-0${i + 1}-10`, 'Filmkiste', 'EUR13.99');
	papier('2026-02-20', 'Becker', 'EUR210.40');
	papier('2026-03-01', 'Becker', 'EUR10.40', { title: 'Gutschrift' });
	papier('2026-02-21', 'Wolkenkram', 'USD20.00');
	papier('2026-02-22', 'Praxis', 'EUR80.00', { owner: 3 });
	papier('2026-02-23', 'Muster AG', 'EUR2500.00', { art: 'Lohnabrechnung', owner: 3 });
	[anna, ben] = [await person('anna'), await person('ben')];
	await stammdaten(true);
	register_neu();
});
afterAll(welt_aus);

describe('Ein Jahr', () => {
	test('zeigt das jüngste, alles einmal, und der Lohn zählt nie', async () => {
		const a = await seite();
		// 6 × 13,99 + 210,40 − 10,40 + 80,00
		expect(a).toMatchObject({ jahr: '2026', jahre: ['2026', '2025'], monat: null, name: '2026', betrag: '363,94 €', zahl: 8, zurueck: '10,40 €', dazu: ['20,00 $'] });
		expect(a.saeulen.map((x) => x.betrag)).toEqual([13.99, 293.99, 13.99, 13.99, 13.99, 13.99, 0, 0, 0, 0, 0, 0]);
		expect(a.wohin.map((x) => `${x.name} ${x.betrag} ${x.zahl} ${x.anteil.toFixed(2)}`)).toEqual(['Becker 200,00 € 1 1.00', 'Filmkiste 83,94 € 6 0.42', 'Praxis 80,00 € 1 0.40']);
	});
	test('vergleicht im laufenden Jahr nur bis zum selben Tag, sonst das ganze', async () => {
		// Bis zum 15. Juni 2025 sechsmal die Filmkiste, danach noch sechsmal und Becker.
		expect((await seite()).vergleich).toBe('2025 waren es bis zum 15. Juni 77,94 €.');
		const a = await seite('2025');
		expect([a.betrag, a.vergleich, a.regelmaessig]).toEqual(['655,88 €', null, []]);
	});
	test('was regelmäßig abgeht, mit der Erhöhung', async () => {
		expect((await seite()).regelmaessig).toEqual([{ schluessel: 'filmkiste', name: 'Filmkiste', wann: 'monatlich, zuletzt 10. Juni', betrag: '13,99 €', anders: { text: 'seit Januar 1,00 € teurer', teurer: true } }]);
	});
	test('ein Datum in der Zukunft übernimmt nicht die Seite, und Anfang Januar steht noch das alte Jahr da', async () => {
		w.ablegen({ title: 'Rechnung', absender: 'Becker', art: 'Rechnung', content: 'x', tags: [], created: '2062-01-05', custom_fields: [{ field: 7, value: 'EUR9.00' }] });
		register_neu();
		expect(await seite()).toMatchObject({ jahr: '2026', jahre: ['2062', '2026', '2025'] });
		const neujahr = glatt(await ausgaben(anna, null, null, '2027-01-02'));
		expect([neujahr.jahr, neujahr.vergleich]).toEqual(['2026', '2025 waren es 655,88 €.']);
		const [juni] = [glatt(await ausgaben(anna, null, null, '2026-07-05'))];
		expect(juni.regelmaessig).toHaveLength(1);
	});
	test('ein Jahr, das es nicht gibt, führt zum jüngsten', async () => {
		expect((await seite('1999')).jahr).toBe('2026');
		expect((await seite("2026'; --")).jahr).toBe('2026');
	});
});

test('Über der Ablage steht für dasselbe Jahr dieselbe Zahl, auch wenn Kauf und Rückzahlung in zweien liegen', async () => {
	const papier = (created: string, title: string, betrag: string) => w.ablegen({ title, absender: 'Kabelkiste', art: 'Rechnung', content: 'x', tags: [], created, custom_fields: [{ field: 7, value: betrag }] });
	papier('2025-12-20', 'Rechnung', 'EUR120.00');
	papier('2026-01-08', 'Gutschrift', 'EUR100.00');
	register_neu();
	for (const jahr of ['2025', '2026']) {
		const { summe } = await liste_laden(anna, { ...OHNE_FILTER, zeit: jahr });
		const a = await seite(jahr);
		expect([summe!.betrag.toFixed(2).replace('.', ','), summe!.zahl], jahr).toEqual([a.betrag.replace(/[.\s€]/g, ''), a.zahl]);
	}
	expect((await seite('2025')).betrag).toBe('675,88 €');
});

test('Welche Währung zählt, entscheiden alle Jahre zusammen, hier wie dort', async () => {
	w.dokumente.length = 0;
	const papier = (created: string, betrag: string) => w.ablegen({ title: 'Rechnung', absender: 'Kabelkiste', art: 'Rechnung', content: 'x', tags: [], created, custom_fields: [{ field: 7, value: betrag }] });
	for (const m of ['01', '02', '03', '04']) papier(`2025-${m}-05`, 'EUR10.00');
	const euro = [papier('2026-01-05', 'EUR15.00'), papier('2026-01-20', 'EUR16.00')];
	for (const m of ['02', '03', '04']) papier(`2026-${m}-05`, 'USD30.00');
	register_neu();
	const ablage = async () => glatt((await liste_laden(anna, { ...OHNE_FILTER, zeit: '2026' })).summe);
	expect(await seite('2026')).toMatchObject({ betrag: '31,00 €', dazu: ['90,00 $'] });
	expect(await ablage()).toMatchObject({ betrag: 31, waehrung: 'EUR', dazu: ['90,00 $'] });
	// Ein Jahr ganz ohne sie steht trotzdem zur Wahl.
	w.dokumente = w.dokumente.filter((d) => !euro.includes(d));
	register_neu();
	expect(await seite('2026')).toMatchObject({ jahr: '2026', jahre: ['2026', '2025'], betrag: '0,00 €', dazu: ['90,00 $'] });
});

test('Ein Monat zeigt nur ihn, das Jahr bleibt in den Säulen', async () => {
	const a = await seite('2026', '02');
	expect(a).toMatchObject({ monat: '2026-02', name: 'Februar 2026', betrag: '293,99 €', vergleich: null, regelmaessig: [], dazu: ['20,00 $'] });
	expect(a.saeulen.filter((x) => x.zahl)).toHaveLength(6);
	expect((await seite('2026', '09')).monat).toBeNull();
});

test('Jede Person sieht nur, was sie in Paperless sehen darf', async () => {
	const a = await seite(null, null, ben);
	expect(a.betrag).toBe('283,94 €');
	expect(a.wohin.map((x) => x.name)).toEqual(['Becker', 'Filmkiste']);
});

test('Ohne einen einzigen Betrag bleibt die Seite heil', async () => {
	w.dokumente.length = 0;
	register_neu();
	expect(await seite()).toMatchObject({ jahr: '2026', jahre: [], betrag: '0,00 €', zahl: 0, wohin: [], regelmaessig: [], im_monat: null, vergleich: null });
});
