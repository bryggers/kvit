/**
 * Was gerade zum Server unterwegs ist, je Sache, etwa „erledigt 12“.
 *
 * Ein Auftrag gehört keiner Seite. Er geht mit dem Tipp oder dem Loslassen
 * hinaus, und wer gleich weiterblättert, hat es trotzdem getan. Was er braucht,
 * hält der Tipp fest: Aus den Daten der Seite liest danach nichts mehr, sie
 * gehören dann vielleicht schon zu einer anderen.
 *
 * Zwei Wege zu derselben Sache, etwa Kreis und Wischen, senden so auch nicht
 * doppelt. Frei ist sie erst wieder, wenn der Auftrag ganz fertig ist, das
 * Nachladen eingeschlossen: So lange steht die Zeile noch da.
 */
import { SvelteMap } from 'svelte/reactivity';

/**
 * `bestaetigt`: Der Server hat zugestimmt. `weg`: Die Zeile darf gehen, die frischen Daten
 * kommen gleich nach. `unklar`: Es kam keine Antwort, erst die frischen Daten zeigen es.
 */
export type Auftragsstand = 'unterwegs' | 'unklar' | 'bestaetigt' | 'weg';

/** `wer`: Nur der eigene Auftrag ändert etwas daran und räumt es weg. Nach „Rückgängig“ läuft vielleicht schon der nächste. */
const laufend = new SvelteMap<string, { stand: Auftragsstand; wer: object }>();

/** Für die Zeile: Sie zeigt vom Loslassen an, dass etwas läuft. */
export const auftragsstand = (sache: string): Auftragsstand | undefined => laufend.get(sache)?.stand;

/** Zurückgenommen: Was der Auftrag noch zeigte, gilt nicht mehr. */
export const auftrag_vorbei = (sache: string) => void laufend.delete(sache);

/**
 * Führt `tun` für alle Dinge aus, für die noch nichts läuft; für die anderen ist
 * es ein zweiter Tipp auf dasselbe. `tun` beginnt noch im Tipp selbst, vor dem
 * nächsten Bild, und sagt mit `setzen`, wie weit es ist.
 */
export async function auftrag<D>(dinge: D[], sache: (d: D) => string, tun: (dinge: D[], setzen: (stand: Auftragsstand) => void) => Promise<unknown>): Promise<void> {
	const frei = dinge.filter((d) => !laufend.has(sache(d)));
	if (!frei.length) return;
	const wer = {};
	const meine = () => frei.filter((d) => laufend.get(sache(d))?.wer === wer);
	for (const d of frei) laufend.set(sache(d), { stand: 'unterwegs', wer });
	try {
		await tun(frei, (stand) => {
			for (const d of meine()) laufend.set(sache(d), { stand, wer });
		});
	} finally {
		for (const d of meine()) laufend.delete(sache(d));
	}
}
