/**
 * Reine Module der Oberfläche, ohne Browser: Liste der Ablage, Verlauf,
 * Mitteilungen auf dem Gerät, Bilder, Ausschnitt und Tage. Die Leitung hat
 * ihre eigene Datei (leitung.test.ts).
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { A4, ausschnitt } from '#lib/ausschnitt';
import { nachholen } from '#lib/bild';
import type { Stelle } from '#lib/dokument';
import { erreichbar } from '#lib/erreichbar';
import { mitteilungen_aufraeumen } from '#lib/mitteilungen';
import * as push from '#lib/push';
import { anfang, anhaengen, auffrischen, gruppiert, zusammen, type Weitere } from '#lib/seitenweise';
import { tag_name } from '#lib/zeit';

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe('Ablage, Seite für Seite', () => {
	type Z = { id: number; gruppe: string };
	/** Ein Bestand, neueste zuerst, wie ihn der Server seitenweise ausliefert. */
	const JE = 5;
	const bestand = (ids: number[]) => ids.map((id) => ({ id, gruppe: `2026-${String(Math.ceil(id / 10)).padStart(2, '0')}` }));
	const seite = (alle: Z[], nr: number) => ({ zeilen: alle.slice((nr - 1) * JE, nr * JE), weiter: nr * JE < alle.length });
	const reihe = (von: number, bis: number) => Array.from({ length: von - bis + 1 }, (_, i) => von - i);
	const laden = (alle: Z[], bis: number) => {
		let w: Weitere<Z> = anfang('|', seite(alle, 1));
		while (w.seite < bis && w.weiter) w = anhaengen(w, seite(alle, w.seite + 1));
		return w;
	};
	const ids = (l: Z[]) => l.map((z) => z.id);

	test('kommt vorn etwas dazu, fehlt an der Naht nichts', async () => {
		const vorher = bestand(reihe(40, 1));
		const w = laden(vorher, 3);
		const jetzt = bestand([43, 42, 41, ...reihe(40, 1)]);
		const erste = seite(jetzt, 1);
		// So sah es vorher aus: 38, 37 und 36 standen nirgends mehr.
		expect(ids(zusammen(erste.zeilen, w.zeilen))).not.toContain(37);
		const frisch = await auffrischen(w, erste, async (nr) => seite(jetzt, nr));
		expect(ids(zusammen(erste.zeilen, frisch.zeilen))).toEqual(ids(jetzt.slice(0, 15)));
		expect([frisch.seite, frisch.weiter]).toEqual([3, true]);
		expect(frisch.hinter).toBe(erste.zeilen);
	});

	test('was gelöscht ist, steht danach nicht mehr da, und die Liste darf kürzer werden', async () => {
		const w = laden(bestand(reihe(20, 1)), 4);
		const jetzt = bestand([20, 19, 3, 2, 1, 0.5]);
		const frisch = await auffrischen(w, seite(jetzt, 1), async (nr) => seite(jetzt, nr));
		expect(ids(zusammen(seite(jetzt, 1).zeilen, frisch.zeilen))).toEqual([20, 19, 3, 2, 1, 0.5]);
		expect([frisch.seite, frisch.weiter]).toEqual([2, false]);
	});

	test('scheitert eine Seite, wirft es, und die alte Liste bleibt, wie sie war', async () => {
		const w = laden(bestand(reihe(40, 1)), 3);
		const vorher = structuredClone(w);
		await expect(auffrischen(w, seite(bestand(reihe(41, 1)), 1), () => Promise.reject(new Error('502')))).rejects.toThrow('502');
		expect(w).toEqual(vorher);
	});

	test('ist weiter hinten etwas berichtigt, steht es danach auch da', async () => {
		const alle: (Z & { betrag?: string })[] = bestand(reihe(40, 1));
		const w = laden(alle, 3);
		const jetzt = alle.map((z) => (z.id === 29 ? { ...z, betrag: '88,88 €' } : z));
		const frisch: Weitere<Z & { betrag?: string }> = await auffrischen(w, seite(jetzt, 1), async (nr) => seite(jetzt, nr));
		expect(frisch.zeilen.find((z) => z.id === 29)?.betrag).toBe('88,88 €');
	});

	test('jeder Monat kommt nur einmal vor, auch wenn alte und neue Seiten kurz durcheinander stehen', () => {
		// Viele auf einmal gelöscht: Die neue erste Seite reicht schon in den November, dahinter stehen noch gelöschte vom Dezember.
		const m = gruppiert([...bestand([120, 119, 105]), ...bestand([118, 117, 104])]);
		expect(m.map((x) => x.gruppe)).toEqual(['2026-12', '2026-11']);
		expect(ids(m[0].zeilen)).toEqual([120, 119, 118, 117]);
	});
});

describe('Verlauf: Was liegt vor dieser Seite?', () => {
	let verlauf: { davor: string | null };
	let gehen: (zu: string, delta?: number) => string | null;

	beforeEach(async () => {
		// Runen gibt es ohne Svelte nicht; für dieses Modul genügt der blanke Wert.
		vi.stubGlobal('$state', <T>(x: T) => x);
		vi.resetModules();
		const m = await import('#lib/verlauf.svelte');
		verlauf = m.verlauf;
		let hier: { url: URL } | null = null;
		gehen = (zu, delta) => {
			const to = { url: new URL(zu, 'https://kvit.test') };
			m.merken({ type: delta === undefined ? (hier ? 'link' : 'enter') : 'popstate', from: hier, to, delta });
			hier = to;
			return verlauf.davor;
		};
	});

	test('nach „‹ Beleg“ liegt vor dem Beleg wieder die Liste, samt der Suche', () => {
		expect(gehen('/ablage')).toBe(null);
		gehen('/ablage?q=strom');
		expect(gehen('/dokument/3?von=/ablage')).toBe('/ablage?q=strom');
		expect(gehen('/dokument/3/seiten?von=/ablage')).toBe('/dokument/3?von=/ablage');
		expect(gehen('/dokument/3?von=/ablage', -1)).toBe('/ablage?q=strom');
		expect(gehen('/ablage?q=strom', -1)).not.toBe('/dokument/3?von=/ablage');
	});

	test('nach der Zurück-Geste zählt, was davor liegt, nicht, woher man kam', () => {
		gehen('/ablage');
		gehen('/dokument/3?von=/neu');
		gehen('/neu');
		// Zurück auf den Beleg: Davor liegt die Ablage. „‹ Neu“ darf hier nicht einfach zurückgehen.
		expect(gehen('/dokument/3?von=/neu', -1)).toBe('/ablage');
		expect(gehen('/neu', 1)).toBe('/dokument/3?von=/neu');
	});

	test('dieselbe Adresse noch einmal legt nichts dazu; vor der ersten Seite ist nichts bekannt', () => {
		gehen('/neu');
		gehen('/dokument/3?von=/neu');
		expect(gehen('/dokument/3?von=/neu')).toBe('/neu');
		expect(gehen('/neu', -1)).toBe(null);
		// Nach einem Neuladen der App gibt es davor noch Einträge, von denen sie nichts weiß.
		expect(gehen('/offen', -1)).toBe(null);
		expect(gehen('/neu', 1)).toBe('/offen');
	});
});

describe('Mitteilungen auf diesem Gerät', () => {
	type Abo = { endpoint: string; toJSON: () => unknown; unsubscribe: () => Promise<boolean> };
	let abo: Abo | null;
	let erlaubnis: NotificationPermission;
	let antwort: number;
	let post: { weg: string; inhalt: Record<string, unknown> }[];
	let zaehler: number;
	let dienst: { pushManager: unknown } | undefined;
	const neues_abo = (endpoint: string): Abo => ({ endpoint, toJSON: () => ({ endpoint }), unsubscribe: async () => ((abo = null), true) });

	beforeEach(() => {
		[abo, erlaubnis, antwort, post, zaehler] = [null, 'default', 200, [], 0];
		const pushManager = { getSubscription: async () => abo, subscribe: async () => (abo = neues_abo(`https://push.test/neu-${++zaehler}`)) };
		dienst = { pushManager };
		vi.stubGlobal('navigator', {
			userAgent: 'Macintosh',
			maxTouchPoints: 5,
			serviceWorker: {
				getRegistration: async () => dienst,
				register: async (weg: string) => (post.push({ weg, inhalt: {} }), (dienst = { pushManager })),
				/** Wie im Browser: Ohne Service Worker löst sich das nie auf. */
				get ready() {
					return dienst ? Promise.resolve(dienst) : new Promise(() => {});
				}
			}
		});
		class Notification {
			static get permission() {
				return erlaubnis;
			}
			static requestPermission = async () => (erlaubnis = erlaubnis === 'default' ? 'granted' : erlaubnis);
		}
		vi.stubGlobal('Notification', Notification);
		vi.stubGlobal('window', { PushManager: class {}, Notification });
		vi.stubGlobal('fetch', async (weg: string, o: { body: string }) => {
			if (!antwort) throw new TypeError('Load failed');
			post.push({ weg, inhalt: JSON.parse(o.body) as Record<string, unknown> });
			return new Response(null, { status: antwort });
		});
	});

	test('„an“ steht nur da, wenn Kvit genau diese Anmeldung kennt', async () => {
		expect(await push.zustand_lesen(true, [])).toBe('aus');
		erlaubnis = 'granted';
		abo = neues_abo('https://push.test/alt');
		expect(await push.zustand_lesen(true, ['https://push.test/alt'])).toBe('an');
		expect(await push.zustand_lesen(true, ['https://push.test/anderes-geraet'])).toBe('aus');
		expect(await push.zustand_lesen(false, ['https://push.test/alt'])).toBe('nicht_eingerichtet');
		erlaubnis = 'denied';
		expect(await push.zustand_lesen(true, ['https://push.test/alt'])).toBe('verweigert');
	});

	test('was vermutlich gilt, steht sofort da: Sonst rückten die Einstellungen, sobald der Browser geantwortet hat', async () => {
		const speicher = new Map<string, string>();
		vi.stubGlobal('localStorage', { getItem: (k: string) => speicher.get(k) ?? null, setItem: (k: string, w: string) => speicher.set(k, w), removeItem: (k: string) => speicher.delete(k) });
		const HIER = 'https://push.test/alt';
		expect(push.zustand_vermutet(true, [HIER])).toEqual({ zustand: 'aus', endpunkt: null });
		erlaubnis = 'granted';
		abo = neues_abo(HIER);
		// Beim allerersten Mal weiß es noch niemand.
		expect(push.zustand_vermutet(true, [HIER]).zustand).toBe('aus');
		await push.zustand_lesen(true, [HIER]);
		expect(push.zustand_vermutet(true, [HIER])).toEqual({ zustand: 'an', endpunkt: HIER });
		// Hat der Push-Dienst das Gerät abgemeldet, gilt das Gemerkte nicht mehr.
		expect(push.zustand_vermutet(true, []).zustand).toBe('aus');
		expect(push.zustand_vermutet(false, [HIER]).zustand).toBe('nicht_eingerichtet');
		erlaubnis = 'denied';
		expect(push.zustand_vermutet(true, [HIER]).zustand).toBe('verweigert');
		// Nach dem Abmelden bleibt nichts zurück, und ein gesperrter Speicher stört nicht.
		erlaubnis = 'granted';
		vi.stubGlobal('fetch', async () => new Response(null, { status: 200 }));
		expect(await push.vom_konto_abmelden()).toBe(true);
		expect(speicher.size).toBe(0);
		vi.stubGlobal('localStorage', { getItem: () => { throw new Error('gesperrt'); } });
		expect(push.zustand_vermutet(true, [HIER]).zustand).toBe('aus');
	});

	test('einschalten nimmt keine Anmeldung, die Kvit nicht mehr kennt: Sie wäre wieder tot', async () => {
		erlaubnis = 'granted';
		abo = neues_abo('https://push.test/tot');
		expect(await push.anmelden('AAAA', [])).toBe('an');
		expect(post).toEqual([{ weg: '/push/anmelden', inhalt: { anmeldung: { endpoint: 'https://push.test/neu-1' }, geraetename: 'iPad' } }]);
		// Eine, die Kvit kennt, bleibt.
		await push.anmelden('AAAA', ['https://push.test/neu-1']);
		expect(abo?.endpoint).toBe('https://push.test/neu-1');
	});

	test('lehnt Kvit die Anmeldung ab oder kommt sie nicht an, wirft es, und es bleibt bei „aus“', async () => {
		for (const status of [500, 0]) {
			antwort = status;
			await expect(push.anmelden('AAAA', [])).rejects.toThrow();
			expect(await push.zustand_lesen(true, [])).toBe('aus');
		}
	});

	test('kommt keine Antwort, hört das Warten auf: Sonst bliebe der Schalter für immer gesperrt', async () => {
		erlaubnis = 'granted';
		abo = neues_abo('https://push.test/hier');
		const fristen: number[] = [];
		vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => (fristen.push(ms), AbortSignal.abort(new DOMException('signal timed out', 'TimeoutError'))));
		vi.stubGlobal('fetch', async (_: string, { signal }: { signal: AbortSignal }) => Promise.reject(signal.reason));
		vi.stubGlobal('$state', <T>(x: T) => x);
		const { am_netz } = await import('#lib/netz');
		for (const tun of [() => push.anmelden('AAAA', []), () => push.abmelden(), () => push.probe_senden(), () => push.umfang_einstellen('alles'), () => push.ruhe_einstellen(null)]) {
			abo = neues_abo('https://push.test/hier');
			expect(am_netz(await tun().then(() => null, (f: unknown) => f))).toBe(true);
		}
		expect(fristen).toHaveLength(5);
	});

	test('fehlt der Service Worker, holt es ihn, statt für immer zu warten', async () => {
		dienst = undefined;
		expect(await Promise.race([push.anmelden('AAAA', []), new Promise((r) => setTimeout(r, 200, 'hängt'))])).toBe('an');
		expect(post.map((p) => p.weg)).toEqual(['/service-worker.js', '/push/anmelden']);
	});

	test('beim Abmelden vom Konto gehen sie mit, aber erst, wenn es angekommen ist', async () => {
		erlaubnis = 'granted';
		abo = neues_abo('https://push.test/alt');
		const kam: string[] = [];
		let status = 0;
		vi.stubGlobal('fetch', async (weg: string, o: { body: URLSearchParams }) => {
			if (!status) throw new TypeError('Load failed');
			kam.push(`${weg} ${o.body.get('endpunkt')}`);
			return new Response(null, { status });
		});
		for (status of [0, 502]) {
			expect(await push.vom_konto_abmelden()).toBe(false);
			expect(abo?.endpoint).toBe('https://push.test/alt');
		}
		status = 200;
		expect(await push.vom_konto_abmelden()).toBe(true);
		expect(kam.at(-1)).toBe('/abmelden https://push.test/alt');
		expect(abo).toBeNull();
	});

	test('sagt der Browser nichts zu den Mitteilungen, geht das Abmelden trotzdem', async () => {
		vi.useFakeTimers();
		erlaubnis = 'granted';
		vi.stubGlobal('navigator', { serviceWorker: { getRegistration: () => new Promise(() => {}) } });
		vi.stubGlobal('fetch', async () => new Response(null, { status: 200 }));
		const p = push.vom_konto_abmelden();
		await vi.advanceTimersByTimeAsync(2100);
		expect(await p).toBe(true);
		vi.useRealTimers();
	});

	test('wer die Frage wegwischt oder verbietet, ist nicht angemeldet', async () => {
		vi.stubGlobal('Notification', { permission: 'default', requestPermission: async () => 'default' });
		expect(await push.anmelden('AAAA', [])).toBe('aus');
		vi.stubGlobal('Notification', { permission: 'denied', requestPermission: async () => 'denied' });
		expect(await push.anmelden('AAAA', [])).toBe('verweigert');
		expect(post).toEqual([]);
	});

	test('räumt auf, was abgehakt ist, und sonst nichts', async () => {
		const zu: string[] = [];
		const n = (tag: string) => ({ tag, close: () => zu.push(tag) });
		vi.stubGlobal('navigator', { serviceWorker: { getRegistration: async () => ({ getNotifications: async () => ['dokument-1', 'dokument-2', 'probe', 'stapel', 'nachtruhe'].map(n) }) } });
		await mitteilungen_aufraeumen([2]);
		expect(zu).toEqual(['dokument-1']);
		await mitteilungen_aufraeumen([]);
		expect(zu).toEqual(['dokument-1', 'dokument-1', 'dokument-2', 'stapel']);
	});
});

/** SvelteKit gibt es in den Tests nicht. Gelesen wird die Antwort einer Aktion hier als blankes JSON. */
vi.mock('$app/forms', () => ({ deserialize: (t: string) => JSON.parse(t) as unknown }));

describe('Ein Tipp, der etwas auslöst', () => {
	let tun: () => Promise<unknown>;
	beforeEach(async () => {
		vi.stubGlobal('$state', <T>(x: T) => x);
		const { aktion } = await import('#lib/aktion');
		tun = () => aktion('/offen?/erledigen', { id: '3', als: 'getan' });
	});
	const antwortet = (status: number, inhalt: unknown) => vi.stubGlobal('fetch', async () => new Response(typeof inhalt === 'string' ? inhalt : JSON.stringify(inhalt), { status }));
	const NICHT_DA = { ok: false, fehler: 'Keine Verbindung zu Kvit.', netz: true };

	test('sagt, ob Kvit abgelehnt hat oder gar nicht da war: Nur dann darf niemand die Seite neu laden', async () => {
		antwortet(200, { type: 'success', data: { ids: '3' } });
		expect(await tun()).toEqual({ ok: true, daten: { ids: '3' } });
		antwortet(409, { type: 'failure', data: { fehler: 'Das ist schon erledigt.' } });
		expect(await tun()).toEqual({ ok: false, fehler: 'Das ist schon erledigt.', netz: false });
		antwortet(401, { fehler: 'Nicht angemeldet.' });
		expect(await tun()).toEqual({ ok: false, fehler: 'Du bist nicht mehr angemeldet.', netz: false });
		// Der Server startet gerade neu, der Proxy davor antwortet.
		antwortet(502, '<h1>Bad Gateway</h1>');
		expect(await tun()).toEqual(NICHT_DA);
		for (const inhalt of [{ error: 'Gateway Timeout' }, { type: 'about:blank', title: 'Gateway Timeout', status: 504 }]) {
			antwortet(504, inhalt);
			expect(await tun()).toEqual(NICHT_DA);
		}
		antwortet(500, { type: 'error', error: { message: 'Internal Error' } });
		expect(await tun()).toEqual({ ok: false, fehler: 'Das ging nicht.', netz: false });
		vi.stubGlobal('fetch', async () => Promise.reject(new TypeError('Load failed')));
		expect(await tun()).toEqual(NICHT_DA);
	});

	/** Ein Server, der erst antwortet, wenn `liefern` es sagt. */
	function haengt(da: () => boolean) {
		const server = { liefern: (_: Response) => {} };
		vi.stubGlobal('fetch', (weg: string, { signal }: { signal: AbortSignal }) =>
			weg === '/gesundheit'
				? da() ? Promise.resolve(new Response('ok')) : Promise.reject(new TypeError('Load failed'))
				: new Promise<Response>((ja, nein) => ((server.liefern = ja), signal.addEventListener('abort', () => nein(signal.reason))))
		);
		return server;
	}

	test('kommt keine Antwort, gibt er nach acht Sekunden auf und sagt, dass es unklar ist: Der Haken stünde sonst für immer da', async () => {
		vi.useFakeTimers();
		haengt(() => true);
		let ergebnis: unknown;
		void tun().then((r) => (ergebnis = r));
		await vi.advanceTimersByTimeAsync(7900);
		expect(ergebnis).toBeUndefined();
		await vi.advanceTimersByTimeAsync(200);
		expect(ergebnis).toEqual({ ok: false, fehler: 'Kvit antwortet nicht. Ob es ankam, ist noch unklar.', netz: true });
		expect(vi.getTimerCount()).toBe(0);
	});

	test('was länger dauern darf, etwa das Lesen, wird nicht abgeschnitten, solange Kvit da ist', async () => {
		vi.useFakeTimers();
		let da = true;
		const server = haengt(() => da);
		const { aktion } = await import('#lib/aktion');
		const lesen = () => aktion('/dokument/3?/lesen', {}, 180_000);
		let ergebnis: unknown;
		void lesen().then((r) => (ergebnis = r));
		await vi.advanceTimersByTimeAsync(100_000);
		expect(ergebnis).toBeUndefined();
		server.liefern(new Response(JSON.stringify({ type: 'success' })));
		await vi.advanceTimersByTimeAsync(0);
		expect(ergebnis).toEqual({ ok: true, daten: {} });
		// Fällt mittendrin das VPN aus, wartet trotzdem niemand drei Minuten.
		void lesen().then((r) => (ergebnis = r));
		await vi.advanceTimersByTimeAsync(1000);
		da = false;
		await vi.advanceTimersByTimeAsync(8000);
		expect(ergebnis).toMatchObject({ ok: false, netz: true });
		expect(vi.getTimerCount()).toBe(0);
	});
});

describe('Netz', () => {
	test('erreichbar heißt: Kvit antwortet mit „ok“, und zwar bald', async () => {
		vi.stubGlobal('fetch', async () => new Response('ok'));
		expect(await erreichbar()).toBe(true);
		vi.stubGlobal('fetch', async () => new Response('Bad Gateway', { status: 502 }));
		expect(await erreichbar()).toBe(false);
		vi.stubGlobal('fetch', async () => Promise.reject(new TypeError('Load failed')));
		expect(await erreichbar()).toBe(false);
		// VPN aus: Es kommt gar nichts.
		vi.stubGlobal('fetch', (_: string, { signal }: { signal: AbortSignal }) => new Promise((_ja, nein) => signal.addEventListener('abort', () => nein(signal.reason))));
		expect(await erreichbar(30)).toBe(false);
	});

	test('ein Seitenbild, das nicht kam, holt sich nach, erst bald, dann jede Minute', async () => {
		vi.useFakeTimers();
		let geholt = 0;
		const bild = Object.assign(new EventTarget(), { complete: false, naturalWidth: 0, style: { opacity: '', removeProperty() { this.opacity = ''; } }, getAttribute: () => '/dokument/3/bild/1', setAttribute: () => void geholt++ });
		const { destroy } = nachholen(bild as unknown as HTMLImageElement);
		for (const nach of [2000, 5000, 10_000, 30_000, 60_000, 60_000]) {
			bild.dispatchEvent(new Event('error'));
			const vorher = geholt;
			await vi.advanceTimersByTimeAsync(nach - 1);
			expect(geholt).toBe(vorher);
			await vi.advanceTimersByTimeAsync(1);
			expect(geholt).toBe(vorher + 1);
		}
		// Kam es einmal, zählt der nächste Aussetzer von vorn.
		bild.dispatchEvent(new Event('load'));
		bild.dispatchEvent(new Event('error'));
		await vi.advanceTimersByTimeAsync(2000);
		expect(geholt).toBe(7);
		bild.dispatchEvent(new Event('error'));
		destroy();
		await vi.advanceTimersByTimeAsync(300_000);
		expect(geholt).toBe(7);
		// Schon gescheitert, bevor die Seite zuhört.
		nachholen(Object.assign(bild, { complete: true }) as unknown as HTMLImageElement);
		await vi.advanceTimersByTimeAsync(2000);
		expect(geholt).toBe(8);
	});
});

describe('Ausschnitt', () => {
	test('zeigt den Betrag immer ganz und bleibt auf der Seite, wo auch immer er steht', () => {
		let saat = 7;
		const zufall = () => ((saat = (saat * 16_807) % 2_147_483_647) - 1) / 2_147_483_646;
		let hochkant = A4;
		/** Eine Zeile ist überall etwa gleich hoch; auf einem langen Bon ist das nur ein kleinerer Anteil. */
		const stelle = (was: Stelle['was']): Stelle => {
			const [b, h] = [0.02 + zufall() * 0.7, (0.006 + zufall() * 0.03) * Math.min(1, A4 / hochkant)];
			return { was, seite: 1 + Math.floor(zufall() * 2), x: zufall() * (1 - b), y: zufall() * (1 - h), b, h };
		};
		for (let i = 0; i < 3000; i++) {
			hochkant = [0.707, A4, 3, 10.6][i % 4];
			const stellen = (['betrag', 'frist', 'zahlung', 'zweck', 'iban'] as const).filter((w) => w === 'betrag' || zufall() > 0.4).map(stelle);
			const a = ausschnitt(stellen, hochkant);
			const s = stellen[0];
			expect(a.seite).toBe(s.seite);
			for (const [innen, aussen] of [[s.x, a.x], [s.y, a.y], [a.x + a.b, s.x + s.b], [a.y + a.h, s.y + s.h], [1, a.x + a.b], [1, a.y + a.h], [a.x, 0], [a.y, 0]]) expect(innen).toBeGreaterThanOrEqual(aussen - 1e-9);
			// Höher als breit wird er nie: Darunter steht, was zu tun ist.
			expect((a.h * hochkant) / a.b).toBeLessThan(1);
		}
		for (const h of [0.707, A4, 10.6]) expect(ausschnitt([], h).h * h).toBeLessThan(0.6);
	});

	test('bei A4 bleibt alles, wie es war', () => {
		const s: Stelle[] = [{ was: 'betrag', seite: 2, x: 0.7, y: 0.4, b: 0.2, h: 0.014 }, { was: 'zahlung', seite: 2, x: 0.1, y: 0.45, b: 0.6, h: 0.014 }];
		expect(ausschnitt(s)).toEqual(ausschnitt(s, A4));
		expect(ausschnitt([])).toEqual({ seite: 1, x: 0, y: 0, b: 1, h: 0.42 });
	});
});

describe('Tage', () => {
	test('„Gestern“ stimmt auch in den Nächten der Zeitumstellung', () => {
		// 25. Oktober 2026 hat 25 Stunden: Um 23:30 Uhr waren es vor 24 Stunden schon der 25.
		expect(tag_name('2026-10-24T12:00:00Z', new Date('2026-10-25T22:30:00Z'))).toBe('Gestern');
		// Der 29. März 2026 hat nur 23: Um 0:30 Uhr am 30. waren es vor 24 Stunden noch der 28.
		const nacht = new Date('2026-03-29T22:30:00Z');
		expect([tag_name('2026-03-29T12:00:00Z', nacht), tag_name('2026-03-28T12:00:00Z', nacht)]).toEqual(['Gestern', 'Sa., 28. März']);
		expect([tag_name('2026-12-31T22:59:00Z', new Date('2026-12-31T23:01:00Z')), tag_name('2026-12-31T23:01:00Z', new Date('2026-12-31T23:02:00Z'))]).toEqual(['Gestern', 'Heute']);
	});
});
