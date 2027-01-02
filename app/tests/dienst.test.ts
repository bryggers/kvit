/**
 * Der Service Worker, wie er im Browser läuft, nur mit nachgebauter
 * Umgebung: Was zeigt ein Push, was räumt er weg, wohin führt ein Tipp, und
 * was kommt ohne Netz.
 */
import { beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';

type Meldung = { titel: string; tag: string; pfad: string; close: () => void };
type Handler = (e: Record<string, unknown>) => void;

const handler: Record<string, Handler> = {};
let mitteilungen: Meldung[] = [];
let zahl: number | null = null;
let fenster: { url: string; focus: () => Promise<unknown>; postMessage: (d: unknown) => void }[] = [];
let geoeffnet: string[] = [];
let post: unknown[] = [];

beforeAll(async () => {
	vi.stubGlobal('self', {
		location: { origin: 'https://kvit.test' },
		addEventListener: (art: string, tun: Handler) => (handler[art] = tun),
		skipWaiting: async () => {},
		navigator: { setAppBadge: async (n: number) => void (zahl = n), clearAppBadge: async () => void (zahl = 0) },
		registration: {
			showNotification: async (titel: string, o: { tag: string; data: { pfad: string } }) => {
				mitteilungen = mitteilungen.filter((m) => m.tag !== o.tag);
				const m: Meldung = { titel, tag: o.tag, pfad: o.data.pfad, close: () => (mitteilungen = mitteilungen.filter((x) => x !== m)) };
				mitteilungen.push(m);
			},
			getNotifications: async () => [...mitteilungen]
		},
		clients: { claim: async () => {}, matchAll: async () => fenster, openWindow: async (p: string) => void geoeffnet.push(p) }
	});
	await import('../src/service-worker');
});
beforeEach(() => {
	[mitteilungen, zahl, fenster, geoeffnet, post] = [[], null, [], [], []];
});

/** Wartet auf alles, was der Dienst mit `waitUntil` anmeldet. */
async function ereignis(art: string, e: Record<string, unknown>) {
	const warten: Promise<unknown>[] = [];
	handler[art]({ ...e, waitUntil: (p: Promise<unknown>) => warten.push(p) });
	await Promise.all(warten);
}
const push = (inhalt: unknown) => {
	const text = typeof inhalt === 'string' ? inhalt : JSON.stringify(inhalt);
	return ereignis('push', { data: inhalt === undefined ? null : { json: () => JSON.parse(text) as unknown, text: () => text } });
};
const da = () => mitteilungen.map((m) => `${m.tag}: ${m.titel}`).sort();

describe('Push', () => {
	test('dieselbe Marke ersetzt die alte Mitteilung, und was nicht mehr gilt, verschwindet', async () => {
		await push({ titel: 'A', marke: 'dokument-1', gilt: [1, 2], zahl: 2 });
		await push({ titel: 'B', marke: 'dokument-2', gilt: [1, 2], zahl: 2 });
		await push({ titel: 'Probe', marke: 'probe' });
		expect(da()).toEqual(['dokument-1: A', 'dokument-2: B', 'probe: Probe']);
		await push({ titel: 'Ben hat überwiesen', marke: 'dokument-1', gilt: [2], zahl: 1 });
		expect(da()).toEqual(['dokument-1: Ben hat überwiesen', 'dokument-2: B', 'probe: Probe']);
		await push({ titel: 'C', marke: 'dokument-3', gilt: [3], zahl: 0 });
		expect(da()).toEqual(['dokument-3: C', 'probe: Probe']);
		expect(zahl).toBe(0);
	});

	test('auch ohne lesbaren Inhalt zeigt jeder Push etwas: Ein stiller kostet auf dem iPhone die Erlaubnis', async () => {
		for (const kaputt of [undefined, '', 'kein JSON', 'null', '[]', '"text"', '{}']) {
			mitteilungen = [];
			await push(kaputt);
			expect(da(), String(kaputt)).toEqual(['kvit: Kvit']);
			expect(mitteilungen[0].pfad).toBe('/');
		}
	});
});

describe('Tipp auf eine Mitteilung', () => {
	const tipp = (pfad?: string) => ereignis('notificationclick', { notification: { close: () => post.push('zu'), data: pfad ? { pfad } : undefined } });

	test('ist Kvit offen, wechselt dieses Fenster zum Beleg; sonst geht eins auf', async () => {
		fenster = [
			{ url: 'https://sso.test/anmelden', focus: async () => post.push('falsches Fenster'), postMessage: (d) => post.push(d) },
			{ url: 'https://kvit.test/neu', focus: async () => post.push('nach vorn'), postMessage: (d) => post.push(d) }
		];
		await tipp('/dokument/7?von=/neu');
		expect(post).toEqual(['zu', 'nach vorn', { art: 'oeffnen', pfad: '/dokument/7?von=/neu' }]);
		expect(geoeffnet).toEqual([]);
		fenster = [];
		await tipp('/dokument/8?von=/neu');
		await tipp();
		expect(geoeffnet).toEqual(['/dokument/8?von=/neu', '/']);
	});
});

describe('Ohne Netz', () => {
	const holen = (e: { mode?: string; method?: string; url?: string }) => {
		let antwort: Promise<Response> | undefined;
		handler.fetch({ request: { mode: 'navigate', method: 'GET', url: 'https://kvit.test/neu', ...e }, respondWith: (p: Promise<Response>) => (antwort = p) });
		return antwort;
	};

	test('beim Öffnen einer Seite kommt die eigene, ohne alten Stand; alles andere bleibt unberührt', async () => {
		vi.stubGlobal('fetch', async () => Promise.reject(new TypeError('Load failed')));
		const r = (await holen({}))!;
		expect([r.status, r.headers.get('cache-control')]).toEqual([503, 'no-store']);
		expect(await r.text()).toContain('Keine Verbindung');
		for (const e of [{ mode: 'cors' }, { mode: 'no-cors' }, { method: 'POST' }, { url: 'https://paper.example.org/documents/3' }]) expect(holen(e), JSON.stringify(e)).toBeUndefined();
	});

	test('startet der Server neu, steht nicht das nackte „Bad Gateway“ vom Proxy da; was Kvit selbst sagt, bleibt', async () => {
		const antworten = async (status: number, headers = {}) => {
			vi.stubGlobal('fetch', async () => new Response('Text', { status, headers }));
			return (await (await holen({}))!.text()).includes('Keine Verbindung') ? 'eigene Seite' : 'wie sie kam';
		};
		for (const status of [502, 503, 504]) expect(await antworten(status), String(status)).toBe('eigene Seite');
		// „Paperless antwortet gerade nicht.“ kommt auch mit 502, aber von Kvit.
		expect(await antworten(502, { 'x-sveltekit-page': 'true' })).toBe('wie sie kam');
		for (const status of [200, 404, 500]) expect(await antworten(status), String(status)).toBe('wie sie kam');
	});

	test('kommt gar nichts, weil das VPN aus ist, wartet niemand eine Minute; dauert es nur, schon', async () => {
		vi.useFakeTimers();
		let da = true;
		let liefern = (_: Response) => {};
		vi.stubGlobal('fetch', async (was: unknown) => {
			if (was !== '/gesundheit') return new Promise<Response>((r) => (liefern = r));
			if (!da) throw new TypeError('Load failed');
			return new Response('ok');
		});
		// Der Server ist da und braucht zwanzig Sekunden.
		let fertig = '';
		void holen({})!.then(async (r) => (fertig = await r.text()));
		await vi.advanceTimersByTimeAsync(20_000);
		expect(fertig).toBe('');
		liefern(new Response('Seite'));
		await vi.advanceTimersByTimeAsync(0);
		expect(fertig).toBe('Seite');
		// Niemand da.
		da = false;
		void holen({})!.then(async (r) => (fertig = await r.text()));
		await vi.advanceTimersByTimeAsync(8100);
		expect(fertig).toContain('Keine Verbindung');
		vi.useRealTimers();
	});
});
