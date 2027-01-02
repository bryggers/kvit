/** Fotos und PDFs in die Ablage: aus Fotos wird ein PDF, und was Paperless eingelesen hat, sehen alle. */
import { createCanvas } from '@napi-rs/canvas';
import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { db } from '#lib/server/db';
import * as dok from '#lib/server/dokumente';
import { freigeben, hinzufuegen, unterwegs } from '#lib/server/hinzufuegen';
import { jpeg_lesen, jpegs_als_pdf } from '#lib/server/jpeg_pdf';
import { neue_melden } from '#lib/server/melden';
import { eigenes_vergessen, stammdaten } from '#lib/server/paperless';
import { sichtbare } from '#lib/server/register';
import type { Welt } from '../werkzeuge/probewelt/welt';
import { an, leeren, person, postfach, register_neu, welt_an, welt_aus } from './hilfe';

const foto = async (b: number, h: number, farbe = '#c03020') => {
	const c = createCanvas(b, h);
	const x = c.getContext('2d');
	x.fillStyle = farbe;
	x.fillRect(0, 0, b, h);
	return new Uint8Array(await c.encode('jpeg', 80));
};
const oeffnen = async (daten: Uint8Array) => {
	const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
	return getDocument({ data: daten.slice(), verbosity: 0 }).promise;
};

describe('Aus Fotos ein PDF', () => {
	test('Maße und Farben stehen im Kopf der Datei', async () => {
		expect(jpeg_lesen(await foto(300, 420))).toMatchObject({ breite: 300, hoehe: 420, farben: 3 });
		const heil = await foto(20, 20);
		for (const kaputt of [new Uint8Array(), new Uint8Array([0xff, 0xd8]), new TextEncoder().encode('%PDF-1.4'), heil.slice(0, 12), new Uint8Array([0xff, 0xd8, 0x00, 0x11, ...heil])]) expect(jpeg_lesen(kaputt)).toBeNull();
	});
	test('jedes eine Seite, aufrecht und quer, und pdf.js zeichnet sie richtig', async () => {
		const pdf = await oeffnen(jpegs_als_pdf([jpeg_lesen(await foto(600, 840, '#c03020'))!, jpeg_lesen(await foto(840, 600, '#2040c0'))!]));
		expect(pdf.numPages).toBe(2);
		const masse = async (n: number) => (await pdf.getPage(n)).getViewport({ scale: 1 });
		const [eins, zwei] = [await masse(1), await masse(2)];
		expect([Math.round(eins.width), Math.round(eins.height)]).toEqual([595, 833]);
		expect([Math.round(zwei.width), Math.round(zwei.height)]).toEqual([841, 601]);
		const c = createCanvas(60, 84);
		await (await pdf.getPage(1)).render({ canvas: c as never, canvasContext: c.getContext('2d') as never, viewport: (await pdf.getPage(1)).getViewport({ scale: 60 / 595 }) }).promise;
		const [r, g, b] = c.getContext('2d').getImageData(30, 40, 1, 1).data;
		expect([r > 170, g < 80, b < 70]).toEqual([true, true, true]);
	});
});

describe('Hinzufügen', () => {
	let w: Welt;
	let anna: dok.Person;
	let ben: dok.Person;
	beforeEach(async () => {
		await leeren();
		w = await welt_an();
		w.ablegen({ title: 'Altes', content: 'x', tags: [], added: '2020-01-01T09:00:00Z' });
		// Paperless schreibt Hochgeladenes dem Konto von Kvit zu.
		w.konten.push({ id: 1, username: 'kvit', is_superuser: true });
		[anna, ben] = [await person('anna'), await person('ben')];
		await stammdaten(true);
		await dok.aufnehmen();
		register_neu();
	});
	afterAll(welt_aus);
	const PDF = new TextEncoder().encode('%PDF-1.4 …');
	const titel = async (p: dok.Person) => (await sichtbare(p)).liste.map((e) => e.titel);
	const fertig = () => vi.waitFor(() => expect(w.hochgeladen.every((h) => h.dokument)).toBe(true));

	test('alle Fotos zusammen ein Dokument, jedes PDF eins für sich', async () => {
		expect(await hinzufuegen([{ name: 'a.jpg', daten: await foto(40, 60) }, { name: 'vertrag.pdf', daten: PDF }, { name: 'b.jpg', daten: await foto(40, 60) }], anna)).toEqual({ zahl: 2, angenommen: [1, 0, 2], fehler: null });
		expect(w.hochgeladen.map((h) => h.name)).toEqual(['vertrag.pdf', expect.stringMatching(/^Foto vom \d+\. \p{L}+ \d{4}\.pdf$/u)]);
	});

	test('eingelesen gehört es allen, und erst dann nimmt der Lauf es auf', async () => {
		await hinzufuegen([{ name: 'vertrag.pdf', daten: PDF }], anna);
		await fertig();
		// Paperless ist fertig, Kvit hat es noch nicht freigegeben: Jetzt aufgenommen, sähe es niemand.
		expect(await dok.aufnehmen()).toBe(0);
		expect(await freigeben()).toBe(1);
		expect(w.dokumente.at(-1)!.owner).toBeNull();
		expect([await titel(anna), await titel(ben)].map((l) => l.includes('vertrag'))).toEqual([true, true]);
		expect(await dok.aufnehmen()).toBe(1);
		expect((await dok.neue(ben)).map((x) => x.d.titel)).toEqual(['vertrag']);
		expect(await unterwegs()).toEqual([]);
	});

	test('läuft Kvit mit dem Token einer Person, bleiben deren eigene Dokumente ihre', async () => {
		w.konten.find((k) => k.id === 1)!.username = 'anna2';
		const eigenes = w.ablegen({ title: 'Befund', content: 'x', tags: [], owner: 1 });
		await hinzufuegen([{ name: 'vertrag.pdf', daten: PDF }], anna);
		await fertig();
		await freigeben();
		expect(eigenes.owner).toBe(1);
		expect(w.dokumente.at(-1)!.owner).toBeNull();
	});

	test('klappt es nicht oder gibt es das schon, erfährt es, wer es geschickt hat', async () => {
		w.einlesen_ms = 60_000;
		await hinzufuegen([{ name: 'kaputt.pdf', daten: PDF }], ben);
		expect(await freigeben()).toBe(0);
		expect(await unterwegs()).toHaveLength(1);
		w.hochgeladen[0].fehler = 'defekt';
		await freigeben();
		expect(an('ben')).toMatchObject([{ titel: 'Nicht abgelegt', text: 'Paperless konnte „kaputt.pdf“ nicht einlesen.' }]);
		expect(an('anna')).toEqual([]);
		expect(await unterwegs()).toEqual([]);
	});

	test('ein Duplikat führt zum vorhandenen, im Papierkorb gibt es das nicht mehr', async () => {
		w.einlesen_ms = 60_000;
		const was = async (ergebnis: Record<string, unknown>) => {
			w.hochgeladen.length = postfach.length = 0;
			await hinzufuegen([{ name: 'x.pdf', daten: PDF }], anna);
			w.hochgeladen[0].ergebnis = ergebnis;
			await freigeben();
			return an('anna').map((p) => [p.titel, p.pfad]);
		};
		expect(await was({ duplicate_of: 1, duplicate_in_trash: false })).toEqual([['Schon in der Ablage', '/dokument/1?von=/ablage']]);
		expect(await was({ duplicate_of: 77, duplicate_in_trash: true })).toEqual([['Nicht abgelegt', '/ablage']]);
		// Ein Stapel mit Trennblättern: fertig, aber ohne ein Dokument.
		expect(await was({ reason: 'Barcode splitting complete!' })).toEqual([['Kein einzelnes Dokument', '/ablage']]);
	});

	test('meldet sich Paperless einen Tag lang nicht, gibt Kvit auf und sagt es', async () => {
		w.einlesen_ms = 60_000;
		await hinzufuegen([{ name: 'x.pdf', daten: PDF }], anna);
		await freigeben(Date.now() + 23 * 3_600_000);
		expect(an('anna')).toEqual([]);
		await freigeben(Date.now() + 25 * 3_600_000);
		expect(an('anna')).toHaveLength(1);
	});

	test('darf Kvit dort gerade nichts ändern, wartet das Freigeben, alles andere nicht', async () => {
		await hinzufuegen([{ name: 'gut.pdf', daten: PDF }, { name: 'kaputt.pdf', daten: PDF }], anna);
		await fertig();
		Object.assign(w.hochgeladen[1], { dokument: undefined, fehler: 'defekt' });
		w.rechte = ['view_document'];
		eigenes_vergessen();
		expect(await freigeben()).toBe(0);
		expect([(await unterwegs()).map((u) => u.name), an('anna').map((p) => p.titel)]).toEqual([['gut.pdf'], ['Nicht abgelegt']]);
		w.rechte = undefined;
		eigenes_vergessen();
		expect(await freigeben()).toBe(1);
		expect([w.dokumente.find((d) => d.id === w.hochgeladen[0].dokument)!.owner, await unterwegs()]).toEqual([null, []]);
	});

	test('klemmt es einen Tag lang nur bei diesem, gibt Kvit auf, sagt es und hält nichts anderes mehr auf', async () => {
		await hinzufuegen([{ name: 'x.pdf', daten: PDF }], anna);
		await fertig();
		const spaeter = (h: number) => Date.now() + h * 3_600_000;
		w.stoerung = (_weg, methode) => (methode === 'PATCH' ? 403 : undefined);
		await freigeben(spaeter(23));
		expect([(await unterwegs()).length, an('anna')]).toEqual([1, []]);
		// Ist Paperless ganz weg, liegt es nicht an diesem Dokument.
		w.gestoert = true;
		await freigeben(spaeter(48));
		expect([(await unterwegs()).length, an('anna')]).toEqual([1, []]);
		w.gestoert = false;
		await freigeben(spaeter(48));
		expect([await unterwegs(), an('anna').map((p) => p.titel)]).toEqual([[], ['Bitte in Paperless nachsehen']]);
	});

	test('freigegeben wird nur, was noch dem Konto von Kvit gehört, und nur einmal', async () => {
		await hinzufuegen([{ name: 'regel.pdf', daten: PDF }, { name: 'danach.pdf', daten: PDF }], anna);
		await fertig();
		const [regel, danach] = w.hochgeladen.map((h) => w.dokumente.find((d) => d.id === h.dokument)!);
		// Eine Regel in Paperless gibt Neues gleich jemandem.
		regel.owner = 3;
		await stammdaten(true);
		// Freigegeben ist es, danach klemmt nur noch das Auffrischen der Ablage.
		w.stoerung = (weg, methode) => (methode === 'GET' && weg.includes(`id__in=${danach.id}&`) && danach.owner === null ? 503 : undefined);
		expect(await freigeben()).toBe(2);
		expect([regel.owner, danach.owner, await unterwegs()]).toEqual([3, null, []]);
		w.stoerung = undefined;
		// Nimmt es jetzt jemand für sich, bleibt es dabei.
		danach.owner = 4;
		expect(await freigeben()).toBe(0);
		expect(danach.owner).toBe(4);
	});

	test('auch nicht, wenn es jemand in genau dem Augenblick für sich nimmt, in dem Kvit nachsieht', async () => {
		await hinzufuegen([{ name: 'x.pdf', daten: PDF }], anna);
		await fertig();
		const d = w.dokumente.at(-1)!;
		eigenes_vergessen();
		w.unterwegs = (weg) => void (weg.includes('/api/ui_settings/') && (d.owner = 3));
		await freigeben();
		w.unterwegs = undefined;
		expect([d.owner, await unterwegs()]).toEqual([3, []]);
	});

	test('scheitert eins von mehreren, sagt Kvit, welche Paperless schon hat, und beim zweiten Mal geht nur der Rest hinaus', async () => {
		let mal = 0;
		w.stoerung = (weg) => (weg.includes('post_document') && ++mal === 2 ? 500 : undefined);
		const dateien = [{ name: 'a.pdf', daten: PDF }, { name: 'b.pdf', daten: PDF }, { name: 'c.jpg', daten: await foto(40, 60) }];
		const erst = await hinzufuegen(dateien, anna);
		expect(erst).toMatchObject({ zahl: 1, angenommen: [0], fehler: expect.stringContaining('„b.pdf“') });
		w.stoerung = undefined;
		expect(await hinzufuegen(dateien.filter((_, i) => !erst.angenommen.includes(i)), anna)).toMatchObject({ zahl: 2, fehler: null });
		expect((await unterwegs()).map((u) => u.name)).toEqual(['a.pdf', 'b.pdf', expect.stringMatching(/^Foto vom/)]);
		// Geht schon das erste nicht hinaus, ist es ein Fehler wie sonst auch.
		w.stoerung = (weg) => (weg.includes('post_document') ? 500 : undefined);
		await expect(hinzufuegen(dateien, anna)).rejects.toThrow('500');
	});

	test('lädt jemand etwas hoch, während der Lauf gerade nachsieht, wartet auch das auf seine Freigabe', async () => {
		let schon = false;
		// Bis die Liste der neuen Dokumente ankommt, ist es hochgeladen und eingelesen.
		w.stoerung = (weg) => {
			if (schon || !weg.includes('ordering=-added') || !weg.includes('page_size=50')) return;
			schon = true;
			w.ablegen({ title: 'eben', content: 'x', owner: 1, tags: [] });
		};
		w.unterwegs = async (weg) => {
			if (!schon || w.hochgeladen.length || !weg.includes('page_size=50')) return;
			await hinzufuegen([{ name: 'eben.pdf', daten: PDF }], anna);
		};
		w.einlesen_ms = 60_000;
		expect(await dok.aufnehmen()).toBe(0);
		expect([schon, w.hochgeladen.length]).toEqual([true, 1]);
	});

	test('dauert das Einlesen Stunden, meldet Kvit es trotzdem, auch wenn es dort im Posteingang liegt', async () => {
		w.einlesen_ms = 60_000;
		await hinzufuegen([{ name: 'gross.pdf', daten: PDF }], anna);
		const brief = w.ablegen({ title: 'Brief', content: 'Brief', owner: 1, added: new Date().toISOString() });
		expect(await dok.aufnehmen()).toBe(0);
		brief.added = new Date(Date.now() - 2 * 3_600_000).toISOString();
		await dok.nachziehen();
		w.hochgeladen[0].dokument = brief.id;
		await freigeben();
		expect(await dok.aufnehmen()).toBe(1);
		await dok.wartende_lesen();
		postfach.length = 0;
		expect(await neue_melden()).toBe(1);
		expect(an('ben').map((p) => p.pfad)).toEqual([`/dokument/${brief.id}`]);
	});

	test('klemmt einer, kommen die anderen trotzdem dran', async () => {
		await hinzufuegen([{ name: 'a.pdf', daten: PDF }, { name: 'b.pdf', daten: PDF }, { name: 'c.pdf', daten: PDF }], anna);
		await fertig();
		const [a, b, c] = w.hochgeladen.map((h) => h.dokument!);
		// Das erste hat in Paperless schon jemand gelöscht, das zweite antwortet gerade nicht.
		w.dokumente = w.dokumente.filter((d) => d.id !== a);
		w.stoerung = (weg, methode) => (methode === 'PATCH' && weg.includes(`/${b}/`) ? 503 : undefined);
		expect(await freigeben()).toBe(1);
		expect([w.dokumente.find((d) => d.id === c)!.owner, (await unterwegs()).map((u) => u.name)]).toEqual([null, ['b.pdf']]);
		w.stoerung = undefined;
		expect(await freigeben()).toBe(1);
		expect([await unterwegs(), an('anna')]).toEqual([[], []]);
	});

	test('dauert das Einlesen Stunden, fällt trotzdem nichts hinten heraus, auch keine kleinere Nummer, die später kommt', async () => {
		w.einlesen_ms = 60_000;
		await hinzufuegen([{ name: 'gross.pdf', daten: PDF }], anna);
		// Läuft Kvit mit dem Token einer Person, gehört ihr auch, was sonst noch von ihr kommt. Es wartet so lange mit.
		const vorhin = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
		w.konten.find((k) => k.id === 1)!.username = 'anna2';
		const anna2 = await person('anna2');
		const wartet = w.ablegen({ title: 'Wartet mit', content: 'x', owner: 1, tags: [], added: vorhin(0) });
		const danach = w.ablegen({ title: 'Danach', content: 'x', tags: [], added: vorhin(0) });
		await stammdaten(true);
		// Paperless hat das zweite zuerst fertig.
		w.dokumente = w.dokumente.filter((d) => d !== wartet);
		expect(await dok.aufnehmen()).toBe(1);
		w.dokumente.push(wartet);
		expect(await dok.aufnehmen()).toBe(0);
		// Drei Stunden später steht es in keiner Liste mehr, die Kvit noch ansieht.
		wartet.added = danach.added = vorhin(3);
		expect(await dok.aufnehmen()).toBe(0);
		expect([await dok.eines(danach.id, anna2), await dok.eines(wartet.id, anna2)].map(Boolean)).toEqual([true, false]);
		w.hochgeladen[0].fehler = 'defekt';
		await freigeben();
		expect(await dok.aufnehmen()).toBe(1);
		expect((await dok.eines(wartet.id, anna2))?.titel).toBe('Wartet mit');
		expect(await dok.aufnehmen()).toBe(0);
	});

	test('mehrere zugleich: Keine Aufgabe geht verloren', async () => {
		const namen = Array.from({ length: 12 }, (_, i) => `${String(i).padStart(2, '0')}.pdf`);
		// Im Test antwortet die Datenbank im selben Augenblick, eine echte erst über das Netz. Nur dann kommt einer dem anderen in die Quere.
		const client = (db as unknown as { $client: { query: (...a: unknown[]) => Promise<unknown> } }).$client;
		const echt = client.query.bind(client);
		const spaet = vi.spyOn(client, 'query').mockImplementation(async (...a) => {
			await new Promise((r) => setTimeout(r, 5));
			return echt(...a);
		});
		await Promise.all(namen.map((name, i) => hinzufuegen([{ name, daten: PDF }], i % 2 ? anna : ben)));
		spaet.mockRestore();
		expect((await unterwegs()).map((u) => u.name).sort()).toEqual(namen);
	});

	test('nichts, zu viel und anderes sagt, woran es liegt', async () => {
		await expect(hinzufuegen([], anna)).rejects.toThrow('nichts ausgewählt');
		await expect(hinzufuegen([{ name: 'x.docx', daten: new TextEncoder().encode('PK…') }], anna)).rejects.toThrow('nur PDFs und Fotos');
		w.rechte = ['view_document', 'delete_document'];
		await expect(hinzufuegen([{ name: 'a.pdf', daten: PDF }], anna)).rejects.toThrow('nichts hinzufügen');
		await expect(hinzufuegen(Array.from({ length: 41 }, () => ({ name: 'a.pdf', daten: PDF })), anna)).rejects.toThrow('Höchstens 40');
		expect(w.hochgeladen).toEqual([]);
	});
});
