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

/**
 * `wer`: Nur der eigene Auftrag ändert etwas daran und räumt es weg. Nach „Rückgängig“ läuft vielleicht schon der nächste.
 * `tipp`: was noch ein Tipp darauf bedeutet, solange es so dasteht. `offen`: Es wird gerade zurückgenommen, die Zeile ist gleich wieder offen.
 */
const laufend = new SvelteMap<string, { stand: Auftragsstand; wer: object; tipp?: (wie: never) => unknown; offen?: boolean }>();

/** Für die Zeile: Sie zeigt vom Loslassen an, dass etwas läuft. */
export const auftragsstand = (sache: string): Auftragsstand | undefined => laufend.get(sache)?.stand;

/** Wird es gerade zurückgenommen? */
export const wird_offen = (sache: string): boolean => !!laufend.get(sache)?.offen;

/** Was noch ein Tipp darauf jetzt bedeutet. */
export const noch_ein_tipp = <W>(sache: string) => laufend.get(sache)?.tipp as ((wie: W) => unknown) | undefined;

/** Ändert, was von diesem Auftrag zu sehen ist, `null` räumt es weg. `nur`: bei welchen Dingen, sonst bei allen. `wenn`: nur, was gerade so dasteht. */
export type Setzen<D, W> = (stand: Auftragsstand | null, wo?: { nur?: D[]; wenn?: Auftragsstand; tipp?: (d: D, wie: W) => unknown; offen?: boolean }) => void;

/**
 * Führt `tun` für alle Dinge aus, für die noch nichts läuft; für die anderen ist
 * es ein zweiter Tipp auf dasselbe. `tun` beginnt noch im Tipp selbst, vor dem
 * nächsten Bild, und sagt mit `setzen`, wie weit es ist.
 */
export async function auftrag<D, W = void>(dinge: D[], sache: (d: D) => string, tun: (dinge: D[], setzen: Setzen<D, W>) => Promise<unknown>): Promise<void> {
	const frei = dinge.filter((d) => !laufend.has(sache(d)));
	if (!frei.length) return;
	const wer = {};
	const setzen: Setzen<D, W> = (stand, { nur = frei, wenn, tipp, offen } = {}) => {
		for (const d of nur) {
			const s = sache(d);
			const l = laufend.get(s);
			if (l?.wer !== wer || (wenn && l.stand !== wenn)) continue;
			if (stand) laufend.set(s, { stand, wer, tipp: tipp && ((wie: W) => tipp(d, wie)), offen });
			else laufend.delete(s);
		}
	};
	for (const d of frei) laufend.set(sache(d), { stand: 'unterwegs', wer });
	try {
		await tun(frei, setzen);
	} finally {
		setzen(null);
	}
}
