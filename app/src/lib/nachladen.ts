/**
 * Die Daten der Seite frisch holen. Wann und wie oft, regelt lib/nachlader.ts.
 *
 * Der Rahmen und die Seite darin sagen je für sich, wie weit ihre Daten reichen:
 * Beim Blättern holt SvelteKit nur die Seite, der Rahmen bleibt.
 */
import { invalidate } from '$app/navigation';
import { page } from '$app/state';
import { nachlader } from './nachlader';
import { vergessen } from './seitenwechsel';
import { still } from './still';

/** Sofort, wenn die App zu sehen ist, sonst sobald sie nach vorn kommt. */
const sichtbar = () =>
	new Promise<void>((weiter) => {
		const nachsehen = () => {
			if (document.visibilityState === 'hidden') return;
			document.removeEventListener('visibilitychange', nachsehen);
			weiter();
		};
		document.addEventListener('visibilitychange', nachsehen);
		nachsehen();
	});

type Nummern = { stand?: number; seite_stand?: number; lauf?: string };
const nummern = () => {
	const { stand = 0, seite_stand = stand, lauf } = page.data as Nummern;
	return { von: Math.min(stand, seite_stand), bis: Math.max(stand, seite_stand), lauf };
};
/** Wie weit die Seite, die gerade offen ist, über diese Meldung hinaus ist. Unter null weiß sie noch nichts davon, und nach einem Neustart des Servers sagt der Vergleich nichts (`null`). */
export function seite_voraus(nummer: number, von?: string): number | null {
	const { stand = 0, seite_stand = stand, lauf } = page.data as Nummern;
	return von === lauf ? seite_stand - nummer : null;
}

let nicht_vor = () => 0;
/** Wer gerade etwas abhakt, sagt hier, bis wann nichts rücken soll (lib/abhaken.ts). */
export const erst_wenn = (bis: () => number) => void (nicht_vor = bis);

const lader = nachlader({
	laden: (abbruch) => still(() => invalidate('app:dokumente', true), abbruch),
	stand: () => nummern().von,
	lauf: () => nummern().lauf,
	sichtbar,
	nicht_vor: () => nicht_vor()
});
export const { jetzt: nachladen, frisch, verpasst, waehrend, anhalten } = lader;

let gehoert = 0;
/** Der Server meldet eine Änderung. Was andere Seiten zuletzt zeigten, stimmt dann vielleicht nicht mehr. */
export function gemeldet(nummer?: number, lauf?: string) {
	if (nummer === undefined || nummer > Math.max(gehoert, nummern().von)) vergessen();
	gehoert = nummer ?? 0;
	lader.gemeldet(nummer, lauf);
}

/** Eine andere Seite ist da. Weiß der Rahmen schon mehr als sie, etwa vom eigenen Haken eben, ist sie von davor. */
export function gewechselt() {
	const { bis, lauf } = nummern();
	lader.gemeldet(bis, lauf);
	lader.gewechselt();
}
