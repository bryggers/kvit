/** Ohne OpenID Connect: Anmelden mit dem Konto aus Paperless, samt zweitem Faktor, Bremse und Rauswurf. Dazu /metrics. */
import { once } from 'node:events';
import { createServer } from 'node:http';
import { afterAll, afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { anmeldung_konfig, konfig_setzen } from '#lib/server/anmeldung_konfig';
import { person_aufnehmen, sitzung_anlegen, sitzung_pruefen } from '#lib/server/auth';
import { bremse_groesse, bremse_zuruecksetzen, gebremst, SPERRE_MS, wartezeit_text } from '#lib/server/bremse';
import { db } from '#lib/server/db';
import { benutzer, pushAnmeldung, sitzung } from '#lib/server/db/schema';
import * as dok from '#lib/server/dokumente';
import { alten_weg_schliessen, konten_nachziehen, konten_vergessen, mit_paperless_anmelden } from '#lib/server/paperless_konto';
import { umfang_setzen } from '#lib/server/umfang';
import { handle } from '../src/hooks.server';
import { actions, load } from '../src/routes/anmelden/+page.server';
import { GET as metriken } from '../src/routes/metrics/+server';
import type { Welt } from '../werkzeuge/probewelt/welt';
import { stammdaten } from '#lib/server/paperless';
import { OHNE_FILTER } from '#lib/ablage';
import { liste_laden } from '#lib/server/ablage';
import { fangen, leeren, welt_an, welt_aus } from './hilfe';
import { oidc_setzen, PAPERLESS_URL, probewelt_unter, umgebung_setzen } from './umgebung';

let w: Welt;
beforeEach(async () => {
	await leeren();
	bremse_zuruecksetzen();
	konten_vergessen();
	w = await welt_an();
	konfig_setzen({ oidc: null, paperless: true });
});
afterEach(() => umgebung_setzen());
afterAll(async () => {
	konfig_setzen(undefined);
	await welt_aus();
});

/** Ein Formular abschicken. */
async function senden(o: { name?: string; passwort?: string; code?: string; weiter?: string; adresse?: string }) {
	const dose = new Map<string, string>();
	const koerper = new URLSearchParams({ benutzername: o.name ?? 'anna', passwort: o.passwort ?? 'probewelt', weiter: o.weiter ?? '/', ...(o.code === undefined ? {} : { code: o.code }) });
	const r = await fangen(() =>
		(actions.default as (e: unknown) => unknown)({
			request: new Request('https://kvit.test/anmelden', { method: 'POST', body: koerper }),
			url: new URL('https://kvit.test/anmelden'),
			cookies: { set: (n: string, v: string) => void dose.set(n, v) },
			getClientAddress: () => o.adresse ?? '192.0.2.1'
		})
	);
	const nein = r.wert as { status: number; data: { fehler: string | null; code: boolean; name: string } } | undefined;
	return { ziel: r.wurf?.location, sitzung: dose.get('kvit_sitzung'), status: nein?.status, ...nein?.data };
}
const alle = () => db.select().from(benutzer).orderBy(benutzer.angelegtAm);

describe('Anmelden mit dem Konto aus Paperless', () => {
	test('führt hinein und dorthin, wohin man wollte; die erste Person bekommt alles', async () => {
		const a = await senden({ weiter: '/dokument/3' });
		expect(a.ziel).toBe('/dokument/3');
		expect((await sitzung_pruefen(a.sitzung!))!.benutzer).toMatchObject({ oidcSub: 'paperless:3', benutzername: 'anna', anzeigename: 'Anna Muster', umfang: 'alles' });
		await senden({ name: 'ben' });
		await senden({});
		expect((await alle()).map((b) => [b.benutzername, b.umfang])).toEqual([['anna', 'alles'], ['ben', 'offen']]);
		// In Paperless hat sich dabei nichts geändert, und auf eine fremde Seite geht es nie.
		expect(w.aenderungen).toEqual([]);
		expect((await senden({ weiter: '//boese.test' })).ziel).toBe('/');
	});

	test('bei der internen Anmeldung folgt Kvit keiner Weiterleitung', async () => {
		const alt = PAPERLESS_URL;
		let weiter = false;
		const server = createServer((req, res) => {
			if (req.url === '/weiter') {
				weiter = true;
				res.writeHead(404).end();
			} else res.writeHead(307, { location: '/weiter' }).end();
		}).listen(0, '127.0.0.1');
		try {
			await once(server, 'listening');
			const adresse = server.address();
			if (!adresse || typeof adresse === 'string') throw new Error();
			probewelt_unter(`http://127.0.0.1:${adresse.port}`);
			vi.stubEnv('PAPERLESS_INTERN', PAPERLESS_URL);
			await senden({ code: '123456' });
			expect(weiter).toBe(false);
		} finally {
			probewelt_unter(alt);
			vi.unstubAllEnvs();
			server.close();
		}
	});

	test('ein falsches Passwort lässt nichts zurück', async () => {
		for (const o of [{ passwort: 'falsch' }, { name: 'fremd' }, { name: 'anna:probewelt', passwort: 'x' }]) expect(await senden(o)).toMatchObject({ status: 400, fehler: 'Benutzername oder Passwort stimmt nicht.', code: false, sitzung: undefined });
		expect(await senden({ passwort: '' })).toMatchObject({ status: 400, fehler: 'Bitte Benutzername und Passwort eingeben.' });
		expect([await alle(), await db.select().from(sitzung)]).toEqual([[], []]);
	});

	test('ein Passwort mit Doppelpunkt und Umlauten kommt heil an', async () => {
		w.konten[0].passwort = 'süß:und:geheim ';
		expect((await senden({ passwort: 'süß:und:geheim ' })).ziel).toBe('/');
		expect((await senden({ passwort: 'süß:und:geheim' })).status).toBe(400);
	});

	test('mit zweitem Faktor fragt Kvit nach dem Code und behält Name und Feld', async () => {
		w.konten[0].code = '123456';
		expect(await senden({})).toMatchObject({ status: 401, code: true, fehler: null, name: 'anna', sitzung: undefined });
		expect(await senden({ code: '' })).toMatchObject({ status: 400, code: true, fehler: 'Bitte den Code eingeben.' });
		expect(await senden({ code: '000000' })).toMatchObject({ status: 400, code: true, fehler: 'Dieser Code stimmt nicht oder ist abgelaufen.' });
		expect(await senden({ code: '123456', passwort: 'falsch' })).toMatchObject({ status: 400, code: false });
		expect((await senden({ code: '123 456' })).ziel).toBe('/');
	});

	test('fehlendes Leserecht für die Kontoeinstellungen wird vom Dokumentzugriff unterschieden', async () => {
		for (const rechte of [['view_document'], []]) {
			w.konten[0].user_permissions = rechte;
			expect(await senden({}), rechte.join()).toMatchObject({ status: 400, fehler: expect.stringContaining('UISettings'), sitzung: undefined });
		}
		expect(await alle()).toEqual([]);
	});

	test('wer nur die Kontoeinstellungen lesen darf, braucht noch das Recht für Dokumente', async () => {
		w.konten[0].user_permissions = ['view_uisettings'];
		expect(await senden({})).toMatchObject({ status: 400, fehler: expect.stringContaining('Document'), sitzung: undefined });
		expect(await alle()).toEqual([]);
	});

	test('antwortet Paperless nicht, sagt die Seite das, und es zählt nicht als Fehlversuch', async () => {
		w.gestoert = true;
		for (let i = 0; i < 7; i++) expect(await senden({ passwort: 'falsch' })).toMatchObject({ status: 502, fehler: expect.stringContaining('Paperless antwortet gerade nicht') });
		w.gestoert = false;
		expect((await senden({})).ziel).toBe('/');
	});
});

describe('Bremse', () => {
	test('ein Benutzername von einem Megabyte ist keiner: Paperless bekommt ihn nicht zu sehen, und die Bremse merkt ihn sich nicht', async () => {
		const gefragt = vi.spyOn(globalThis, 'fetch');
		for (let i = 0; i < 3; i++) expect(await senden({ name: 'x'.repeat(1_000_000) + i, passwort: 'egal' })).toMatchObject({ status: 400, fehler: 'Benutzername oder Passwort stimmt nicht.' });
		for (const o of [{ passwort: 'x'.repeat(1_000_000) }, { code: '1'.repeat(1_000_000) }]) expect((await senden(o)).status).toBe(400);
		expect([gefragt.mock.calls.length, bremse_groesse()]).toEqual([0, 0]);
		gefragt.mockRestore();
	});
	test('mit immer neuen Namen und Adressen wächst die Bremse nicht weiter, und eine Sperre überlebt das', async () => {
		const falsch = async () => ({ urteil: 'falsch' as const, wert: null });
		for (let i = 0; i < 5; i++) await gebremst('berta', 'drinnen', falsch);
		for (let i = 0; i < 3400; i++) await gebremst(`name-${i}`, `2001:db8:0:${i.toString(16)}::1`, falsch);
		expect(bremse_groesse()).toBe(10_000);
		expect((await gebremst('berta', 'drinnen', falsch)).warten_ms).toBeGreaterThan(0);
	});
	test('nach fünf Fehlversuchen ist Pause, auch mit dem richtigen Passwort, für andere nicht', async () => {
		for (let i = 0; i < 4; i++) expect((await senden({ passwort: 'falsch' })).status).toBe(400);
		expect(await senden({ passwort: 'falsch', name: ' ANNA' })).toMatchObject({ status: 429, fehler: 'Zu viele Fehlversuche. Bitte in 15 Minuten erneut versuchen.' });
		expect((await senden({})).status).toBe(429);
		expect((await senden({ name: 'ben' })).ziel).toBe('/');
		const spaeter = Date.now() + SPERRE_MS + 1000;
		expect(await mit_paperless_anmelden('anna', 'probewelt', '', '192.0.2.1', spaeter)).toMatchObject({ warten_ms: 0, wert: { konto: { benutzername: 'anna' } } });
	});

	test('hundert zugleich kommen nicht an ihr vorbei', async () => {
		const vorher = w.dokumente.length;
		let gefragt = 0;
		w.stoerung = (weg) => void (weg.startsWith('/api/ui_settings') && gefragt++);
		await Promise.all(Array.from({ length: 100 }, () => senden({ passwort: 'falsch' })));
		expect(gefragt).toBeLessThanOrEqual(5);
		expect(w.dokumente.length).toBe(vorher);
	});

	test('wer reihum Namen durchprobiert, wird an der Adresse erkannt', async () => {
		for (let i = 0; i < 20; i++) await senden({ name: `n${i}`, passwort: 'x' });
		expect((await senden({})).status).toBe(429);
		expect((await senden({ adresse: '192.0.2.9' })).ziel).toBe('/');
	});

	test('unsichtbare Zeichen am Namen ergeben keinen neuen Zähler und kommen gar nicht erst an', async () => {
		w.konten[0].code = '123456';
		let gefragt = 0;
		w.stoerung = (weg) => void (/token|ui_settings/.test(weg) && gefragt++);
		for (const z of ['\x1c', '\x1d', '\u200b', '\u2060', '\x00']) expect(await senden({ name: `anna${z}`, code: '000000', adresse: `192.0.2.${z.charCodeAt(0) % 200}` })).toMatchObject({ status: 400, sitzung: undefined });
		expect(gefragt).toBe(0);
	});

	test('viele fremde Namen verdrängen den Zähler eines bestimmten nicht', async () => {
		const falsch = async () => ({ urteil: 'falsch' as const, wert: null });
		for (let i = 0; i < 4; i++) await gebremst('anna', 'a', falsch);
		for (let i = 0; i < 2400; i++) await gebremst(`n${i}`, `a${i}`, falsch);
		expect((await gebremst('anna', 'a', falsch)).warten_ms).toBeGreaterThan(0);
	});

	test('wer nur den Namen kennt, sperrt niemanden zu Hause aus, und wer von überall her rät, hört nach fünfzig auf', async () => {
		const [falsch, gut] = [async () => ({ urteil: 'falsch' as const, wert: null }), async () => ({ urteil: 'gut' as const, wert: 'drin' })];
		for (let i = 0; i < 7; i++) await gebremst('anna', '203.0.113.9', falsch);
		expect((await gebremst('anna', '203.0.113.9', gut)).wert).toBeUndefined();
		expect((await gebremst('anna', '192.0.2.50', gut)).wert).toBe('drin');
		let geprueft = 0;
		for (let i = 0; i < 60; i++) await gebremst('anna', `198.51.100.${i}`, async () => (geprueft++, falsch()));
		expect(geprueft).toBe(50);
		expect((await gebremst('anna', '192.0.2.50', gut)).wert).toBeUndefined();
	});

	test('auch Codes lassen sich nicht durchprobieren, aber ein fehlender Code ist kein Fehlversuch', async () => {
		w.konten[0].code = '123456';
		for (let i = 0; i < 8; i++) expect((await senden({})).status).toBe(401);
		for (let i = 0; i < 5; i++) await senden({ code: `00000${i}` });
		expect((await senden({ code: '123456' })).status).toBe(429);
	});

	test('Wartezeiten liest man wie einen Satz', () => {
		expect([1000, 15 * 60_000, 89 * 60_000, 120 * 60_000].map(wartezeit_text)).toEqual(['einer Minute', '15 Minuten', '89 Minuten', '2 Stunden']);
	});
});

describe('Konten in Paperless ändern sich', () => {
	const angemeldet = async (name = 'anna') => {
		const { sitzung: s } = await senden({ name });
		const { benutzer: b } = (await sitzung_pruefen(s!))!;
		await db.insert(pushAnmeldung).values({ benutzerId: b.id, endpunkt: name, p256dh: 'x', auth: 'x' });
		return { s: s!, id: b.id };
	};

	test('gesperrt, gelöscht oder ohne Recht: abgemeldet und keine Mitteilungen mehr', async () => {
		for (const tun of [() => (w.konten[0].is_active = false), () => (w.konten[0].user_permissions = ['view_uisettings']), () => (w.konten = w.konten.slice(1))]) {
			await leeren();
			konten_vergessen();
			w = await welt_an();
			const [anna, ben] = [await angemeldet(), await angemeldet('ben')];
			tun();
			await konten_nachziehen();
			expect([await sitzung_pruefen(anna.s), (await sitzung_pruefen(ben.s))?.benutzer.benutzername]).toEqual([null, 'ben']);
			expect((await db.select().from(pushAnmeldung)).map((g) => g.endpunkt)).toEqual(['ben']);
			// Auf ihren Haken wartet der Posteingang nicht mehr.
			expect((await alle())[0].umfang).toBe('offen');
		}
	});

	test('wieder freigegeben und zurück auf „Alles“: Was vorher neu war, ist es noch', async () => {
		w.ablegen({ title: 'Bestand', content: 'alt', tags: [], added: '2026-01-01T09:00:00Z' });
		await dok.aufnehmen();
		const { id } = await angemeldet();
		const d = w.ablegen({ title: 'Brief', content: 'neu' });
		await dok.aufnehmen();
		w.konten[0].is_active = false;
		await konten_nachziehen();
		w.konten[0].is_active = true;
		await senden({});
		expect((await alle())[0].umfang).toBe('offen');
		await umfang_setzen(id, 'alles');
		expect((await dok.neue((await alle())[0])).map((x) => x.d.id)).toEqual([d.id]);
	});

	test('wer Superuser ist oder das Recht über eine Gruppe hat, bleibt', async () => {
		const a = await angemeldet();
		w.konten[0].user_permissions = [];
		Object.assign(w.konten[0], { inherited_permissions: ['documents.view_document'] });
		await konten_nachziehen();
		Object.assign(w.konten[0], { inherited_permissions: [], is_superuser: true });
		konten_vergessen();
		await konten_nachziehen();
		expect(await sitzung_pruefen(a.s)).not.toBeNull();
	});

	test('ein neuer Name kommt nach, die Person bleibt dieselbe', async () => {
		const a = await angemeldet();
		Object.assign(w.konten[0], { username: 'anna.neu', first_name: '', last_name: '' });
		await konten_nachziehen();
		expect(await alle()).toMatchObject([{ id: a.id, benutzername: 'anna.neu', anzeigename: 'anna.neu' }]);
		await senden({ name: 'anna.neu' });
		expect(await alle()).toHaveLength(1);
	});

	test('eine leere Liste oder eine Störung wirft niemanden hinaus', async () => {
		const a = await angemeldet();
		w.konten = [];
		await konten_nachziehen();
		w.gestoert = true;
		await expect(konten_nachziehen()).rejects.toThrow('503');
		expect(await sitzung_pruefen(a.s)).not.toBeNull();
	});

	test('höchstens alle fünf Minuten, nach einer Störung aber gleich mit dem nächsten Lauf', async () => {
		const a = await angemeldet();
		const [jetzt, minute] = [Date.now(), 60_000];
		await konten_nachziehen(jetzt);
		w.konten[0].is_active = false;
		await konten_nachziehen(jetzt + 4 * minute);
		expect(await sitzung_pruefen(a.s)).not.toBeNull();
		w.gestoert = true;
		await expect(konten_nachziehen(jetzt + 5 * minute)).rejects.toThrow('503');
		w.gestoert = false;
		await konten_nachziehen(jetzt + 6 * minute);
		expect(await sitzung_pruefen(a.s)).toBeNull();
	});

	test('„anna“ und „ANNA“ sind in Paperless zwei, und keine sieht die Dokumente der anderen', async () => {
		w.konten.push({ id: 9, username: 'ANNA', passwort: 'probewelt' });
		await dok.aufnehmen();
		const d = w.ablegen({ title: 'Nur für anna', content: 'x', owner: 3, added: new Date(Date.now() - 300_000).toISOString() });
		await stammdaten(true);
		await dok.aufnehmen();
		const [klein, gross] = [await angemeldet('anna'), await angemeldet('ANNA')];
		const sieht = async (s: string) => (await dok.eines(d.id, (await sitzung_pruefen(s))!.benutzer)) !== null;
		expect([await sieht(klein.s), await sieht(gross.s)]).toEqual([true, false]);
		const zeilen = async (s: string) => (await liste_laden((await sitzung_pruefen(s))!.benutzer, OHNE_FILTER)).zahl;
		expect([await zeilen(klein.s), await zeilen(gross.s)]).toEqual([1, 0]);
	});

	test('wer sich über OpenID Connect anmeldet, ist nicht gemeint', async () => {
		const b = await person_aufnehmen({ sub: 'sub-carla', benutzername: 'carla', anzeigename: 'Carla', email: null, bild_url: null });
		const { id } = await sitzung_anlegen(b.id);
		await konten_nachziehen();
		expect(await sitzung_pruefen(id)).not.toBeNull();
	});
});

describe('Wechsel der Anmeldung', () => {
	const ueber_oidc = (sub: string, benutzername: string) => person_aufnehmen({ sub, benutzername, anzeigename: 'Anna Muster', email: null, bild_url: null });

	test('von OpenID Connect zu Paperless und zurück bleibt die Person dieselbe', async () => {
		const vorher = await ueber_oidc('sub-anna', 'Anna');
		await senden({});
		expect(await alle()).toMatchObject([{ id: vorher.id, oidcSub: 'paperless:3', benutzername: 'anna', umfang: 'alles' }]);
		await ueber_oidc('sub-anna-neu', 'ANNA');
		expect(await alle()).toMatchObject([{ id: vorher.id, oidcSub: 'sub-anna-neu' }]);
	});

	test('wer sich beim Anbieter umbenennt, bekommt damit nicht die Post von jemand anderem', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		await ueber_oidc('sub-anna', 'anna');
		await ueber_oidc('sub-ben', 'ben');
		// Auch nicht auf Umwegen oder während Paperless nicht antwortet.
		for (const name of ['ANNA', 'admin', 'niemand']) expect((await ueber_oidc('sub-ben', name)).benutzername, name).toBe('ben');
		w.gestoert = true;
		expect((await ueber_oidc('sub-ben', 'anna')).benutzername).toBe('ben');
		w.gestoert = false;
		// In anderer Schreibweise käme jemand Neues genauso an ihre Belege.
		await expect(ueber_oidc('sub-neu', 'Anna')).rejects.toMatchObject({ grund: 'verboten' });
		expect((await alle()).map((b) => b.benutzername)).toEqual(['anna', 'ben']);
	});

	test('heißt das Konto in Paperless inzwischen auch anders, gilt der neue Name', async () => {
		await ueber_oidc('sub-ben', 'ben');
		w.konten.find((k) => k.username === 'ben')!.username = 'bodo';
		expect((await ueber_oidc('sub-ben', 'bodo')).benutzername).toBe('bodo');
		expect(await alle()).toHaveLength(1);
	});

	test('den Namen eines Superusers nimmt niemand nachträglich an, auch ohne eigenes Konto in Paperless', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		w.konten.push({ id: 9, username: 'admin', passwort: 'probewelt', is_superuser: true });
		await ueber_oidc('sub-anna', 'anna');
		await ueber_oidc('sub-gast', 'gast');
		expect((await ueber_oidc('sub-gast', 'admin')).benutzername).toBe('gast');
		// Wer Kvit allein benutzt und sich beim Anbieter verschrieben hatte, darf den Namen berichtigen.
		await db.delete(benutzer);
		await ueber_oidc('sub-ich', 'admn');
		expect((await ueber_oidc('sub-ich', 'admin')).benutzername).toBe('admin');
	});

	test('den Namen von Kvits eigenem Konto bekommt beim ersten Mal nur, wer Kvit einrichtet', async () => {
		expect((await ueber_oidc('sub-anna', 'kvit')).benutzername).toBe('kvit');
		await db.delete(benutzer);
		await ueber_oidc('sub-anna', 'anna');
		await expect(ueber_oidc('sub-gast', 'KVIT')).rejects.toMatchObject({ grund: 'verboten' });
		expect((await alle()).map((b) => b.benutzername)).toEqual(['anna']);
	});

	test('wer unter diesem Namen schon da war, kommt auch nach einem Wechsel des Anbieters wieder herein', async () => {
		await ueber_oidc('alt-ich', 'kvit');
		expect((await ueber_oidc('neu-ich', 'kvit')).benutzername).toBe('kvit');
		// Oder von der Anmeldung über Paperless, und jemand anders war schneller.
		await db.delete(benutzer);
		await ueber_oidc('paperless:1', 'kvit');
		await ueber_oidc('sub-ben', 'ben');
		expect((await ueber_oidc('sub-ich', 'kvit')).benutzername).toBe('kvit');
	});

	test('ist das Konto in Paperless abgeschaltet, ist auch draußen, wer über den Anbieter hereinkam', async () => {
		konfig_setzen({ paperless: false, oidc: { issuer: 'https://sso.test', client_id: 'kvit', name: 'SSO', gruppen: [] } });
		const [anna, ben] = await Promise.all([ueber_oidc('sub-anna', 'Anna'), ueber_oidc('sub-ben', 'ben')]);
		const s = [(await sitzung_anlegen(anna.id)).id, (await sitzung_anlegen(ben.id)).id];
		await db.insert(pushAnmeldung).values({ benutzerId: anna.id, endpunkt: 'anna', p256dh: 'x', auth: 'x' });
		w.konten[0].is_active = false;
		await konten_nachziehen();
		expect((await Promise.all(s.map(sitzung_pruefen))).map((x) => x?.benutzer.benutzername ?? null)).toEqual([null, 'ben']);
		expect(await db.select().from(pushAnmeldung)).toEqual([]);
		// Und kommt nicht wieder herein, solange es so ist. Antwortet Paperless nicht, geht es trotzdem.
		await expect(ueber_oidc('sub-anna', 'Anna')).rejects.toMatchObject({ grund: 'verboten' });
		w.gestoert = true;
		expect((await ueber_oidc('sub-anna', 'Anna')).id).toBe(anna.id);
		w.gestoert = false;
		w.konten[0].is_active = true;
		expect((await ueber_oidc('sub-anna', 'Anna')).id).toBe(anna.id);
	});

	test('Sitzungen und Geräte vom bisherigen Weg enden beim Start, die vom neuen bleiben', async () => {
		const { sitzung: alt } = await senden({});
		const b = await ueber_oidc('sub-ben', 'ben');
		const { id: neu } = await sitzung_anlegen(b.id);
		await db.insert(pushAnmeldung).values((await alle()).map((x) => ({ benutzerId: x.id, endpunkt: x.benutzername, p256dh: 'x', auth: 'x' })));
		const da = async () => [await sitzung_pruefen(alt!), await sitzung_pruefen(neu)].map(Boolean);
		konfig_setzen({ paperless: false, oidc: { issuer: 'https://sso.test', client_id: 'kvit', name: 'SSO', gruppen: [] } });
		await alten_weg_schliessen();
		expect(await da()).toEqual([false, true]);
		expect((await db.select().from(pushAnmeldung)).map((g) => g.endpunkt)).toEqual(['ben']);
		konfig_setzen({ oidc: null, paperless: true });
		await alten_weg_schliessen();
		expect(await da()).toEqual([false, false]);
	});

	test('zwei verschiedene beim selben Anbieter werden nie zu einer, auch mit gleichem Namen', async () => {
		await ueber_oidc('sub-1', 'anna');
		await ueber_oidc('sub-2', 'anna');
		expect((await alle()).map((b) => b.oidcSub)).toEqual(['sub-1', 'sub-2']);
	});
});

describe('Welcher Weg gilt', () => {
	const seite = (locals = {}) => fangen(() => (load as (e: unknown) => unknown)({ url: new URL('https://kvit.test/anmelden?weiter=/offen'), locals }));
	afterEach(() => oidc_setzen('https://sso.test/realms/kvit', 'kvit-test', 'nicht-geheim', ['haushalt']));

	test('mit Anbieter geht es gleich dorthin, und das Formular nimmt nichts an', async () => {
		konfig_setzen(undefined);
		expect(anmeldung_konfig()).toMatchObject({ paperless: false, oidc: { client_id: 'kvit-test' } });
		expect((await seite()).wurf?.location).toBe('/anmelden/oidc?weiter=%2Foffen');
		expect(await senden({})).toMatchObject({ status: 404, sitzung: undefined });
		expect(await alle()).toEqual([]);
	});

	test('ohne Anbieter steht das Formular da, halb eingerichtet startet Kvit nicht', async () => {
		oidc_setzen();
		konfig_setzen(undefined);
		expect(anmeldung_konfig()).toEqual({ oidc: null, paperless: true });
		expect((await seite()).wert).toEqual({ weiter: '/offen' });
		expect((await seite({ benutzer: {} })).wurf?.location).toBe('/offen');
		// Auch wenn beide fehlen, aber sonst etwas davon dasteht: Dann war OpenID Connect gemeint.
		for (const [i, c, s, g, fehlt] of [['https://sso.test', undefined, undefined, [], 'OIDC_CLIENT_ID fehlt'], [undefined, 'kvit', undefined, [], 'OIDC_ISSUER fehlt'], [undefined, undefined, 'x', [], 'OIDC_ISSUER und OIDC_CLIENT_ID fehlt'], [undefined, undefined, undefined, ['haushalt'], 'OIDC_ISSUER und']] as [string?, string?, string?, string[]?, string?][]) {
			oidc_setzen(i, c, s, g);
			konfig_setzen(undefined);
			expect(() => anmeldung_konfig()).toThrow(fehlt);
		}
	});
});

describe('/metrics', () => {
	const holen = (kopf: Record<string, string> = {}) => fangen(async () => metriken({ request: new Request('https://kvit.test/metrics', { headers: kopf }) } as never));

	test('gibt es nur mit Schlüssel', async () => {
		expect((await holen()).wurf?.status).toBe(404);
		umgebung_setzen({ METRIK_SCHLUESSEL: 'geheim' });
		for (const k of [{}, { authorization: 'geheim' }, { authorization: 'Bearer falsch' }] as Record<string, string>[]) expect((await holen(k)).wert!.status).toBe(401);
		const r = (await holen({ authorization: 'Bearer geheim' })).wert!;
		expect(r.status).toBe(200);
		expect(await r.text()).toMatch(/^kvit_dokumente\{stand="offen"\} 0$/m);
	});

	test('und ohne Sitzung erreichbar, alles daneben nicht', async () => {
		const status = async (pfad: string) => {
			const url = new URL(pfad, 'https://kvit.test');
			const r = await fangen(async () => handle({ event: { url, request: new Request(url), cookies: { get: () => undefined }, locals: {} }, resolve: async () => new Response('x') } as never));
			return r.wurf?.status ?? (r.wert as Response).status;
		};
		expect([await status('/metrics'), await status('/metricsx')]).toEqual([200, 303]);
	});
});

test('eine Anmeldeseite vor Paperless gilt nicht als falsches Passwort', async () => {
	const { gegenstelle } = await import('./hilfe');
	const proxy = await gegenstelle(() => ({ status: 200, json: '<html>Bitte anmelden</html>' }));
	probewelt_unter(proxy.url);
	expect(await senden({})).toMatchObject({ status: 502 });
	await proxy.zu();
	await welt_aus();
});
