/** Anklopfen (lib/server/klopfen.ts): die gemeinsamen Abläufe, und was daran in Kvit eigen ist: wer gefragt wird, und dass allein Styr weiß, ob die Verbindung gilt. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import * as anklopfen from '../src/routes/api/v1/anklopfen/+server';
import * as info from '../src/routes/api/v1/info/+server';
import * as verbund from '../src/routes/api/v1/verbund/+server';
import * as verbund_app from '../src/routes/api/v1/verbund/[app]/+server';
import { GET as umsehen } from '../src/routes/einstellungen/klopfen/+server';
import { actions } from '../src/routes/einstellungen/+page.server';
import { load as rahmen } from '../src/routes/+layout.server';
import { handle } from '../src/hooks.server';
import { db } from '#lib/server/db';
import { pushAnmeldung, zugang } from '#lib/server/db/schema';
import { merken, type Person } from '#lib/server/dokumente';
import { erlauben, FRIST, gaeste, klopfen, klopfen_vergessen } from '#lib/server/klopfen';
import { klopfschluessel_altern, klopfschluessel_zahl } from '#lib/server/klopfschluessel';
import { ABMELDEN, styr_nachsehen, styr_trennen, styr_vergessen, styr_zugang, WINK } from '#lib/server/styr';
import { fangen, leeren, person, postfach } from './hilfe';
import { klopf_tests, nebenan, seine } from './klopfen_gemeinsam';
import { umgebung_setzen } from './umgebung';

const [KVIT, STYR] = ['https://kvit.example.net', 'https://styr.example.net'];
const { KLOPF, KEY } = seine('styr');
/** So sagt Styr selbst, dass es einen Schlüssel nicht mehr kennt. */
const NEIN: [number, object] = [401, { fehler: 'Dieser Schlüssel gilt nicht (mehr).' }];
const WEGE: Record<string, Record<string, unknown>> = { '/api/v1/anklopfen': anklopfen, '/api/v1/info': info, '/api/v1/verbund': verbund, '/api/v1/verbund/styr': verbund_app };
async function rufen(method: string, pfad: string, o: { token?: string; body?: unknown } = {}) {
	const url = new URL(pfad, KVIT);
	const request = new Request(url, { method, headers: { 'content-type': 'application/json', ...(o.token ? { authorization: `Bearer ${o.token}` } : {}) }, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
	const event = { request, url, locals: {}, params: {}, route: { id: null }, cookies: { get: () => undefined, set: () => undefined, delete: () => undefined } };
	const r = await handle({ event: event as never, resolve: (async (e: unknown) => (WEGE[url.pathname][method] as (e: unknown) => Promise<Response>)(e)) as never });
	return { status: r.status, daten: (await r.json()) as Record<string, any> };
}
const eintragen = async (v: { url: string; schluessel: string }) => {
	const { url, schluessel } = v;
	await db.insert(zugang).values({ dienst: 'styr', url, schluessel }).onConflictDoUpdate({ target: zugang.dienst, set: { url, schluessel } });
	styr_vergessen();
};
async function anfang() {
	await leeren();
	klopfschluessel_altern();
	// Was ein Test nicht mehr loswurde, käme sonst im übernächsten an.
	Object.assign(ABMELDEN, { nochmal: [] });
	return person('anna');
}
const adressen = (origin: string, eigene?: string) => {
	umgebung_setzen({ EIGENE_ADRESSE: eigene });
	vi.stubEnv('ORIGIN', origin);
};

klopf_tests({
	er: 'styr',
	einseitig: 'nimmt',
	rufen,
	anfang,
	adressen,
	eintragen,
	verbindung: async () => {
		const [z] = await db.select().from(zugang).where(eq(zugang.dienst, 'styr'));
		return z ? ({ ...z, gegenseitig: true } as never) : null;
	},
	schluessel: async () => Array.from({ length: klopfschluessel_zahl() }, (_, i) => ({ id: String(i) })),
	altern: async (ms) => klopfschluessel_altern(ms),
	widerrufen: async () => undefined,
	beim_start: async () => klopfschluessel_altern(),
	liste: async () => [],
	bereich: 'Kvit stellt niemandem einen aus',
	zu: [['GET', '/api/v1/verbund'], ['GET', '/api/v1/anklopfen'], ['POST', '/api/v1/anklopfen'], ['DELETE', '/api/v1/verbund/pleje'], ['POST', '/api/v1/info'], ['GET', '/api'], ['GET', '/api/v1/dokumente']]
});

describe('Nur in Kvit', () => {
	let anna: Person;
	beforeEach(async () => {
		anna = await anfang();
		klopfen_vergessen();
		Object.assign(FRIST, { hinaus: 300_000, herein: 270_000, suchen: 200, pruefen: 200, fragen: 400, karte: 0, nochmal: [5, 5] });
		Object.assign(WINK, { pause: 1 });
		Object.assign(ABMELDEN, { nochmal: [5, 5, 5] });
		adressen(KVIT);
		for (const m of ['log', 'warn'] as const) vi.spyOn(console, m).mockImplementation(() => {});
	});
	afterEach(() => {
		klopfen_vergessen();
		vi.unstubAllGlobals();
		vi.unstubAllEnvs();
		vi.restoreAllMocks();
	});
	const klopft = (wer: string | null = null) => rufen('POST', '/api/v1/anklopfen', { body: { app: 'styr', url: STYR, schluessel: KLOPF, zahl: '47', wer } });
	const superuser = (...namen: string[]) => merken('superuser', JSON.stringify(namen));

	it('Unter /api/ ist ohne Schlüssel alles zu, bis aufs Klopfen und den Wink', async () => {
		nebenan();
		for (const [m, p] of [['GET', '/api/v1/info'], ['POST', '/api/v1/verbund'], ['GET', '/api/v1/verbund/styr'], ['GET', '/api'], ['PUT', '/api/v1/anklopfen']]) expect((await rufen(m, p, { body: m === 'GET' ? undefined : {} })).status, `${m} ${p}`).toBe(401);
		for (const token of ['kvit_falsch', KEY]) expect((await rufen('GET', '/api/v1/info', { token })).status).toBe(401);
		// Ein Proxy davor darf seine eigene Anmeldung mitschicken.
		const von_proxy = new Request(`${KVIT}/api/v1/anklopfen`, { headers: { authorization: 'Basic cHJveHk6eA==' } });
		expect((await handle({ event: { request: von_proxy, url: new URL(von_proxy.url), locals: {}, cookies: { get: () => undefined } } as never, resolve: (async (e: unknown) => (anklopfen.GET as unknown as (e: unknown) => Response)(e)) as never })).status).toBe(200);
		expect((await rufen('GET', '/api/v1/anklopfen')).status).toBe(200);
		expect((await rufen('DELETE', '/api/v1/verbund/styr')).daten).toEqual({ app: 'kvit' });
	});
	it('Auch verschlüsselt geschrieben, auch für Angemeldete: SvelteKit fände den Weg trotzdem', async () => {
		const url = new URL('/%61pi/v1/info', KVIT);
		const r = await handle({ event: { request: new Request(url), url, locals: { benutzer: anna }, route: { id: '/api/v1/info' }, cookies: { get: () => undefined } } as never, resolve: (async () => new Response('offen')) as never });
		expect(r.status).toBe(401);
	});
	it('Styr erfährt, wo Kvit im Browser aufgeht, auch wenn es Kvit im eigenen Netz erreicht', async () => {
		adressen(KVIT, 'http://kvit:3000');
		const w = nebenan();
		await rufen('POST', '/api/v1/anklopfen', { body: { app: 'styr', url: 'http://styr:3000', schluessel: KLOPF, zahl: '47' } });
		await erlauben('styr', (await gaeste())[0].nr, anna);
		expect(w.was('POST /api/v1/verbund')[0].body).toMatchObject({ url: 'http://kvit:3000', link: KVIT });
		await styr_trennen();
		await klopfen('styr', 'http://styr:3000', anna);
		expect((await rufen('GET', '/api/v1/info', { token: w.was('POST /api/v1/anklopfen').at(-1)!.body.schluessel })).daten).toMatchObject({ link: KVIT, klopft_bei: 'styr' });
	});

	describe('Gefragt wird nur, wer Verbindungen ändern darf', () => {
		const seite = async (p: Person) => ((await rahmen({ locals: { benutzer: p }, depends: () => {}, cookies: { get: () => undefined } } as never)) as { klopft: unknown[] }).klopft;
		const tun = async (was: keyof typeof actions, p: Person, felder: Record<string, string>) => {
			const { wert } = await fangen(() => (actions[was] as (e: never) => Promise<any>)({ locals: { benutzer: p }, request: new Request(KVIT, { method: 'POST', body: new URLSearchParams(felder) }) } as never));
			return wert?.status ?? 200;
		};
		it('Die Frage steht nur bei ihnen, und nur sie können klopfen, erlauben und ablehnen', async () => {
			const ben = await person('ben');
			await superuser('anna');
			nebenan();
			await klopft();
			const nr = String((await gaeste())[0].nr);
			expect([await seite(anna), await seite(ben)]).toMatchObject([[{ app: 'styr', zahl: '47', ort: 'styr.example.net' }], []]);
			for (const was of ['klopfen', 'klopfen_zurueck', 'klopfen_erlauben', 'klopfen_ablehnen'] as const) expect(await tun(was, ben, { app: 'styr', url: STYR, nr }), was).toBe(403);
			expect((await fangen(() => umsehen({ url: new URL('/einstellungen/klopfen', KVIT), locals: { benutzer: ben } } as never))).wurf?.status).toBe(403);
			expect([await gaeste(), await styr_zugang()]).toMatchObject([[{ zahl: '47' }], null]);
			expect(await tun('klopfen_erlauben', anna, { app: 'pleje', nr })).toBe(400);
			expect(await tun('klopfen_erlauben', anna, { app: 'styr', nr })).toBe(200);
			expect([await seite(anna), await styr_zugang()]).toEqual([[], { url: STYR, schluessel: KEY }]);
		});
		const ruhe = (name: string, von: number | null, bis: number | null) => db.update(pushAnmeldung).set({ ruheVon: von, ruheBis: bis }).where(eq(pushAnmeldung.endpunkt, name));
		it('Die Mitteilung geht zuerst an die Person, die in Styr getippt hat, auch nachts. Sonst an alle, die es erlauben können und gerade keine Ruhe haben', async () => {
			vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-27T23:30:00+01:00') });
			for (const n of ['ben', 'cleo', 'dana']) await person(n);
			await superuser('anna', 'ben', 'cleo');
			for (const n of ['anna', 'cleo']) await ruhe(n, 22, 7);
			nebenan();
			await klopft('ANNA');
			await vi.waitFor(() => expect(postfach).toHaveLength(1));
			expect(postfach[0]).toMatchObject({ an: 'anna', titel: 'Styr möchte sich verbinden', text: 'Zahl 47. Antippen zum Erlauben.', pfad: '/neu', marke: 'klopfen-styr' });
			await klopft('dana');
			await vi.waitFor(() => expect(postfach).toHaveLength(2));
			expect(postfach[1].an).toBe('ben');
			// Morgens steht davon nichts unter „verpasst“.
			expect((await db.select().from(pushAnmeldung)).map((g) => g.ruheVerpasst)).toEqual([0, 0, 0, 0]);
			vi.useRealTimers();
		});
	});

	describe('Ob die Verbindung gilt, weiß allein Styr', () => {
		it.each<[string, Parameters<typeof nebenan>[0], boolean]>([
			['Styr kennt den Schlüssel nicht mehr', { info: () => NEIN }, false],
			['Styr kennt ihn noch: Der Wink kam von jemand anderem', {}, true],
			['Styr antwortet nicht', { info: () => 'stumm' }, true],
			['Ein Proxy davor verlangt eine Anmeldung', { info: () => [401, '<html>Bitte anmelden</html>'] }, true],
			['Styr hat gerade einen Fehler', { info: () => [500, { fehler: 'kaputt' }] }, true]
		])('Auf einen Wink sieht Kvit nach. %s', async (_, drueben, bleibt) => {
			await eintragen({ url: STYR, schluessel: KEY });
			const w = nebenan(drueben);
			expect((await rufen('DELETE', '/api/v1/verbund/styr')).status).toBe(200);
			await styr_nachsehen();
			expect(w.was('GET /api/v1/info')[0].auth).toBe(`Bearer ${KEY}`);
			expect(await styr_zugang()).toEqual(bleibt ? { url: STYR, schluessel: KEY } : null);
		});
		it('Winkt es, während die Antwort von eben noch unterwegs ist, sieht Kvit noch einmal nach', async () => {
			await eintragen({ url: STYR, schluessel: KEY });
			let mal = 0;
			const w = nebenan({
				info: () => {
					if (mal++) return NEIN;
					// Diese Antwort steht noch auf „gilt“, da trennt drüben jemand und winkt.
					void rufen('DELETE', '/api/v1/verbund/styr');
					return undefined;
				}
			});
			await styr_nachsehen();
			expect([w.was('GET /api/v1/info').length, await styr_zugang()]).toEqual([2, null]);
		});
		it('Ohne Verbindung fragt es niemanden, und wer oft winkt, löst nicht mehr als eine Frage nach der anderen aus', async () => {
			const w = nebenan({ vorher: () => new Promise((f) => setTimeout(f, 10)) });
			await styr_nachsehen();
			expect(w.rufe).toEqual([]);
			await eintragen({ url: STYR, schluessel: KEY });
			Object.assign(WINK, { pause: 60 });
			const ab = performance.now();
			await Promise.all(Array.from({ length: 50 }, () => rufen('DELETE', '/api/v1/verbund/styr')));
			// Auch wer geduldig wartet, bis die vorige Frage durch ist, kommt nicht öfter dran.
			for (let i = 0; i < 6; i++) await styr_nachsehen();
			const fragen = w.was('GET /api/v1/info').length, zeit = performance.now() - ab;
			expect(fragen).toBeGreaterThan(1);
			expect(fragen).toBeLessThanOrEqual(1 + zeit / 60);
		});
		it('Beim Öffnen der Einstellungen fällt auf, dass drüben getrennt wurde: Styr steht wieder unter „Gefunden“', async () => {
			await superuser('anna');
			await eintragen({ url: STYR, schluessel: 'styr_alt' });
			nebenan({ info: () => NEIN });
			const r = await umsehen({ url: new URL('/einstellungen/klopfen', KVIT), locals: { benutzer: anna } } as never);
			expect([await r.json(), await styr_zugang()]).toEqual([{ gefunden: [{ app: 'styr', url: STYR, klopfen: true }], verbunden: false }, null]);
		});
		it('Offene Einstellungen erfahren, dass es woanders verbunden wurde: aus dem Rahmen und wenn sie nachsehen', async () => {
			await superuser('anna');
			nebenan();
			const seite = async () => [((await rahmen({ locals: { benutzer: anna }, depends: () => {}, cookies: { get: () => undefined } } as never)) as { styr_da: boolean }).styr_da, await (await umsehen({ url: new URL('/einstellungen/klopfen', KVIT), locals: { benutzer: anna } } as never)).json()];
			expect(await seite()).toEqual([false, { gefunden: [{ app: 'styr', url: STYR, klopfen: true }], verbunden: false }]);
			await klopft();
			await erlauben('styr', (await gaeste())[0].nr, anna);
			expect(await seite()).toEqual([true, { gefunden: [], verbunden: true }]);
		});
		it.each<[string, [number, object | string] | 'stumm', number]>([
			['Styr startet gerade neu', 'stumm', 3],
			['Der Proxy davor sagt 502', [502, '<html>'], 3],
			['Der Proxy davor verlangt eine Anmeldung', [401, '<html>Bitte anmelden</html>'], 3],
			['Styr kennt den Schlüssel schon nicht mehr', NEIN, 1]
		])('Getrennt wird hier sofort. Erfährt es Styr nicht gleich, sagt Kvit es noch einmal. %s', async (_, erst, fragen) => {
			await eintragen({ url: STYR, schluessel: KEY });
			let mal = 0;
			const w = nebenan({ trennen: () => (++mal < 3 ? erst : undefined) });
			await styr_trennen();
			expect(await styr_zugang()).toBeNull();
			const abgemeldet = () => w.was('DELETE /api/v1/verbund/kvit').map((r) => r.auth);
			await vi.waitFor(() => expect(abgemeldet()).toHaveLength(fragen));
			await new Promise((f) => setTimeout(f, 40));
			expect(abgemeldet()).toEqual(Array(fragen).fill(`Bearer ${KEY}`));
		});
		it('Ist Kvit inzwischen mit demselben Schlüssel wieder verbunden, meldet es sich nicht mehr ab', async () => {
			await eintragen({ url: STYR, schluessel: KEY });
			const w = nebenan({ trennen: () => 'stumm' });
			await styr_trennen();
			await eintragen({ url: STYR, schluessel: KEY });
			await new Promise((f) => setTimeout(f, 40));
			expect([w.was('DELETE /api/v1/verbund/kvit').length, await styr_zugang()]).toEqual([1, { url: STYR, schluessel: KEY }]);
		});
		it('Hat in Styr jemand im selben Augenblick abgebrochen, sichert Kvit den Schlüssel gar nicht erst', async () => {
			let erlaubt = false;
			nebenan({ info: () => (erlaubt ? NEIN : undefined), verbund: () => ((erlaubt = true), undefined) });
			await klopft();
			await expect(erlauben('styr', (await gaeste())[0].nr, anna)).rejects.toThrow('Styr hat es zurückgenommen.');
			expect(await styr_zugang()).toBeNull();
		});
		it('Trägt im selben Augenblick jemand von Hand ein anderes Styr ein, bleibt das stehen', async () => {
			const anderes = { url: 'https://woanders.example.org', schluessel: 'styr_anderes' };
			let jetzt = false;
			nebenan({ vorher: async () => void (jetzt && (await eintragen(anderes))) });
			await klopft();
			jetzt = true;
			await expect(erlauben('styr', (await gaeste())[0].nr, anna)).rejects.toThrow('inzwischen mit einem anderen Styr verbunden');
			expect(await styr_zugang()).toEqual(anderes);
		});
	});

	it('Klopfen und tippen beide zugleich, in jeder Reihenfolge und auch mit einem Trennen dazwischen: Am Ende hält Kvit genau den Schlüssel, den Styr kennt, oder keiner hat etwas', async () => {
		/** Styr im Kleinen (dort lib/server/kvit.ts): Es gilt höchstens ein Schlüssel, und getrennt ist getrennt. */
		for (let runde = 0; runde < 60; runde++) {
			await db.delete(zugang);
			styr_vergessen();
			klopfen_vergessen();
			klopfschluessel_altern();
			const styr = { ausgestellt: new Set<string>(), verbunden: null as string | null, n: 0 };
			const neuer = () => (styr.ausgestellt.add(`styr_${runde}_${++styr.n}`), `styr_${runde}_${styr.n}`);
			const weg = () => (styr.verbunden && styr.ausgestellt.delete(styr.verbunden), (styr.verbunden = null));
			const eintrag = (s: string) => (styr.verbunden !== s && weg(), (styr.verbunden = s));
			const pause = () => new Promise((f) => setTimeout(f, Math.random() * 3));
			/** Womit Kvit klopft. */
			let klopf = '';
			vi.stubGlobal('fetch', async (ziel: string, init: RequestInit = {}) => {
				await pause();
				const was = `${init.method ?? 'GET'} ${new URL(ziel).pathname}`, token = new Headers(init.headers).get('authorization')?.slice(7) ?? '';
				const j = async (status: number, d: object) => (await pause(), new Response(JSON.stringify(d), { status }));
				if (was === 'GET /api/v1/anklopfen') return j(200, { app: 'styr', nachbar: true });
				if (was === 'POST /api/v1/anklopfen') klopf = JSON.parse(init.body as string).schluessel;
				if (was.endsWith('/anklopfen')) return j(200, { app: 'styr' });
				if (was === 'GET /manifest.webmanifest') return j(200, { name: 'Styr' });
				if (token === KLOPF) return was === 'GET /api/v1/info' ? j(200, { app: 'styr', bereich: 'klopfen' }) : j(200, { app: 'styr', schluessel: eintrag(neuer()) });
				if (!styr.ausgestellt.has(token)) return j(...NEIN);
				if (was === 'POST /api/v1/verbund') eintrag(token);
				if (was === 'DELETE /api/v1/verbund/kvit' && styr.verbunden === token) weg();
				return j(200, { app: 'styr', funktionen: { kassenbons: true } });
			});
			// Beide klopfen, dann tippt hier jemand „Erlauben“, dort auch, und manchmal trennt in Styr jemand mittendrin.
			await klopfen('styr', STYR, anna);
			await klopft();
			const [{ nr }] = await gaeste();
			const dort = async () => {
				await pause();
				const s = neuer();
				const r = await rufen('POST', '/api/v1/verbund', { token: klopf, body: { app: 'styr', url: STYR, schluessel: s } });
				// Styr behält ihn nur, wenn Kvit ja sagt.
				if (r.status !== 200 && styr.verbunden !== s) styr.ausgestellt.delete(s);
				else if (r.status !== 200) weg();
			};
			const trennen = async () => {
				await pause();
				await pause();
				weg();
				await rufen('DELETE', '/api/v1/verbund/styr');
			};
			await Promise.allSettled([erlauben('styr', nr, anna), dort(), ...(runde % 3 ? [] : [trennen()])]);
			await styr_nachsehen();
			expect([runde, (await styr_zugang())?.schluessel ?? null]).toEqual([runde, styr.verbunden]);
		}
	});
});
