/**
 * Abhaken (`lib/abhaken.ts`, `lib/auftrag.ts`): Der Auftrag geht mit dem Tipp
 * hinaus und überlebt, was danach auf dem Schirm geschieht. Der Server ist
 * nachgebaut, die Uhr gestellt.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Hinweis } from '#lib/hinweis.svelte';

/** Was die Seite gerade zeigt; ein Seitenwechsel tauscht es aus. */
const page = vi.hoisted(() => ({ data: {} as Record<string, unknown>, url: new URL('https://kvit.test/offen') }));
/** Die Meldung unten, und alle davor. */
const post = vi.hoisted(() => ({ hinweise: [] as Hinweis[] }));
/** `geladen`: wie oft SvelteKit es versuchte. `ersetzt`: wie oft es danach die ganze Seite neu lüde. */
const kit = vi.hoisted(() => ({ geladen: 0, ersetzt: 0, laden: () => {} }));
vi.mock('$app/state', () => ({ page, navigating: { to: null } }));
vi.mock('$app/forms', () => ({ deserialize: (t: string) => JSON.parse(t) as unknown }));
vi.mock('$app/navigation', () => ({
	invalidate: async () => {
		kit.geladen++;
		const a = await window.fetch(new URL(`${page.url.pathname}/__data.json`, page.url), {}).catch(() => null);
		if (!a?.ok) return void kit.ersetzt++;
		await kit.laden();
		page.data = { ...page.data };
	}
}));
vi.mock('#lib/hinweis.svelte', () => ({ hinweis_zeigen: (h: Hinweis) => post.hinweise.push(h) }));
/** Was nur zu hören ist. */
const gesagt = vi.hoisted(() => [] as string[]);
vi.mock('#lib/ansage', () => ({ ansagen: (t: string) => gesagt.push(t) }));

/** Je Test frisch: Das Modul merkt sich, was unterwegs ist und wann zuletzt jemand getippt hat. */
let { erledigen, erledigt_stand, gesehen, gesehen_stand, HAKEN_MS } = await import('#lib/abhaken');
let gewechselt: (typeof import('#lib/nachladen'))['gewechselt'];

const stadtwerke = { id: 97, name: 'Stadtwerke Musterstadt', aufgabe: 'ueberweisen' };
const verein = { id: 98, name: 'Turnverein Musterstadt', aufgabe: 'ueberweisen' };
const vor = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const texte = () => post.hinweise.map((h) => h.text);

type Antwort = { status?: number; type: string; data?: object };
/** Jeder Aufruf in der Reihenfolge, in der er hinausging. */
let aufrufe: { weg: string; felder: Record<string, string> }[];
/** Was der Server antwortet und nach wie vielen Millisekunden; `null`: gar nicht. */
let antwortet: { nach: number; mit: Antwort | 'kein Netz' } | null;
/** Kommt beim Nachladen etwas an? */
let da: boolean;
/** Wie lang die Seite ist und wie weit sie gerollt ist. Eine Zeile ist 66 hoch, ihre Gruppe mit Überschrift 110. */
const rollen = { scrollTop: 0, scrollHeight: 800, clientHeight: 800 };
let zeilen_je_gruppe = 3;
const gruppe = { clientHeight: 110, querySelectorAll: () => Array(zeilen_je_gruppe) };

const offen = (...l: { id: number }[]) => ((page.url = new URL('https://kvit.test/offen')), (page.data = { stand: 1, ansicht: 'offen', gruppen: [{ zeilen: l }] }));
const neu = (...l: { id: number }[]) => ((page.url = new URL('https://kvit.test/neu')), (page.data = { stand: 1, dokumente: l }));

beforeEach(async () => {
	vi.resetModules();
	({ erledigen, erledigt_stand, gesehen, gesehen_stand, HAKEN_MS } = await import('#lib/abhaken'));
	({ gewechselt } = await import('#lib/nachladen'));
	vi.useFakeTimers();
	[aufrufe, antwortet, da] = [[], { nach: 300, mit: { type: 'success', data: {} } }, true];
	post.hinweise.length = gesagt.length = 0;
	Object.assign(kit, { geladen: 0, ersetzt: 0, laden: () => {} });
	Object.assign(rollen, { scrollTop: 0, scrollHeight: 800, clientHeight: 800 });
	vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible', documentElement: rollen, querySelector: () => ({ clientHeight: 66, closest: () => gruppe }) }));
	vi.stubGlobal('location', { get href() { return page.url.href; }, get pathname() { return page.url.pathname; }, get origin() { return page.url.origin; } });
	vi.stubGlobal('window', { fetch: async () => (da ? new Response('{}', { headers: { 'content-type': 'text/sveltekit-data', 'x-sveltekit-version': '7' } }) : new Response('Bad Gateway', { status: 502 })) });
	vi.stubGlobal('fetch', (weg: string, { body, signal }: { body?: FormData; signal: AbortSignal }) => {
		if (weg === '/gesundheit') return da ? Promise.resolve(new Response('ok')) : Promise.reject(new TypeError('Load failed'));
		aufrufe.push({ weg, felder: Object.fromEntries(body!.entries()) as Record<string, string> });
		const a = antwortet;
		return new Promise<Response>((ja, nein) => {
			signal.addEventListener('abort', () => nein(signal.reason));
			if (a) setTimeout(() => (a.mit === 'kein Netz' ? nein(new TypeError('Load failed')) : ja(new Response(JSON.stringify(a.mit)))), a.nach);
		});
	});
	offen(stadtwerke, verein);
});
afterEach(async () => {
	await vor(60_000);
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe('Weitergehen, während es noch läuft', () => {
	test('der Auftrag geht im Tipp selbst hinaus, nicht erst, wenn der Haken zu sehen war', () => {
		void erledigen(stadtwerke, { zeigen: HAKEN_MS });
		expect(aufrufe).toEqual([{ weg: '/offen?/erledigen', felder: { id: '97', als: 'getan' } }]);
	});

	test.each([0, 85, 200, 379])('wer nach %i ms auf eine andere Seite geht, hat trotzdem abgehakt, und „Rückgängig“ meint denselben Beleg', async (wann) => {
		void erledigen(stadtwerke, { zeigen: HAKEN_MS });
		await vor(wann);
		// Dort gibt es keine Gruppen. Wer sie jetzt noch läse, bräche ab, ehe etwas hinausging.
		neu({ id: 12 });
		await vor(2000);
		expect(aufrufe).toHaveLength(1);
		expect(texte()).toEqual(['Stadtwerke Musterstadt: überwiesen']);
		void post.hinweise[0].rueckgaengig!();
		await vor(1000);
		expect(aufrufe[1]).toEqual({ weg: '/offen?/oeffnen', felder: { id: '97' } });
	});

	test('„Rückgängig“ nennt den Haken, den der Server vergeben hat: Ein späterer von jemand anderem bleibt so stehen', async () => {
		antwortet = { nach: 10, mit: { type: 'success', data: { vorgang: '2026-12-24T09:00:00.000Z' } } };
		void erledigen(stadtwerke);
		await vor(1000);
		// Reißt es ab, meint auch der nächste Versuch noch denselben.
		antwortet = { nach: 10, mit: 'kein Netz' };
		void post.hinweise[0].rueckgaengig!();
		await vor(100);
		void post.hinweise.at(-1)!.rueckgaengig!();
		await vor(100);
		expect(aufrufe.slice(1).map((a) => a.felder)).toEqual([1, 2].map(() => ({ id: '97', vorgang: '2026-12-24T09:00:00.000Z' })));
	});

	test('scheitert es, steht auch auf der anderen Seite da, was nicht ging, und wobei', async () => {
		antwortet = { nach: 300, mit: { type: 'failure', data: { fehler: 'Das ist schon erledigt.' } } };
		void erledigen(stadtwerke, { zeigen: HAKEN_MS });
		neu();
		await vor(400);
		expect(texte()).toEqual(['Stadtwerke Musterstadt: Das ist schon erledigt.']);
	});

	test('ändert die Liste unter dem Finger ihren Inhalt, gilt, was beim Tipp dastand', async () => {
		const zeile = { ...stadtwerke };
		void erledigen(zeile);
		Object.assign(zeile, verein);
		await vor(1000);
		void post.hinweise[0].rueckgaengig!();
		await vor(1000);
		expect([post.hinweise[0].text, aufrufe[1].felder.id]).toEqual(['Stadtwerke Musterstadt: überwiesen', '97']);
	});

	test('auf dem Beleg selbst steht der Name schon oben, anderswo gehört er dazu', async () => {
		page.url = new URL('https://kvit.test/dokument/97?von=/offen');
		void erledigen(stadtwerke, { als: 'unnoetig' });
		await vor(1000);
		neu();
		void erledigen(verein, { als: 'unnoetig' });
		await vor(1000);
		expect(texte()).toEqual(['Aus „Offen“ entfernt', 'Turnverein Musterstadt: aus „Offen“ entfernt']);
	});
});

describe('Die Zeile', () => {
	test('zeigt vom Tipp an, dass etwas läuft, füllt den Kreis erst mit der Antwort und geht, wenn der Haken zu sehen war', async () => {
		antwortet = { nach: 200, mit: { type: 'success' } };
		kit.laden = () => new Promise((r) => setTimeout(r, 300)) as unknown as void;
		void erledigen(stadtwerke, { zeigen: HAKEN_MS });
		expect([erledigt_stand(97), erledigt_stand(98)]).toEqual(['unterwegs', undefined]);
		await vor(199);
		expect(erledigt_stand(97)).toBe('unterwegs');
		await vor(2);
		expect(erledigt_stand(97)).toBe('bestaetigt');
		expect(texte()).toHaveLength(1);
		await vor(HAKEN_MS - 203);
		expect(erledigt_stand(97)).toBe('bestaetigt');
		await vor(5);
		expect(erledigt_stand(97)).toBe('weg');
	});

	test('ist der Kreis auch nach einer späten Antwort noch kurz voll zu sehen, ehe sie geht', async () => {
		antwortet = { nach: 1500, mit: { type: 'success' } };
		kit.laden = () => new Promise((r) => setTimeout(r, 300)) as unknown as void;
		void erledigen(stadtwerke, { zeigen: HAKEN_MS });
		await vor(1600);
		expect(erledigt_stand(97)).toBe('bestaetigt');
		await vor(50);
		expect(erledigt_stand(97)).toBe('weg');
	});

	test('geht nach dem Wischen, sobald der Server zugestimmt hat, ohne aufs Nachladen zu warten', async () => {
		kit.laden = () => new Promise((r) => setTimeout(r, 300)) as unknown as void;
		void gesehen([stadtwerke]);
		await vor(305);
		expect([gesehen_stand(97), kit.geladen]).toEqual(['weg', 1]);
		await vor(400);
		expect(gesehen_stand(97)).toBeUndefined();
	});

	test('ist die Antwort schnell da, lädt Kvit erst nach, wenn der Haken zu sehen war: Sonst nähme das die Zeile mit', async () => {
		antwortet = { nach: 20, mit: { type: 'success' } };
		void erledigen(stadtwerke, { zeigen: HAKEN_MS });
		// So lange wie die Antwort dauert auch das Nachladen: Es ist da, wenn der Haken seine Zeit hatte.
		await vor(HAKEN_MS - 25);
		expect(kit.geladen).toBe(0);
		await vor(10);
		expect(kit.geladen).toBe(1);
	});

	test('steht nach einem Nein sofort wieder wie vorher da, ohne Wartezeit', async () => {
		antwortet = { nach: 20, mit: { type: 'failure', data: { fehler: 'Das ging nicht.' } } };
		kit.laden = () => new Promise((r) => setTimeout(r, 300)) as unknown as void;
		void erledigen(stadtwerke, { zeigen: HAKEN_MS });
		await vor(30);
		expect([erledigt_stand(97), texte()]).toEqual([undefined, ['Stadtwerke Musterstadt: Das ging nicht.']]);
		// Vielleicht hat es jemand anderes schon getan: Das zeigt sich gleich danach.
		expect(kit.geladen).toBe(1);
	});
});

describe('Doppelt getippt', () => {
	test('Kreis und Wischen derselben Zeile senden einmal, bis alles fertig ist; andere Zeilen stört das nicht', async () => {
		kit.laden = () => new Promise((r) => setTimeout(r, 200)) as unknown as void;
		void erledigen(stadtwerke, { zeigen: HAKEN_MS });
		await vor(100);
		void erledigen(stadtwerke);
		void erledigen(verein);
		// Die Zeile gleitet schon hinaus, die frischen Daten sind noch unterwegs.
		await vor(HAKEN_MS - 100 + 50);
		void erledigen(stadtwerke);
		await vor(3000);
		expect(aufrufe.map((a) => a.felder.id)).toEqual(['97', '98']);
	});

	test('wer zügig weiterhakt, hält die Zeilen fest: Sonst rückte die nächste unter den Finger', async () => {
		antwortet = { nach: 20, mit: { type: 'success' } };
		kit.laden = () => new Promise((r) => setTimeout(r, 2000)) as unknown as void;
		void erledigen(stadtwerke, { zeigen: HAKEN_MS });
		await vor(300);
		void erledigen(verein, { zeigen: HAKEN_MS });
		await vor(HAKEN_MS - 10);
		expect([erledigt_stand(97), erledigt_stand(98)]).toEqual(['bestaetigt', 'bestaetigt']);
		await vor(20);
		expect([erledigt_stand(97), erledigt_stand(98)]).toEqual(['weg', 'weg']);
		// Jetzt gleiten sie. Ein Tipp auf einen Kreis meinte die Zeile, die eben noch dort stand.
		await vor(100);
		void erledigen({ id: 99, name: 'Baumarkt', aufgabe: 'ueberweisen' }, { zeigen: HAKEN_MS });
		await vor(300);
		void erledigen({ id: 99, name: 'Baumarkt', aufgabe: 'ueberweisen' }, { zeigen: HAKEN_MS });
		expect(aufrufe.map((a) => a.felder.id)).toEqual(['97', '98', '99']);
	});

	describe('Während Zeilen nachrücken', () => {
		const baumarkt = { id: 99, name: 'Baumarkt', aufgabe: 'ueberweisen' };
		/** Hakt die mittlere von dreien ab und tippt, während sie geht. */
		const mittendrin = async (tippen: () => void) => {
			antwortet = { nach: 20, mit: { type: 'success' } };
			kit.laden = () => new Promise((r) => setTimeout(r, 2000)) as unknown as void;
			offen(stadtwerke, verein, baumarkt);
			void erledigen(verein, { zeigen: HAKEN_MS });
			await vor(HAKEN_MS + 100);
			tippen();
			return aufrufe.map((a) => a.felder.id ?? a.felder.ids).slice(1);
		};

		test('zählt ein Tipp auf eine darüber: Die steht still', async () => {
			expect(await mittendrin(() => void erledigen(stadtwerke, { zeigen: HAKEN_MS }))).toEqual(['97']);
		});

		test('ein Tipp auf eine darunter nicht: Er meinte die, die eben noch dort stand', async () => {
			expect(await mittendrin(() => void erledigen(baumarkt, { zeigen: HAKEN_MS }))).toEqual([]);
			await vor(250);
			void erledigen(baumarkt, { zeigen: HAKEN_MS });
			expect(aufrufe.at(-1)!.felder.id).toBe('99');
		});

		test('am Ende der Seite auch keiner darüber: Wird sie kürzer, kommt dort alles nach unten', async () => {
			Object.assign(rollen, { scrollTop: 650, scrollHeight: 1500 });
			expect(await mittendrin(() => void erledigen(stadtwerke, { zeigen: HAKEN_MS }))).toEqual([]);
		});

		test('ist bis zum Ende noch Platz für die gehende Zeile, rückt darüber nichts', async () => {
			Object.assign(rollen, { scrollTop: 620, scrollHeight: 1500 });
			// 80 bis zum Ende, und 66 gehen.
			expect(await mittendrin(() => void erledigen(stadtwerke, { zeigen: HAKEN_MS }))).toEqual(['97']);
		});

		test('außer, es war die letzte ihrer Gruppe: Dann geht die Überschrift mit', async () => {
			Object.assign(rollen, { scrollTop: 620, scrollHeight: 1500 });
			zeilen_je_gruppe = 1;
			expect(await mittendrin(() => void erledigen(stadtwerke, { zeigen: HAKEN_MS }))).toEqual([]);
			zeilen_je_gruppe = 3;
		});

		test('und keiner auf „Alle als gesehen“: Der Knopf rückt an die Stelle der letzten Zeile', async () => {
			expect(await mittendrin(() => void gesehen([stadtwerke, baumarkt], { zeigen: HAKEN_MS }))).toEqual([]);
		});

		test('ebenso nach dem Wischen', async () => {
			antwortet = { nach: 20, mit: { type: 'success' } };
			offen(stadtwerke, verein);
			void erledigen(stadtwerke);
			await vor(100);
			void erledigen(verein, { zeigen: HAKEN_MS });
			expect(aufrufe).toHaveLength(1);
		});

		test('gehen zwei auf einmal, ist auch gesperrt, was dazwischen steht', async () => {
			antwortet = { nach: 20, mit: { type: 'success' } };
			kit.laden = () => new Promise((r) => setTimeout(r, 2000)) as unknown as void;
			offen(stadtwerke, verein, baumarkt);
			void erledigen(stadtwerke, { zeigen: HAKEN_MS });
			void erledigen(baumarkt, { zeigen: HAKEN_MS });
			await vor(HAKEN_MS + 100);
			void erledigen(verein, { zeigen: HAKEN_MS });
			expect(aufrufe.map((a) => a.felder.id)).toEqual(['97', '99']);
		});
	});

	test('„Alle als gesehen“ nimmt nur, was nicht schon unterwegs ist', async () => {
		neu(stadtwerke, verein, { id: 99 });
		void gesehen([stadtwerke]);
		void gesehen([stadtwerke, verein, { id: 99, name: 'Baumarkt' }]);
		await vor(1000);
		expect(aufrufe.map((a) => a.felder.ids)).toEqual(['97', '98,99']);
		expect(texte()).toEqual(['Stadtwerke Musterstadt gesehen', '2 Dokumente gesehen']);
	});
});

describe('Es kommt keine Antwort', () => {
	beforeEach(() => (antwortet = null));
	const UNKLAR = 'Stadtwerke Musterstadt: Kvit antwortet nicht. Ob es ankam, ist noch unklar.';

	test('nach acht Sekunden steht das da; ein zweites Mal geht nichts hinaus, und zeigen frische Daten es noch offen, ist die Zeile wieder frei', async () => {
		void erledigen(stadtwerke, { zeigen: HAKEN_MS });
		await vor(7900);
		expect([erledigt_stand(97), texte()]).toEqual(['unterwegs', []]);
		await vor(200);
		expect(texte()[0]).toBe(UNKLAR);
		await vor(1000);
		expect([erledigt_stand(97), aufrufe.length, kit.geladen]).toEqual([undefined, 1, 1]);
	});

	test('zeigt das Nachlesen, dass es nicht mehr dasteht, sagt Kvit nur das: Wer es war, weiß niemand, und deshalb gibt es kein „Rückgängig“', async () => {
		kit.laden = () => void offen(verein);
		void erledigen(stadtwerke);
		await vor(9000);
		expect(texte()).toEqual([UNKLAR, 'Stadtwerke Musterstadt: abgehakt']);
		expect(post.hinweise[1].rueckgaengig).toBeUndefined();
	});

	test('hat eine Live-Meldung es schon gezeigt, sagt Kvit nicht erst noch, es sei unklar', async () => {
		void erledigen(stadtwerke);
		await vor(2000);
		offen(verein);
		await vor(7000);
		expect(texte()).toEqual(['Stadtwerke Musterstadt: abgehakt']);
	});

	test('steht es noch da, kam es nicht an', async () => {
		void erledigen(stadtwerke);
		await vor(9000);
		expect(texte()).toEqual([UNKLAR, 'Stadtwerke Musterstadt: Das kam nicht an.']);
	});

	test('ist inzwischen eine andere Seite offen, behauptet Kvit nichts', async () => {
		void erledigen(stadtwerke);
		neu({ id: 12 });
		await vor(9000);
		expect(texte()).toEqual([UNKLAR]);
	});

	test('ist Kvit ganz weg, bleibt die Seite stehen, statt „Keine Verbindung“ zu weichen', async () => {
		da = false;
		void erledigen(stadtwerke);
		await vor(20_000);
		expect([texte(), kit.ersetzt]).toEqual([[UNKLAR], 0]);
	});

	test('solange unklar ist, ob es ankam, bleibt die Zeile in Arbeit: Sonst überwiese jemand noch einmal', async () => {
		da = false;
		void erledigen(stadtwerke);
		await vor(20_000);
		expect(erledigt_stand(97)).toBe('unklar');
		void erledigen(stadtwerke);
		expect(aufrufe).toHaveLength(1);
		kit.laden = () => void offen(verein);
		da = true;
		await vor(3100);
		expect([erledigt_stand(97), texte().at(-1)]).toEqual([undefined, 'Stadtwerke Musterstadt: abgehakt']);
	});
});

describe('Jemand war schneller', () => {
	const schon = { type: 'failure', status: 409, data: { fehler: 'Das ist schon erledigt.' } };
	test('dann gilt es hier auch als erledigt, selbst wenn die frischen Daten ausbleiben', async () => {
		da = false;
		antwortet = { nach: 20, mit: schon };
		void erledigen(stadtwerke, { zeigen: HAKEN_MS });
		await vor(5000);
		expect([erledigt_stand(97), texte()]).toEqual(['weg', ['Stadtwerke Musterstadt: Das ist schon erledigt.']]);
		da = true;
		await vor(3100);
		expect(erledigt_stand(97)).toBeUndefined();
	});
});

describe('Zurückgenommen', () => {
	test('steht es sofort wieder offen da, auch wenn die frischen Daten ausbleiben', async () => {
		da = false;
		void erledigen(stadtwerke);
		await vor(1000);
		expect(erledigt_stand(97)).toBe('weg');
		void post.hinweise[0].rueckgaengig!();
		await vor(400);
		expect(erledigt_stand(97)).toBeUndefined();
	});

	test('und gleich noch einmal abgehakt: Der erste Auftrag räumt den zweiten nicht mit weg', async () => {
		da = false;
		void erledigen(stadtwerke);
		await vor(1000);
		void post.hinweise[0].rueckgaengig!();
		await vor(400);
		void erledigen(stadtwerke);
		await vor(400);
		expect(erledigt_stand(97)).toBe('weg');
		da = true;
		// Das nächste Nachladen löst den ersten ein. Der zweite wartet auf seines.
		await vor(20_000);
		expect([erledigt_stand(97), aufrufe.length]).toEqual([undefined, 3]);
	});

	test('ist es auch zu hören, aber nur, wenn es geklappt hat', async () => {
		void erledigen(stadtwerke);
		await vor(1000);
		void post.hinweise[0].rueckgaengig!();
		await vor(1000);
		expect(gesagt).toEqual(['Rückgängig gemacht.']);
		antwortet = { nach: 20, mit: 'kein Netz' };
		void post.hinweise[0].rueckgaengig!();
		await vor(1000);
		expect(gesagt).toHaveLength(1);
	});

	test('scheitert es, bleibt es weg', async () => {
		da = false;
		void erledigen(stadtwerke);
		await vor(1000);
		antwortet = { nach: 20, mit: { type: 'failure', status: 409, data: { fehler: 'Das hat inzwischen Ben abgehakt.' } } };
		void post.hinweise[0].rueckgaengig!();
		await vor(100);
		expect([erledigt_stand(97), texte().at(-1)]).toEqual(['weg', 'Stadtwerke Musterstadt: Das hat inzwischen Ben abgehakt.']);
	});
});

describe('Der Server stimmt zu, aber die frischen Daten kommen nicht', () => {
	test('die Zeile bleibt trotzdem weg, bis sie da sind: Sonst überwiese jemand ein zweites Mal', async () => {
		da = false;
		void erledigen(stadtwerke, { zeigen: HAKEN_MS });
		await vor(20_000);
		expect([erledigt_stand(97), texte(), kit.ersetzt]).toEqual(['weg', ['Stadtwerke Musterstadt: überwiesen'], 0]);
		kit.laden = () => void offen(verein);
		da = true;
		await vor(3100);
		expect(erledigt_stand(97)).toBeUndefined();
	});

	test('auf einer anderen Seite ist gleich wieder alles frei', async () => {
		da = false;
		void erledigen(stadtwerke, { zeigen: HAKEN_MS });
		await vor(5000);
		neu({ id: 12 });
		gewechselt();
		await vor(1);
		expect(erledigt_stand(97)).toBeUndefined();
	});
});

test('reißt die Verbindung bei „Rückgängig“ ab, bleibt der Knopf stehen', async () => {
	void erledigen(stadtwerke);
	await vor(1000);
	antwortet = { nach: 10, mit: 'kein Netz' };
	void post.hinweise[0].rueckgaengig!();
	await vor(100);
	expect(texte().at(-1)).toBe('Stadtwerke Musterstadt: Keine Verbindung zu Kvit.');
	antwortet = { nach: 10, mit: { type: 'success' } };
	void post.hinweise.at(-1)!.rueckgaengig!();
	await vor(100);
	expect(aufrufe.map((a) => a.weg)).toEqual(['/offen?/erledigen', '/offen?/oeffnen', '/offen?/oeffnen']);
});
