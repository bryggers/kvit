/**
 * Eine lange Liste, die beim Hinunterrollen Seite für Seite nachkommt
 * (Ablage). Die erste Seite bringt die Adresse mit und kommt bei jeder
 * Live-Meldung frisch, die weiteren holt sich die Liste selbst.
 *
 * Kommt die erste frisch, gehören auch die weiteren neu geholt: Kam vorn
 * etwas dazu, rutscht dahinter alles weiter, und an der Naht fehlte sonst ein
 * Dokument. Ein gelöschtes stünde noch da, und ein eben berichtigter Betrag
 * noch so wie vorher.
 */
type MitId = { id: number };
export type Seite<Z> = { zeilen: Z[]; weiter: boolean };
export type Weitere<Z> = Seite<Z> & {
	/** Zu welcher Suche sie gehören. Kommt eine andere, zählen sie sofort nicht mehr. */
	zu: string;
	/** Hinter welcher ersten Seite sie stehen. Ist es nicht mehr dieselbe, sind sie veraltet. */
	hinter: Z[];
	/** Bis zu welcher Seite geladen ist; die erste zählt mit. */
	seite: number;
};

export const anfang = <Z extends MitId>(zu: string, erste: Seite<Z>): Weitere<Z> => ({ zu, hinter: erste.zeilen, zeilen: [], seite: 1, weiter: erste.weiter });

export function anhaengen<Z extends MitId>(w: Weitere<Z>, x: Seite<Z>): Weitere<Z> {
	const da = new Set(w.zeilen.map((z) => z.id));
	return { ...w, zeilen: [...w.zeilen, ...x.zeilen.filter((z) => !da.has(z.id))], seite: w.seite + 1, weiter: x.weiter };
}

/** Ebenso viele Seiten noch einmal, hinter der neuen ersten. */
export async function auffrischen<Z extends MitId>(alt: Weitere<Z>, erste: Seite<Z>, holen: (seite: number) => Promise<Seite<Z>>): Promise<Weitere<Z>> {
	let neu = anfang(alt.zu, erste);
	while (neu.seite < alt.seite && neu.weiter) neu = anhaengen(neu, await holen(neu.seite + 1));
	return neu;
}

/** Alles untereinander, jedes Dokument einmal. */
export function zusammen<Z extends MitId>(erste: Z[], weitere: Z[]): Z[] {
	const da = new Set(erste.map((z) => z.id));
	return [...erste, ...weitere.filter((z) => !da.has(z.id))];
}

/**
 * Unter welcher Überschrift etwas steht, jede nur einmal. Solange die weiteren
 * Seiten noch die alten sind, kann eine zweimal vorkommen, und Svelte bricht
 * bei doppelten Schlüsseln die ganze Seite ab.
 */
export function gruppiert<Z extends { gruppe: string }>(zeilen: Z[]): { gruppe: string; zeilen: Z[] }[] {
	const aus = new Map<string, Z[]>();
	for (const z of zeilen) {
		const da = aus.get(z.gruppe);
		if (da) da.push(z);
		else aus.set(z.gruppe, [z]);
	}
	return [...aus].map(([gruppe, zeilen]) => ({ gruppe, zeilen }));
}
