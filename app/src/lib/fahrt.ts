/**
 * Hineinfahren statt umblättern, wie der Zoom-Übergang von iOS: Steht dasselbe Bild auf beiden
 * Seiten, hier ganz und dort ein Stück davon, fährt die Kamera vom einen zum anderen. Die Datei
 * ist in allen Apps, die so fahren, dieselbe.
 *
 * Wer mitfährt, sagt es selbst: `data-bild` nennt das Bild („plan:eg“), `data-sicht` das Stück,
 * das davon zu sehen ist, als „links oben breit hoch“ im Maß des Bilds. Ohne `data-sicht` ist es
 * auf beiden Seiten dasselbe. Hinein geht es mit dem Bild, auf das getippt wurde, und mit
 * „‹ …“ auf demselben Weg zurück.
 *
 * Alte und neue Aufnahme liegen in jedem Augenblick genau übereinander, die Kurve dazu steht in
 * app.css. Bewegt wird nur `transform` und `opacity`: Das läuft am iPhone neben der Seite her
 * und ruckelt nicht, wenn sie noch rechnet. Deshalb schneiden auch zwei Kästen ineinander das
 * Fenster aus, statt dass einer seine Größe ändert.
 */
import type { OnNavigate } from '$app/navigation';
import { tick } from 'svelte';
import { ort } from './ebenen';
import type { Fahrt } from './uebergang';

/** Links, oben, breit, hoch. */
export type Feld = [x: number, y: number, b: number, h: number];
export type Stand = {
	/** Wo es auf dem Schirm steht. */
	ort: Feld;
	/** Welches Stück vom Bild das ist. */
	sicht: Feld;
	/** Was man davon sieht: ohne das, was unter der Leiste oder neben dem Schirm liegt. */
	fenster: Feld;
};

/**
 * Vier Kästen, jeder fährt geradeaus und wächst gleichmäßig. `aussen` hält die rechte untere
 * Ecke des Fensters, `innen` darin die linke obere, und in `innen` liegen beide Aufnahmen.
 */
export function bahn(alt: Stand, neu: Stand) {
	const [breit, hoch] = [Math.max(alt.fenster[2], neu.fenster[2]), Math.max(alt.fenster[3], neu.fenster[3])];
	const an = (x: number, y: number, mal = 1) => ({ x, y, mal });
	const aussen = ({ fenster: [x, y, b, h] }: Stand) => an(x + b - breit, y + h - hoch);
	const innen = ({ fenster: [, , b, h] }: Stand) => an(breit - b, hoch - h);
	/** Die Aufnahme `a`, wenn der Schirm `s` zeigt: gemessen von der Ecke des Fensters. */
	const liegt = (a: Stand, s: Stand) => {
		const mass = s.ort[2] / s.sicht[2];
		return an(s.ort[0] - s.fenster[0] + (a.sicht[0] - s.sicht[0]) * mass, s.ort[1] - s.fenster[1] + (a.sicht[1] - s.sicht[1]) * mass, mass / (a.ort[2] / a.sicht[2]));
	};
	return {
		groesse: { kasten: [breit, hoch], alt: [alt.ort[2], alt.ort[3]], neu: [neu.ort[2], neu.ort[3]] },
		wege: { aussen: [aussen(alt), aussen(neu)], innen: [innen(alt), innen(neu)], alt: [liegt(alt, alt), liegt(alt, neu)], neu: [liegt(neu, alt), liegt(neu, neu)] }
	};
}

/** Als Variablen, die app.css liest. */
export function variablen({ groesse, wege }: ReturnType<typeof bahn>): Record<string, string> {
	const n = (x: number) => +x.toFixed(4);
	return Object.fromEntries([
		...Object.entries(groesse).flatMap(([k, [b, h]]) => [[`--fahrt-${k}-breit`, `${n(b)}px`], [`--fahrt-${k}-hoch`, `${n(h)}px`]]),
		...Object.entries(wege).flatMap(([k, l]) => l.map(({ x, y, mal }, i) => [`--fahrt-${k}-${i ? 'nach' : 'von'}`, `translate(${n(x)}px, ${n(y)}px) scale(${n(mal)})`]))
	]);
}

/* ---------- Auf der Seite ---------- */

/** Weniger ist kein Bild, aus dem man etwas wachsen sieht. */
const MINDESTENS = 24;
/** So lange wartet die Fahrt, bis das Bild auf der neuen Seite gelesen ist. */
const GEDULD_MS = 250;
/** Haarlinien stehen einen Punkt über den Rand. */
const SAUM = 1;

const sichtbar = (el: Element) => el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
/** Alle, die dieses Bild zeigen, oder eins dieser Art. Verborgenes zählt nicht: Von den Etagen liegen alle da, zu sehen ist eine. */
const zeigen = (bild: string, art = false) => [...document.querySelectorAll<HTMLElement>('[data-bild]')].filter((el) => (art ? el.dataset.bild!.startsWith(`${bild.split(':')[0]}:`) : el.dataset.bild === bild) && sichtbar(el));

function stand(el: HTMLElement): Stand | null {
	const r = el.getBoundingClientRect();
	const punkt = (v: number) => Math.round(v * devicePixelRatio) / devicePixelRatio;
	const [x, y] = [punkt(r.left), punkt(r.top)];
	// Unter der Leiste ist nichts zu sehen, sobald die Seite gerollt ist.
	const oben = window.scrollY > 1 ? (document.querySelector('main > .leiste')?.getBoundingClientRect().bottom ?? 0) : 0;
	const [l, o, re, u] = [Math.max(0, x - SAUM), Math.max(oben, y - SAUM), Math.min(innerWidth, x + r.width + SAUM), Math.min(innerHeight, y + r.height + SAUM)];
	if (re - l < MINDESTENS || u - o < MINDESTENS) return null;
	return { ort: [x, y, r.width, r.height], sicht: (el.dataset.sicht?.split(' ').map(Number) as Feld | undefined) ?? [0, 0, 1, r.height / r.width], fenster: [l, o, re - l, u - o] };
}

/** Sonst wäre die neue Aufnahme leer. */
async function gelesen(el: HTMLElement): Promise<boolean> {
	const bilder = [...el.querySelectorAll('img')];
	return Promise.race([Promise.all(bilder.map((b) => b.decode())).then(() => true, () => false), new Promise<boolean>((r) => setTimeout(() => r(false), GEDULD_MS))]);
}

/** Seite, von der es hineinging → das Bild dazu. Nur dann führt „‹ …“ auch wieder hinaus. */
const hinein = new Map<string, string>();

/**
 * Für `uebergang()` im Layout. `gibt_es` sagt, ob die neue Seite das Bild auch zeigt. Das muss
 * vorher feststehen: Ist die alte Seite einmal ohne ihr Bild aufgenommen, kann sie nicht mehr schieben.
 */
export function fahrt(nav: OnNavigate, wohin: 'vor' | 'zurueck', gibt_es: (bild: string, ziel: string) => boolean = () => true): Fahrt | null {
	const [von, nach] = [ort(nav.from!.url), ort(nav.to!.url)];
	let el: HTMLElement | null | undefined;
	if (wohin === 'vor') {
		hinein.delete(von);
		const a = nav.type === 'link' ? (nav.event.target as Element | null)?.closest('a[href]') : null;
		el = a?.closest<HTMLElement>('[data-bild]') ?? a?.querySelector<HTMLElement>('[data-bild]');
		if (!el || !gibt_es(el.dataset.bild!, nach)) return null;
	} else {
		const bild = hinein.get(nach);
		hinein.delete(nach);
		if (!bild) return null;
		// Von Kamera zu Kamera blättert man. Dann geht es zu der zurück, die gerade zu sehen ist.
		el = document.querySelector(`[data-bild="${CSS.escape(bild)}"]`) ? zeigen(bild)[0] : zeigen(bild, true)[0];
	}
	const alt = el && stand(el);
	if (!alt) return null;
	const bild = el!.dataset.bild!;
	if (wohin === 'vor') hinein.set(von, bild);

	const html = document.documentElement;
	const namen = [el!];
	const setzen = (neu: Stand) => Object.entries(variablen(bahn(alt, neu))).forEach(([k, w]) => html.style.setProperty(k, w));
	html.dataset.fahrt = bild.split(':')[0];
	el!.style.viewTransitionName = 'fahrt';
	// Zeigt sich drüben kein Gegenstück, bleibt es stehen, wo es ist, und blendet aus.
	setzen(alt);
	let vorbei = false;
	return {
		async ankommen() {
			// Derselbe Name darf nie zweimal dastehen, sonst fällt der ganze Übergang aus.
			el!.style.viewTransitionName = '';
			await tick();
			const da = zeigen(bild)[0];
			const neu = da && (await gelesen(da)) ? stand(da) : null;
			// Inzwischen kann schon die nächste Bewegung laufen, und ihr gehört jetzt alles.
			if (vorbei || !neu) return;
			setzen(neu);
			const viel = ({ sicht: [, , b, h] }: Stand) => b * h;
			html.dataset.fahrtOben = viel(neu) > viel(alt) * 1.01 ? 'alt' : 'neu';
			da.style.viewTransitionName = 'fahrt';
			namen.push(da);
		},
		ende() {
			vorbei = true;
			delete html.dataset.fahrt;
			delete html.dataset.fahrtOben;
			for (const k of [...html.style].filter((k) => k.startsWith('--fahrt-'))) html.style.removeProperty(k);
			for (const x of namen) x.style.viewTransitionName = '';
		}
	};
}
