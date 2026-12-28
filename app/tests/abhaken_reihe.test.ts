/**
 * Abhaken in zufälliger Reihenfolge, gegen einen nachgebauten Server: tippen, auch doppelt, wischen, rollen, klicken, zurücknehmen,
 * „Alle“, in einen Beleg und zurück. Dazwischen hakt jemand anderes ab, Antworten trödeln, gehen verloren oder bleiben aus,
 * das Netz ist weg, oder die Live-Verbindung fehlt. Dabei muss immer gelten:
 *
 * - Was der Server bestätigt hat, steht nicht wieder offen da.
 * - Mit dem Finger rückt nichts, bis Ruhe ist. Nur wer eine halbe Minute lang nicht aufhört, bekommt trotzdem Frisches.
 * - Was jemand gerade zurücknimmt, geht nicht erst weg und kommt dann wieder.
 * - Zwischen Drücken und Loslassen geht auch mit der Maus keine Zeile weg.
 * - Am Ende steht da, was der Server weiß, und das ist, was gemeint war.
 *
 * Mehr davon: `REIHEN=2000 npx vitest run tests/abhaken_reihe.test.ts`, nur die siebzehnte: `AB=17 REIHEN=1`.
 */
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Hinweis } from '#lib/hinweis.svelte';

const page = vi.hoisted(() => ({ data: {} as Record<string, unknown>, url: new URL('https://kvit.test/offen') }));
const unten = vi.hoisted(() => ({ hinweis: null as Hinweis | null, um: 0 }));
const kit = vi.hoisted(() => ({ angekommen: (_: number) => {} }));
vi.mock('$app/state', () => ({ page, navigating: { to: null } }));
vi.mock('$app/forms', () => ({ deserialize: (t: string) => JSON.parse(t) as unknown }));
vi.mock('$app/navigation', () => ({
	invalidate: async () => {
		const a = await window.fetch(new URL(`${page.url.pathname}/__data.json`, page.url), {}).catch(() => null);
		if (a?.ok) kit.angekommen(((await a.json()) as { nr: number }).nr);
	}
}));
vi.mock('#lib/hinweis.svelte', () => {
	const zeigen = (h: Hinweis) => void Object.assign(unten, { hinweis: h, um: performance.now() });
	return { hinweis_zeigen: zeigen, hinweis_abnehmbar: (h: Hinweis) => (zeigen(h), () => void (unten.hinweis === h && (unten.hinweis = null))) };
});
vi.mock('#lib/doppelklick', () => ({ selber_fleck: () => false }));
vi.mock('#lib/ansage', () => ({ ansagen: () => {} }));

const BELEGE = [1, 2, 3, 4, 5, 6].map((id) => ({ id, name: `Firma ${id}`, aufgabe: 'ueberweisen' }));
type Beleg = (typeof BELEGE)[number];
const SCHRITT_MS = 20;
/** Mulberry32: Jede Reihe lässt sich mit ihrer Nummer wiederholen. */
const wuerfel = (n: number) => () => {
	n = (n + 0x6d2b79f5) | 0;
	let t = Math.imul(n ^ (n >>> 15), 1 | n);
	t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
	return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const jetzt = () => performance.now();

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

async function reihe(nr: number, stoerung: boolean) {
	const w = wuerfel(nr);
	const von = (a: number, b: number) => a + w() * (b - a);
	const eins = <T>(l: readonly T[]): T => l[Math.floor(w() * l.length)];
	vi.resetModules();
	const { aufgesetzt, erledigen, erledigt_stand, gesehen, gesehen_stand, HAKEN_MS, nachruecken } = await import('#lib/abhaken');
	const { gemeldet, gewechselt, verpasst } = await import('#lib/nachladen');
	const hinweis = () => (unten.hinweis?.rueckgaengig && jetzt() - unten.um < 6000 ? unten.hinweis : null);
	const beginn = jetzt();
	const verlauf: string[] = [];
	const sagen = (was: string) => void verlauf.push(`${Math.round(jetzt() - beginn)} ${was}`);
	let fehler: string | undefined;
	const scheitern = (was: string) => void (fehler ??= `Reihe ${nr}: ${was}\n${verlauf.join('\n')}`);

	/* ---- Die beiden Listen ---- */
	const neu = w() < 0.4;
	const LISTE = neu ? '/neu' : '/offen';
	const stand = neu ? gesehen_stand : erledigt_stand;
	const abhaken = (b: Beleg, zeigen?: number) => void (neu ? gesehen([b], { zeigen }) : erledigen(b, { zeigen }));
	const auf_liste = () => page.url.pathname === LISTE;
	type Daten = { gruppen?: { zeilen: Beleg[] }[]; dokumente?: Beleg[] };
	const liste = () => {
		const { gruppen, dokumente = [] } = page.data as Daten;
		return auf_liste() ? (gruppen?.[0].zeilen ?? dokumente).filter((z) => stand(z.id) !== 'weg') : [];
	};

	/* ---- Der Server ---- */
	/** Was abgehakt ist, mit welchem Haken und seit wann. */
	const haken = new Map<number, { v: string; seit: number }>();
	let nummer = 1;
	let vorgaenge = 0;
	const live = !stoerung || w() < 0.7;
	/** Seit wann die Seite etwas noch nicht zeigt. */
	let veraltet_seit = Infinity;
	const geaendert = () => {
		const n = ++nummer;
		veraltet_seit = Math.min(veraltet_seit, jetzt());
		if (live) setTimeout(() => gemeldet(n), von(20, 150));
	};
	const daten = (pfad: string) => {
		const zeilen = BELEGE.filter((b) => !haken.has(b.id));
		if (pfad !== LISTE) return { stand: nummer, id: Number(pfad.slice(-1)), offen: haken.has(Number(pfad.slice(-1))) ? null : {}, gesehen: haken.has(Number(pfad.slice(-1))) };
		return { stand: nummer, ...(neu ? { dokumente: zeilen } : { ansicht: 'offen', gruppen: [{ zeilen }] }) };
	};
	let netz_weg_bis = 0;
	const netz_weg = () => jetzt() < netz_weg_bis;
	/** Wo etwas verloren ging, jemand anderes dazwischenkam oder offen ist, ob ein Tipp zählte: Da gilt nicht unbedingt, was hier gemeint war. */
	const gestoert = new Set<number>();
	/** Was diese Seite sicher weiß, weil die Antwort da ist. */
	const bekannt = new Map<number, string>();

	/* ---- Was gemeint ist ---- */
	const gemeint = new Map<number, boolean>(BELEGE.map((b) => [b.id, false]));
	let von_unten = false;

	page.url = new URL(LISTE, page.url);
	page.data = daten(LISTE);
	unten.hinweis = null;
	/** Eine andere Seite oder frische Daten. */
	const zeigen = (gelesen: Record<string, unknown>) => {
		page.data = gelesen;
		if (gelesen.stand === nummer) veraltet_seit = Infinity;
	};
	/** Was gelesen wurde und unterwegs ist. Ging inzwischen jemand auf eine andere Seite, verwirft SvelteKit es. */
	const unterwegs: { wechsel: number; gelesen: Record<string, unknown>; faellig: boolean }[] = [];
	let wechsel = 0;
	/** Eben kam etwas an, das nicht länger warten durfte. */
	let darf_ruecken = false;
	/** Und seit dem letzten Drücken? */
	let durfte = false;
	kit.angekommen = (nr) => {
		const { gelesen, faellig, ...a } = unterwegs[nr];
		if (a.wechsel !== wechsel) return;
		darf_ruecken = faellig;
		zeigen(gelesen);
	};
	const laden = async () => {
		if (netz_weg()) return new Response('Bad Gateway', { status: 502 });
		const a = { wechsel, pfad: page.url.pathname };
		const faellig = jetzt() > veraltet_seit + 29_900;
		if (!faellig && mitten_drin(offen_davor)) scheitern(`lädt nach, ${seit_tipp()} ms nach dem letzten Tipp`);
		await pause(von(10, 300));
		const nr = unterwegs.push({ wechsel: a.wechsel, gelesen: daten(a.pfad), faellig }) - 1;
		await pause(w() < 0.8 ? von(10, 300) : von(300, 2500));
		return new Response(JSON.stringify({ nr }), { headers: { 'content-type': 'text/sveltekit-data', 'x-sveltekit-version': '7' } });
	};
	vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible', documentElement: { scrollTop: 0, scrollHeight: 800, clientHeight: 800 }, querySelector: () => null }));
	vi.stubGlobal('location', { get href() { return page.url.href; }, get pathname() { return page.url.pathname; }, origin: page.url.origin });
	const fenster = new Map<string, () => void>();
	vi.stubGlobal('window', { addEventListener: (art: string, f: () => void) => fenster.set(art, f), fetch: laden });
	vi.stubGlobal('fetch', async (weg: string, { body, signal }: { body?: FormData; signal: AbortSignal }) => {
		if (weg === '/gesundheit') return netz_weg() ? Promise.reject(new TypeError('Load failed')) : new Response('ok');
		const f = Object.fromEntries(body!.entries()) as Record<string, string>;
		const ids = (f.ids ?? f.id).split(',').map(Number);
		if (von_unten) for (const id of ids) gemeint.set(id, false);
		// Meist schnell, manchmal trödelt Paperless.
		const dauer = w() < 0.7 ? von(20, 250) : von(250, 3500);
		const wurf = stoerung ? w() : 1;
		const schicksal = netz_weg() || wurf < 0.05 ? 'hin' : wurf < 0.1 ? 'zurueck' : wurf < 0.13 ? 'stumm' : null;
		if (schicksal) for (const id of ids) gestoert.add(id);
		await pause(dauer / 2);
		let nein: string | null = null;
		let vorgang: string | undefined;
		if (schicksal !== 'hin') {
			const vorher = nummer;
			if (weg.endsWith('erledigen') || weg.endsWith('/gesehen')) {
				const frei = ids.filter((id) => !haken.has(id));
				if (!frei.length && !neu) nein = 'Das ist schon erledigt.';
				else {
					vorgang = `v${++vorgaenge}`;
					for (const id of frei) haken.set(id, { v: vorgang, seit: jetzt() });
					if (frei.length) geaendert();
				}
			} else {
				const meine = ids.filter((id) => haken.get(id)?.v === f.vorgang);
				if (!neu && !meine.length && haken.has(ids[0])) nein = 'Das ist inzwischen neu abgehakt.';
				for (const id of meine) haken.delete(id);
				if (meine.length) geaendert();
			}
			if (vorher !== nummer && fehler === undefined) sagen(`   Server: ${weg.split('/').pop()} ${ids}`);
		}
		if (schicksal === 'stumm') return new Promise<Response>((_, nein) => signal.addEventListener('abort', () => nein(signal.reason)));
		const bis = nummer;
		await pause(dauer / 2);
		if (schicksal || netz_weg()) {
			for (const id of ids) gestoert.add(id);
			throw new TypeError('Load failed');
		}
		if (nein) return new Response(JSON.stringify({ type: 'failure', status: 409, data: { fehler: nein } }));
		for (const id of ids) vorgang ? bekannt.set(id, vorgang) : bekannt.delete(id);
		return new Response(JSON.stringify({ type: 'success', data: { ...(vorgang && { vorgang }), stand: bis } }));
	});

	/* ---- Zusehen ---- */
	let gezeigt = nachruecken();
	let davor: number[] = [];
	let offen_davor: number[] = [];
	let gleich_offen: number[] = [];
	/** Zuletzt „Alle“: Dann geht alles gleich, auch was gerade zurückgenommen wird. Es kommt danach wieder. */
	let alle = false;
	/** Wie Svelte: Die Liste sagt es nur, wenn sich an ihr etwas ändert. */
	let gesagt = '';
	const sagt = (ids: number[]) => {
		const so = `${ids.map((id) => `${id} ${stand(id)}`)}`;
		if (so !== gesagt) gezeigt(ids);
		gesagt = so;
	};
	/** Wann die Zeilen zuletzt gerückt sind, und wann zuletzt jemand getippt hat. */
	let geruckt = -Infinity;
	let getippt = -Infinity;
	const nur_finger = w() < 0.6;
	const seit_tipp = () => Math.round(jetzt() - getippt);
	/** Mit dem Finger rückt nichts, bis eine Weile Ruhe war, außer es ist nichts Offenes mehr übrig. */
	const mitten_drin = (offen: number[]) => nur_finger && auf_liste() && jetzt() < getippt + 2500 - 2 * SCHRITT_MS && offen.length > 0;
	const pruefen = () => {
		if (fehler) expect.fail(fehler);
		if (!auf_liste()) return;
		const ids = liste().map((z) => z.id);
		if (davor.some((id, i) => id !== ids[i])) {
			// Wer unten „Rückgängig“ drückt, will die Zeile gleich wiedersehen.
			if (!darf_ruecken && davor.some((id) => !ids.includes(id)) && mitten_drin(offen_davor.filter((id) => ids.includes(id)))) scheitern(`${davor} → ${ids}, ${seit_tipp()} ms nach dem letzten Tipp`);
			const weg = gleich_offen.find((id) => !ids.includes(id));
			if (nur_finger && !alle && !stoerung && !darf_ruecken && weg) scheitern(`${weg} verschwindet, während es zurückgenommen wird`);
			geruckt = jetzt();
			durfte ||= darf_ruecken;
		}
		darf_ruecken = false;
		davor = ids;
		gleich_offen = ids.filter((id) => stand(id) === 'unterwegs' && !gemeint.get(id) && !gestoert.has(id));
		offen_davor = ids.filter((id) => !stand(id));
		sagt(ids);
		for (const id of offen_davor) {
			const h = haken.get(id);
			if (h && h.v === bekannt.get(id)) scheitern(`${id} steht offen da, obwohl es bestätigt ist`);
			if (h && live && !stoerung && jetzt() > h.seit + 32_000) scheitern(`${id} steht noch offen da, dabei hat es längst jemand abgehakt`);
		}
		if (fehler) expect.fail(fehler);
	};
	const vor = async (ms: number) => {
		for (; ms > 0; ms -= SCHRITT_MS) {
			pruefen();
			await vi.advanceTimersByTimeAsync(Math.min(ms, SCHRITT_MS));
		}
		pruefen();
	};
	const wechseln = (pfad: string, gelesen: Record<string, unknown>) => {
		wechsel++;
		page.url = new URL(pfad, page.url);
		zeigen(gelesen);
		if (auf_liste()) {
			gezeigt = nachruecken();
			davor = liste().map((z) => z.id);
			gleich_offen = [];
			gesagt = '';
			sagt(davor);
		}
		gewechselt();
	};

	/** Der letzte Tipp mit dem Finger, der galt. */
	let galt = { id: 0, um: -Infinity };
	for (let i = 0; i < 30; i++) {
		await vor(w() < 0.6 ? von(80, 900) : von(900, 4000));
		const wahl = w();
		if (stoerung && wahl < 0.1) {
			const b = eins(BELEGE);
			gestoert.add(b.id);
			if (haken.has(b.id)) haken.delete(b.id);
			else haken.set(b.id, { v: `andere${++vorgaenge}`, seit: jetzt() });
			geaendert();
			sagen(`jemand anderes: ${b.id}`);
		} else if (stoerung && wahl < 0.13) {
			netz_weg_bis = jetzt() + von(500, 7000);
			sagen(`Netz weg bis ${Math.round(netz_weg_bis - beginn)}`);
		} else if (wahl < 0.24 && hinweis()) {
			const h = hinweis()!;
			unten.hinweis = null;
			sagen(`Rückgängig: ${h.text}`);
			von_unten = true;
			void h.rueckgaengig!();
			von_unten = false;
			galt = { id: 0, um: -Infinity };
		} else if (wahl < 0.3) {
			// In einen Beleg, dort vielleicht abhaken, und gleich zurück. Gelesen wird die Liste, wenn der Weg zurück beginnt.
			const b = eins(BELEGE);
			sagen(`in den Beleg ${b.id}`);
			wechseln(`/dokument/${b.id}`, daten(`/dokument/${b.id}`));
			await vor(von(50, 900));
			if (w() < 0.6 && !stand(b.id) && !haken.has(b.id)) {
				sagen(`   dort abgehakt`);
				gemeint.set(b.id, true);
				abhaken(b);
				await vor(von(0, 300));
			}
			const gelesen = daten(LISTE);
			await vor(von(10, 500));
			sagen('zurück');
			wechseln(LISTE, gelesen);
		} else if (nur_finger && wahl < 0.33) {
			// Rollen, manchmal auf einem Kreis begonnen: Das ist kein Tipp und ändert auch an der Ruhe nichts.
			const auf_kreis = w() < 0.5;
			sagen(auf_kreis ? 'rollen, auf einem Kreis begonnen' : 'rollen');
			if (auf_kreis) aufgesetzt({ pointerType: 'touch' } as PointerEvent);
			await vor(40);
			fenster.get('pointercancel')?.();
		} else if (neu && wahl < 0.36 && liste().length > 1) {
			sagen('Alle');
			alle = true;
			const vorher = liste().filter((b) => !stand(b.id));
			void gesehen(liste(), { zeigen: HAKEN_MS });
			for (const b of vorher) if (stand(b.id)) gemeint.set(b.id, true);
			getippt = -Infinity;
		} else if (liste().length) {
			const b = eins(liste());
			const womit = nur_finger ? 'touch' : eins(['touch', 'mouse', 'taste', 'wischen'] as const);
			if (womit === 'wischen') {
				if (!stand(b.id)) gemeint.set(b.id, true);
				sagen(`wischen ${b.id}`);
				abhaken(b);
				continue;
			}
			for (let mal = w() < 0.12 ? 2 : 1; mal > 0; mal--) {
				alle = false;
				if (womit !== 'taste') {
					const davor = liste();
					aufgesetzt({ pointerType: womit } as PointerEvent);
					getippt = jetzt();
					durfte = false;
					await vor(60);
					fenster.get('pointerup')!();
					if (davor.some((z) => !liste().includes(z)) && !durfte) scheitern(`${davor.map((z) => z.id)} → ${liste().map((z) => z.id)}, während jemand drückt (${womit})`);
				}
				if (!liste().includes(b)) break;
				const s = stand(b.id);
				const um = jetzt();
				const doppelt = womit === 'touch' && galt.id === b.id && um - galt.um < 600;
				const eben_geruckt = um < geruckt + 520;
				if (womit !== 'taste' && !eben_geruckt) getippt = um;
				sagen(`${womit} ${b.id} (${s ?? 'offen'}${doppelt ? ', doppelt' : ''}${eben_geruckt ? ', eben gerückt' : ''})`);
				abhaken(b, HAKEN_MS);
				const danach = stand(b.id);
				const galt_er = s === undefined ? danach === 'unterwegs' : s === 'bestaetigt' ? danach === 'unterwegs' : s === 'unterwegs' && !doppelt && !eben_geruckt;
				if (galt_er && doppelt) scheitern('ein doppelter Tipp zählt');
				if (!galt_er && s === undefined && !doppelt && !eben_geruckt) scheitern('ein Tipp auf eine offene Zeile zählt nicht');
				// Ob einer kurz nach dem Rücken zählt, ist an einer Zeile, die unterwegs ist, nicht zu sehen.
				if (s === 'unterwegs' && eben_geruckt) gestoert.add(b.id);
				if (galt_er && womit === 'touch') {
					gemeint.set(b.id, s ? !gemeint.get(b.id) : true);
					galt = { id: b.id, um };
				} else if (galt_er && s === undefined) gemeint.set(b.id, true);
				if (mal > 1) await vor(von(60, 300));
			}
		}
	}
	netz_weg_bis = 0;
	if (!auf_liste()) wechseln(LISTE, daten(LISTE));
	// Ohne Live-Verbindung holt Kvit alles nach, sobald sie wieder steht.
	if (!live) verpasst();
	await vor(50_000);
	const text = `Reihe ${nr}\n${verlauf.join('\n')}`;
	const zeilen = (ids: (id: number) => unknown) => BELEGE.filter((b) => ids(b.id)).map((b) => b.id);
	expect(liste().map((z) => z.id), text).toEqual(zeilen((id) => !haken.has(id)));
	expect(zeilen(stand), text).toEqual([]);
	expect(zeilen((id) => !gestoert.has(id) && haken.has(id)), text).toEqual(zeilen((id) => !gestoert.has(id) && gemeint.get(id)));
}

const { REIHEN = '30', AB = '1' } = process.env;
const nummern = Array.from({ length: Number(REIHEN) }, (_, i) => Number(AB) + i);
test.each([
	['alles kommt an', false],
	['Antworten gehen verloren, das Netz ist weg, und jemand anderes hakt ab', true]
])('%s: Es steht da, was gilt, und es gilt, was gemeint war', { timeout: 1_200_000 }, async (_, stoerung) => {
	for (const nr of nummern) await reihe(nr, stoerung);
});
