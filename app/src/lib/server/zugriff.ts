/** Darf diese Person das Dokument sehen? Für die Wege, die Bilder und Dateien ausliefern. */
import { error, fail } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import type { Filter } from '#lib/ablage';
import type { Liste } from './ablage';
import { db } from './db';
import { dokument } from './db/schema';
import { darf_sehen, type Wer } from './dokumente';
import { EingabeFehler } from './fehler';
import { paperless_weg } from './metriken';
import { mehrere, namen, PaperlessFehler } from './paperless';
import { besitzer_im_register } from './register';

/** Was Kvit nicht selbst führt, steht im Register, auch wenn Paperless gerade nicht antwortet. Nur was eben erst dazukam, weiß bisher allein Paperless. */
async function besitzer_von(id: number): Promise<string | null | undefined> {
	const [d] = await db.select({ besitzer: dokument.besitzer, fehlt: dokument.fehlt }).from(dokument).where(eq(dokument.id, id));
	if (d) return d.fehlt ? undefined : d.besitzer;
	const da = await besitzer_im_register(id);
	if (da !== undefined) return da;
	const [p] = await mehrere([id]);
	return p ? (await namen(p)).besitzer : undefined;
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

/** Für Aktionen, die gleich in Paperless etwas ändern: Was nicht ging, steht als Satz da. */
export async function versuchen<T extends object>(tun: () => Promise<T>) {
	try {
		return await tun();
	} catch (f) {
		if (f instanceof EingabeFehler) return fail(f.status, { fehler: f.message });
		if (!(f instanceof PaperlessFehler)) throw f;
		console.error('[paperless]', f.message);
		if (f.status === 403) return fail(403, { fehler: 'Das Konto von Kvit darf das in Paperless nicht.' });
		if (f.status === 404) return fail(404, { fehler: 'Dieses Dokument gibt es nicht mehr.' });
		if (f.status >= 400 && f.status < 500) return fail(422, { fehler: 'Paperless hat das nicht angenommen.' });
		return fail(502, { fehler: 'Paperless antwortet gerade nicht.' });
	}
}

/** Für die Bereiche: Fällt Paperless aus, bleibt die Seite stehen und sagt es, statt der Fehlerseite zu weichen. */
export async function ohne_paperless(tun: () => Promise<Liste>, filter: Filter): Promise<Omit<Liste, 'auswahl'> & { auswahl: Liste['auswahl'] | null; fehler: string | null }> {
	try {
		return { ...(await tun()), fehler: null };
	} catch (f) {
		if (!(f instanceof PaperlessFehler)) throw f;
		console.error('[ablage]', f.message);
		return { zahl: 0, weiter: false, zeilen: [], filter, gewaehlt: {}, auswahl: null, summe: null, fehler: paperless_weg() };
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
