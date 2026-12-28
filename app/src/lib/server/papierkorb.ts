/**
 * Ein Dokument in den Papierkorb von Paperless legen, mit Bedenkzeit. So lange
 * ist es in Kvit schon weg, in Paperless aber noch da: „Rückgängig“ ist dann
 * nur ein Handgriff, und Haken, Frist und „erledigt“ hängen noch daran.
 *
 * So lange ruht es: Kvit liest es nicht und meldet es nicht als neu. Startet
 * Kvit in dieser Zeit neu, ist nichts geschehen, und das Dokument steht wieder
 * da. Danach holt es nur noch Paperless selbst zurück.
 */
import { melden } from './live';

/** So lange lässt es sich in Kvit zurücknehmen; etwas länger als der Hinweis mit „Rückgängig“ steht (lib/hinweis.svelte.ts). */
export const BEDENKZEIT_MS = 12_000;

/**
 * `auftrag`: was eine Person (`von`) auf einmal weggelegt hat. Ein Dokument
 * gehört immer nur zu einem, sonst nähme „Rückgängig“ auch zurück, was jemand
 * anders weggelegt hat. `laeuft`: Es ist unterwegs und nicht mehr aufzuhalten.
 */
type Wartend = { auftrag: string; von: string; laeuft: boolean };
const wartend = new Map<number, Wartend>();
export const im_papierkorb = (id: number) => wartend.has(id);
/** Die Nummern, für die Abfragen an die Datenbank (dokumente.ts › sichtbar). */
export const papierkorb_nummern = () => [...wartend.keys()];

/** `endgueltig` läuft nach der Bedenkzeit, je Dokument einmal. Scheitert es, steht das Dokument wieder da. `null`, wenn schon alles weggelegt ist. */
export function weglegen(ids: number[], von: string, endgueltig: (id: number) => Promise<unknown>, nach = BEDENKZEIT_MS): { auftrag: string; zahl: number } | null {
	const auftrag = crypto.randomUUID();
	const neu = ids.filter((id) => !wartend.has(id)).map((id): [number, Wartend] => [id, { auftrag, von, laeuft: false }]);
	if (!neu.length) return null;
	for (const [id, w] of neu) wartend.set(id, w);
	setTimeout(() => {
		schlange.push(...neu.map(([id, w]) => () => wegwerfen(id, w, endgueltig)));
		abarbeiten();
	}, nach);
	melden();
	return { auftrag, zahl: neu.length };
}

/** So viele gehen zugleich hinaus, egal von wem. Zweihundert auf einmal nähme Paperless übel. */
const ZUGLEICH = 4;
const schlange: (() => Promise<void>)[] = [];
let unterwegs = 0;
function abarbeiten() {
	while (unterwegs < ZUGLEICH && schlange.length) {
		unterwegs++;
		void schlange.shift()!().finally(() => {
			unterwegs--;
			abarbeiten();
		});
	}
}

async function wegwerfen(id: number, w: Wartend, endgueltig: (id: number) => Promise<unknown>): Promise<void> {
	// Zurückgeholt, vielleicht sogar schon wieder neu weggelegt.
	if (wartend.get(id) !== w) return;
	w.laeuft = true;
	await endgueltig(id).catch((f) => console.error(`[papierkorb] ${id} blieb liegen:`, (f as Error).message));
	wartend.delete(id);
	melden();
}

/** Alles aus diesem Auftrag zurück an seinen Platz. Liefert, wie viele sich noch zurückholen ließen: Was schon unterwegs ist, nicht mehr. */
export function zurueckholen(auftrag: string, von: string): number {
	const noch = [...wartend].filter(([, w]) => w.auftrag === auftrag && w.von === von && !w.laeuft);
	for (const [id] of noch) wartend.delete(id);
	if (noch.length) melden();
	return noch.length;
}
