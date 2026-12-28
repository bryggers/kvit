/**
 * Welcher Teil einer Seite gezeigt wird: der mit dem Betrag, und wenn sie
 * nah genug dabei steht, auch die Zahlungsweise. Alles in Anteilen der
 * Seite von 0 bis 1. Schmal genug, dass man es am iPhone lesen kann.
 */
import type { Stelle } from './dokument';

export type Ausschnitt = { seite: number; x: number; y: number; b: number; h: number };

const RANG: Stelle['was'][] = ['suche', 'betrag', 'frist', 'zahlung', 'zweck', 'iban'];
/** So viel der Breite ist mindestens zu sehen; darunter fehlt der Zusammenhang. */
const BREITE_MIN = 0.56;
/** Höhen gelten für A4. */
const HOEHE_MIN = 0.13;
const HOEHE_MAX = 0.3;
export const A4 = 1.414;

const klemmen = (x: number, von: number, bis: number) => Math.min(Math.max(x, von), Math.max(von, bis));

/**
 * `hochkant` ist Höhe durch Breite der Seite. Ein Kassenbon ist zehnmal so
 * hoch wie breit: Mit den Anteilen von A4 wäre schon der Ausschnitt länger
 * als der Schirm, und „Überwiesen“ stünde weit darunter.
 */
export function ausschnitt(stellen: Stelle[], hochkant = A4): Ausschnitt {
	const mass = Math.min(1, A4 / hochkant);
	const haupt = RANG.map((w) => stellen.find((s) => s.was === w)).find((s) => s !== undefined);
	if (!haupt) return { seite: 1, x: 0, y: 0, b: 1, h: 0.42 * mass };
	let [l, r, o, u] = [haupt.x, haupt.x + haupt.b, haupt.y, haupt.y + haupt.h];
	for (const was of RANG.slice(2)) {
		// Wer etwas sucht, will die Stelle sehen und nicht, was Kvit sonst noch gelesen hat.
		if (haupt.was === 'suche') break;
		for (const s of stellen.filter((x) => x.was === was && x.seite === haupt.seite)) {
			const [o2, u2] = [Math.min(o, s.y), Math.max(u, s.y + s.h)];
			if (u2 - o2 > (HOEHE_MAX - 0.05) * mass) continue;
			[l, r, o, u] = [Math.min(l, s.x), Math.max(r, s.x + s.b), o2, u2];
		}
	}
	const b = klemmen(r - l + 0.08, BREITE_MIN, 1);
	const h = klemmen(u - o + 0.06 * mass, HOEHE_MIN * mass, HOEHE_MAX * mass);
	return { seite: haupt.seite, x: klemmen((l + r) / 2 - b / 2, 0, 1 - b), y: klemmen((o + u) / 2 - h / 2, 0, 1 - h), b, h };
}
