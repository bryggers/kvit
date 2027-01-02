import { afterAll, beforeEach, expect, test } from 'vitest';
import { handle } from '../src/hooks.server';
import { GET } from '../src/routes/api/v1/homeassistant/+server';
import { actions } from '../src/routes/einstellungen/+page.server';
import { db } from '#lib/server/db';
import { dokument } from '#lib/server/db/schema';
import { merker_lesen, type Person } from '#lib/server/dokumente';
import { ha_aendern, ha_einstellung, ha_freigabe, ha_uebersicht } from '#lib/server/homeassistant';
import { paperless_stand } from '#lib/server/metriken';
import { register_nachziehen } from '#lib/server/register';
import { tag_schluessel } from '#lib/zeit';
import type { Welt } from '../werkzeuge/probewelt/welt';
import { leeren, person, welt_an, welt_aus } from './hilfe';

let welt: Welt, anna: Person;
beforeEach(async () => {
	await leeren();
	welt = await welt_an();
	welt.konten[0].is_superuser = true;
	anna = await person('anna');
	paperless_stand(true);
});
afterAll(welt_aus);

async function belegen(lokal: Partial<typeof dokument.$inferInsert> = {}, owner: number | null = null, art = 'Rechnung') {
	const { id } = welt.ablegen({ title: 'Private Einzelheiten', content: 'Geheimer Inhalt', owner, art });
	await db.insert(dokument).values({ id, titel: 'Privat', datum: '2026-01-01', hinzugefuegtAm: new Date(), aufgabe: 'ueberweisen', betrag: 18.42, faellig: '2027-01-18', ...lokal });
}

const pfad = '/api/v1/homeassistant';
async function abruf(token?: string, method = 'GET', weg = pfad) {
	const url = new URL(weg, 'https://kvit.example.org');
	const request = new Request(url, { method, headers: token ? { authorization: 'Bearer ' + token } : {} });
	return handle({ event: { url, request, route: { id: weg }, locals: { benutzer: anna } } as never, resolve: GET as never });
}
async function einstellen(wer: Person, felder: Record<string, string>) {
	const request = new Request('https://kvit.example.org/einstellungen?/homeassistant', { method: 'POST', body: new URLSearchParams(felder) });
	return actions.homeassistant({ request, locals: { benutzer: wer }, setHeaders: () => {} } as never);
}

test('Nur ein Superuser kann die Freigabe erstellen, erweitern und widerrufen', async () => {
	const ben = await person('ben');
	expect(await einstellen(ben, { was: 'anlegen' })).toMatchObject({ status: 403 });
	expect(await ha_einstellung()).toBeNull();
	const antwort = await einstellen(anna, { was: 'anlegen' }) as { schluessel: string };
	const f = (await ha_einstellung())!;
	expect(f).toEqual({ id: expect.any(String), betraege: false });
	expect(await merker_lesen('homeassistant')).not.toContain(antwort.schluessel);
	for (const was of ['betraege', 'trennen']) expect(await einstellen(ben, { was, id: f.id, betraege: 'an' })).toMatchObject({ status: 403 });
	expect(await ha_einstellung()).toEqual(f);
	expect(await einstellen(anna, { was: 'anlegen' })).toMatchObject({ status: 409 });
});

test('Nur der eigene Schlüssel öffnet genau diesen Leseweg, keine Sitzung', async () => {
	const { schluessel } = await ha_aendern('anlegen', '', false);
	expect((await abruf()).status).toBe(401);
	expect((await abruf('kvit_ha_' + 'x'.repeat(43))).status).toBe(401);
	expect((await abruf(schluessel, 'POST')).status).toBe(401);
	expect((await abruf(schluessel, 'GET', '/api/v1/info')).status).toBe(401);
	const r = await abruf(schluessel);
	expect(r.headers.get('cache-control')).toBe('no-store');
	expect(await r.json()).toEqual({ app: 'kvit', instanz_id: expect.any(String), heute: tag_schluessel(new Date()), abgleich_am: paperless_stand().am!.toISOString(), rechnungen: 0, antworten: 0, fristen: {}, rechnungsfristen: {}, antwortfristen: {} });
});

test('Ein neuer Schlüssel behält die Instanz, aber keine Freigabe des alten', async () => {
	const a = await ha_aendern('anlegen', '', true);
	const alt = (await ha_einstellung())!;
	const vorher = await ha_freigabe(a.schluessel!);
	await ha_aendern('trennen', alt.id, false);
	expect((await abruf(a.schluessel)).status).toBe(401);
	const b = await ha_aendern('anlegen', '', false);
	expect(await ha_freigabe(b.schluessel!)).toEqual({ instanz_id: vorher!.instanz_id, betraege: false });
	await expect(ha_aendern('betraege', alt.id, true)).rejects.toMatchObject({ status: 409 });
	expect(await ha_freigabe(a.schluessel!)).toBeNull();
});

test('Private, vertrauliche, fehlende und erledigte Belege zählen auch bei abweichendem Register nirgends mit', async () => {
	await belegen({ besitzer: 'anna' });
	await belegen({}, 3);
	await belegen({}, 4321);
	await belegen({}, null, 'Lohnabrechnung');
	await belegen({ art: 'Lohnabrechnung' });
	await belegen({ fehlt: true });
	await belegen({ erledigtAm: new Date() });
	await belegen();
	welt.dokumente.pop();
	expect(await ha_uebersicht(true)).toMatchObject({ rechnungen: 0, antworten: 0, fristen: {}, rechnungsfristen: {}, antwortfristen: {}, betraege: { summen: {}, ohne_betrag: 0 } });
});

test('Wechselt der Besitzer in Paperless, verschwindet die Frist auch vor dem lokalen Nachziehen', async () => {
	await belegen();
	expect((await ha_uebersicht(false))?.rechnungen).toBe(1);
	welt.dokumente[0].owner = 4;
	await register_nachziehen(Date.now() + 600_000);
	expect((await ha_uebersicht(false))?.fristen).toEqual({});
});

test('Erst nach Freigabe kommen Summen je Währung, nie Namen, Inhalte oder Beträge zu Antworten', async () => {
	await belegen({ betrag: 0.1 });
	await belegen({ betrag: 0.2 });
	await belegen({ betrag: 7.01, waehrung: 'CHF' });
	await belegen({ betrag: null, faellig: null });
	await belegen({ aufgabe: 'antworten', faellig: '2027-01-21' });
	const { schluessel } = await ha_aendern('anlegen', '', false);
	const { id } = (await ha_einstellung())!;
	const stand = { app: 'kvit', instanz_id: expect.any(String), heute: tag_schluessel(new Date()), abgleich_am: paperless_stand().am!.toISOString(), rechnungen: 4, antworten: 1, fristen: { '2027-01-18': 3, '2027-01-21': 1 }, rechnungsfristen: { '2027-01-18': 3 }, antwortfristen: { '2027-01-21': 1 } };
	expect(await (await abruf(schluessel)).json()).toEqual(stand);
	await einstellen(anna, { was: 'betraege', id, betraege: 'an' });
	expect(await (await abruf(schluessel)).json()).toEqual({ ...stand, betraege: { summen: { EUR: 30, CHF: 701 }, ohne_betrag: 1 } });
	await einstellen(anna, { was: 'betraege', id, betraege: 'aus' });
	expect(await (await abruf(schluessel)).json()).toEqual(stand);
});

test('Am selben Tag zählt jede gemeinsame Frist auch für ihre Art', async () => {
	await belegen();
	await belegen({ aufgabe: 'antworten' });
	await belegen({ aufgabe: 'antworten', faellig: null });
	await belegen({ besitzer: 'anna' });
	await belegen({ aufgabe: 'antworten' }, 3);
	expect(await ha_uebersicht(false)).toMatchObject({
		rechnungen: 1, antworten: 2, fristen: { '2027-01-18': 2 },
		rechnungsfristen: { '2027-01-18': 1 }, antwortfristen: { '2027-01-18': 1 }
	});
});

test('Ein Abgleich aus der Zukunft bestätigt keine Aufgaben', async () => {
	paperless_stand(true).am!.setTime(Date.now() + 60_000);
	expect(await ha_uebersicht(false)).toBeNull();
});

test('Ein gestörter oder veralteter Abgleich liefert keine scheinbar leere Übersicht', async () => {
	const { schluessel } = await ha_aendern('anlegen', '', false);
	paperless_stand(false, 'Paperless fehlt');
	expect((await abruf(schluessel)).status).toBe(503);
	paperless_stand(true).am!.setTime(Date.now() - 300_001);
	expect((await abruf(schluessel)).status).toBe(503);
});

test('Ohne aktuelle Bestätigung aus Paperless kann niemand die Freigabe erweitern, widerrufen geht weiter', async () => {
	await einstellen(anna, { was: 'anlegen' });
	const { id } = (await ha_einstellung())!;
	welt.gestoert = true;
	paperless_stand(false, 'Paperless fehlt');
	expect(await einstellen(anna, { was: 'betraege', id, betraege: 'an' })).toMatchObject({ status: 503 });
	expect(await ha_einstellung()).toEqual({ id, betraege: false });
	await einstellen(anna, { was: 'trennen', id });
	expect(await ha_einstellung()).toBeNull();
	expect(await einstellen(anna, { was: 'anlegen' })).toMatchObject({ status: 503 });
});

test.each(['trennen', 'betraege'] as const)('Die Freigabe endet auch für einen laufenden Abruf (%s)', async (was) => {
	await belegen();
	const { schluessel } = await ha_aendern('anlegen', '', true);
	const { id } = (await ha_einstellung())!;
	welt.unterwegs = async (weg) => {
		if (!weg.startsWith('/api/documents/')) return;
		welt.unterwegs = undefined;
		await ha_aendern(was, id, false);
	};
	const r = await abruf(schluessel);
	expect(r.status).toBe(was === 'trennen' ? 401 : 200);
	expect(await r.json()).not.toHaveProperty('betraege');
});
