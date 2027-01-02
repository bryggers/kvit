/** Anmelden, hereinkommen, draußen bleiben: OpenID Connect von Anfang bis Ende gegen einen kleinen Anbieter (anbieter.ts). */
import { afterAll, afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { abgleichen, sitzungen_aufraeumen } from '#lib/server/abgleich';
import { konfig_setzen } from '#lib/server/anmeldung_konfig';
import { SITZUNGSDAUER_MS, sitzung_anlegen, sitzung_beenden, sitzung_pruefen, weiter_lesen } from '#lib/server/auth';
import { db } from '#lib/server/db';
import { benutzer, pushAnmeldung, sitzung } from '#lib/server/db/schema';
import { handle } from '../src/hooks.server';
import { POST as abmelden } from '../src/routes/abmelden/+server';
import { POST as alle_abmelden } from '../src/routes/abmelden/alle/+server';
import { GET as beginnen } from '../src/routes/anmelden/oidc/+server';
import { GET as rueckruf } from '../src/routes/anmelden/rueckruf/+server';
import { anbieter } from './anbieter';
import { fangen, leeren, person } from './hilfe';

const ANNA = { sub: 'sub-anna', preferred_username: 'anna', name: 'Anna Muster', email: 'anna@example.org', groups: ['haushalt'] };
let sso: Awaited<ReturnType<typeof anbieter>>;

beforeEach(async () => {
	await leeren();
	sso = await anbieter(ANNA);
	einrichten();
});
afterEach(() => sso.zu());
afterAll(() => konfig_setzen(undefined));

const einrichten = (mehr: { issuer?: string; secret?: string; gruppen?: string[] } = {}) =>
	konfig_setzen({ paperless: false, oidc: { issuer: mehr.issuer ?? sso.url, client_id: 'kvit-test', client_secret: mehr.secret ?? 'nicht-geheim', name: 'SSO', gruppen: mehr.gruppen ?? ['haushalt'] } });

/** Ein Browser: hält Cookies und folgt der Anmeldung. */
function browser() {
	const dose = new Map<string, string>();
	const cookies = { get: (n: string) => dose.get(n), set: (n: string, w: string) => void dose.set(n, w), delete: (n: string) => void dose.delete(n) };
	const holen = (weg: (e: any) => any, url: string | URL) => fangen(() => weg({ url: new URL(url, 'https://kvit.test'), cookies, locals: {} }));
	return {
		dose,
		cookies,
		beginnen: async (pfad = '/anmelden/oidc?weiter=/dokument/3') => (await holen(beginnen, pfad)).wurf!.location!,
		zurueck: async (url: string | URL) => (await holen(rueckruf, url)).wurf!.location!
	};
}
const hinein = async () => {
	const b = browser();
	return { b, ziel: await b.zurueck(sso.zustimmen(await b.beginnen())) };
};

describe('Anmelden', () => {
	test('führt zum Anbieter, zurück und zu der Seite, zu der man wollte', async () => {
		const { b, ziel } = await hinein();
		expect(ziel).toBe('/dokument/3');
		expect([...b.dose.keys()]).toEqual(['kvit_sitzung']);
		expect((await sitzung_pruefen(b.dose.get('kvit_sitzung')!))!.benutzer).toMatchObject({ oidcSub: 'sub-anna', benutzername: 'anna' });
		// In der Datenbank steht nie die Sitzung selbst.
		expect((await db.select().from(sitzung))[0].id).not.toContain(b.dose.get('kvit_sitzung')!);
	});

	test('die erste Person bekommt alles, jede weitere zunächst nur Offenes', async () => {
		await hinein();
		sso.stand.person = { ...ANNA, sub: 'sub-ben', preferred_username: 'ben', name: 'Ben Muster' };
		await hinein();
		// Noch einmal anmelden ändert daran nichts.
		await db.update(benutzer).set({ umfang: 'alles' }).where(eq(benutzer.benutzername, 'ben'));
		await hinein();
		const alle = await db.select().from(benutzer).orderBy(benutzer.angelegtAm);
		expect(alle.map((b) => [b.benutzername, b.umfang])).toEqual([['anna', 'alles'], ['ben', 'alles']]);
		expect(alle[0].neuAb.getTime()).toBe(0);
		expect(alle[1].neuAb.getTime()).toBeGreaterThan(Date.now() - 60_000);
	});

	test('ohne die Gruppe kommt niemand hinein, und es bleibt nichts zurück', async () => {
		for (const groups of [['fremde'], undefined, 'fremde', 'haushalt,fremde', []]) {
			sso.stand.person = { ...ANNA, groups };
			expect((await hinein()).ziel).toBe('/anmelden/fehler?grund=verboten');
		}
		expect(await db.select().from(benutzer)).toEqual([]);
		expect(await db.select().from(sitzung)).toEqual([]);
		// Eine einzelne Gruppe schicken manche Anbieter als Text.
		sso.stand.person = { ...ANNA, groups: 'haushalt' };
		expect((await hinein()).ziel).toBe('/dokument/3');
	});

	test('nennt den Grund, wenn etwas nicht stimmt', async () => {
		const b = browser();
		expect(await b.zurueck('/anmelden/rueckruf?code=x&state=y')).toBe('/anmelden/fehler?grund=abgelaufen');
		expect(await b.zurueck('/anmelden/rueckruf?error=access_denied')).toBe('/anmelden/fehler?grund=abgelehnt');
		const falsch = sso.zustimmen(await b.beginnen());
		falsch.searchParams.set('state', 'fremd');
		expect(await b.zurueck(falsch)).toBe('/anmelden/fehler?grund=abgelaufen');
		einrichten({ secret: 'falsch' });
		expect((await hinein()).ziel).toBe('/anmelden/fehler?grund=client');
		einrichten({ issuer: `${sso.url}/weg` });
		expect(await browser().beginnen()).toBe('/anmelden/fehler?grund=issuer');
	});

	test('nach der Anmeldung geht es nie auf eine fremde Seite', () => {
		for (const w of ['//boese.test', '/.//boese.test', '/a/..//boese.test', '/\\boese.test', '/\t/boese.test', 'https://boese.test', 'javascript:alert(1)', '', null, undefined]) expect(weiter_lesen(w), String(w)).toBe('/');
		expect(weiter_lesen('/dokument/3?von=/offen#x')).toBe('/dokument/3?von=/offen#x');
	});
});

describe('Sitzung', () => {
	test('läuft ab, verlängert sich bei Benutzung und verschwindet beim Aufräumen', async () => {
		const anna = await person('anna');
		const { id } = await sitzung_anlegen(anna.id);
		const setzen = (tage: number) => db.update(sitzung).set({ laeuftAbAm: new Date(Date.now() + tage * 86_400_000) });
		expect(await sitzung_pruefen(id)).toMatchObject({ benutzer: { id: anna.id } });
		await setzen(20);
		expect((await sitzung_pruefen(id))!.verlaengert_bis!.getTime()).toBeGreaterThan(Date.now() + SITZUNGSDAUER_MS - 60_000);
		// Am selben Tag nicht noch einmal, am übernächsten schon: Die 90 Tage zählen ab dem letzten Öffnen.
		expect((await sitzung_pruefen(id))!.verlaengert_bis).toBeUndefined();
		await setzen(88);
		// Lässt sich das gerade nicht eintragen, gilt die Anmeldung trotzdem.
		vi.spyOn(db, 'update').mockImplementationOnce(() => ({ set: () => ({ where: () => Promise.reject(new Error('No space left on device')) }) }) as never);
		expect(await sitzung_pruefen(id)).toEqual({ benutzer: expect.objectContaining({ id: anna.id }) });
		expect((await sitzung_pruefen(id))!.verlaengert_bis!.getTime()).toBeGreaterThan(Date.now() + SITZUNGSDAUER_MS - 60_000);
		await setzen(-1);
		expect(await sitzungen_aufraeumen()).toBe(1);
		expect(await sitzung_pruefen(id)).toBeNull();
		expect(await sitzung_pruefen('geraten')).toBeNull();
	});

	test('Name und Adresse kommen täglich nach, beim Abmelden wird das Token widerrufen', async () => {
		const { b } = await hinein();
		sso.stand.person = { ...ANNA, name: 'Anna Neu' };
		const [anna] = await db.select().from(benutzer);
		expect(await abgleichen(anna)).toBe(true);
		expect((await db.select().from(benutzer))[0].anzeigename).toBe('Anna Neu');
		const [s] = await db.select().from(sitzung);
		expect(sso.refresh.has(s.refreshToken!)).toBe(true);
		await sitzung_beenden(b.dose.get('kvit_sitzung')!);
		expect(sso.widerrufen).toEqual([s.refreshToken]);
	});

	test('auf allen Geräten abmelden beendet nur die Sitzungen und Mitteilungen dieses Kontos', async () => {
		const erste = await hinein();
		const zweite = await hinein();
		const anna = (await sitzung_pruefen(erste.b.dose.get('kvit_sitzung')!))!.benutzer;
		sso.stand.person = { ...ANNA, sub: 'sub-ben', preferred_username: 'ben', name: 'Ben Muster' };
		const ben = await hinein();
		const ben_benutzer = (await sitzung_pruefen(ben.b.dose.get('kvit_sitzung')!))!.benutzer;
		await db.insert(pushAnmeldung).values([
			{ benutzerId: anna.id, endpunkt: 'anna-telefon', p256dh: 'x', auth: 'x' },
			{ benutzerId: anna.id, endpunkt: 'anna-tablet', p256dh: 'x', auth: 'x' },
			{ benutzerId: ben_benutzer.id, endpunkt: 'ben-telefon', p256dh: 'x', auth: 'x' }
		]);
		const annas_sitzungen = await db.select().from(sitzung).where(eq(sitzung.benutzerId, anna.id));
		const cookies = { delete: vi.fn() };
		const antwort = await alle_abmelden({ cookies, locals: { benutzer: anna } } as never);

		expect(antwort.status).toBe(204);
		expect(await sitzung_pruefen(erste.b.dose.get('kvit_sitzung')!)).toBeNull();
		expect(await sitzung_pruefen(zweite.b.dose.get('kvit_sitzung')!)).toBeNull();
		expect(await sitzung_pruefen(ben.b.dose.get('kvit_sitzung')!)).not.toBeNull();
		expect((await db.select().from(pushAnmeldung)).map((p) => p.endpunkt)).toEqual(['ben-telefon']);
		expect(sso.widerrufen).toEqual(expect.arrayContaining(annas_sitzungen.map((s) => s.refreshToken)));
		expect(cookies.delete).toHaveBeenCalledWith('kvit_sitzung', { path: '/' });
	});

	test('nicht mehr in der Gruppe: am nächsten Tag abgemeldet und keine Mitteilungen mehr', async () => {
		vi.spyOn(console, 'log').mockImplementation(() => {});
		const { b } = await hinein();
		const [anna] = await db.select().from(benutzer);
		await db.insert(pushAnmeldung).values({ benutzerId: anna.id, endpunkt: 'anna', p256dh: 'x', auth: 'x' });
		const gilt = async () => (await sitzung_pruefen(b.dose.get('kvit_sitzung')!)) !== null;
		// Nennt der Anbieter dabei gar keine Gruppen, heißt das nichts.
		for (const groups of [['haushalt', 'andere'], undefined]) {
			sso.stand.person = { ...ANNA, groups };
			expect(await abgleichen(anna)).toBe(true);
			expect(await gilt(), String(groups)).toBe(true);
		}
		sso.stand.person = { ...ANNA, groups: ['andere'] };
		await abgleichen(anna);
		expect(await gilt()).toBe(false);
		expect(await db.$count(pushAnmeldung)).toBe(0);
	});

	test('Abmelden nimmt auch die Mitteilungen dieses Geräts mit, aber nur die eigenen', async () => {
		const [anna, ben] = [await person('anna'), await person('ben')];
		const { id } = await sitzung_anlegen(anna.id);
		const b = browser();
		b.dose.set('kvit_sitzung', id);
		const weg = (endpunkt: string) =>
			fangen(() => abmelden({ request: new Request('https://kvit.test/abmelden', { method: 'POST', body: new URLSearchParams({ endpunkt }) }), cookies: b.cookies, locals: { benutzer: anna } } as never));
		await weg('ben');
		expect(await db.select().from(pushAnmeldung)).toHaveLength(2);
		expect((await weg('anna')).wurf?.location).toBe('/abgemeldet');
		expect((await db.select().from(pushAnmeldung)).map((g) => g.benutzerId)).toEqual([ben.id]);
		expect(await sitzung_pruefen(id)).toBeNull();
	});
});

describe('Einlass', () => {
	async function anfrage(pfad: string, o: { cookie?: string; methode?: string; kopf?: Record<string, string>; body?: BodyInit } = {}) {
		const url = new URL(pfad, 'https://kvit.test');
		const event = { url, request: new Request(url, { method: o.methode ?? 'GET', headers: o.kopf, body: o.body }), cookies: { get: () => o.cookie, set: () => {}, delete: () => {} }, locals: {} };
		const { wert, wurf } = await fangen(async () => handle({ event, resolve: async () => new Response('seite') } as never));
		return wurf ? { status: wurf.status, ziel: wurf.location } : { status: (wert as Response).status, kopf: (wert as Response).headers };
	}

	test('jede Seite trägt die Schutz-Kopfzeilen', async () => {
		const { kopf } = await anfrage('/anmelden');
		expect(Object.fromEntries(kopf!)).toMatchObject({ 'x-frame-options': 'DENY', 'content-security-policy': "frame-ancestors 'none'", 'referrer-policy': 'same-origin', 'x-content-type-options': 'nosniff' });
	});

	test('offen ist nur, was offen sein muss, und nichts, was ähnlich heißt', async () => {
		for (const p of ['/anmelden', '/anmelden/oidc', '/abgemeldet', '/gesundheit', '/service-worker.js', '/manifest.webmanifest']) expect((await anfrage(p)).status, p).toBe(200);
		for (const p of ['/', '/neu', '/dokument/3', '/dokument/3/datei', '/ablage/mehr', '/benutzerbild/1', '/anmeldenx', '/gesundheit2']) expect(await anfrage(p), p).toEqual({ status: 303, ziel: `/anmelden?weiter=${encodeURIComponent(p)}` });
	});

	test('ohne Anmeldung nur kurze Anfragen, mit Sitzung auch Dateien', async () => {
		const anna = await person('anna');
		const { id } = await sitzung_anlegen(anna.id);
		const status = async (pfad: string, bytes: number, cookie?: string) => (await anfrage(pfad, { methode: 'POST', body: 'x'.repeat(bytes), cookie })).status;
		for (const p of ['/anmelden', '/abmelden', '/api/v1/anklopfen']) expect([await status(p, 200), await status(p, 200_000)], p).toEqual([200, 413]);
		expect(await status('/ablage', 200_000, id)).toBe(200);
	});

	test('Datenwege antworten ohne Sitzung mit 401 statt mit einer Umleitung', async () => {
		for (const p of ['/live', '/push/anmelden', '/push/probe']) expect((await anfrage(p, { methode: 'POST' })).status, p).toBe(401);
		expect((await anfrage('/offen', { methode: 'POST', kopf: { 'x-sveltekit-action': 'true' } })).status).toBe(401);
	});

	test('mit Sitzung hinein, mit einer abgelaufenen nicht', async () => {
		const anna = await person('anna');
		const { id } = await sitzung_anlegen(anna.id);
		expect((await anfrage('/neu', { cookie: id })).status).toBe(200);
		await db.update(sitzung).set({ laeuftAbAm: new Date(0) });
		expect((await anfrage('/neu', { cookie: id })).status).toBe(303);
	});
});
