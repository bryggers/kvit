/** Darf diese Person das Dokument sehen? Für die Wege, die Bilder und Dateien ausliefern. */
import { error } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { db } from './db';
import { dokument } from './db/schema';
import { darf_sehen, type Wer } from './dokumente';
import { mehrere, namen, PaperlessFehler } from './paperless';

/** Was Kvit nicht selbst führt, weiß Paperless. Zehn Minuten gemerkt, sonst fragte jede Miniatur einzeln nach. */
const gemerkt = new Map<number, { besitzer: string | null; am: number }>();
const MERKZEIT_MS = 10 * 60_000;

async function besitzer_von(id: number): Promise<string | null | undefined> {
	const [d] = await db.select({ besitzer: dokument.besitzer }).from(dokument).where(eq(dokument.id, id));
	if (d) return d.besitzer;
	const da = gemerkt.get(id);
	if (da && Date.now() - da.am < MERKZEIT_MS) return da.besitzer;
	const [p] = await mehrere([id]);
	if (!p) return undefined;
	const { besitzer } = await namen(p);
	if (gemerkt.size > 5000) gemerkt.clear();
	gemerkt.set(id, { besitzer, am: Date.now() });
	return besitzer;
}

/** Etwas aus Paperless holen. Klappt das nicht, sagt die Antwort, woran es liegt, statt nur „Interner Fehler“. */
export async function aus_paperless<T>(tun: () => Promise<T>): Promise<T> {
	try {
		return await tun();
	} catch (f) {
		if (!(f instanceof PaperlessFehler)) throw f;
		if (f.status === 404) error(404, 'Dieses Dokument gibt es nicht mehr.');
		error(502, 'Paperless antwortet gerade nicht.');
	}
}

/** Größer wird eine Nummer in der Datenbank nicht (`integer`), und die Abfrage damit scheiterte. */
const HOECHSTE_ID = 2_147_483_647;

/** Die ID, wenn alles stimmt. Sonst 404, auch bei fremden Dokumenten: Dass es sie gibt, geht niemanden etwas an. */
export async function zugriff(roh: string, p: Wer): Promise<number> {
	const id = Number(roh);
	if (!/^\d+$/.test(roh) || id <= 0 || id > HOECHSTE_ID) error(404, 'Dieses Dokument gibt es nicht mehr.');
	const besitzer = await aus_paperless(() => besitzer_von(id));
	if (besitzer === undefined || !darf_sehen(p, besitzer)) error(404, 'Dieses Dokument gibt es nicht mehr.');
	return id;
}
