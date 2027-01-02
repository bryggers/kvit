/** Ein Dienstkonto, das fremde Dokumente nur über eine Lesefreigabe sieht. */
import { afterAll, afterEach, beforeEach, expect, test, vi } from 'vitest';
import * as dok from '#lib/server/dokumente';
import { superuser_merken, verbinden } from '#lib/server/einrichten';
import { lesemodus_setzen } from '#lib/server/lesemodus';
import { neue_melden } from '#lib/server/melden';
import { pruefen } from '#lib/server/paperless';
import { sichtbare } from '#lib/server/register';
import { lauf } from '#lib/server/takt';
import { paperless_zugang } from '#lib/server/zugang';
import { zugriff } from '#lib/server/zugriff';
import type { Welt } from '../werkzeuge/probewelt/welt';
import { leeren, person, postfach, register_neu, welt_an, welt_aus } from './hilfe';

let w: Welt;
let anna: dok.Person;
let ben: dok.Person;
const rechte = ['view_uisettings', 'view_document', 'view_correspondent', 'view_documenttype', 'view_tag', 'view_customfield', 'view_user', 'view_paperlesstask'];
const ablage = async (p: dok.Person) => (await sichtbare(p)).liste.map((e) => e.id);
const brief = (owner: number | null) => w.ablegen({ title: 'Einladung', content: 'Brief', owner, added: new Date(Date.now() - 60_000).toISOString() });

beforeEach(async () => {
	await leeren();
	w = await welt_an();
	w.rechte = rechte;
	w.freigaben = new Set();
	lesemodus_setzen(true);
	[anna, ben] = [await person('anna'), await person('ben')];
	await dok.aufnehmen();
});
afterEach(() => {
	lesemodus_setzen(false);
	vi.restoreAllMocks();
});
afterAll(welt_aus);

test('Leserechte genügen ohne Superuser, die Freigabe für Kvit gilt nur für die Besitzerin', async () => {
	const warnung = vi.spyOn(console, 'warn');
	const d = brief(3);
	w.freigaben!.add(d.id);
	expect(await pruefen(await paperless_zugang())).toEqual({ konto: { username: 'kvit', superuser: false } });
	await lauf();
	await dok.nachziehen(true);
	expect(await ablage(anna)).toEqual([d.id]);
	expect(await ablage(ben)).toEqual([]);
	expect(await dok.eines(d.id, ben)).toBeNull();
	expect(postfach.map((m) => m.an)).toEqual(['anna']);
	expect(w.aenderungen).toEqual([]);
	expect(dok.kein_superuser()).toBe(false);
	expect(warnung).not.toHaveBeenCalledWith(expect.stringMatching(/Superuser/));
});

test('entzogene Freigabe sperrt auch den direkten Zugriff, nach Wiederfreigabe bleibt der Haken', async () => {
	const d = brief(3);
	w.freigaben!.add(d.id);
	await lauf();
	await dok.gesehen_setzen([d.id], true, anna);
	await dok.wieder_oeffnen(d.id, anna);
	w.freigaben!.clear();
	await lauf();
	expect(await ablage(anna)).toEqual([]);
	expect(await dok.eines(d.id, anna)).toBeNull();
	expect(await dok.zahlen(anna)).toEqual({ neu: 0, offen: 0, dringend: 0 });
	expect(await dok.gueltige(anna)).toEqual([]);
	register_neu();
	await expect(zugriff(String(d.id), anna)).rejects.toMatchObject({ status: 404 });

	w.freigaben!.add(d.id);
	await lauf();
	expect(await dok.ist_gesehen(d.id, anna)).toBe(true);
	expect((await dok.offene(anna)).map((x) => x.id)).toEqual([d.id]);
	expect(await dok.eines(d.id, ben)).toBeNull();
});

test('auch bei gleich vielen Dokumenten wechselt die Freigabe im alten Bestand sofort', async () => {
	const [a, b] = [brief(3), brief(4)];
	for (const d of [a, b]) Object.assign(d, { tags: [], added: '2020-01-01T00:00:00Z' });
	w.freigaben!.add(a.id);
	await lauf();
	expect(await ablage(anna)).toEqual([a.id]);
	w.freigaben = new Set([b.id]);
	await lauf();
	expect(await ablage(anna)).toEqual([]);
	expect(await ablage(ben)).toEqual([b.id]);
	expect(await dok.eines(a.id, anna)).toBeNull();
});

test('fällt Paperless aus, bleibt der letzte Stand. Erst der erfolgreiche Lauf blendet Gelöschtes aus', async () => {
	const d = brief(null);
	await lauf();
	await dok.wieder_oeffnen(d.id, anna);
	await dok.erledigen(d.id, 'getan', anna);
	w.dokumente = [];
	w.gestoert = true;
	await expect(lauf()).rejects.toThrow('503');
	expect(await ablage(ben)).toEqual([d.id]);
	expect((await dok.erledigte(anna)).zeilen).toHaveLength(1);
	w.gestoert = false;
	await lauf();
	expect(await ablage(ben)).toEqual([]);
	expect((await dok.erledigte(anna)).zeilen).toEqual([]);
	d.owner = 4;
	w.dokumente.push(d);
	w.freigaben!.add(d.id);
	await lauf();
	expect(await dok.eines(d.id, anna)).toBeNull();
	expect((await dok.erledigte(ben)).zeilen.map((x) => x.d.id)).toEqual([d.id]);
});

test('eine ausstehende Mitteilung wartet auf die Freigabe', async () => {
	const d = brief(3);
	w.freigaben!.add(d.id);
	await dok.aufnehmen();
	await dok.wartende_lesen();
	w.freigaben!.clear();
	await dok.nachziehen();
	expect(await neue_melden()).toBe(0);
	expect(postfach).toEqual([]);
	w.freigaben!.add(d.id);
	await dok.nachziehen();
	expect(await neue_melden()).toBe(1);
	expect(postfach.map((m) => m.an)).toEqual(['anna']);
});

test('verschwindet ein Beleg erst beim Lesen, verschwindet er auch aus der offenen Ablage', async () => {
	const d = brief(null);
	await dok.aufnehmen();
	await dok.gesehen_setzen([d.id], true, anna);
	expect(await ablage(anna)).toEqual([d.id]);
	w.dokumente = [];
	await dok.wartende_lesen();
	expect(await ablage(anna)).toEqual([]);
	expect(await dok.eines(d.id, anna)).toBeNull();
	w.dokumente.push(d);
	await lauf();
	expect(await dok.ist_gesehen(d.id, anna)).toBe(true);
	expect(await dok.eines(d.id, anna)).toMatchObject({ stand: 'gelesen' });
});

test('eine Freigabe für viele Belege lässt sich in einem Lauf zurücknehmen', async () => {
	const alle = Array.from({ length: 25 }, () => brief(3));
	w.freigaben = new Set(alle.map((d) => d.id));
	await dok.aufnehmen();
	await dok.nachziehen(true);
	expect(await dok.neue(anna)).toHaveLength(25);
	w.freigaben.clear();
	await lauf();
	expect(await dok.neue(anna)).toEqual([]);
	expect(postfach).toEqual([]);
});

test('auch ein neues Lesekonto darf den Token für denselben Bestand ersetzen, wenn ein Beleg fehlt', async () => {
	w.konten[0].is_superuser = true;
	await superuser_merken(true);
	brief(null);
	const d = brief(3);
	w.freigaben!.add(d.id);
	await lauf();
	w.freigaben!.clear();
	await lauf();
	w.token = 'neu';
	const { url } = await paperless_zugang();
	await verbinden({ url, schluessel: 'neu', link: '' }, anna);
	await lauf();
	expect(await dok.eines(d.id, anna)).toBeNull();
	w.freigaben!.add(d.id);
	await lauf();
	expect(await dok.eines(d.id, anna)).toMatchObject({ besitzer: 'anna' });
});

test('bricht der Registerabruf ab, gilt die fehlende Freigabe erst nach dem nächsten vollständigen Abgleich', async () => {
	const d = brief(3);
	w.freigaben!.add(d.id);
	await lauf();
	w.freigaben!.clear();
	w.stoerung = (weg) => (weg.includes('ordering=id') ? 503 : undefined);
	await expect(lauf()).rejects.toThrow('503');
	expect(await ablage(anna)).toEqual([d.id]);
	expect(await dok.eines(d.id, anna)).not.toBeNull();
	w.stoerung = undefined;
	await lauf();
	expect(await ablage(anna)).toEqual([]);
	expect(await dok.eines(d.id, anna)).toBeNull();
});

test('eine Wiederfreigabe mit neuem Eingangs-Tag hebt den lokalen Haken nicht auf', async () => {
	const d = brief(3);
	d.tags = [];
	w.freigaben!.add(d.id);
	await lauf();
	await dok.gesehen_setzen([d.id], true, anna);
	w.freigaben!.clear();
	await lauf();
	d.tags = [2];
	w.freigaben!.add(d.id);
	await lauf();
	expect(await dok.eines(d.id, anna)).not.toBeNull();
	expect(await dok.ist_gesehen(d.id, anna)).toBe(true);
});
