/**
 * Abhaken (`lib/abhaken.ts`, `lib/auftrag.ts`): Der Auftrag geht mit dem Tipp
 * hinaus und überlebt, was danach auf dem Schirm geschieht. Der Server ist
 * nachgebaut, die Uhr gestellt.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Hinweis } from '#lib/hinweis.svelte';

// Wie im Browser. Ohne das bekäme Vitest die Fassung für den Server, und der ist gleich, ob sich etwas ändert.
// @ts-expect-error Zu seinem Inneren liefert Svelte keine Typen.
vi.mock('svelte/reactivity', () => import('../node_modules/svelte/src/reactivity/index-client.js'));

/** Was die Seite gerade zeigt; ein Seitenwechsel tauscht es aus. */
const page = vi.hoisted(() => ({ data: {} as Record<string, unknown>, url: new URL('https://kvit.test/offen') }));
/** Die Meldung unten, und alle davor. */
const post = vi.hoisted(() => ({ hinweise: [] as Hinweis[], abgenommen: '' }));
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
vi.mock('#lib/hinweis.svelte', () => ({
	hinweis_zeigen: (h: Hinweis) => post.hinweise.push(h),
	hinweis_abnehmbar: (h: Hinweis) => (post.hinweise.push(h), () => void (post.hinweise.at(-1) === h && (post.abgenommen = h.text)))
}));
/** Liegt der Tipp dort, wo der davor lag? */
const fleck = vi.hoisted(() => ({ selber: false }));
vi.mock('#lib/doppelklick', () => ({ selber_fleck: () => fleck.selber }));
/** Was nur zu hören ist. */
const gesagt = vi.hoisted(() => [] as string[]);
vi.mock('#lib/ansage', () => ({ ansagen: (t: string) => gesagt.push(t) }));

/** Je Test frisch: Das Modul merkt sich, was unterwegs ist und wann zuletzt jemand getippt hat. */
let { aufgesetzt, erledigen, erledigt_stand, gesehen, gesehen_stand, HAKEN_MS, nachruecken } = await import('#lib/abhaken');
let gewechselt: (typeof import('#lib/nachladen'))['gewechselt'];

const stadtwerke = { id: 97, name: 'Stadtwerke Musterstadt', aufgabe: 'ueberweisen' };
const verein = { id: 98, name: 'Turnverein Musterstadt', aufgabe: 'ueberweisen' };
const baumarkt = { id: 99, name: 'Baumarkt', aufgabe: 'ueberweisen' };
type Liste = { ansicht?: string; gruppen?: { zeilen: { id: number }[] }[]; dokumente?: { id: number }[] };
let gezeigt: (ids: number[]) => void;
/** Liegt sie gerade auf einem Kreis? */
let maus_liegt: object | null = null;
/** Meldet, dass sich die Maus bewegt. */
let maus: (e: { pointerType: string }) => void;
/** Was die App sonst noch am Fenster hört. */
const fenster = new Map<string, () => void>();
/** Was „Neu“ und „Offen“ gerade zeigen, sagen sie, sobald sich an ihren Zeilen etwas ändert (routes/neu, routes/offen). */
function zeichnen() {
	const { gruppen, dokumente = [] } = page.data as Liste;
	const stand = gruppen ? erledigt_stand : gesehen_stand;
	const ids = (gruppen?.flatMap((g) => g.zeilen) ?? dokumente).map((z) => z.id).filter((id) => stand(id) !== 'weg');
	const so = `${ids.map((id) => `${id} ${stand(id)}`)}`;
	if (so === zuletzt.so && gezeigt === zuletzt.gezeigt) return;
	zuletzt = { so, gezeigt };
	gezeigt(ids);
}
let zuletzt: { so?: string; gezeigt?: typeof gezeigt } = {};
async function vor(ms: number) {
	for (; ms > 0; ms -= 5) {
		zeichnen();
		await vi.advanceTimersByTimeAsync(Math.min(5, ms));
	}
	zeichnen();
}
const texte = () => post.hinweise.map((h) => h.text);

type Antwort = { status?: number; type: string; data?: object };
/** Jeder Aufruf in der Reihenfolge, in der er hinausging. */
let aufrufe: { weg: string; felder: Record<string, string> }[];
/** Was der Server antwortet und nach wie vielen Millisekunden; `null`: gar nicht. */
let antwortet: { nach: number; mit: Antwort | 'kein Netz' } | null;
/** Kommt beim Nachladen etwas an? Und nach wie vielen Millisekunden? */
let da: boolean;
let leitung: number;
/** Wie lang die Seite ist und wie weit sie gerollt ist. Eine Zeile ist 66 hoch, ihre Gruppe mit Überschrift 110. */
const rollen = { scrollTop: 0, scrollHeight: 800, clientHeight: 800 };
let zeilen_je_gruppe = 3;
const gruppe = { clientHeight: 110, querySelectorAll: () => Array(zeilen_je_gruppe) };

const offen = (...l: { id: number }[]) => ((page.url = new URL('https://kvit.test/offen')), (page.data = { stand: 1, ansicht: 'offen', gruppen: [{ zeilen: l }] }));
const neu = (...l: { id: number }[]) => ((page.url = new URL('https://kvit.test/neu')), (page.data = { stand: 1, dokumente: l }));

beforeEach(async () => {
	vi.resetModules();
	({ aufgesetzt, erledigen, erledigt_stand, gesehen, gesehen_stand, HAKEN_MS, nachruecken } = await import('#lib/abhaken'));
	gezeigt = nachruecken();
	fleck.selber = false;
	maus_liegt = null;
	({ gewechselt } = await import('#lib/nachladen'));
	vi.useFakeTimers();
	[aufrufe, antwortet, da, leitung] = [[], { nach: 300, mit: { type: 'success', data: {} } }, true, 0];
	post.hinweise.length = gesagt.length = 0;
	post.abgenommen = '';
	Object.assign(kit, { geladen: 0, ersetzt: 0, laden: () => {} });
	Object.assign(rollen, { scrollTop: 0, scrollHeight: 800, clientHeight: 800 });
	vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible', documentElement: rollen, querySelector: (w: string) => (w.includes(':hover') ? maus_liegt : { clientHeight: 66, closest: () => gruppe }) }));
	vi.stubGlobal('location', { get href() { return page.url.href; }, get pathname() { return page.url.pathname; }, get origin() { return page.url.origin; } });
	vi.stubGlobal('window', {
		addEventListener: (art: string, f: typeof maus) => (fenster.set(art, f as () => void), art === 'pointermove' && (maus = f)),
		fetch: async () => {
			if (leitung) await new Promise((r) => setTimeout(r, leitung));
			return da ? new Response('{}', { headers: { 'content-type': 'text/sveltekit-data', 'x-sveltekit-version': '7' } }) : new Response('Bad Gateway', { status: 502 });
		}
	});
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

	test('Kvit lädt erst nach, wenn der Haken zu sehen war und die Zeile geht: Sonst nähme das sie mit', async () => {
		[antwortet, leitung] = [{ nach: 200, mit: { type: 'success' } }, 100];
		void erledigen(stadtwerke, { zeigen: HAKEN_MS });
		await vor(HAKEN_MS - 5);
		expect([erledigt_stand(97), kit.geladen]).toEqual(['bestaetigt', 0]);
		await vor(10);
		expect(erledigt_stand(97)).toBe('weg');
		await vor(100);
		expect(kit.geladen).toBe(1);
	});

	test('steht nach einem Nein sofort wieder wie vorher da, ohne Wartezeit', async () => {
		antwortet = { nach: 20, mit: { type: 'failure', data: { fehler: 'Das ging nicht.' } } };
		kit.laden = () => new Promise((r) => setTimeout(r, 300)) as unknown as void;
		void erledigen(stadtwerke, { zeigen: HAKEN_MS });
		await vor(30);
		expect([erledigt_stand(97), texte()]).toEqual([undefined, ['Stadtwerke Musterstadt: Das ging nicht.']]);
		// Vielleicht hat es jemand anderes schon getan: Das zeigt sich gleich danach.
		await vor(HAKEN_MS);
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
		offen(stadtwerke, verein, baumarkt);
		void erledigen(stadtwerke, { zeigen: HAKEN_MS });
		await vor(300);
		void erledigen(verein, { zeigen: HAKEN_MS });
		// Beim zweiten etwas länger: Er ist noch dabei.
		await vor(890);
		expect([erledigt_stand(97), erledigt_stand(98)]).toEqual(['bestaetigt', 'bestaetigt']);
		await vor(20);
		expect([erledigt_stand(97), erledigt_stand(98)]).toEqual(['weg', 'weg']);
		// Jetzt gleiten sie. Ein Tipp auf einen Kreis meinte die Zeile, die eben noch dort stand.
		await vor(100);
		void erledigen(baumarkt, { zeigen: HAKEN_MS });
		await vor(500);
		void erledigen(baumarkt, { zeigen: HAKEN_MS });
		expect(aufrufe.map((a) => a.felder.id)).toEqual(['97', '98', '99']);
	});

	test('in einer Reihe geht höchstens ein Tipp verloren, und danach geht eine einzelne Zeile wieder wie immer', async () => {
		antwortet = { nach: 20, mit: { type: 'success' } };
		// Frische Daten zeigen, was der Server schon weiß.
		kit.laden = () => void offen(...vier.filter((d) => !aufrufe.some((a) => a.felder.id === String(d.id))));
		const vier = [stadtwerke, verein, baumarkt, { id: 100, name: 'Schornsteinfeger', aufgabe: 'ueberweisen' }];
		offen(...vier);
		const steht = () => vier.filter((d) => (page.data as Liste).gruppen![0].zeilen.includes(d) && erledigt_stand(d.id) === undefined);
		// Alle 0,7 Sekunden die oberste, die noch dasteht.
		for (let i = 0; i < 4; i++) {
			void erledigen(steht()[0], { zeigen: HAKEN_MS });
			await vor(700);
		}
		expect(aufrufe.map((a) => a.felder.id)).toEqual(['97', '98', '99']);
		await vor(3000);
		void erledigen(vier[3], { zeigen: HAKEN_MS });
		await vor(HAKEN_MS - 10);
		expect(erledigt_stand(100)).toBe('bestaetigt');
		await vor(30);
		expect(steht()).toEqual([]);
	});

	test('wer immer auf denselben Fleck tippt, dem rückt die nächste so schnell nach wie sonst', async () => {
		antwortet = { nach: 20, mit: { type: 'success' } };
		fleck.selber = true;
		const vier = [stadtwerke, verein, baumarkt, { id: 100, name: 'Schornsteinfeger', aufgabe: 'ueberweisen' }];
		kit.laden = () => void offen(...vier.filter((d) => !aufrufe.some((a) => a.felder.id === String(d.id))));
		offen(...vier);
		for (let i = 0; i < 4; i++) {
			void erledigen((page.data as Liste).gruppen![0].zeilen[0] as typeof stadtwerke, { zeigen: HAKEN_MS });
			await vor(700);
		}
		expect(aufrufe.map((a) => a.felder.id)).toEqual(['97', '98', '99', '100']);
	});

	describe('Mit der Maus unterwegs zum nächsten Kreis', () => {
		/** Wie lange die Zeile nach dem Klick stehen bleibt, wenn sich der Zeiger zu diesen Zeiten bewegt. */
		let [auf, ab] = [Infinity, Infinity];
		afterEach(() => void ([auf, ab] = [Infinity, Infinity]));
		const steht = async (womit: string, ...wann: number[]) => {
			antwortet = { nach: 20, mit: { type: 'success' } };
			kit.laden = () => new Promise((r) => setTimeout(r, 2000)) as unknown as void;
			offen(stadtwerke, verein, baumarkt);
			void erledigen(stadtwerke, { zeigen: HAKEN_MS });
			for (let t = 0; t < 7000; t += 10) {
				maus_liegt = t >= auf && t < ab ? {} : null;
				if (wann.includes(t)) maus({ pointerType: womit });
				await vor(10);
				if (erledigt_stand(97) === 'weg') return Math.round(t / 100) * 100;
			}
		};
		test('bleibt alles stehen, bis sie eine Weile ruht', async () => {
			expect(await steht('mouse', 100, 200, 300, 400)).toBe(700);
		});
		test('liegt sie auf einem, rückt nichts, bis sie weitergeht', async () => {
			[auf, ab] = [300, 2500];
			expect(await steht('mouse', 100, 200, 300, 2500)).toBe(2800);
		});
		test('aber nicht ewig', async () => {
			expect(await steht('mouse', ...Array.from({ length: 600 }, (_, i) => i * 10 + 10))).toBe(5000);
			await vor(3000);
			auf = 300;
			expect(await steht('mouse', 100, 200, 300)).toBe(5000);
		});
		test('erreicht sie ihn, während die Antwort noch dauert, zählt der Klick: Auch das Nachladen nimmt ihr die Zeile nicht weg', async () => {
			offen(stadtwerke, verein);
			[antwortet, leitung] = [{ nach: 200, mit: { type: 'success' } }, 200];
			kit.laden = () => void offen(verein);
			void erledigen(stadtwerke, { zeigen: HAKEN_MS });
			await vor(260);
			maus_liegt = {};
			maus({ pointerType: 'mouse' });
			await vor(300);
			void erledigen(verein, { zeigen: HAKEN_MS });
			expect(aufrufe.map((a) => a.felder.id)).toEqual(['97', '98']);
		});

		test('auch was sonst gerade nachladen will, wartet so lange, aber nicht ewig', async () => {
			offen(stadtwerke, verein, baumarkt);
			antwortet = { nach: 20, mit: { type: 'success' } };
			kit.laden = () => void offen(baumarkt);
			aufgesetzt({ pointerType: 'mouse' } as PointerEvent);
			void erledigen(stadtwerke, { zeigen: HAKEN_MS });
			await vor(100);
			maus_liegt = {};
			maus({ pointerType: 'mouse' });
			// Etwa ein „Rückgängig“ von vorhin, dessen Antwort erst jetzt kommt.
			void (await import('#lib/nachladen')).nachladen();
			await vor(4800);
			expect([erledigt_stand(97), kit.geladen]).toEqual(['bestaetigt', 0]);
			await vor(400);
			expect((page.data as Liste).gruppen![0].zeilen).toEqual([baumarkt]);
		});

		test('drückt sie, gehört das dazu: Zwischen Drücken und Loslassen rückt nichts, und danach nicht vor dem Haken', async () => {
			offen(stadtwerke, verein, baumarkt);
			antwortet = { nach: 20, mit: { type: 'success' } };
			kit.laden = () => void offen(baumarkt);
			const druecken = async (d: typeof stadtwerke, ms: number) => {
				aufgesetzt({ pointerType: 'mouse' } as PointerEvent);
				await vor(ms);
				fenster.get('pointerup')!();
				void erledigen(d, { zeigen: HAKEN_MS });
			};
			await druecken(stadtwerke, 80);
			await vor(100);
			maus_liegt = {};
			maus({ pointerType: 'mouse' });
			void (await import('#lib/nachladen')).nachladen();
			await vor(1000);
			await druecken(verein, 700);
			expect(aufrufe.map((a) => a.felder.id)).toEqual(['97', '98']);
			maus_liegt = null;
			await vor(HAKEN_MS - 10);
			expect([erledigt_stand(97), erledigt_stand(98), kit.geladen]).toEqual(['bestaetigt', 'bestaetigt', 0]);
			await vor(100);
			expect((page.data as Liste).gruppen![0].zeilen).toEqual([baumarkt]);
		});

		test('und lädt dabei schon etwas, fängt es danach von vorn an', async () => {
			offen(stadtwerke, verein, baumarkt);
			antwortet = { nach: 20, mit: { type: 'success' } };
			leitung = 100;
			// Die oberste hat gerade jemand anderes abgehakt.
			kit.laden = () => void offen(verein, baumarkt);
			void (await import('#lib/nachladen')).nachladen();
			await vor(60);
			aufgesetzt({ pointerType: 'mouse' } as PointerEvent);
			await vor(80);
			fenster.get('pointerup')!();
			void erledigen(verein, { zeigen: HAKEN_MS });
			expect(aufrufe.map((a) => a.felder.id)).toEqual(['98']);
			await vor(1000);
			expect(kit.geladen).toBeGreaterThan(1);
		});

		test('ruht sie, oder ist es ein Finger, geht die Zeile wie immer', async () => {
			expect([await steht('mouse'), HAKEN_MS]).toEqual([400, 380]);
		});
		test('ein Finger zählt nicht als Maus', async () => {
			expect(await steht('touch', 100, 200, 300)).toBe(400);
		});
	});

	describe('Mit dem Finger', () => {
		const vier = [stadtwerke, verein, baumarkt, { id: 100, name: 'Schornsteinfeger', aufgabe: 'ueberweisen' }];
		/** Setzt auf und hebt nach 80 ms ab. */
		const tippen = async (d: (typeof vier)[number], womit = 'touch') => {
			aufgesetzt({ pointerType: womit } as PointerEvent);
			await vor(80);
			void erledigen(d, { zeigen: HAKEN_MS });
		};
		const stand = () => vier.map((d) => ((page.data as Liste).gruppen![0].zeilen.includes(d) ? erledigt_stand(d.id) : 'fort'));
		beforeEach(() => {
			antwortet = { nach: 20, mit: { type: 'success', data: { vorgang: 'v1' } } };
			// Frische Daten zeigen, was der Server schon weiß.
			kit.laden = () => {
				const weg = new Set<string>();
				for (const a of aufrufe) a.weg.includes('erledigen') ? weg.add(a.felder.id) : weg.delete(a.felder.id);
				offen(...vier.filter((d) => !weg.has(String(d.id))));
			};
			offen(...vier);
		});

		test('bleibt Abgehaktes an seiner Stelle, bis 2,5 Sekunden niemand tippt, und geht dann zusammen', async () => {
			await tippen(stadtwerke);
			await vor(1500);
			await tippen(verein);
			await vor(2400);
			expect([stand(), kit.geladen]).toEqual([['bestaetigt', 'bestaetigt', undefined, undefined], 0]);
			await vor(150);
			expect([stand(), kit.geladen > 0]).toEqual([['fort', 'fort', undefined, undefined], true]);
		});

		test.each([250, 400, 600, 900, 1400])('alle %i ms der nächste: Jeder Tipp zählt', async (takt) => {
			for (const d of vier) {
				await tippen(d);
				await vor(takt - 80);
			}
			expect(aufrufe.map((a) => a.felder.id)).toEqual(['97', '98', '99', '100']);
		});

		test('ist nichts mehr übrig, geht es gleich: Auf einen einzelnen Beleg wartet niemand', async () => {
			offen(stadtwerke);
			await tippen(stadtwerke);
			await vor(HAKEN_MS - 20);
			expect(erledigt_stand(97)).toBe('bestaetigt');
			await vor(40);
			expect(erledigt_stand(97)).not.toBe('bestaetigt');
		});

		test('noch ein Tipp nimmt den Haken zurück, die anderen bleiben stehen, und der Hinweis dazu geht', async () => {
			await tippen(stadtwerke);
			await vor(700);
			await tippen(verein);
			await vor(700);
			await tippen(verein);
			await vor(100);
			expect([stand(), kit.geladen, post.abgenommen]).toEqual([['bestaetigt', undefined, undefined, undefined], 0, 'Turnverein Musterstadt: überwiesen']);
			expect(aufrufe.at(-1)).toEqual({ weg: '/offen?/oeffnen', felder: { id: '98', vorgang: 'v1' } });
			await vor(3000);
			expect(stand()).toEqual(['fort', undefined, undefined, undefined]);
			// Und wieder abhaken geht auch.
			await tippen(verein);
			await vor(100);
			expect(stand()[1]).toBe('bestaetigt');
		});

		test('auch „Rückgängig“ unten lässt die anderen stehen, solange noch jemand tippt', async () => {
			await tippen(stadtwerke);
			await vor(500);
			await tippen(verein);
			await vor(500);
			void post.hinweise.at(-1)!.rueckgaengig!();
			await vor(200);
			expect([stand(), kit.geladen]).toEqual([['bestaetigt', undefined, undefined, undefined], 0]);
			await vor(3000);
			expect(stand()).toEqual(['fort', undefined, undefined, undefined]);
		});

		test('auch das Zurücknehmen zählt doppelt getippt nur einmal, sonst wäre er gleich wieder da', async () => {
			await tippen(stadtwerke);
			await vor(1000);
			await tippen(stadtwerke);
			await vor(150);
			await tippen(stadtwerke);
			await vor(300);
			expect([stand()[0], aufrufe.map((a) => a.weg)]).toEqual([undefined, ['/offen?/erledigen', '/offen?/oeffnen']]);
		});

		test('wer zwischendurch eine Zeile wischt, nimmt die anderen nicht mit, und auch sie geht erst mit ihnen', async () => {
			await tippen(stadtwerke);
			await vor(500);
			await tippen(verein);
			await vor(300);
			void erledigen(baumarkt);
			await vor(200);
			expect([stand(), kit.geladen]).toEqual([['bestaetigt', 'bestaetigt', 'bestaetigt', undefined], 0]);
			await vor(3000);
			expect(stand()).toEqual(['fort', 'fort', 'fort', undefined]);
		});

		test('wer den letzten unten zurücknimmt, hat gleich wieder etwas Offenes vor sich: Bis dahin geht auch das andere nicht', async () => {
			offen(stadtwerke, verein);
			await tippen(stadtwerke);
			await vor(1000);
			await tippen(verein);
			await vor(150);
			antwortet!.nach = 1500;
			void post.hinweise.at(-1)!.rueckgaengig!();
			await vor(700);
			expect([stand().slice(0, 2), kit.geladen]).toEqual([['bestaetigt', 'unterwegs'], 0]);
			await vor(900);
			expect([stand().slice(0, 2), kit.geladen]).toEqual([['bestaetigt', undefined], 0]);
			await vor(1500);
			expect(stand().slice(0, 2)).toEqual(['fort', undefined]);
		});

		test('ein doppelter Tipp nimmt nichts zurück', async () => {
			await tippen(stadtwerke);
			await vor(150);
			await tippen(stadtwerke);
			await vor(300);
			expect([stand()[0], aufrufe.length]).toEqual(['bestaetigt', 1]);
		});

		test('tippt jemand noch einmal, ehe die Antwort da ist, gilt es danach, und noch ein Tipp hebt auch das auf', async () => {
			antwortet!.nach = 1500;
			await tippen(stadtwerke);
			await vor(700);
			await tippen(stadtwerke);
			expect([stand()[0], aufrufe.length]).toEqual(['unterwegs', 1]);
			await vor(3200);
			expect([stand()[0], aufrufe.map((a) => a.weg), texte()]).toEqual([undefined, ['/offen?/erledigen', '/offen?/oeffnen'], []]);
			await tippen(verein);
			await vor(620);
			await tippen(verein);
			await vor(620);
			await tippen(verein);
			await vor(1000);
			expect([stand()[1], aufrufe.length]).toEqual(['bestaetigt', 3]);
		});

		test('beim Zurücknehmen dreht sich der Ring, und wer dabei weitertippt, hat am Ende doch abgehakt', async () => {
			await tippen(stadtwerke);
			await vor(700);
			antwortet!.nach = 1500;
			await tippen(stadtwerke);
			expect(stand()[0]).toBe('unterwegs');
			await vor(700);
			antwortet!.nach = 20;
			await tippen(stadtwerke);
			await vor(2000);
			expect([stand()[0], aufrufe.map((a) => a.weg)]).toEqual(['bestaetigt', ['/offen?/erledigen', '/offen?/oeffnen', '/offen?/erledigen']]);
		});

		test('scheitert das Zurücknehmen an der Verbindung, versucht es noch ein Tipp auf den Kreis, und der Hinweis dazu geht', async () => {
			await tippen(stadtwerke);
			await vor(700);
			antwortet!.mit = 'kein Netz';
			await tippen(stadtwerke);
			await vor(700);
			expect(stand()[0]).toBe('bestaetigt');
			const hinweis = texte().at(-1);
			antwortet!.mit = { type: 'success', data: {} };
			await tippen(stadtwerke);
			await vor(100);
			expect([stand()[0], aufrufe.at(-1), post.abgenommen]).toEqual([undefined, { weg: '/offen?/oeffnen', felder: { id: '97', vorgang: 'v1' } }, hinweis]);
		});

		test('nach „Rückgängig“ unten zählt der nächste Tipp auf den Kreis sofort', async () => {
			await tippen(stadtwerke);
			await vor(150);
			void post.hinweise.at(-1)!.rueckgaengig!();
			await vor(150);
			await tippen(stadtwerke);
			await vor(100);
			expect(stand()[0]).toBe('bestaetigt');
		});

		test('war jemand schneller, bleibt auch diese Zeile stehen und nimmt die anderen nicht mit', async () => {
			await tippen(stadtwerke);
			await vor(1000);
			antwortet!.mit = { type: 'failure', status: 409, data: { fehler: 'Das ist schon erledigt.' } };
			await tippen(verein);
			await vor(200);
			expect([stand(), kit.geladen]).toEqual([['bestaetigt', 'bestaetigt', undefined, undefined], 0]);
			// Zurücknehmen lässt sich nur der eigene Haken.
			await vor(500);
			await tippen(verein);
			await vor(100);
			expect(aufrufe).toHaveLength(2);
			await vor(3000);
			expect(stand().slice(0, 2)).toEqual(['fort', 'fort']);
		});

		test('nach einem Nein ist nur diese Zeile wieder frei, die anderen bleiben stehen', async () => {
			await tippen(stadtwerke);
			await vor(700);
			antwortet!.mit = { type: 'failure', status: 500, data: { fehler: 'Das ging nicht.' } };
			await tippen(verein);
			await vor(100);
			expect([stand(), kit.geladen]).toEqual([['bestaetigt', undefined, undefined, undefined], 0]);
		});

		test('wird daraus Rollen, zählt der nächste Klick von der Tastatur nicht als Finger', async () => {
			await tippen(stadtwerke);
			await vor(1000);
			aufgesetzt({ pointerType: 'touch' } as PointerEvent);
			fenster.get('pointercancel')!();
			void erledigen(stadtwerke, { zeigen: HAKEN_MS });
			await vor(100);
			expect(aufrufe).toHaveLength(1);
		});

		test('und wer nur rollt, hält damit auch nichts länger fest', async () => {
			await tippen(stadtwerke);
			await vor(2000);
			aufgesetzt({ pointerType: 'touch' } as PointerEvent);
			await vor(50);
			fenster.get('pointercancel')!();
			await vor(500);
			expect(stand()[0]).toBe('fort');
		});

		test('wer nach einem Tipp daneben zu rollen beginnt, verkürzt die Ruhe nicht', async () => {
			await tippen(stadtwerke);
			fenster.get('pointerup')!();
			await vor(700);
			// Dieser Finger kam auf den Text, nicht auf einen Kreis.
			fenster.get('pointercancel')!();
			await vor(1500);
			expect([stand()[0], kit.geladen]).toEqual(['bestaetigt', 0]);
		});

		describe('Lädt gerade schon etwas nach,', () => {
			/** Hakt jemand anderes etwas ab, erfährt es diese Seite über `/live`. */
			const meldung = async () => (await import('#lib/nachladen')).gemeldet(2);
			beforeEach(() => {
				const liste = kit.laden;
				kit.laden = () => (liste(), void (page.data.stand = 2));
			});

			test('fängt es von vorn an, sobald ein Finger auf einen Kreis setzt: Sonst rückten die Zeilen zwischen zwei Tipps', async () => {
				leitung = 650;
				await meldung();
				await vor(300);
				await tippen(stadtwerke);
				await vor(600);
				await tippen(verein);
				await vor(2400);
				expect(stand()).toEqual(['bestaetigt', 'bestaetigt', undefined, undefined]);
				await vor(1000);
				expect(stand()).toEqual(['fort', 'fort', undefined, undefined]);
			});

			test('weil nichts Offenes mehr da war, und dann scheitert eins: Wieder steht etwas offen da, und nichts rückt', async () => {
				offen(stadtwerke, verein, baumarkt);
				leitung = 600;
				await tippen(stadtwerke);
				await vor(400);
				antwortet!.nach = 1200;
				await tippen(verein);
				await vor(400);
				antwortet = { nach: 700, mit: { type: 'failure', status: 500, data: { fehler: 'Das ging nicht.' } } };
				await tippen(baumarkt);
				await vor(500);
				expect([kit.geladen, stand()[2]]).toEqual([1, 'unterwegs']);
				await vor(1900);
				expect(stand().slice(1, 3)).toEqual(['bestaetigt', undefined]);
				await vor(800);
				expect(stand().slice(0, 3)).toEqual(['fort', 'fort', 'fort']);
			});

			test('und kommt dabei eine ältere Liste an, gilt das nicht als frisch: Was jemand anderes erledigt hat, bleibt weg', async () => {
				page.url = new URL('https://kvit.test/dokument/97?von=/offen');
				page.data = { stand: 1, id: 97, offen: {} };
				[leitung, antwortet] = [900, { nach: 50, mit: { type: 'failure', status: 409, data: { fehler: 'Das ist schon erledigt.' } } }];
				void erledigen(stadtwerke);
				await meldung();
				await vor(300);
				expect([kit.geladen, erledigt_stand(97)]).toEqual([1, 'weg']);
				offen(...vier);
				gezeigt = nachruecken();
				gewechselt();
				[da, antwortet] = [false, null];
				await tippen(verein);
				await vor(400);
				expect(erledigt_stand(97)).toBe('weg');
			});

			test('und der Finger liegt auf dem letzten, um ihn zurückzunehmen: Die Zeile bleibt, bis er loslässt', async () => {
				offen(stadtwerke, verein);
				leitung = 900;
				await tippen(stadtwerke);
				await vor(300);
				antwortet!.nach = 1100;
				await tippen(verein);
				await vor(1150);
				expect([kit.geladen, stand()[1]]).toEqual([1, 'bestaetigt']);
				[leitung, antwortet!.nach] = [100, 20];
				aufgesetzt({ pointerType: 'touch' } as PointerEvent);
				await vor(300);
				expect(stand()[1]).toBe('bestaetigt');
				void erledigen(verein, { zeigen: HAKEN_MS });
				await vor(100);
				expect([stand()[1], aufrufe.at(-1)!.weg]).toEqual([undefined, '/offen?/oeffnen']);
			});
		});

		test('hört jemand gar nicht auf, kommt nach einer halben Minute trotzdem an, was andere geändert haben', async () => {
			const { gemeldet } = await import('#lib/nachladen');
			await tippen(stadtwerke);
			gemeldet(2);
			const liste = kit.laden;
			let da = Infinity;
			kit.laden = () => {
				liste();
				page.data.stand = 2;
				da = Math.min(da, performance.now());
			};
			const beginn = performance.now();
			for (let i = 0; i < 45; i++) {
				await tippen(verein);
				await vor(920);
			}
			expect(Math.round((da - beginn) / 100)).toBe(300);
		});

		test('nach dem Wischen kommt kein Klick: Was dann ohne Zeiger drückt, etwa VoiceOver, ist kein Finger', async () => {
			await tippen(stadtwerke);
			await vor(1000);
			aufgesetzt({ pointerType: 'touch' } as PointerEvent);
			await vor(200);
			fenster.get('pointerup')!();
			await vor(500);
			void erledigen(stadtwerke, { zeigen: HAKEN_MS });
			await vor(100);
			expect(aufrufe).toHaveLength(1);
		});

		test('und umgekehrt: Kommt der Klick ein wenig nach dem Loslassen, war es einer', async () => {
			await tippen(stadtwerke);
			await vor(1000);
			aufgesetzt({ pointerType: 'touch' } as PointerEvent);
			await vor(80);
			fenster.get('pointerup')!();
			await vor(250);
			void erledigen(stadtwerke, { zeigen: HAKEN_MS });
			await vor(100);
			expect(aufrufe.at(-1)!.weg).toBe('/offen?/oeffnen');
		});

		test('wird einer gleich wieder zurückgenommen, ist noch etwas offen: So lange geht auch der andere nicht', async () => {
			offen(stadtwerke, verein);
			antwortet!.nach = 1900;
			await tippen(stadtwerke);
			await vor(700);
			await tippen(stadtwerke);
			await vor(200);
			antwortet!.nach = 20;
			await tippen(verein);
			await vor(800);
			expect([stand().slice(0, 2), kit.geladen]).toEqual([['unterwegs', 'bestaetigt'], 0]);
			await vor(1200);
			expect([stand().slice(0, 2), kit.geladen]).toEqual([[undefined, 'bestaetigt'], 0]);
		});

		test('nach einem Wisch gilt der letzte Tipp auf den Kreis: Die Zeile bleibt so lange stehen wie nach jedem anderen', async () => {
			antwortet!.nach = 1500;
			void erledigen(stadtwerke);
			await vor(700);
			await tippen(stadtwerke);
			await vor(1200);
			await tippen(stadtwerke);
			antwortet!.nach = 20;
			await vor(2300);
			expect([stand()[0], aufrufe.length]).toEqual(['bestaetigt', 3]);
			await vor(300);
			expect(stand()[0]).not.toBe('bestaetigt');
		});

		test('wer die Seite verlässt, wartet nicht: Die Zahlen in der Leiste stimmen gleich', async () => {
			kit.laden = () => {};
			await tippen(stadtwerke);
			await vor(300);
			neu({ id: 12 });
			await vor(200);
			expect(kit.geladen).toBe(1);
		});

		test('ohne Zeiger, etwa mit VoiceOver, geht die Zeile gleich, auch nach einem Finger', async () => {
			await tippen(stadtwerke);
			await vor(4000);
			void erledigen(verein, { zeigen: HAKEN_MS });
			await vor(HAKEN_MS + 20);
			expect(stand()[1]).not.toBe('bestaetigt');
		});

		test('mit der Maus gilt weiter deren Regel, und noch ein Klick nimmt nichts zurück', async () => {
			await tippen(stadtwerke, 'mouse');
			await vor(HAKEN_MS + 20);
			expect(stand()[0]).not.toBe('bestaetigt');
			await vor(3000);
			// Hier hält sie die Zeile fest, weil sie auf dem nächsten Kreis lag.
			await tippen(verein, 'mouse');
			await vor(20);
			maus({ pointerType: 'mouse' });
			maus_liegt = {};
			await vor(1000);
			expect(stand()[1]).toBe('bestaetigt');
			await tippen(verein, 'mouse');
			await vor(200);
			expect(aufrufe.map((a) => a.weg)).toEqual(['/offen?/erledigen', '/offen?/erledigen']);
		});
	});

	describe('Während Zeilen nachrücken', () => {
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
			// Sie steht, aber das hat noch niemand gesehen.
			await vor(300);
			void erledigen(baumarkt, { zeigen: HAKEN_MS });
			expect(aufrufe).toHaveLength(1);
			await vor(250);
			void erledigen(baumarkt, { zeigen: HAKEN_MS });
			expect(aufrufe.at(-1)!.felder.id).toBe('99');
		});

		test('wer am selben Fleck weitertippt, meint, was dort nachrückt: Es gilt, sobald es steht', async () => {
			fleck.selber = true;
			expect(await mittendrin(() => void erledigen(baumarkt, { zeigen: HAKEN_MS }))).toEqual([]);
			await vor(250);
			void erledigen(baumarkt, { zeigen: HAKEN_MS });
			expect(aufrufe.at(-1)!.felder.id).toBe('99');
		});

		test('auch wenn die frischen Daten schneller sind als der Haken und die Zeile mitnehmen', async () => {
			antwortet = { nach: 200, mit: { type: 'success' } };
			offen(stadtwerke, verein, baumarkt);
			kit.laden = () => void offen(verein, baumarkt);
			void erledigen(stadtwerke, { zeigen: HAKEN_MS });
			await vor(HAKEN_MS + 100);
			void erledigen(baumarkt, { zeigen: HAKEN_MS });
			expect(aufrufe).toHaveLength(1);
		});

		test('auch wenn jemand anderes abhakt', async () => {
			offen(stadtwerke, verein, baumarkt);
			await vor(1000);
			offen(verein, baumarkt);
			await vor(200);
			void erledigen(baumarkt, { zeigen: HAKEN_MS });
			await vor(250);
			void erledigen(baumarkt, { zeigen: HAKEN_MS });
			expect(aufrufe).toHaveLength(0);
			await vor(150);
			void erledigen(baumarkt, { zeigen: HAKEN_MS });
			expect(aufrufe).toHaveLength(1);
		});

		test('und wenn oben etwas dazukommt, aber nicht, wenn es unten geschieht', async () => {
			neu(verein, baumarkt);
			await vor(1000);
			neu(verein, baumarkt, { id: 12 });
			await vor(100);
			void gesehen([verein], { zeigen: HAKEN_MS });
			expect(aufrufe).toHaveLength(1);
			await vor(3000);
			neu(stadtwerke, verein, baumarkt, { id: 12 });
			await vor(100);
			void gesehen([baumarkt], { zeigen: HAKEN_MS });
			expect(aufrufe).toHaveLength(1);
		});

		test('eine andere Seite mit anderen Zeilen ist kein Nachrücken', async () => {
			offen(stadtwerke, verein);
			await vor(1000);
			neu(baumarkt, verein);
			gezeigt = nachruecken();
			await vor(20);
			void gesehen([verein], { zeigen: HAKEN_MS });
			expect(aufrufe).toHaveLength(1);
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
			kit.laden = () => new Promise((r) => setTimeout(r, 2000)) as unknown as void;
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
			await vor(1000);
			void erledigen(verein, { zeigen: HAKEN_MS });
			expect(aufrufe.map((a) => a.felder.id)).toEqual(['97', '99']);
		});
	});

	test('nimmt jemand bei „Alle“ gleich eins wieder heraus, bleibt „Rückgängig“ für die anderen', async () => {
		neu(stadtwerke, verein, { id: 99 });
		antwortet = { nach: 1000, mit: { type: 'success', data: { vorgang: 'v1' } } };
		void gesehen([stadtwerke, verein, { id: 99, name: 'Baumarkt' }], { zeigen: HAKEN_MS });
		await vor(500);
		aufgesetzt({ pointerType: 'touch' } as PointerEvent);
		void gesehen([stadtwerke], { zeigen: HAKEN_MS });
		await vor(1000);
		expect([texte(), post.abgenommen]).toEqual([['2 Dokumente gesehen'], '']);
		void post.hinweise[0].rueckgaengig!();
		expect(aufrufe.slice(1).map((a) => a.felder)).toEqual([{ ids: '97', vorgang: 'v1' }, { ids: '98,99', vorgang: 'v1' }]);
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

describe('Es trifft noch etwas von davor ein', () => {
	const seite = (stand: number, ...zeilen: { id: number }[]) => {
		offen(...zeilen);
		Object.assign(page.data, { stand, lauf: 'a' });
		gezeigt = nachruecken();
		gewechselt();
	};
	const erledigt = () => {
		antwortet = { nach: 20, mit: { type: 'success', data: { vorgang: 'v1', stand: 7, lauf: 'a' } } };
		page.url = new URL('https://kvit.test/dokument/97?von=/offen');
		page.data = { id: 97, offen: {}, stand: 6, lauf: 'a' };
		void erledigen(stadtwerke);
	};

	test('die Liste, die beim Zurückgehen schon unterwegs war, zeigt nicht wieder offen, was bestätigt ist, auch ohne Verbindung', async () => {
		erledigt();
		await vor(100);
		da = false;
		seite(6, stadtwerke, verein);
		await vor(20_000);
		expect([erledigt_stand(97), erledigt_stand(98)]).toEqual(['weg', undefined]);
		// Steht sie wieder, weiß es auch die Seite, und wer sie danach wieder öffnet, sieht sie.
		da = true;
		kit.laden = () => void Object.assign(offen(verein) && page.data, { stand: 8, lauf: 'a' });
		await vor(4000);
		seite(9, stadtwerke, verein);
		expect(erledigt_stand(97)).toBeUndefined();
	});

	test('auch wenn der Auftrag da schon fertig war', async () => {
		kit.laden = () => void (page.data = { id: 97, offen: null, stand: 7, lauf: 'a' });
		erledigt();
		await vor(1000);
		da = false;
		seite(6, stadtwerke, verein);
		await vor(100);
		expect(erledigt_stand(97)).toBe('weg');
		void post.hinweise[0].rueckgaengig!();
		await vor(100);
		expect(erledigt_stand(97)).toBeUndefined();
	});

	test('kommt die Antwort so spät, dass die Liste schon mehr weiß, gilt die Liste: Jemand hat den Beleg wieder geöffnet', async () => {
		antwortet = { nach: 1200, mit: { type: 'success', data: { vorgang: 'v1', stand: 7, lauf: 'a' } } };
		void erledigen(stadtwerke, { zeigen: HAKEN_MS });
		await vor(300);
		seite(8, stadtwerke, verein);
		da = false;
		await vor(20_000);
		expect(erledigt_stand(97)).toBeUndefined();
	});

	test('nach einem Neustart zählt der Server neu, vielleicht von weiter unten: Dann gilt, was da ist', async () => {
		erledigt();
		await vor(100);
		kit.laden = () => void Object.assign(offen(stadtwerke) && page.data, { stand: 3, lauf: 'b' });
		seite(6, stadtwerke, verein);
		await vor(2000);
		expect(erledigt_stand(97)).toBeUndefined();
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
	test('mit der Maus lässt sich gleich danach wieder abhaken', async () => {
		antwortet = { nach: 20, mit: { type: 'success', data: { vorgang: 'v1' } } };
		aufgesetzt({ pointerType: 'mouse' } as PointerEvent);
		void erledigen(stadtwerke, { zeigen: HAKEN_MS });
		await vor(200);
		void post.hinweise.at(-1)!.rueckgaengig!();
		await vor(200);
		aufgesetzt({ pointerType: 'mouse' } as PointerEvent);
		fleck.selber = true;
		void erledigen(stadtwerke, { zeigen: HAKEN_MS });
		expect(aufrufe).toHaveLength(3);
	});

	test('solange es unterwegs ist, bleibt die Zeile mit Ring stehen, auch mit der Maus: Sonst ginge sie und käme gleich wieder', async () => {
		antwortet = { nach: 20, mit: { type: 'success', data: { vorgang: 'v1' } } };
		aufgesetzt({ pointerType: 'mouse' } as PointerEvent);
		void erledigen(stadtwerke, { zeigen: HAKEN_MS });
		await vor(200);
		antwortet.nach = 1500;
		void post.hinweise.at(-1)!.rueckgaengig!();
		await vor(1000);
		expect(erledigt_stand(97)).toBe('unterwegs');
		await vor(600);
		expect(erledigt_stand(97)).toBeUndefined();
	});

	test('und in der Liste neu abgehakt, zählt, was der Kreis dort sagt, nicht, was vorher im Beleg gedrückt war', async () => {
		page.url = new URL('https://kvit.test/dokument/97?von=/offen');
		antwortet = { nach: 1500, mit: { type: 'success', data: { vorgang: 'v1' } } };
		void erledigen(stadtwerke, { als: 'unnoetig' });
		offen(stadtwerke, verein);
		await vor(100);
		for (let i = 0; i < 2; i++) {
			aufgesetzt({ pointerType: 'touch' } as PointerEvent);
			void erledigen(stadtwerke, { zeigen: HAKEN_MS });
			await vor(1600);
		}
		await vor(1500);
		expect(aufrufe.map((a) => a.felder.als)).toEqual(['unnoetig', undefined, 'getan']);
	});

	describe('Die Antwort darauf trödelt,', () => {
		const mit = (nach: number, stand: number, vorgang?: string) => (antwortet = { nach, mit: { type: 'success', data: { stand, lauf: 'a', ...(vorgang && { vorgang }) } } });
		/** Die Liste kommt an, etwa beim Zurückgehen. So viel weiß sie schon. */
		const kommt_an = (stand: number, ...l: { id: number }[]) => {
			(page.url.pathname === '/neu' ? neu : offen)(...l);
			Object.assign(page.data, { stand, lauf: 'a' });
			gezeigt = nachruecken();
			gewechselt();
		};

		test('und die Liste zeigt ihn schon wieder offen: Wer ihn neu abhakt, kommt danach dran, und es bleibt dabei', async () => {
			kommt_an(1, stadtwerke, verein);
			mit(20, 2, 'v2');
			kit.laden = () => void Object.assign(offen(verein) && page.data, { stand: 2, lauf: 'a' });
			void erledigen(stadtwerke);
			await vor(500);
			mit(3000, 3);
			void post.hinweise.at(-1)!.rueckgaengig!();
			await vor(500);
			kommt_an(3, stadtwerke, verein);
			mit(20, 4, 'v4');
			void erledigen(stadtwerke);
			await vor(2400);
			expect([erledigt_stand(97), aufrufe.length]).toEqual(['unterwegs', 2]);
			await vor(200);
			expect(aufrufe.map((a) => a.weg)).toEqual(['/offen?/erledigen', '/offen?/oeffnen', '/offen?/erledigen']);
			// Eine ältere Liste kommt an, und die Verbindung ist weg.
			da = false;
			kommt_an(3, stadtwerke, verein);
			await vor(5000);
			expect(erledigt_stand(97)).toBe('weg');
		});

		test('und die Seite wusste vom Haken vor ihm: Auch dann wartet der nächste Tipp auf sie', async () => {
			mit(1500, 2, 'v2');
			const tippen = () => {
				aufgesetzt({ pointerType: 'touch' } as PointerEvent);
				fenster.get('pointerup')!();
				void erledigen(stadtwerke, { zeigen: HAKEN_MS });
			};
			tippen();
			await vor(700);
			tippen();
			page.url = new URL('https://kvit.test/dokument/97?von=/offen');
			page.data = { stand: 2, lauf: 'a', id: 97, offen: null };
			gewechselt();
			mit(3000, 3);
			await vor(1200);
			expect(aufrufe.at(-1)!.weg).toBe('/offen?/oeffnen');
			kommt_an(3, stadtwerke, verein);
			await vor(700);
			mit(20, 4, 'v4');
			tippen();
			await vor(100);
			expect(aufrufe).toHaveLength(2);
			await vor(2500);
			expect(aufrufe).toHaveLength(3);
		});

		test('und hier ist sie schon neu abgehakt, und auch das soll zurück: Die letzte Zeile bleibt so lange stehen', async () => {
			const tippen = () => {
				aufgesetzt({ pointerType: 'touch' } as PointerEvent);
				fenster.get('pointerup')!();
				void erledigen(stadtwerke, { zeigen: HAKEN_MS });
			};
			kommt_an(1, stadtwerke);
			mit(20, 2, 'v2');
			kit.laden = () => void Object.assign(offen() && page.data, { stand: 2, lauf: 'a' });
			void erledigen(stadtwerke);
			await vor(500);
			mit(3000, 3);
			void post.hinweise.at(-1)!.rueckgaengig!();
			await vor(500);
			kommt_an(3, stadtwerke);
			await vor(1300);
			tippen();
			await vor(700);
			// Die Antwort auf das erste „Rückgängig“ kommt bei 3000 und lädt nach. Da ist auch der neue Haken schon beim Server.
			mit(2000, 4, 'v4');
			tippen();
			kit.laden = () => void Object.assign(offen() && page.data, { stand: 4, lauf: 'a' });
			await vor(1500);
			expect([(page.data as Liste).gruppen![0].zeilen, erledigt_stand(97)]).toEqual([[stadtwerke], 'unterwegs']);
		});

		test('und gilt einem älteren Haken: Der neuere bleibt bestätigt', async () => {
			page.url = new URL('https://kvit.test/neu');
			kommt_an(1, stadtwerke, verein);
			mit(20, 2, 'v2');
			void gesehen([stadtwerke]);
			await vor(500);
			const erster = post.hinweise.at(-1)!;
			// Anderswo wieder als neu markiert, hier noch einmal abgehakt, und dann der Hinweis von vorhin.
			kommt_an(3, stadtwerke, verein);
			mit(1000, 4, 'v4');
			void gesehen([stadtwerke]);
			await vor(100);
			mit(20, 4);
			void erster.rueckgaengig!();
			await vor(1000);
			da = false;
			kommt_an(3, stadtwerke, verein);
			await vor(5000);
			expect([gesehen_stand(97), aufrufe.at(-1)!.felder.vorgang]).toEqual(['weg', 'v2']);
		});
	});

	test('läuft daneben noch etwas, lädt Kvit trotzdem noch einmal: Dessen Daten sind vielleicht von davor', async () => {
		offen(stadtwerke, verein, baumarkt);
		antwortet = { nach: 20, mit: { type: 'success', data: { vorgang: 'v1' } } };
		kit.laden = () => void offen(verein, baumarkt);
		void erledigen(stadtwerke);
		await vor(800);
		let zurueck = false;
		kit.laden = async () => {
			// Gelesen wird am Anfang, da ist die Rücknahme noch nicht durch.
			const zeilen = zurueck ? [stadtwerke, baumarkt] : [baumarkt];
			await new Promise((r) => setTimeout(r, 500));
			offen(...zeilen);
		};
		antwortet = { nach: 150, mit: { type: 'success', data: { vorgang: 'v2' } } };
		void erledigen(verein);
		await vor(50);
		antwortet = { nach: 250, mit: { type: 'success', data: {} } };
		void post.hinweise[0].rueckgaengig!();
		await vor(245);
		zurueck = true;
		await vor(4000);
		expect([gesagt, (page.data as Liste).gruppen![0].zeilen]).toEqual([['Rückgängig gemacht.'], [stadtwerke, baumarkt]]);
	});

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

test('ist eine Zeile wieder offen, erfährt es die Liste von Svelte, auch wenn in ihr dieselben stehen', async () => {
	// @ts-expect-error Wie oben.
	const { effect_root, flush, user_pre_effect } = await import('svelte/internal/client');
	let mal = 0;
	const ende = effect_root(() => user_pre_effect(() => (gezeigt([97, 98]), void mal++)));
	const gefragt = async (ms: number) => {
		const davor = mal;
		await vi.advanceTimersByTimeAsync(ms);
		flush();
		return mal > davor;
	};
	flush();
	antwortet = { nach: 200, mit: { type: 'failure', status: 500, data: { fehler: 'Das ging nicht.' } } };
	void erledigen(stadtwerke);
	expect([await gefragt(100), await gefragt(50), await gefragt(100)]).toEqual([true, false, true]);
	ende();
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

test('was im Papierkorb rückgängig gemacht wurde, meldet Kvit gleich, nicht erst nach dem Nachladen: Sonst verdrängte es den Hinweis zu einem neueren Haken', async () => {
	const { papierkorb } = await import('#lib/papierkorb');
	neu(verein, baumarkt);
	antwortet = { nach: 80, mit: { type: 'success', data: { auftrag: 'p1', zahl: 1 } } };
	void papierkorb([stadtwerke]);
	await vor(1000);
	antwortet = { nach: 400, mit: { type: 'success', data: { zahl: 1 } } };
	void post.hinweise.at(-1)!.rueckgaengig!();
	await vor(300);
	antwortet = { nach: 200, mit: { type: 'success', data: { vorgang: 'v1' } } };
	aufgesetzt({ pointerType: 'touch' } as PointerEvent);
	fenster.get('pointerup')!();
	void gesehen([verein], { zeigen: HAKEN_MS });
	await vor(5000);
	expect(texte()).toEqual(['Stadtwerke Musterstadt: im Papierkorb.', 'Liegt wieder in der Ablage.', 'Turnverein Musterstadt gesehen']);
});
