/** Ohne OpenID Connect: Anmelden mit dem Konto aus Paperless, samt zweitem Faktor, Bremse und Rauswurf. Dazu /metrics. */
import { afterAll, afterEach, beforeEach, describe, expect, test } from 'vitest';
import { anmeldung_konfig, konfig_setzen } from '#lib/server/anmeldung_konfig';
import { person_aufnehmen, sitzung_anlegen, sitzung_pruefen } from '#lib/server/auth';
import { bremse_zuruecksetzen, gebremst, SPERRE_MS, wartezeit_text } from '#lib/server/bremse';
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
import { oidc_setzen, probewelt_unter, umgebung_setzen } from './umgebung';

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
		await senden({ name: 'bo' });
		await senden({});
		expect((await alle()).map((b) => [b.benutzername, b.umfang])).toEqual([['anna', 'alles'], ['bo', 'offen']]);
		// In Paperless hat sich dabei nichts geändert, und auf eine fremde Seite geht es nie.
		expect(w.aenderungen).toEqual([]);
		expect((await senden({ weiter: '//boese.test' })).ziel).toBe('/');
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

	test('wer in Paperless keine Dokumente ansehen darf, kommt auch hier nicht hinein', async () => {
		for (const rechte of [['view_uisettings'], ['view_document'], []]) {
			w.konten[0].user_permissions = rechte;
			expect(await senden({}), rechte.join()).toMatchObject({ status: 400, fehler: 'Dieses Konto darf in Paperless keine Dokumente ansehen.' });
		}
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
	test('nach fünf Fehlversuchen ist Pause, auch mit dem richtigen Passwort, für andere nicht', async () => {
		for (let i = 0; i < 4; i++) expect((await senden({ passwort: 'falsch' })).status).toBe(400);
		expect(await senden({ passwort: 'falsch', name: ' ANNA' })).toMatchObject({ status: 429, fehler: 'Zu viele Fehlversuche. Bitte in 15 Minuten erneut versuchen.' });
		expect((await senden({})).status).toBe(429);
		expect((await senden({ name: 'bo' })).ziel).toBe('/');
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
		expect((await gebremst('anna', 'b', falsch)).warten_ms).toBeGreaterThan(0);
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
			const [anna, bo] = [await angemeldet(), await angemeldet('bo')];
			tun();
			await konten_nachziehen();
			expect([await sitzung_pruefen(anna.s), (await sitzung_pruefen(bo.s))?.benutzer.benutzername]).toEqual([null, 'bo']);
			expect((await db.select().from(pushAnmeldung)).map((g) => g.endpunkt)).toEqual(['bo']);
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

	test('Sitzungen und Geräte vom bisherigen Weg enden beim Start, die vom neuen bleiben', async () => {
		const { sitzung: alt } = await senden({});
		const b = await ueber_oidc('sub-bo', 'bo');
		const { id: neu } = await sitzung_anlegen(b.id);
		await db.insert(pushAnmeldung).values((await alle()).map((x) => ({ benutzerId: x.id, endpunkt: x.benutzername, p256dh: 'x', auth: 'x' })));
		const da = async () => [await sitzung_pruefen(alt!), await sitzung_pruefen(neu)].map(Boolean);
		konfig_setzen({ paperless: false, oidc: { issuer: 'https://sso.test', client_id: 'kvit', name: 'SSO', gruppen: [] } });
		await alten_weg_schliessen();
		expect(await da()).toEqual([false, true]);
		expect((await db.select().from(pushAnmeldung)).map((g) => g.endpunkt)).toEqual(['bo']);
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
