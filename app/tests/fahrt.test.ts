/**
 * Die Fahrt ins Bild: Beide Aufnahmen liegen unterwegs genau übereinander, sie beginnt und
 * endet, wo das Bild auf den Seiten steht, und danach ist alles wieder weg.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { bahn, variablen, type Feld, type Stand } from '#lib/fahrt';

vi.mock('#lib/ebenen', () => ({ ort: (u: URL) => u.pathname }));

const stand = (ort: Feld, sicht: Feld, fenster: Feld = ort): Stand => ({ ort, sicht, fenster });
/** Der Plan auf „Jetzt“ und die Küche darin, wie im Spielhaus am iPhone. */
const PLAN = stand([16, 313.64, 361, 242.63], [0, 0, 12.2, 8.2]);
const KUECHE = stand([16, 188.72, 361, 238.72], [6, 4.1, 6.2, 4.1]);
/** Vom Ausschnitt eines Belegs zur ganzen Seite: hinaus statt hinein. */
const BELEG = stand([16, 210, 361, 190], [0.38, 0.61, 0.56, 0.295]);
const SEITE = stand([16, 172, 361, 510.5], [0, 0, 1, 1.414]);
/** Aus der Liste, halb unter der Leiste, auf den ganzen Schirm. */
const KACHEL = stand([30, 80, 86, 48.4], [0, 0, 16, 9], [30, 103, 86, 25.4]);
const SCHIRM = stand([0, 300, 393, 221], [0, 0, 16, 9]);

const WEGE: [string, Stand, Stand][] = [['ins Zimmer', PLAN, KUECHE], ['zurück auf den Plan', KUECHE, PLAN], ['aufs ganze Blatt', BELEG, SEITE], ['zurück zum Ausschnitt', SEITE, BELEG], ['Kachel auf den Schirm', KACHEL, SCHIRM], ['Schirm in die Kachel', SCHIRM, KACHEL]];
const ZEITEN = [0, 0.1, 0.35, 0.5, 0.8, 1];

/** Wo die vier Kästen nach dem Teil `p` des Wegs stehen: so, wie der Browser zwischen zwei gleich gebauten `transform` rechnet. */
function unterwegs(b: ReturnType<typeof bahn>, p: number) {
	const bei = ([v, n]: { x: number; y: number; mal: number }[]) => ({ x: v.x + (n.x - v.x) * p, y: v.y + (n.y - v.y) * p, mal: v.mal + (n.mal - v.mal) * p });
	const [aussen, innen] = [bei(b.wege.aussen), bei(b.wege.innen)];
	const ecke = [aussen.x + innen.x, aussen.y + innen.y];
	const lage = (k: 'alt' | 'neu') => ((w) => ({ x: ecke[0] + w.x, y: ecke[1] + w.y, mal: w.mal }))(bei(b.wege[k]));
	const [breit, hoch] = b.groesse.kasten;
	// Zu sehen ist, was in beiden Kästen liegt.
	const fenster = [Math.max(aussen.x, ecke[0]), Math.max(aussen.y, ecke[1]), Math.min(aussen.x, ecke[0]) + breit, Math.min(aussen.y, ecke[1]) + hoch];
	return { alt: lage('alt'), neu: lage('neu'), fenster };
}
/** Wo eine Stelle des Bilds in einer Aufnahme liegt, die `s` zeigte. */
const stelle = ([x, y]: number[], s: Stand, l: { x: number; y: number; mal: number }) => [l.x + (x - s.sicht[0]) * (s.ort[2] / s.sicht[2]) * l.mal, l.y + (y - s.sicht[1]) * (s.ort[2] / s.sicht[2]) * l.mal];
const nah = (ist: number[], soll: number[]) => ist.forEach((x, i) => expect(x).toBeCloseTo(soll[i], 6));

describe.each(WEGE)('%s', (_, alt, neu) => {
	const b = bahn(alt, neu);
	it('liegen beide Aufnahmen in jedem Augenblick genau übereinander', () => {
		for (const p of ZEITEN) {
			const u = unterwegs(b, p);
			for (const ecke of [[0, 0], [1, 0], [0.3, 0.7], [1, 1]].map(([x, y]) => [neu.sicht[0] + x * neu.sicht[2], neu.sicht[1] + y * neu.sicht[3]])) nah(stelle(ecke, alt, u.alt), stelle(ecke, neu, u.neu));
		}
	});
	it('beginnt und endet, wo das Bild auf den Seiten steht', () => {
		const [a, n] = [unterwegs(b, 0).alt, unterwegs(b, 1).neu];
		nah([a.x, a.y, a.mal], [alt.ort[0], alt.ort[1], 1]);
		nah([n.x, n.y, n.mal], [neu.ort[0], neu.ort[1], 1]);
	});
	it('wandert das Fenster gerade vom einen zum anderen', () => {
		for (const p of ZEITEN) {
			const an = (s: Stand) => [s.fenster[0], s.fenster[1], s.fenster[0] + s.fenster[2], s.fenster[1] + s.fenster[3]];
			nah(unterwegs(b, p).fenster, an(alt).map((x, i) => x + (an(neu)[i] - x) * p));
		}
	});
});

it('erst verschieben, dann vergrößern: Andersherum liefen die Aufnahmen auseinander', () => {
	const v = variablen(bahn(PLAN, KUECHE));
	expect(Object.keys(v)).toHaveLength(14);
	for (const [k, w] of Object.entries(v)) expect(w).toMatch(/-(von|nach)$/.test(k) ? /^translate\(-?[\d.]+px, -?[\d.]+px\) scale\([\d.]+\)$/ : /^[\d.]+px$/);
	expect(v['--fahrt-alt-von']).toMatch(/scale\(1\)$/);
	expect(v['--fahrt-neu-nach']).toMatch(/scale\(1\)$/);
});

/* ---------- Auf der Seite ---------- */

type Teil = { dataset: Record<string, string>; style: { viewTransitionName: string }; sichtbar: boolean; bilder: { decode: () => Promise<void> }[]; ort: Feld };
/** Nur, was die Fahrt anfasst: Teile mit einem Bild, die gerade auf der Seite stehen. */
function buehne() {
	const seite: Teil[] = [];
	const teil = (bild: string, ort: Feld, mehr: Partial<Teil> = {}) => {
		const t: Teil = { dataset: { bild }, style: { viewTransitionName: '' }, sichtbar: true, bilder: [], ort, ...mehr };
		seite.push(t);
		return Object.assign(t, { checkVisibility: () => t.sichtbar, getBoundingClientRect: () => ({ left: t.ort[0], top: t.ort[1], right: t.ort[0] + t.ort[2], bottom: t.ort[1] + t.ort[3], width: t.ort[2], height: t.ort[3] }), querySelectorAll: () => t.bilder });
	};
	const stil: Record<string, string> = {};
	const html = { dataset: {} as Record<string, string>, style: { setProperty: (k: string, w: string) => (stil[k] = w), removeProperty: (k: string) => delete stil[k], [Symbol.iterator]: () => Object.keys(stil)[Symbol.iterator]() } };
	vi.stubGlobal('window', { scrollY: 0, addEventListener: vi.fn() });
	vi.stubGlobal('innerWidth', 393);
	vi.stubGlobal('innerHeight', 852);
	vi.stubGlobal('devicePixelRatio', 3);
	vi.stubGlobal('CSS', { escape: (s: string) => s });
	vi.stubGlobal('document', {
		documentElement: html,
		querySelector: (s: string) => (s.startsWith('[data-bild') ? (seite.find((t) => s === `[data-bild="${t.dataset.bild}"]`) ?? null) : null),
		querySelectorAll: () => seite
	});
	return { seite, teil, html, stil, namen: () => seite.filter((t) => t.style.viewTransitionName).map((t) => t.dataset.bild) };
}
const url = (p: string) => new URL(p, 'https://app.example.org');
/** Ein Wechsel, ausgelöst von einem Tipp auf einen Verweis, der in oder um `teil` liegt. */
const wechsel = (von: string, nach: string, teil?: unknown) => ({ from: { url: url(von) }, to: { url: url(nach) }, type: teil ? 'link' : 'popstate', event: { target: { closest: () => ({ closest: () => teil }) } } }) as never;

describe('Auf der Seite', () => {
	let b: ReturnType<typeof buehne>;
	let f: typeof import('#lib/fahrt');
	const TIEF: Feld = [16, 188, 361, 238];
	const OBEN: Feld = [16, 313, 361, 242];
	beforeEach(async () => {
		b = buehne();
		vi.resetModules();
		f = await import('#lib/fahrt');
	});
	/** Die alte Seite geht, die neue kommt. */
	const neue_seite = (bild: string, ort: Feld, mehr = {}) => (b.seite.splice(0), b.teil(bild, ort, mehr));

	it('fährt hinein und denselben Weg zurück, der Name steht nie doppelt da', async () => {
		const hin = f.fahrt(wechsel('/a', '/a/b', b.teil('plan:eg', OBEN)), 'vor')!;
		expect([b.html.dataset.fahrt, b.namen()]).toEqual(['plan', ['plan:eg']]);
		neue_seite('plan:eg', TIEF);
		await hin.ankommen();
		expect([b.namen(), Object.keys(b.stil).length]).toEqual([['plan:eg'], 14]);
		hin.ende();
		expect([b.namen(), b.stil, b.html.dataset]).toEqual([[], {}, {}]);
		const her = f.fahrt(wechsel('/a/b', '/a'), 'zurueck')!;
		expect(b.namen()).toEqual(['plan:eg']);
		her.ende();
		// Einmal zurück ist einmal zurück.
		expect(f.fahrt(wechsel('/a/b', '/a'), 'zurueck')).toBeNull();
	});
	it('schiebt, wenn nicht auf das Bild getippt wurde, es drüben fehlt oder kaum zu sehen ist', () => {
		expect(f.fahrt(wechsel('/a', '/a/b'), 'vor')).toBeNull();
		expect(f.fahrt(wechsel('/a', '/a/b', b.teil('plan:eg', OBEN)), 'vor', () => false)).toBeNull();
		expect(f.fahrt(wechsel('/a', '/a/b', b.teil('plan:eg', [16, -230, 361, 242])), 'vor')).toBeNull();
		expect([b.namen(), b.html.dataset]).toEqual([[], {}]);
	});
	it('wer danach anders hineinging, kommt auch anders zurück', () => {
		f.fahrt(wechsel('/a', '/a/b', b.teil('plan:eg', OBEN)), 'vor')!.ende();
		f.fahrt(wechsel('/a', '/a/b'), 'vor');
		expect(f.fahrt(wechsel('/a/b', '/a'), 'zurueck')).toBeNull();
	});
	it('nach dem Blättern geht es zu dem Bild zurück, das gerade zu sehen ist', async () => {
		f.fahrt(wechsel('/a', '/k/1', b.teil('kamera:1', OBEN)), 'vor')!.ende();
		neue_seite('kamera:2', TIEF);
		const her = f.fahrt(wechsel('/k/2', '/a'), 'zurueck')!;
		expect(b.namen()).toEqual(['kamera:2']);
		neue_seite('kamera:1', OBEN);
		const richtig = b.teil('kamera:2', OBEN);
		await her.ankommen();
		expect([b.namen(), richtig.style.viewTransitionName]).toEqual([['kamera:2'], 'fahrt']);
	});
	it('wartet sie noch auf ihr Bild, wenn die nächste schon beginnt, fasst sie nichts mehr an', async () => {
		let gelesen!: () => void;
		const hin = f.fahrt(wechsel('/a', '/a/b', b.teil('plan:eg', OBEN)), 'vor')!;
		neue_seite('plan:eg', TIEF, { bilder: [{ decode: () => new Promise<void>((r) => (gelesen = r)) }] });
		const angekommen = hin.ankommen();
		await new Promise((r) => setTimeout(r));
		hin.ende();
		gelesen();
		await angekommen;
		expect([b.namen(), b.stil, b.html.dataset]).toEqual([[], {}, {}]);
	});
	it('ohne Gegenstück blendet es nur', async () => {
		for (const mehr of [{ sichtbar: false }, { bilder: [{ decode: () => Promise.reject(new Error('kaputt')) }] }]) {
			const hin = f.fahrt(wechsel('/a', '/a/b', b.teil('plan:eg', OBEN)), 'vor')!;
			neue_seite('plan:eg', TIEF, mehr);
			await hin.ankommen();
			expect([b.namen(), b.stil['--fahrt-alt-von'], b.stil['--fahrt-alt-nach']]).toEqual([[], b.stil['--fahrt-alt-nach'], b.stil['--fahrt-alt-von']]);
			hin.ende();
			b.seite.splice(0);
		}
	});
});
