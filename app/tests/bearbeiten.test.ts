/** Was ein Mensch an Dokumenten ändert, auch an solchen von vor Kvit: Angaben, Themen, Papierkorb. */
import { readFileSync } from 'node:fs';
import { afterAll, afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { OHNE_FILTER } from '#lib/ablage';
import { liste_laden } from '#lib/server/ablage';
import { aus_dem_papierkorb, berichtigen, GEDULD_MS, in_den_papierkorb, themen_setzen, themen_von } from '#lib/server/bearbeiten';
import * as dok from '#lib/server/dokumente';
import { neue_melden } from '#lib/server/melden';
import { eigenes_vergessen, in_den_papierkorb as pl_wegwerfen, stammdaten } from '#lib/server/paperless';
import { BEDENKZEIT_MS, im_papierkorb, weglegen } from '#lib/server/papierkorb';
import { betrag_hier, register_nachziehen, sichtbare } from '#lib/server/register';
import { offen_gruppen } from '#lib/server/zeilen';
import { paperless_zugang, zugang_sichern } from '#lib/server/zugang';
import { IBANS, LEER, type Dok, type Welt } from '../werkzeuge/probewelt/welt';
import { umgebung_setzen } from './umgebung';
import { gegenstelle, leeren, person, postfach, register_neu, welt_an, welt_aus } from './hilfe';

let w: Welt;
let anna: dok.Person;
let ben: dok.Person;
let alt: Dok;
beforeEach(async () => {
	await leeren();
	w = await welt_an();
	w.felder.push({ id: 7, name: 'Betrag', data_type: 'monetary' }, { id: 8, name: 'Garantie bis', data_type: 'date' });
	w.themen.push({ id: 10, name: 'Haus' }, { id: 11, name: 'Auto' });
	alt = w.ablegen({ title: 'Rechnung 1', absender: 'Becker', art: 'Rechnung', content: 'x', tags: [10], created: '2024-05-01', custom_fields: [{ field: 7, value: 'USD12.00' }, { field: 8, value: '2027-01-01' }] });
	[anna, ben] = [await person('anna'), await person('ben')];
	await stammdaten(true);
	await dok.aufnehmen();
	register_neu();
});
afterEach(() => vi.useRealTimers());
afterAll(welt_aus);
/** Liefert den Auftrag für „Rückgängig“ und wie viele es sind. */
const weg = async (ids: number[], p = anna) => (await in_den_papierkorb(ids, p)) ?? { auftrag: '', zahl: 0 };
const eintrag = async (id: number, p = anna) => (await sichtbare(p)).liste.find((e) => e.id === id);

describe('Angaben eines Dokuments von vor Kvit', () => {
	test('gehen nach Paperless und stehen sofort in der Ablage', async () => {
		expect(await berichtigen(alt.id, { titel: 'Inspektion', absender: 'Autohaus Neu', art: 'Beleg', datum: '2024-06-02' }, anna)).toBe(true);
		expect(alt).toMatchObject({ title: 'Inspektion', created: '2024-06-02', document_type: 2 });
		expect(w.absender.find((a) => a.id === alt.correspondent)!.name).toBe('Autohaus Neu');
		expect((await liste_laden(anna, OHNE_FILTER)).zeilen[0]).toMatchObject({ name: 'Autohaus Neu', unter: 'Inspektion' });
	});
	test('der Betrag behält seine Währung, und die anderen Felder bleiben', async () => {
		await berichtigen(alt.id, { betrag: 13.5 }, anna);
		expect(alt.custom_fields).toEqual([{ field: 8, value: '2027-01-01' }, { field: 7, value: 'USD13.50' }]);
		expect((await eintrag(alt.id))!.geld).toEqual({ betrag: 13.5, waehrung: 'USD' });
		await berichtigen(alt.id, { betrag: null }, anna);
		expect(alt.custom_fields).toEqual([{ field: 8, value: '2027-01-01' }]);
	});
	test('einen Betrag löschen: Er ist auch in der Ablage weg, gleich und nach dem nächsten Abgleich', async () => {
		const neu = w.ablegen({ title: 'Rechnung 7', absender: 'Becker', art: 'Rechnung', content: 'x', tags: [], added: new Date().toISOString(), custom_fields: [{ field: 7, value: 'EUR15.00' }] });
		await dok.aufnehmen();
		register_neu();
		await dok.berichtigen(neu.id, { betrag: 15 }, anna);
		expect((await eintrag(neu.id))!.geld).toEqual({ betrag: 15, waehrung: 'EUR' });
		// Paperless trägt es erst später ein: Hinter seiner Warteschlange steht so lange noch der alte.
		w.schlange = [];
		expect(await berichtigen(neu.id, { betrag: null }, anna)).toBe(true);
		expect([neu.custom_fields.length, (await eintrag(neu.id))!.geld]).toEqual([1, null]);
		// Auch wenn Kvit das Dokument inzwischen aus einem anderen Grund neu holt.
		await themen_setzen([neu.id], { dazu: [11], weg: [], neu: null }, anna);
		expect([(await eintrag(neu.id))!.themen, (await eintrag(neu.id))!.geld]).toEqual([[11], null]);
		for (const tun of w.schlange) tun();
		await themen_setzen([neu.id], { dazu: [10], weg: [], neu: null }, anna);
		expect((await eintrag(neu.id))!.geld).toBeNull();
		// Trägt danach jemand in Paperless wieder einen ein, gilt der, auch derselbe.
		neu.custom_fields = [{ field: 7, value: 'EUR15.00' }];
		await themen_setzen([neu.id], { dazu: [], weg: [10], neu: null }, anna);
		expect((await eintrag(neu.id))!.geld).toEqual({ betrag: 15, waehrung: 'EUR' });
		neu.custom_fields = [];
		register_neu();
		expect((await eintrag(neu.id))!.geld).toBeNull();
	});
	test('fand Kvit selbst keinen, gilt der aus Paperless: Er lässt sich berichtigen und löschen und behält seine Währung', async () => {
		for (const [betrag, felder] of [[16, [{ field: 7, value: 'USD16.00' }]], [null, []]] as const) {
			const neu = w.ablegen({ title: 'Rechnung 7', absender: 'Becker', art: 'Rechnung', content: 'x', tags: [], added: new Date().toISOString(), custom_fields: [{ field: 7, value: 'USD15.00' }] });
			await dok.aufnehmen();
			register_neu();
			expect([(await dok.eines(neu.id, anna))!.betrag, (await eintrag(neu.id))!.geld]).toEqual([null, { betrag: 15, waehrung: 'USD' }]);
			expect(await berichtigen(neu.id, { betrag }, anna)).toBe(true);
			expect([neu.custom_fields, (await eintrag(neu.id))!.geld]).toEqual([felder, betrag && { betrag, waehrung: 'USD' }]);
		}
	});
	test('steht der Betrag auch im Titel, käme er von dort gleich wieder: Dann sagt Kvit das', async () => {
		const neu = w.ablegen({ title: 'Rechnung (15,00 €)', absender: 'Becker', art: 'Rechnung', content: 'x', tags: [], added: new Date().toISOString() });
		alt.title = 'Rechnung 12,00 €';
		await dok.aufnehmen();
		register_neu();
		await dok.berichtigen(neu.id, { betrag: 15 }, anna);
		for (const d of [neu, alt]) await expect(berichtigen(d.id, { titel: d.title, betrag: null }, anna), d.title).rejects.toThrow('auch im Titel');
		for (const d of [neu, alt]) {
			expect(await berichtigen(d.id, { titel: 'Rechnung', betrag: null }, anna)).toBe(true);
			expect((await eintrag(d.id))!.geld).toBeNull();
		}
		// Auch wenn Kvit ihn nicht übernommen hat: Zu sehen ist er trotzdem. Wer etwas anderes ändert, hört davon nichts.
		const dritter = w.ablegen({ title: 'Brief 9,00 €', content: 'x', tags: [], added: new Date().toISOString() });
		await dok.aufnehmen();
		register_neu();
		await expect(berichtigen(dritter.id, { betrag: null }, anna)).rejects.toThrow('auch im Titel');
		expect(await berichtigen(dritter.id, { titel: 'Brief 9,00 €', datum: '2026-02-02' }, anna)).toBe(true);
	});
	test('ohne Feld für den Betrag sagt Kvit das, statt Erfolg zu melden', async () => {
		umgebung_setzen({ FELD_BETRAG: null });
		await expect(berichtigen(alt.id, { titel: 'Neu', betrag: 33 }, anna)).rejects.toThrow('kein Feld für den Betrag');
		expect(alt.title).toBe('Rechnung 1');
		umgebung_setzen();
	});
	test('zu Vertraulichem nennt Kvit keinen: Dann lässt er sich auch nicht überschreiben', async () => {
		const neuer = w.ablegen({ title: 'Lohn Juni', art: 'Lohnabrechnung', content: 'x', tags: [], added: new Date().toISOString() });
		alt.document_type = neuer.document_type;
		for (const d of [alt, neuer]) d.custom_fields = [{ field: 7, value: 'CHF900.00' }];
		await stammdaten(true);
		await dok.aufnehmen();
		register_neu();
		expect([(await eintrag(alt.id))!.geld, (await dok.eines(neuer.id, anna))!.betrag]).toEqual([null, null]);
		for (const d of [alt, neuer]) {
			await expect(berichtigen(d.id, { betrag: 950 }, anna), d.title).rejects.toThrow('keinen Betrag');
			expect(d.custom_fields).toEqual([{ field: 7, value: 'CHF900.00' }]);
			// Alles andere schon. Und war nur die Art falsch, geht danach auch der Betrag.
			expect(await berichtigen(d.id, { art: 'Rechnung' }, anna)).toBe(true);
			expect(await berichtigen(d.id, { betrag: 950 }, anna)).toBe(true);
		}
		for (const d of [alt, neuer]) expect(d.custom_fields, d.title).toEqual([{ field: 7, value: 'CHF950.00' }]);
	});
	test('auch wenn in Paperless eben erst jemand die Art umbenannt hat', async () => {
		await eintrag(alt.id);
		w.arten.find((a) => a.id === alt.document_type)!.name = 'Gehaltsabrechnung';
		await stammdaten(true);
		await expect(berichtigen(alt.id, { betrag: 950 }, anna)).rejects.toThrow('keinen Betrag');
		expect(alt.custom_fields[0].value).toBe('USD12.00');
	});
	test('klappt nur das Auffrischen danach nicht, ist es trotzdem gesichert, und Kvit sagt nichts anderes', async () => {
		const neu = w.ablegen({ title: 'Scan', content: 'x', tags: [], added: new Date().toISOString() });
		await dok.aufnehmen();
		register_neu();
		await eintrag(neu.id);
		w.gestoert = true;
		expect(await berichtigen(neu.id, { betrag: 22 }, anna)).toBe(true);
		w.gestoert = false;
		expect((await eintrag(neu.id))!.geld).toEqual({ betrag: 22, waehrung: 'EUR' });
		// Auch gleich nach einem Neustart, wenn Kvit den Bestand noch gar nicht kennt.
		register_neu();
		w.gestoert = true;
		expect(await berichtigen(neu.id, { betrag: 23 }, anna)).toBe(true);
		await expect(berichtigen(alt.id, { betrag: 23 }, anna)).rejects.toThrow('Paperless');
		w.gestoert = false;
		w.stoerung = (weg, methode) => (methode === 'GET' && weg.includes(`id__in=${alt.id}&`) && alt.title === 'Neu' ? 503 : undefined);
		expect(await berichtigen(alt.id, { titel: 'Neu' }, anna)).toBe(true);
		expect(alt.title).toBe('Neu');
	});
	test('was gleich bleibt, geht nicht hinaus', async () => {
		w.aenderungen.length = 0;
		await berichtigen(alt.id, { titel: ' Rechnung 1 ', absender: 'Becker', art: 'Rechnung', datum: '2024-05-01', betrag: 12 }, anna);
		expect(w.aenderungen).toEqual([]);
	});
	test('Fremdes nicht', async () => {
		alt.owner = 3;
		await stammdaten(true);
		register_neu();
		expect(await berichtigen(alt.id, { titel: 'von Ben' }, ben)).toBe(false);
		expect(alt.title).toBe('Rechnung 1');
	});
});

describe('Der Betrag eines Dokuments, das Kvit selbst führt', () => {
	const rechnung = async (mehr: object = {}) => {
		const d = w.ablegen({ title: 'Rechnung 7', absender: 'Becker', art: 'Rechnung', content: 'x', tags: [], added: new Date(Date.now() - 5 * 60_000).toISOString(), custom_fields: [{ field: 7, value: 'CHF900.00' }], ...mehr });
		await stammdaten(true);
		await dok.aufnehmen();
		register_neu();
		return d;
	};
	const hier = async (id: number) => betrag_hier((await dok.eines(id, anna))!);
	test('vor dem ersten Lesen berichtigt, behält danach auch die Währung', async () => {
		const d = await rechnung({ content: `Rechnung 910,00\nBitte überweisen Sie auf ${IBANS.feger}`, fund: { ...LEER, kurz: 'Rechnung', zahlweise: 'ueberweisen', betrag: 910, waehrung: 'EUR', zahlung_wortlaut: 'überweisen', iban: IBANS.feger } });
		await eintrag(d.id);
		await berichtigen(d.id, { betrag: 910 }, anna);
		await dok.wartende_lesen();
		expect(await dok.eines(d.id, anna)).toMatchObject({ stand: 'gelesen', betrag: 910, waehrung: 'CHF' });
		expect(d.custom_fields).toEqual([{ field: 7, value: 'CHF910.00' }]);
	});
	test('steht auch unter „Offen“, wenn ihn nur Paperless kennt', async () => {
		const d = await rechnung();
		await eintrag(d.id);
		await dok.wartende_lesen();
		await dok.wieder_oeffnen(d.id, anna);
		const [zeile] = (await offen_gruppen(await dok.offene(anna), anna)).flatMap((g) => g.zeilen);
		expect([(await dok.eines(d.id, anna))!.betrag, zeile.geld]).toEqual([null, { betrag: 900, waehrung: 'CHF' }]);
	});
	test('wird in Paperless ein Lohn daraus, nennt Kvit ihn nicht mehr, auch ehe es die neue Art selbst eingetragen hat', async () => {
		const d = await rechnung({ added: '2026-01-02T09:00:00Z' });
		await dok.wartende_lesen();
		expect(await hier(d.id)).toEqual({ geld: null, nennen: false });
		await eintrag(d.id);
		expect(await hier(d.id)).toEqual({ geld: { betrag: 900, waehrung: 'CHF' }, nennen: true });
		w.ablegen({ title: 'Lohn', art: 'Lohnabrechnung', content: 'x', tags: [], owner: 4 });
		await stammdaten(true);
		Object.assign(d, { document_type: w.dokumente.at(-1)!.document_type, modified: new Date(Date.now() + 1000).toISOString() });
		await register_nachziehen();
		expect([(await dok.eines(d.id, anna))!.art, await hier(d.id)]).toEqual(['Rechnung', { geld: null, nennen: false }]);
		await expect(berichtigen(d.id, { betrag: 950 }, anna)).rejects.toThrow('keinen Betrag');
		expect(d.custom_fields).toEqual([{ field: 7, value: 'CHF900.00' }]);
	});
	test('nimmt in Paperless jemand das Dokument für sich, sieht die andere Person den neuen auch keinen Augenblick lang', async () => {
		const d = await rechnung({ custom_fields: [] });
		await eintrag(d.id);
		Object.assign(d, { owner: 3, custom_fields: [{ field: 7, value: 'EUR123.45' }], modified: new Date(Date.now() + 1000).toISOString() });
		await register_nachziehen();
		// Bis Kvit den Besitzer selbst eingetragen hat, steht das Dokument noch für alle da.
		expect([(await dok.eines(d.id, ben))?.id, await hier(d.id)]).toEqual([d.id, { geld: null, nennen: false }]);
		await dok.nachziehen();
		expect([await dok.eines(d.id, ben), (await hier(d.id)).geld]).toEqual([null, { betrag: 123.45, waehrung: 'EUR' }]);
	});
	test('wer in Paperless eben erst ein Konto bekam, sieht den eigenen', async () => {
		const d = await rechnung();
		await eintrag(d.id);
		w.konten.push({ id: 9, username: 'cleo' });
		Object.assign(d, { owner: 9, modified: new Date(Date.now() + 1000).toISOString() });
		await register_nachziehen();
		await dok.nachziehen();
		const cleo = (await dok.eines(d.id, await person('cleo')))!;
		expect([cleo.besitzer, betrag_hier(cleo).geld]).toEqual(['cleo', { betrag: 900, waehrung: 'CHF' }]);
	});
	test('solange Kvit nicht weiß, ob in Paperless einer steht, trägt es keinen ein', async () => {
		const d = await rechnung();
		await dok.wartende_lesen();
		w.gestoert = true;
		await expect(berichtigen(d.id, { betrag: 950 }, anna)).rejects.toThrow('Paperless');
		// Alles, was Kvit selbst führt, geht trotzdem.
		expect(await berichtigen(d.id, { faellig: '2027-01-15' }, anna)).toBe(true);
		w.gestoert = false;
		expect(await hier(d.id)).toEqual({ geld: null, nennen: false });
	});
});

describe('Bricht die Antwort ab, während Kvit in Paperless etwas anlegt', () => {
	/** `legt_an`: Paperless hat es noch geschafft, nur die Antwort kam nicht ganz an. */
	const abbruch = (weg: string, legt_an: boolean) => {
		const sonst = globalThis.fetch;
		vi.stubGlobal('fetch', async (...[ziel, wie]: Parameters<typeof fetch>) => {
			if (wie?.method !== 'POST' || !String(ziel).includes(weg)) return sonst(ziel, wie);
			if (legt_an) await (await sonst(ziel, wie)).text();
			return new Response('{"id":');
		});
	};
	afterEach(() => vi.unstubAllGlobals());
	test('gibt es den Absender trotzdem, gilt er, sonst bleibt der bisherige', async () => {
		const bisher = alt.correspondent;
		abbruch('/api/correspondents/', false);
		await expect(berichtigen(alt.id, { absender: 'Autohaus Neu' }, anna)).rejects.toThrow('unvollständig');
		expect(alt.correspondent).toBe(bisher);
		vi.unstubAllGlobals();
		abbruch('/api/correspondents/', true);
		expect(await berichtigen(alt.id, { absender: 'Autohaus Neu' }, anna)).toBe(true);
		expect(w.absender.find((a) => a.id === alt.correspondent)!.name).toBe('Autohaus Neu');
	});
	test('ebenso ein Thema', async () => {
		abbruch('/api/tags/', false);
		await expect(themen_setzen([alt.id], { dazu: [], weg: [], neu: 'Garten' }, anna)).rejects.toThrow('unvollständig');
		vi.unstubAllGlobals();
		abbruch('/api/tags/', true);
		expect(await themen_setzen([alt.id], { dazu: [], weg: [], neu: 'Garten' }, anna)).toBe(1);
		expect(alt.tags).toEqual([10, w.themen.find((t) => t.name === 'Garten')!.id]);
	});
});

describe('Themen', () => {
	test('eins dazu, eins weg, bei mehreren zugleich, der Posteingang bleibt', async () => {
		const b = w.ablegen({ title: 'Zwei', content: 'x', tags: [2, 11] });
		register_neu();
		expect(await themen_von([alt.id, b.id], anna)).toEqual({ dokumente: 2, themen: [{ wert: '11', name: 'Auto', zahl: 1 }, { wert: '10', name: 'Haus', zahl: 1 }] });
		expect(await themen_setzen([alt.id, b.id], { dazu: [10], weg: [11], neu: null }, anna)).toBe(2);
		expect([alt.tags, b.tags]).toEqual([[10], [2, 10]]);
		expect((await eintrag(b.id))!.themen).toEqual([10]);
	});
	test('ein neues legt Kvit an, ein vorhandenes in anderer Schreibweise nicht noch einmal', async () => {
		await themen_setzen([alt.id], { dazu: [], weg: [], neu: ' Garten ' }, anna);
		await themen_setzen([alt.id], { dazu: [], weg: [], neu: 'AUTO' }, anna);
		expect(w.themen.map((t) => t.name)).toEqual(['Haus', 'Auto', 'Garten']);
		expect(alt.tags).toEqual([10, 12, 11]);
	});
	test('eins, das wie eine Art heißt, nicht: Kvit blendet solche aus, und es wäre nirgends mehr zu sehen', async () => {
		await expect(themen_setzen([alt.id], { dazu: [11], weg: [], neu: 'rechnung' }, anna)).rejects.toThrow('„rechnung“ gibt es schon als Art');
		expect([w.themen.length, alt.tags]).toEqual([2, [10]]);
	});
	test('von einem Thema, das nur anderen etwas sagt, steht auch der Name nicht da', async () => {
		w.themen.push({ id: 13, name: 'Scheidung' });
		w.ablegen({ title: 'Anna', content: 'x', tags: [13], owner: 3 });
		await stammdaten(true);
		register_neu();
		const namen = async (p: dok.Person) => (await themen_von([alt.id], p)).themen.map((t) => t.name);
		expect([await namen(anna), await namen(ben)]).toEqual([['Haus', 'Scheidung'], ['Haus']]);
	});
	test('klappt es bei einem nicht, gilt der Rest, und die Zahl sagt es', async () => {
		const b = w.ablegen({ title: 'Zwei', content: 'x', tags: [] });
		register_neu();
		w.stoerung = (weg, methode) => (methode === 'PATCH' && weg.includes(`/${b.id}/`) ? 500 : undefined);
		expect(await themen_setzen([alt.id, b.id], { dazu: [11], weg: [], neu: null }, anna)).toBe(1);
		expect([alt.tags, b.tags]).toEqual([[10, 11], []]);
		// Bei keinem: Dann ist es ein Fehler.
		await expect(themen_setzen([b.id], { dazu: [11], weg: [], neu: null }, anna)).rejects.toThrow('500');
	});
	test('solange die KI von Paperless daran arbeitet, lässt Kvit es in Ruhe', async () => {
		// Auch bei einem, das Kvit selbst führt: Sonst ersetzte ihr Titel gleich den, den jemand einträgt.
		const neu = w.ablegen({ title: 'Scan', content: 'x', tags: [], added: new Date().toISOString() });
		await dok.aufnehmen();
		register_neu();
		w.ki_laeuft.add(alt.id).add(neu.id);
		await expect(themen_setzen([alt.id], { dazu: [11], weg: [], neu: null }, anna)).rejects.toThrow('arbeitet noch');
		for (const d of [alt, neu]) await expect(berichtigen(d.id, { titel: 'Neu', betrag: 5 }, anna), d.title).rejects.toThrow('arbeitet noch');
		expect([alt.tags, alt.title, neu.title]).toEqual([[10], 'Rechnung 1', 'Scan']);
		// Die Frist steht nur in Kvit und kommt dort später an.
		expect(await berichtigen(neu.id, { faellig: '2027-01-05' }, anna)).toBe(true);
		w.ki_laeuft.clear();
		expect(await themen_setzen([alt.id], { dazu: [11], weg: [], neu: null }, anna)).toBe(1);
		expect(await berichtigen(alt.id, { titel: 'Rechnung eins' }, anna)).toBe(true);
		// Beginnt sie gleich danach, gilt die Antwort von eben nicht mehr.
		w.ki_laeuft.add(alt.id);
		await expect(berichtigen(alt.id, { titel: 'Neu' }, anna)).rejects.toThrow('arbeitet noch');
	});
	test('bei vielen auf einmal fragt Kvit nicht für jedes einzeln, ob die KI daran arbeitet', async () => {
		const viele = Array.from({ length: 12 }, (_, i) => w.ablegen({ title: `Alt ${i}`, content: 'x', tags: [] }).id);
		register_neu();
		let fragen = 0;
		w.stoerung = (weg) => void (weg.includes('apply_ai_suggestions') && fragen++);
		expect(await themen_setzen(viele, { dazu: [11], weg: [], neu: null }, anna)).toBe(12);
		// Je Antwort zwei Fragen: Was wartet, was läuft.
		expect(fragen).toBeLessThanOrEqual(4);
	});
	test('ändern zwei zugleich dasselbe Dokument, geht keins verloren', async () => {
		w.themen.push({ id: 12, name: 'Garten' }, { id: 13, name: 'Reise' });
		await stammdaten(true);
		// Eine echte Antwort braucht einen Moment, und genau dann käme der andere dazwischen.
		w.unterwegs = (weg) => (weg.startsWith('/api/documents/') ? new Promise((r) => setTimeout(r, 5)) : undefined);
		await Promise.all([11, 12, 13].map((t, i) => themen_setzen([alt.id], { dazu: [t], weg: [], neu: null }, i % 2 ? ben : anna)));
		w.unterwegs = undefined;
		expect([...alt.tags].sort()).toEqual([10, 11, 12, 13]);
	});
	test('beginnt die KI, während eine Änderung noch auf die davor wartet, schreibt auch die nicht mehr', async () => {
		w.unterwegs = async (weg, methode) => {
			if (methode !== 'PATCH' || !weg.includes(`/${alt.id}/`)) return;
			w.ki_laeuft.add(alt.id);
			await new Promise((r) => setTimeout(r, 10));
		};
		const beide = await Promise.allSettled([themen_setzen([alt.id], { dazu: [11], weg: [], neu: null }, anna), berichtigen(alt.id, { titel: 'Von Ben' }, ben)]);
		w.unterwegs = undefined;
		// Welche zuerst dran war, ist gleich: Die andere ließ es sein.
		expect(beide.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
		expect([alt.title === 'Von Ben', alt.tags.includes(11)].filter(Boolean)).toHaveLength(1);
	});
	describe('hakt jemand zugleich ab, kommt das Dokument nicht in den Posteingang zurück', () => {
		let neu: Dok;
		beforeEach(async () => {
			neu = w.ablegen({ title: 'Brief', content: 'x', added: new Date().toISOString() });
			await dok.aufnehmen();
			register_neu();
		});
		const abhaken = () => Promise.all([anna, ben].map((p) => dok.gesehen_setzen([neu.id], true, p)));
		const danach = async () => {
			await dok.nachziehen();
			return [neu.tags.includes(2), await dok.ist_gesehen(neu.id, anna), await dok.ist_gesehen(neu.id, ben)];
		};
		test('steht das Abhaken in Paperless noch in der Warteschlange', async () => {
			w.schlange = [];
			await abhaken();
			await themen_setzen([neu.id], { dazu: [11], weg: [], neu: null }, anna);
			expect(neu.tags).toEqual([11]);
			for (const tun of w.schlange) tun();
			expect(await danach()).toEqual([false, true, true]);
		});
		test('geschieht es, während die Themen schon unterwegs sind', async () => {
			// Die alte Liste ist schon abgeschickt und kommt erst an, wenn das Eingangs-Tag bereits weg ist.
			const echt = globalThis.fetch;
			const spaet = vi.spyOn(globalThis, 'fetch').mockImplementation(async (...a) => {
				if (a[1]?.method === 'PATCH') await abhaken();
				return echt(...a);
			});
			await themen_setzen([neu.id], { dazu: [11], weg: [], neu: null }, anna);
			spaet.mockRestore();
			expect(neu.tags).toEqual([11]);
			expect(await danach()).toEqual([false, true, true]);
		});
		test('und auch nicht, wenn dazwischen noch der Lauf nachsieht', async () => {
			const echt = globalThis.fetch;
			const spaet = vi.spyOn(globalThis, 'fetch').mockImplementation(async (...a) => {
				if (a[1]?.method === 'PATCH') {
					await abhaken();
					await new Promise((r) => setTimeout(r, 5));
					await dok.nachziehen();
				}
				return echt(...a);
			});
			await themen_setzen([neu.id], { dazu: [11], weg: [], neu: null }, anna);
			spaet.mockRestore();
			expect(neu.tags).toEqual([11]);
			expect(await danach()).toEqual([false, true, true]);
			expect(await danach()).toEqual([false, true, true]);
		});
	});
	test('darf Kvit dort nichts ändern, sagt es das, statt Erfolg zu melden', async () => {
		w.rechte = ['view_document'];
		await expect(themen_setzen([alt.id], { dazu: [11], weg: [], neu: null }, anna)).rejects.toThrow('nichts ändern');
		await expect(berichtigen(alt.id, { betrag: 5 }, anna)).rejects.toThrow('nichts ändern');
		expect(alt.tags).toEqual([10]);
		// Auch bei einem, das Kvit selbst führt: Titel, Absender, Art und Datum stehen in Paperless. Betrag und Frist nur in Kvit.
		const neu = w.ablegen({ title: 'Scan', content: 'x', tags: [], added: new Date().toISOString() });
		await dok.aufnehmen();
		register_neu();
		for (const x of [{ titel: 'Neu' }, { absender: 'Neuland' }, { datum: '2026-01-01' }]) await expect(berichtigen(neu.id, x, anna), Object.keys(x)[0]).rejects.toThrow('nichts ändern');
		expect([await dok.eines(neu.id, anna), w.absender.some((a) => a.name === 'Neuland')]).toMatchObject([{ titel: 'Scan' }, false]);
		// Die Seite schickt immer alle Felder. Was gleich blieb, zählt nicht.
		expect(await berichtigen(neu.id, { titel: 'Scan', betrag: 5 }, anna)).toBe(true);
	});
	test('was es nicht gibt oder jemand anderem gehört, bleibt unberührt', async () => {
		await expect(themen_setzen([alt.id], { dazu: [77], weg: [], neu: null }, anna)).rejects.toThrow('gibt es nicht mehr');
		const fremd = w.ablegen({ title: 'Anna', content: 'x', tags: [], owner: 3 });
		register_neu();
		expect(await themen_setzen([fremd.id], { dazu: [10], weg: [], neu: null }, ben)).toBe(0);
		expect(fremd.tags).toEqual([]);
	});
});

describe('Papierkorb', () => {
	const da = async (p = anna) => (await sichtbare(p)).liste.map((e) => e.id);
	test('ist gleich weg, in Paperless erst nach der Bedenkzeit', async () => {
		const neu = w.ablegen({ title: 'Werbung', content: 'x', added: new Date().toISOString() });
		await dok.aufnehmen();
		register_neu();
		await da();
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		expect((await weg([alt.id, neu.id])).zahl).toBe(2);
		expect(await da()).toEqual([]);
		expect((await dok.neue(anna)).map((x) => x.d.id)).toEqual([]);
		expect(await dok.zahlen(anna)).toMatchObject({ neu: 0 });
		expect(w.papierkorb).toEqual([]);
		vi.advanceTimersByTime(BEDENKZEIT_MS + 1);
		vi.useRealTimers();
		await vi.waitFor(() => expect(w.papierkorb.map((d) => d.id).sort()).toEqual([alt.id, neu.id].sort()));
		await vi.waitFor(async () => expect(await dok.eines(neu.id, anna)).toBeNull());
		expect(await da()).toEqual([]);
	});
	test('„Rückgängig“ rechtzeitig, und alles hängt noch daran', async () => {
		const neu = w.ablegen({ title: 'Brief', content: 'x', added: new Date().toISOString() });
		await dok.aufnehmen();
		register_neu();
		await dok.gesehen_setzen([neu.id], true, anna);
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		const { auftrag } = await weg([neu.id]);
		expect([aus_dem_papierkorb('gibt es nicht', anna), aus_dem_papierkorb(auftrag, ben), aus_dem_papierkorb(auftrag, anna)]).toEqual([0, 0, 1]);
		vi.advanceTimersByTime(BEDENKZEIT_MS * 3);
		vi.useRealTimers();
		// So lange bräuchte eine Löschung, um dort anzukommen.
		await new Promise((r) => setTimeout(r, 80));
		expect(w.papierkorb).toEqual([]);
		expect(await da()).toContain(neu.id);
		expect(await dok.ist_gesehen(neu.id, anna)).toBe(true);
		expect(aus_dem_papierkorb(auftrag, anna)).toBe(0);
	});
	test('was noch zu überweisen ist, nicht: Sonst erinnerte niemand mehr daran', async () => {
		const offen = w.ablegen({ absender: 'Feger', art: 'Rechnung', title: 'Rechnung', added: new Date(Date.now() - 300_000).toISOString(), content: `Feger\nRechnung RE-1\nEndbetrag 53,13 EUR\nBitte überweisen\nIBAN ${IBANS.feger}`, fund: { ...LEER, kurz: 'Rechnung', zahlweise: 'ueberweisen', betrag: 53.13, betrag_wortlaut: '53,13 EUR', waehrung: 'EUR', zahlung_wortlaut: 'Bitte überweisen', frist_tage: 9, iban: IBANS.feger, zweck: 'RE-1' } });
		await dok.aufnehmen();
		await dok.wartende_lesen();
		register_neu();
		await expect(in_den_papierkorb([alt.id, offen.id], anna)).rejects.toThrow('noch offen');
		expect(await da()).toContain(alt.id);
		await dok.erledigen(offen.id, 'getan', anna);
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		const { auftrag, zahl } = await weg([offen.id]);
		expect([zahl, aus_dem_papierkorb(auftrag, anna)]).toEqual([1, 1]);
	});
	test('scheitert es in Paperless, steht das Dokument wieder da', async () => {
		await da();
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		await in_den_papierkorb([alt.id], anna);
		w.stoerung = (_weg, methode) => (methode === 'DELETE' ? 403 : undefined);
		vi.advanceTimersByTime(BEDENKZEIT_MS + 1);
		vi.useRealTimers();
		await vi.waitFor(async () => expect(await da()).toEqual([alt.id]));
	});
	test('Fremdes nicht', async () => {
		alt.owner = 3;
		register_neu();
		expect(await in_den_papierkorb([alt.id], ben)).toBeNull();
	});
	test('viele zugleich gehen zu viert hinaus, nicht alle auf einmal', async () => {
		const viele = Array.from({ length: 23 }, (_, i) => w.ablegen({ title: `Alt ${i}`, content: 'x', tags: [] }).id);
		register_neu();
		let [jetzt, meiste] = [0, 0];
		w.unterwegs = async (_weg, methode) => {
			if (methode !== 'DELETE') return;
			meiste = Math.max(meiste, ++jetzt);
			await new Promise((r) => setImmediate(r));
			jetzt--;
		};
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		// Zwei Aufträge zugleich, auch von zwei Personen, sind zusammen eine Schlange. Einen davon holt jemand rechtzeitig zurück.
		expect([(await weg(viele.slice(0, 12))).zahl, (await weg(viele.slice(12, 22), ben)).zahl]).toEqual([12, 10]);
		expect(aus_dem_papierkorb((await weg([viele[22]])).auftrag, anna)).toBe(1);
		vi.advanceTimersByTime(BEDENKZEIT_MS + 1);
		vi.useRealTimers();
		await vi.waitFor(() => expect(w.papierkorb).toHaveLength(22));
		expect(meiste).toBeLessThanOrEqual(4);
		expect(await da()).toContain(viele[22]);
	});
	test('ist der Auftrag schon unterwegs, behauptet „Rückgängig“ nicht, es sei zurück', async () => {
		await da();
		let los = () => {};
		let angekommen = false;
		w.unterwegs = (_weg, methode) => (methode === 'DELETE' ? ((angekommen = true), new Promise<void>((r) => (los = r))) : undefined);
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		const { auftrag } = await weg([alt.id]);
		vi.advanceTimersByTime(BEDENKZEIT_MS + 1);
		vi.useRealTimers();
		await vi.waitFor(() => expect(angekommen).toBe(true));
		expect(aus_dem_papierkorb(auftrag, anna)).toBe(0);
		expect(await da()).toEqual([]);
		// Auch ein zweiter Auftrag startet dann nicht noch einmal.
		expect(await in_den_papierkorb([alt.id], anna)).toBeNull();
		los();
		await vi.waitFor(() => expect(w.papierkorb.map((d) => d.id)).toEqual([alt.id]));
	});
	const zu_zahlen = (nr: string) => w.ablegen({ absender: 'Feger', art: 'Rechnung', title: 'Rechnung', added: new Date(Date.now() - 300_000).toISOString(), content: `Feger\nRechnung ${nr}\nEndbetrag 53,13 EUR\nBitte überweisen\nIBAN ${IBANS.feger}`, fund: { ...LEER, kurz: 'Rechnung', zahlweise: 'ueberweisen', betrag: 53.13, betrag_wortlaut: '53,13 EUR', waehrung: 'EUR', zahlung_wortlaut: 'Bitte überweisen', frist_tage: 9, iban: IBANS.feger, zweck: nr } });
	test('was in der Bedenkzeit liegt, ruht: Kvit liest und meldet es erst, wenn es zurückkommt', async () => {
		const neu = zu_zahlen('RE-7');
		await dok.aufnehmen();
		register_neu();
		postfach.length = 0;
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
		const { auftrag } = await weg([neu.id]);
		expect([await dok.wartende_lesen(), await neue_melden(), postfach.length]).toEqual([0, 0, 0]);
		aus_dem_papierkorb(auftrag, anna);
		expect([await dok.wartende_lesen(), await neue_melden()]).toEqual([1, 1]);
		vi.useRealTimers();
		expect(postfach.map((x) => x.pfad)).toEqual([`/dokument/${neu.id}`, `/dokument/${neu.id}`]);
		expect(w.papierkorb).toEqual([]);
	});
	test('auch was schon gelesen und nur noch nicht gemeldet ist', async () => {
		const brief = w.ablegen({ absender: 'Schule', art: 'Brief', title: 'Elternbrief', added: new Date(Date.now() - 300_000).toISOString(), content: 'Schule\nElternbrief', fund: { ...LEER, kurz: 'Elternbrief' } });
		await dok.aufnehmen();
		await dok.wartende_lesen();
		register_neu();
		postfach.length = 0;
		const { auftrag } = await weg([brief.id]);
		expect([await neue_melden(), postfach.length]).toEqual([0, 0]);
		aus_dem_papierkorb(auftrag, anna);
		expect(await neue_melden()).toBe(1);
		expect(postfach).toHaveLength(2);
	});
	test('liest Kvit es gerade, wartet das Löschen, und was dabei herauskommt, gilt', async () => {
		const neu = zu_zahlen('RE-8');
		await dok.aufnehmen();
		register_neu();
		await da();
		let antworten = () => {};
		let gefragt = false;
		w.unterwegs = (weg) => (weg.includes('/v1/messages') ? ((gefragt = true), new Promise<void>((r) => (antworten = r))) : undefined);
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
		const lesen = dok.wartende_lesen();
		await vi.waitFor(() => expect(gefragt).toBe(true));
		await in_den_papierkorb([neu.id], anna);
		vi.advanceTimersByTime(BEDENKZEIT_MS + 1);
		await new Promise((r) => setImmediate(r));
		expect(w.papierkorb).toEqual([]);
		antworten();
		await lesen;
		vi.useRealTimers();
		await vi.waitFor(() => expect(im_papierkorb(neu.id)).toBe(false));
		expect(w.papierkorb).toEqual([]);
		expect((await dok.offene(anna)).map((d) => d.id)).toEqual([neu.id]);
	});
	test('ein Auftrag geht nur an das Paperless, bei dem er erteilt wurde', async () => {
		const damals = await paperless_zugang();
		const anderswo: string[] = [];
		const b = await gegenstelle((a) => (anderswo.push(`${a.methode} ${a.pfad}`), { status: 204 }));
		await zugang_sichern({ ...damals, url: b.url }, null);
		await pl_wegwerfen(alt.id, damals);
		await b.zu();
		expect([w.papierkorb.map((d) => d.id), anderswo]).toEqual([[alt.id], []]);
	});
	test('wechselt Kvit in der Bedenkzeit zu einem anderen Paperless, löscht es dort nichts', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		expect((await weg([alt.id])).zahl).toBe(1);
		await zugang_sichern(await paperless_zugang(), null);
		vi.advanceTimersByTime(BEDENKZEIT_MS + 1);
		vi.useRealTimers();
		await vi.waitFor(() => expect(im_papierkorb(alt.id)).toBe(false));
		expect(w.papierkorb).toEqual([]);
	});
	test('darf Kvit dort nicht löschen, sagt es das gleich und nicht nach der Bedenkzeit', async () => {
		w.rechte = ['view_document', 'change_document'];
		await expect(in_den_papierkorb([alt.id], anna)).rejects.toThrow('nichts löschen');
		expect(await da()).toContain(alt.id);
		w.rechte.push('delete_document');
		eigenes_vergessen();
		const { auftrag, zahl } = await weg([alt.id]);
		expect([zahl, aus_dem_papierkorb(auftrag, anna)]).toEqual([1, 1]);
	});
	test('dauert die Frage nach den Rechten zu lange, gibt es keinen: Die App hätte schon aufgegeben und böte kein „Rückgängig“ an', async () => {
		const app_wartet = Number(readFileSync('src/lib/aktion.ts', 'utf8').match(/ FRIST_MS = (\d+)/)![1]);
		expect(GEDULD_MS).toBeLessThan(app_wartet - 1000);
		await da();
		for (const [dauer, zahl] of [[GEDULD_MS - 1000, 1], [GEDULD_MS + 1000, null]] as const) {
			vi.useFakeTimers({ toFake: ['Date'] });
			eigenes_vergessen();
			w.unterwegs = async (weg) => void (weg.includes('/api/ui_settings/') && vi.setSystemTime(Date.now() + dauer));
			if (zahl) expect(aus_dem_papierkorb((await weg([alt.id])).auftrag, anna)).toBe(zahl);
			else await expect(in_den_papierkorb([alt.id], anna)).rejects.toThrow('Es liegt alles noch da');
			vi.useRealTimers();
		}
		expect(im_papierkorb(alt.id)).toBe(false);
	});
	test('wechselt die Verbindung, noch ehe der Auftrag angenommen ist, gibt es keinen', async () => {
		// Mitten in der Frage nach den Rechten: Die Nummern stammen noch von vorhin.
		w.unterwegs = async (weg) => {
			if (!weg.includes('/api/ui_settings/')) return;
			w.unterwegs = undefined;
			await zugang_sichern(await paperless_zugang(), null);
		};
		await da();
		eigenes_vergessen();
		await expect(in_den_papierkorb([alt.id], anna)).rejects.toThrow('anderen Paperless');
		expect(im_papierkorb(alt.id)).toBe(false);
	});
	test('„Rückgängig“ gilt dem eigenen Auftrag: Was jemand anders weggelegt hat, bleibt weg', async () => {
		const b = w.ablegen({ title: 'Zwei', content: 'x', tags: [] });
		register_neu();
		// Ben hat noch beide angetippt, Anna war beim ersten schneller.
		const von_anna = await weg([alt.id]);
		const von_ben = await weg([alt.id, b.id], ben);
		expect(von_ben.zahl).toBe(1);
		expect(aus_dem_papierkorb(von_ben.auftrag, ben)).toBe(1);
		expect([im_papierkorb(alt.id), im_papierkorb(b.id)]).toEqual([true, false]);
		expect(aus_dem_papierkorb(von_anna.auftrag, anna)).toBe(1);
		// Auch auf die Millisekunde zugleich gehört es nur einem von beiden.
		const [a, c] = await Promise.all([weg([alt.id]), weg([alt.id], ben)]);
		expect(a.zahl + c.zahl).toBe(1);
		expect(aus_dem_papierkorb(a.auftrag, anna) + aus_dem_papierkorb(c.auftrag, ben)).toBe(1);
	});
	test('steht das Lesen erst noch an, beginnt es nicht mehr: Sonst ginge eine Überweisung, die es dabei findet, mit unter', async () => {
		const neu = zu_zahlen('RE-9');
		await dok.aufnehmen();
		register_neu();
		await da();
		// Der Lauf hat es schon auf der Liste und wartet auf eine Antwort von Paperless. Sie kommt erst, während dort gelöscht wird.
		let [weiter, geloescht] = [() => {}, () => {}];
		let [gefragt, loescht] = [false, false];
		w.unterwegs = (weg, methode) =>
			weg.includes('apply_ai_suggestions') ? ((gefragt = true), new Promise<void>((r) => (weiter = r))) : methode === 'DELETE' ? ((loescht = true), new Promise<void>((r) => (geloescht = r))) : undefined;
		const lesen = dok.wartende_lesen();
		await vi.waitFor(() => expect(gefragt).toBe(true));
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
		await weg([neu.id]);
		vi.advanceTimersByTime(BEDENKZEIT_MS + 1);
		await vi.waitFor(() => expect(loescht).toBe(true));
		w.unterwegs = undefined;
		weiter();
		expect(await lesen).toBe(0);
		expect(w.ki_anfragen).toBe(0);
		geloescht();
		vi.useRealTimers();
		await vi.waitFor(() => expect(im_papierkorb(neu.id)).toBe(false));
		expect(w.papierkorb.map((d) => d.id)).toEqual([neu.id]);
	});
	test('legt es jemand weg, während die Mitteilungen hinausgehen, wartet seine, und kommt es zurück, geht sie doch noch hinaus', async () => {
		const brief = (titel: string) => w.ablegen({ absender: 'Schule', art: 'Brief', title: titel, added: new Date(Date.now() - 300_000).toISOString(), content: `Schule ${titel}`, fund: { ...LEER, kurz: titel } });
		const [erster, zweiter] = [brief('Elternbrief'), brief('Ausflug')];
		await dok.aufnehmen();
		await dok.wartende_lesen();
		register_neu();
		await da();
		postfach.length = 0;
		let auftrag = '';
		// Beim ersten Push legt jemand das zweite weg.
		const merke = postfach.push.bind(postfach);
		postfach.push = (...p) => {
			if (!auftrag) auftrag = weglegen([zweiter.id], anna.id, async () => undefined)!.auftrag;
			return merke(...p);
		};
		expect(await neue_melden()).toBe(1);
		postfach.push = merke;
		expect(postfach.map((x) => x.pfad)).toEqual([`/dokument/${erster.id}`, `/dokument/${erster.id}`]);
		expect(await neue_melden()).toBe(0);
		aus_dem_papierkorb(auftrag, anna);
		expect(await neue_melden()).toBe(1);
		expect(postfach.slice(2).map((x) => x.pfad)).toEqual([`/dokument/${zweiter.id}`, `/dokument/${zweiter.id}`]);
	});
});
