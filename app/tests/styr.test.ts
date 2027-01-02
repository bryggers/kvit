/** Die Verbindung mit Styr in den Einstellungen: prüfen, sichern, umschalten, trennen. */
import { afterAll, afterEach, beforeEach, describe, expect, test } from 'vitest';
import { db } from '#lib/server/db';
import { zugang } from '#lib/server/db/schema';
import type { Person } from '#lib/server/dokumente';
import { superuser_merken } from '#lib/server/einrichten';
import { kassenbon, styr_stand, styr_vergessen, styr_wieder_da, styr_zugang, verhalten } from '#lib/server/styr';
import { actions as einstellen, load as einstellungen } from '../src/routes/einstellungen/+page.server';
import type { Welt } from '../werkzeuge/probewelt/welt';
import { fangen, gegenstelle, leeren, person, styr_an, welt_an, welt_aus } from './hilfe';
import { PAPERLESS_URL } from './umgebung';

let w: Welt;
let anna: Person;
beforeEach(async () => {
	await leeren();
	w = await welt_an();
	w.konten[0].is_superuser = true;
	anna = await person('anna');
	await superuser_merken(true);
});
afterAll(welt_aus);

const zu: (() => Promise<void>)[] = [];
afterEach(async () => {
	for (const z of zu.splice(0)) await z();
});
const andere = async (antwort: Parameters<typeof gegenstelle>[0]) => {
	const g = await gegenstelle(antwort);
	zu.push(g.zu);
	return g.url;
};

const aktion = async (was: keyof typeof einstellen, felder: Record<string, string> = {}, p = anna) => {
	const { wert } = await fangen(() =>
		(einstellen[was] as (e: never) => Promise<any>)({ locals: { benutzer: p }, url: new URL('https://kvit.example.org/einstellungen'), request: new Request('https://kvit.example.org/', { method: 'POST', body: new URLSearchParams(felder) }) } as never)
	);
	return wert?.status ? { status: wert.status, fehler: wert.data.fehler } : { status: 200 };
};
const verbinden = (url: string, schluessel = w.styr.schluessel) => aktion('styr_verbinden', { url, schluessel });
const eintrag = async () => (await db.select().from(zugang))[0];

describe('Verbinden', () => {
	test('prüft, meldet Kvit dort an und sichert erst dann', async () => {
		expect(await styr_stand()).toBeNull();
		expect(await verbinden(`${PAPERLESS_URL}/vorrat`, ` ${w.styr.schluessel} `)).toEqual({ status: 200 });
		expect(w.styr.anfragen.map((a) => [a.methode, a.weg])).toEqual([
			['GET', '/api/v1/info'],
			['POST', '/api/v1/verbund']
		]);
		expect(w.styr.verbunden).toMatchObject({ app: 'kvit', url: 'https://kvit.example.org', version: expect.stringMatching(/^\d+\.\d+/) });
		expect(await eintrag()).toMatchObject({ dienst: 'styr', url: PAPERLESS_URL, schluessel: w.styr.schluessel, angelegtVon: anna.id });
		expect(await styr_stand()).toEqual({ url: PAPERLESS_URL, fehler: null, selbst: false, liste: true });
	});

	const seite = async (p: Person) => (await einstellungen({ locals: { benutzer: p }, depends: () => {} } as never)) as { styr: string | null; styr_zugang: unknown };

	test('der Schlüssel kommt nie zurück in den Browser', async () => {
		expect(await seite(anna)).toMatchObject({ styr: null, styr_zugang: { stand: null } });
		await styr_an();
		const d = await seite(anna);
		expect(d).toMatchObject({ styr: 'verbunden', styr_zugang: { stand: { url: PAPERLESS_URL } } });
		expect(JSON.stringify(d)).not.toContain(w.styr.schluessel);
	});

	test('wer in Paperless kein Superuser ist, sieht nur, dass es verbunden ist, und ändert nichts', async () => {
		const ben = await person('ben');
		await styr_an();
		expect(await seite(ben)).toMatchObject({ styr: 'verbunden', styr_zugang: null });
		const nein = { status: 403, fehler: 'Das kann nur, wer in Paperless Superuser ist.' };
		expect(await aktion('styr_verbinden', { url: PAPERLESS_URL, schluessel: w.styr.schluessel }, ben)).toEqual(nein);
		expect(await aktion('styr_verhalten', { was: 'selbst', an: 'an' }, ben)).toEqual(nein);
		expect(await aktion('styr_trennen', {}, ben)).toEqual(nein);
		expect(w.styr.anfragen).toEqual([]);
		expect(await styr_stand()).toMatchObject({ url: PAPERLESS_URL, selbst: false });
	});

	test('wem es in Paperless eben genommen wurde, der trägt hier auch gleich kein anderes Styr mehr ein', async () => {
		w.konten[0].is_superuser = false;
		expect(await verbinden(PAPERLESS_URL)).toEqual({ status: 403, fehler: 'Das kann nur, wer in Paperless Superuser ist.' });
		expect([w.styr.anfragen, await styr_stand()]).toEqual([[], null]);
	});

	test('beim Klopfen, Trennen und Umschalten wartet niemand auf Paperless: Sonst überholte ein Tipp den davor', async () => {
		await styr_an();
		const gefragt: string[] = [];
		w.stoerung = (weg) => (weg.startsWith('/api/v1/') ? undefined : (gefragt.push(weg), undefined));
		await aktion('styr_verhalten', { was: 'selbst', an: 'an' });
		for (const was of ['klopfen', 'klopfen_zurueck', 'klopfen_erlauben', 'klopfen_ablehnen', 'styr_trennen'] as const) await aktion(was, { app: 'styr', url: 'https://styr.example.net', nr: '1' });
		expect(gefragt).toEqual([]);
		// Von Hand kann es eine beliebige Adresse sein. Da sieht Kvit nach.
		await verbinden(PAPERLESS_URL);
		expect(gefragt.join(' ')).toContain('/api/users/');
	});

	test.each<[string, (a: { pfad: string }) => { status?: number; json?: unknown } | undefined, string]>([
		['kein Styr, sondern irgendetwas', () => undefined, 'Unter dieser Adresse antwortet kein Styr.'],
		['eine andere App der Familie', () => ({ json: { app: 'pleje', version: '1.0' } }), 'Unter dieser Adresse antwortet kein Styr.'],
		['eine Umleitung zur Anmeldung', () => ({ status: 302, json: {} }), 'Unter dieser Adresse antwortet kein Styr.'],
		['ein Styr von früher', () => ({ json: { app: 'styr', version: '0.2.0', funktionen: { web_push: true } } }), 'Dieses Styr (0.2.0) kennt noch keine Kassenbons. Bitte dort zuerst aktualisieren.'],
		['ein Styr, das gerade klemmt', () => ({ status: 500, json: { fehler: '' } }), 'Styr antwortet gerade nicht.'],
		['ein Schlüssel nur für die Einkaufsliste', (a) => (a.pfad.endsWith('info') ? { json: { app: 'styr', funktionen: { kassenbons: true } } } : { status: 403, json: { fehler: 'Dafür braucht der Schlüssel den Bereich „Haushalt (API v1)“.' } }), 'Dafür braucht der Schlüssel den Bereich „Haushalt (API v1)“.']
	])('%s: sagt es und sichert nichts', async (_, antwort, satz) => {
		expect(await verbinden(await andere(antwort as never), 'styr_x')).toEqual({ status: 422, fehler: satz });
		expect(await eintrag()).toBeUndefined();
	});

	test('falscher Schlüssel, keine Adresse, niemand da', async () => {
		expect(await verbinden(PAPERLESS_URL, 'styr_falsch')).toEqual({ status: 422, fehler: 'Styr kennt diesen Schlüssel nicht.' });
		expect(await verbinden('zwei worte')).toMatchObject({ status: 400, fehler: expect.stringContaining('Bitte die Adresse von Styr angeben') });
		expect(await verbinden('http://127.0.0.1:1')).toEqual({ status: 422, fehler: 'Unter dieser Adresse antwortet niemand.' });
		expect(await eintrag()).toBeUndefined();
	});

	test.each(['', 'mit leerzeichen', 'zeile\r\nx-boese: 1', 'schlüssel'])('ein Schlüssel wie „%s“ geht gar nicht erst hinaus', async (schluessel) => {
		expect(await verbinden(PAPERLESS_URL, schluessel)).toMatchObject({ status: 400, fehler: 'Bitte den Schlüssel aus Styr einsetzen, ohne Leerzeichen.' });
		expect(w.styr.anfragen).toEqual([]);
	});

	test('ohne neuen Schlüssel gilt der alte weiter, aber nur für dieselbe Adresse', async () => {
		await verbinden(PAPERLESS_URL);
		expect(await verbinden(PAPERLESS_URL, '')).toEqual({ status: 200 });
		const gesehen: (string | undefined)[] = [];
		const fremd = await andere((a) => (gesehen.push(a.kopf.authorization), { json: {} }));
		expect(await verbinden(fremd, '')).toMatchObject({ status: 400 });
		expect(gesehen).toEqual([]);
		expect(await eintrag()).toMatchObject({ url: PAPERLESS_URL });
	});

	test('scheitert das neue, bleibt die alte Verbindung', async () => {
		await verbinden(PAPERLESS_URL);
		await verbinden('http://127.0.0.1:1', 'styr_x');
		expect(await styr_zugang()).toEqual({ url: PAPERLESS_URL, schluessel: w.styr.schluessel });
		expect(await kassenbon('wissen')).toHaveProperty('orte');
	});

	test('eine Umleitung nimmt den Schlüssel nicht mit', async () => {
		const gesehen: (string | undefined)[] = [];
		const ziel = await andere((a) => (gesehen.push(a.kopf.authorization), { json: { ergebnis: {} } }));
		const { createServer } = await import('node:http');
		const s = createServer((_, r) => r.writeHead(307, { location: `${ziel}/api/v1/befehle/kassenbon.wissen` }).end());
		await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
		zu.push(() => new Promise((r) => (s.closeAllConnections(), s.close(() => r()))));
		await db.insert(zugang).values({ dienst: 'styr', url: `http://127.0.0.1:${(s.address() as { port: number }).port}`, schluessel: 'styr_geheim' });
		styr_vergessen();
		await expect(kassenbon('wissen')).rejects.toThrow('Unter dieser Adresse antwortet kein Styr.');
		expect(gesehen).toEqual([]);
	});
});

describe('Was von selbst geschieht', () => {
	test('lässt sich umschalten und bleibt über ein neues Verbinden hinweg', async () => {
		await verbinden(PAPERLESS_URL);
		await aktion('styr_verhalten', { was: 'selbst', an: 'an' });
		await aktion('styr_verhalten', { was: 'liste', an: 'aus' });
		await aktion('styr_trennen');
		await verbinden(PAPERLESS_URL);
		expect(await styr_stand()).toMatchObject({ selbst: true, liste: false });
		await aktion('styr_verhalten', { was: 'selbst', an: 'aus' });
		expect(await verhalten()).toEqual({ selbst: false, liste: false });
		expect(await aktion('styr_verhalten', { was: 'schluessel', an: 'an' })).toEqual({ status: 400, fehler: 'Diese Einstellung gibt es nicht.' });
	});
});

describe('Trennen', () => {
	test('gilt hier sofort, und Styr erfährt es', async () => {
		await verbinden(PAPERLESS_URL);
		expect(await aktion('styr_trennen')).toEqual({ status: 200 });
		expect([await eintrag(), await styr_stand(), w.styr.verbunden]).toEqual([undefined, null, null]);
		expect(w.styr.anfragen.at(-1)).toMatchObject({ methode: 'DELETE', weg: '/api/v1/verbund/kvit', schluessel: w.styr.schluessel });
		expect(await kassenbon('wissen')).toBeNull();
	});

	test('auch wenn Styr weg ist, und zweimal schadet nicht', async () => {
		await verbinden(PAPERLESS_URL);
		w.styr.gestoert = true;
		expect(await aktion('styr_trennen')).toEqual({ status: 200 });
		expect(await aktion('styr_trennen')).toEqual({ status: 200 });
		expect(await eintrag()).toBeUndefined();
	});
});

describe('Eine Störung', () => {
	test('steht in den Einstellungen, bis Styr wieder antwortet, und dass es wieder da ist, sagt es einmal', async () => {
		await styr_an();
		expect(await styr_wieder_da()).toBe(false);
		w.styr.gestoert = true;
		await expect(kassenbon('wissen')).rejects.toThrow('Styr antwortet gerade nicht.');
		expect(await styr_stand()).toMatchObject({ fehler: 'Styr antwortet gerade nicht.' });
		expect(await styr_wieder_da()).toBe(false);
		w.styr.gestoert = false;
		// Auch wenn es inzwischen jemand anderes gemerkt hat: Irgendwo steht vielleicht noch der alte Satz.
		await kassenbon('wissen');
		expect(await styr_stand()).toMatchObject({ fehler: null });
		expect([await styr_wieder_da(), await styr_wieder_da()]).toEqual([true, false]);
	});

	test('ein widerrufener Schlüssel heißt: neu verbinden', async () => {
		await styr_an();
		w.styr.schluessel = 'styr_neu';
		await expect(kassenbon('wissen')).rejects.toThrow('Styr kennt den Schlüssel nicht mehr. Bitte neu verbinden.');
		expect(await styr_stand()).toMatchObject({ fehler: 'Styr kennt den Schlüssel nicht mehr. Bitte neu verbinden.' });
	});

	test('was Styr nur nicht annimmt, ist keine', async () => {
		await styr_an();
		await expect(kassenbon('merken', { beleg: 'kvit:1', zeilen: [], nr: 7, lebensmittel: 'Milch', menge: '1 l' })).rejects.toThrow('Diese Zeile gibt es auf dem Bon nicht.');
		expect([await styr_stand(), await styr_wieder_da()]).toMatchObject([{ fehler: null }, false]);
	});
});
