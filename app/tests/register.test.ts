/** Das Register: was Kvit von jedem Dokument weiß, wie es aktuell bleibt und wer was davon sieht. */
import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { OHNE_FILTER, type Filter } from '#lib/ablage';
import { liste_ganz, liste_laden, liste_weiter, verwandtes } from '#lib/server/ablage';
import * as dok from '#lib/server/dokumente';
import type { Person } from '#lib/server/dokumente';
import { anmelden } from '#lib/server/live';
import { stammdaten } from '#lib/server/paperless';
import { auswahl, besitzer_im_register, betrag_von, gefiltert, register_auffrischen, register_nachziehen, sichtbare, type Eintrag } from '#lib/server/register';
import type { Welt } from '../werkzeuge/probewelt/welt';
import { leeren, person, register_neu, welt_an, welt_aus } from './hilfe';

let w: Welt;
let anna: Person;
let ben: Person;
beforeEach(async () => {
	await leeren();
	w = await welt_an();
	w.themen.push({ id: 10, name: 'Haus' }, { id: 11, name: 'Auto' }, { id: 12, name: 'Rechnung' }, { id: 13, name: 'Geheim' });
	[anna, ben] = [await person('anna'), await person('ben')];
});
afterAll(welt_aus);

const legen = (title: string, mehr: Parameters<Welt['ablegen']>[0] | object = {}) => w.ablegen({ title, content: title, tags: [], absender: 'Becker', art: 'Rechnung', created: '2026-03-05', ...mehr });
const nur = (f: Partial<Filter>): Filter => ({ ...OHNE_FILTER, ...f });
const titel = async (p = anna) => (await sichtbare(p)).liste.map((e) => e.titel);
/** Wie oft sich eine offene Seite neu laden müsste. */
async function meldungen(tun: () => Promise<unknown>) {
	let n = 0;
	const weg = anmelden(() => n++);
	await tun();
	weg();
	return n;
}

describe('bleibt aktuell', () => {
	beforeEach(async () => {
		legen('eins');
		legen('zwei', { created: '2026-04-01' });
		await stammdaten(true);
		register_neu();
		await register_nachziehen();
	});

	test('Neues, Geändertes und Gelöschtes kommt mit dem nächsten Lauf, und offene Seiten erfahren es', async () => {
		expect(await titel()).toEqual(['zwei', 'eins']);
		expect(await meldungen(() => register_nachziehen())).toBe(0);

		legen('drei', { created: '2026-05-01', modified: new Date(Date.now() + 1000).toISOString() });
		expect(await meldungen(() => register_nachziehen())).toBe(1);
		expect(await titel()).toEqual(['drei', 'zwei', 'eins']);

		Object.assign(w.dokumente[0], { title: 'EINS', created: '2026-06-01', modified: new Date(Date.now() + 2000).toISOString() });
		await register_nachziehen();
		expect(await titel()).toEqual(['EINS', 'drei', 'zwei']);

		w.dokumente.splice(1, 1);
		expect(await meldungen(() => register_nachziehen())).toBe(1);
		expect(await titel()).toEqual(['EINS', 'drei']);
	});

	test('was Paperless für viele auf einmal ändert, trägt keinen neuen Zeitpunkt: Das bringt der volle Abgleich', async () => {
		w.dokumente[0].tags = [10];
		await register_nachziehen();
		expect((await sichtbare(anna)).liste.at(-1)!.themen).toEqual([]);
		await register_nachziehen(Date.now() + 6 * 60_000);
		expect((await sichtbare(anna)).liste.at(-1)!.themen).toEqual([10]);
	});

	test('kam mehr dazu, als auf eine Seite passt, fehlt trotzdem nichts', async () => {
		for (let i = 0; i < 70; i++) legen(`viele ${i}`, { modified: new Date(Date.now() + 1000 + i).toISOString() });
		await register_nachziehen();
		expect((await titel()).length).toBe(72);
	});

	test('änderte sich mehr, als auf eine Seite passt, steht trotzdem alles richtig da', async () => {
		for (let i = 0; i < 70; i++) legen(`alt ${i}`);
		register_neu();
		await register_nachziehen();
		w.dokumente.slice(2).forEach((d, i) => Object.assign(d, { title: `neu ${i}`, modified: new Date(Date.now() + 1000 + i).toISOString() }));
		await register_nachziehen();
		expect((await titel()).filter((t) => t.startsWith('alt'))).toEqual([]);
	});

	test('was schon geholt ist, zählt beim nächsten Mal nicht wieder mit, und deshalb lädt es nicht irgendwann jede Minute alles', async () => {
		for (let i = 0; i < 80; i++) legen(`alt ${i}`);
		register_neu();
		await register_nachziehen();
		let alles = 0;
		w.stoerung = (weg) => void (weg.includes('ordering=id') && alles++);
		for (let i = 0; i < 80; i += 10) {
			w.dokumente.slice(i, i + 10).forEach((d, k) => Object.assign(d, { title: `neu ${i + k}`, modified: new Date(Date.now() + 1000 + i + k).toISOString() }));
			await register_nachziehen();
		}
		expect([alles, (await titel()).filter((t) => t.startsWith('neu')).length]).toEqual([0, 80]);
	});

	test('antwortete es beim ersten Mal nicht, erfahren offene Seiten, dass es wieder da ist', async () => {
		register_neu();
		w.gestoert = true;
		await expect(sichtbare(anna)).rejects.toThrow();
		w.gestoert = false;
		expect(await meldungen(() => register_nachziehen())).toBe(1);
		// Sonst lädt es still: Die Seite, die danach fragte, holte sich sonst gleich noch einmal.
		register_neu();
		expect(await meldungen(() => sichtbare(anna))).toBe(0);
	});
	test('ist Paperless weg, bleibt es, wie es war', async () => {
		w.gestoert = true;
		await expect(register_nachziehen()).rejects.toThrow('503');
		await expect(register_nachziehen(Date.now() + 6 * 60_000)).rejects.toThrow('503');
		expect(await titel()).toEqual(['zwei', 'eins']);
	});

	test('zwei Seiten zugleich laden es einmal', async () => {
		register_neu();
		let fragen = 0;
		w.stoerung = (weg) => void (weg.includes('ordering=id') && fragen++);
		await Promise.all([titel(), titel(ben), titel()]);
		expect(fragen).toBe(1);
	});

	test('was Kvit selbst ändert, steht sofort da', async () => {
		w.dokumente[0].title = 'von Kvit';
		await register_auffrischen(w.dokumente[0].id);
		expect(await titel()).toEqual(['zwei', 'von Kvit']);
	});

	test('und verdeckt nicht, was kurz vorher jemand in Paperless an einem anderen geändert hat', async () => {
		Object.assign(w.dokumente[1], { title: 'dort', modified: new Date(Date.now() + 1000).toISOString() });
		Object.assign(w.dokumente[0], { title: 'von Kvit', modified: new Date(Date.now() + 2000).toISOString() });
		await register_auffrischen(w.dokumente[0].id);
		await register_nachziehen();
		expect(await titel()).toEqual(['dort', 'von Kvit']);
	});
});

describe('wer was sieht', () => {
	test('Fremdes nie, auch nicht den Namen, und ein Konto ohne Namen sperrt für alle', async () => {
		legen('für alle');
		legen('nur anna', { owner: 3, tags: [13], absender: 'Kanzlei Roth' });
		legen('niemand', { owner: 77 });
		await stammdaten(true);
		register_neu();
		expect([await titel(anna), await titel(ben)]).toEqual([['nur anna', 'für alle'], ['für alle']]);
		const von = async (p: Person) => {
			const l = await liste_laden(p, OHNE_FILTER);
			return [l.auswahl.absender.map((x) => x.name), l.auswahl.thema.map((x) => x.name)];
		};
		expect([await von(anna), await von(ben)]).toEqual([[['Becker', 'Kanzlei Roth'], ['Geheim']], [['Becker'], []]]);
		expect(await Promise.all(w.dokumente.map((d) => besitzer_im_register(d.id)))).toEqual([null, 'anna', 'konto-77']);
		expect(await besitzer_im_register(4711)).toBeUndefined();
	});
});

test('Was Kvit selbst gelesen oder jemand berichtigt hat, gilt sofort, nicht erst, wenn Paperless es einträgt', async () => {
	await dok.aufnehmen();
	const d = legen('Rechnung', { added: new Date().toISOString() });
	await dok.aufnehmen();
	await stammdaten(true);
	register_neu();
	const zeile = async () => (await liste_laden(anna, OHNE_FILTER)).zeilen.find((x) => x.id === d.id)!.betrag;
	expect(await zeile()).toBeNull();
	await dok.berichtigen(d.id, { betrag: 53.13 }, anna);
	// In Paperless steht noch nichts davon: Die Warteschlange dort kommt erst später dazu.
	d.custom_fields = [];
	expect((await zeile())?.replace(/\s/g, ' ')).toBe('53,13 €');
	// Wird daraus dort eine Lohnabrechnung, ist der Betrag weg.
	Object.assign(d, { document_type: 5, modified: new Date(Date.now() + 5000).toISOString() });
	await register_nachziehen();
	expect(await zeile()).toBeNull();
});

test('Der Betrag kommt aus dem Feld, sonst aus dem Titel, und zum Lohn nie', () => {
	const st = { felder: new Map([['Betrag', { id: 7, art: 'monetary' }]]) };
	const von = (title: string, value: unknown, art = 'Rechnung') => betrag_von({ title, custom_fields: value === undefined ? [] : [{ field: 7, value }] }, art, st);
	expect(von('Rechnung (9,99 €)', 'EUR53.13')).toEqual({ betrag: 53.13, waehrung: 'EUR' });
	expect([von('x', 'USD5.00'), von('x', '12.5'), von('Gutschrift', 'EUR-30.00')]).toEqual([{ betrag: 5, waehrung: 'USD' }, { betrag: 12.5, waehrung: 'EUR' }, { betrag: -30, waehrung: 'EUR' }]);
	expect([von('Rechnung (9,99 €)', undefined), von('Rechnung (9,99 €)', null)]).toEqual([{ betrag: 9.99, waehrung: 'EUR' }, { betrag: 9.99, waehrung: 'EUR' }]);
	expect(von('Rechnung', undefined)).toBeNull();
	expect(von('Lohn Mai (2.540,18 €)', 'EUR2540.18', 'Lohnabrechnung')).toBeNull();
});

describe('eingrenzen', () => {
	const papiere: Eintrag[] = [
		{ id: 5, titel: 'a', absender: 1, art: 1, datum: '2026-03-05', themen: [10], besitzer: null, seiten: 1, geld: null },
		{ id: 4, titel: 'b', absender: 1, art: 2, datum: '2026-01-02', themen: [], besitzer: null, seiten: 1, geld: null },
		{ id: 3, titel: 'c', absender: 2, art: 1, datum: '2025-12-31', themen: [10, 11], besitzer: null, seiten: 1, geld: null },
		{ id: 2, titel: 'd', absender: null, art: null, datum: '2025-03-01', themen: [12], besitzer: null, seiten: 1, geld: null },
		{ id: 1, titel: 'e', absender: 99, art: 88, datum: '1998-07-01', themen: [], besitzer: null, seiten: 1, geld: null }
	];
	const s = { absender: new Map([[1, 'Zoo'], [2, 'Ärzte'], [3, 'Leer']]), arten: new Map([[1, 'Rechnung'], [2, 'Brief']]), themen: new Map([[10, 'Haus'], [11, 'Auto'], [12, 'Rechnung']]) } as never;
	const ids = (f: Partial<Filter>) => gefiltert(papiere, nur(f), s).map((e) => e.id).join();

	test('jedes Merkmal für sich und alle zusammen', () => {
		expect([ids({}), ids({ absender: 1 }), ids({ art: 'typ-1' }), ids({ art: 'rechnungen' }), ids({ zeit: '2025' }), ids({ zeit: '2025-03' }), ids({ thema: 10 })]).toEqual(['5,4,3,2,1', '5,4', '5,3', '5,3', '3,2', '2', '5,3']);
		expect(ids({ absender: 1, art: 'typ-1', zeit: '2026', thema: 10 })).toBe('5');
		expect([ids({ absender: 0 }), ids({ art: 'typ-0' })]).toEqual(['2', '2']);
		// Gibt es nicht: nichts, nicht alles.
		expect([ids({ art: 'typ-77' }), ids({ art: 'lohn' }), ids({ absender: 4711 }), ids({ thema: 9 })]).toEqual(['', '', '', '']);
	});

	test('die Zahl hinter jedem Namen ist, was dann übrig bleibt', () => {
		for (const f of [{}, { zeit: '2026' }, { thema: 10 }, { absender: 1, zeit: '2026' }]) {
			const w = auswahl(papiere, nur(f), s);
			for (const m of ['absender', 'art', 'zeit', 'thema'] as const) {
				for (const x of w[m]) expect(gefiltert(papiere, nur({ ...f, [m]: m === 'absender' || m === 'thema' ? Number(x.wert) : x.wert }), s).length, `${JSON.stringify(f)} ${m} ${x.name}`).toBe(x.zahl);
			}
		}
	});

	test('was schon gewählt ist, lässt sich gegen alles andere tauschen', () => {
		const namen = (f: Partial<Filter>, m: 'zeit' | 'absender' | 'thema' | 'art') => auswahl(papiere, nur(f), s)[m].map((x) => x.name);
		expect(namen({ zeit: '2026' }, 'zeit')).toEqual(['2026', '2025', '1998']);
		expect(namen({ absender: 1 }, 'absender')).toHaveLength(4);
		expect(namen({ thema: 11 }, 'thema')).toEqual(['Auto', 'Haus']);
		// Die anderen richten sich danach.
		expect(namen({ zeit: '2026' }, 'absender')).toEqual(['Zoo']);
	});

	test('Absender von A bis Z, Arten nach Menge, das jüngste Jahr zuerst, „Ohne …“ am Ende', () => {
		const w = auswahl(papiere, OHNE_FILTER, s);
		expect(w.absender.map((x) => x.name)).toEqual(['Ärzte', 'Unbekannt', 'Zoo', 'Ohne Absender']);
		expect(w.art.map((x) => x.name)).toEqual(['Rechnung', 'Brief', 'Unbekannter Typ', 'Ohne Art']);
		expect(w.zeit.map((x) => x.name)).toEqual(['2026', '2025', '1998']);
		// Ein Tag, der heißt wie eine Art, sagt nichts Neues.
		expect(w.thema.map((x) => x.name)).toEqual(['Auto', 'Haus']);
	});
});

describe('eine Liste', () => {
	test('fünfzig auf einmal, der Rest beim Rollen, jedes genau einmal', async () => {
		for (let i = 0; i < 120; i++) legen(`d${i}`, { created: `2026-${String((i % 12) + 1).padStart(2, '0')}-10` });
		await stammdaten(true);
		register_neu();
		const eins = await liste_laden(anna, OHNE_FILTER);
		const [zwei, drei] = [await liste_weiter(anna, OHNE_FILTER, 2), await liste_weiter(anna, OHNE_FILTER, 3)];
		expect([eins, zwei, drei].map((x) => [x.zeilen.length, x.weiter])).toEqual([[50, true], [50, true], [20, false]]);
		expect(new Set([...eins.zeilen, ...zwei.zeilen, ...drei.zeilen].map((z) => z.id)).size).toBe(120);
		expect((await liste_weiter(anna, OHNE_FILTER, 4)).zeilen).toEqual([]);
		expect(eins.zeilen[0].gruppe).toBe('2026-12');
	});

	test('liegt je Monat kaum etwas, steht es unter dem Jahr, auf jeder Seite gleich', async () => {
		for (let i = 0; i < 72; i++) legen(`d${i}`, { created: `${2021 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}-10` });
		await stammdaten(true);
		register_neu();
		expect(new Set((await liste_laden(anna, OHNE_FILTER)).zeilen.map((z) => z.gruppe.length))).toEqual(new Set([4]));
		expect(new Set((await liste_weiter(anna, OHNE_FILTER, 2)).zeilen.map((z) => z.gruppe))).toEqual(new Set(['2022', '2021']));
	});

	test('„Alle“ nennt sie alle, bei zu vielen nur, wie viele', async () => {
		for (let i = 0; i < 201; i++) legen(`d${i}`, i < 60 ? { tags: [10] } : {});
		await stammdaten(true);
		register_neu();
		expect(await liste_ganz(anna, OHNE_FILTER)).toEqual({ zahl: 201, dokumente: [] });
		expect((await liste_ganz(anna, nur({ thema: 10 }))).dokumente).toHaveLength(60);
	});

	test('was noch dazugehört: alles vom selben Absender, auch über einen Zahlungsdienst, und die Themen', async () => {
		const a = legen('Rechnung 1', { absender: 'Filmkiste GmbH', tags: [10, 12] });
		legen('PayPal: Filmkiste (12,99 €)', { absender: 'PayPal', art: 'Beleg' });
		legen('Haus', { tags: [10] });
		await stammdaten(true);
		register_neu();
		expect(await verwandtes(anna, a.id)).toEqual({ absender: { schluessel: 'filmkiste', name: 'Filmkiste GmbH', zahl: 2 }, themen: [{ wert: '10', name: 'Haus', zahl: 2 }] });
		expect(await verwandtes(ben, 4711)).toEqual({ absender: null, themen: [] });
	});
});

test('ein eben angelegter Absender steht auch nach dem vollen Laden gleich beim Namen da', async () => {
	vi.useRealTimers();
	const d = legen('neu');
	w.absender.push({ id: 60, name: 'Seilbahn' });
	d.correspondent = 60;
	register_neu();
	expect((await liste_laden(anna, OHNE_FILTER)).zeilen[0].name).toBe('Seilbahn');
});
