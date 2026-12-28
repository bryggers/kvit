/**
 * Fotos und PDFs in die Ablage. Kvit gibt sie Paperless zum Einlesen, danach
 * geht es weiter wie mit jedem anderen Dokument: Es steht unter „Neu“, wird
 * gelesen und gemeldet.
 *
 * Paperless schreibt Hochgeladenes dem Konto zu, das es schickt, also dem von
 * Kvit, und dann sähe es niemand. Kvit gibt es deshalb frei, sobald es fertig
 * eingelesen ist. Es merkt sich dafür die Aufgabe und nicht nur den Besitzer:
 * In manchem Haushalt läuft Kvit mit dem Token einer Person, und deren eigene
 * Dokumente darf es nicht freigeben.
 */
import { eq, sql } from 'drizzle-orm';
import { tag_mit_jahr } from '#lib/dokument';
import { tag_schluessel } from '#lib/zeit';
import { db } from './db';
import { merker } from './db/schema';
import type { Person } from './dokumente';
import { EingabeFehler } from './fehler';
import { jpeg_lesen, jpegs_als_pdf } from './jpeg_pdf';
import { melden } from './live';
import * as pl from './paperless';
import { an_person } from './push';
import { register_auffrischen } from './register';

/* ------------------------------------------------------------------ */
/* Was unterwegs ist                                                   */
/* ------------------------------------------------------------------ */

type Unterwegs = { aufgabe: string; name: string; von: string; seit: string };
const MERKER = 'hochgeladen';
/** Danach hat Paperless die Aufgabe wohl vergessen. */
const AUFGEBEN_MS = 24 * 3_600_000;

export async function unterwegs(von: Pick<typeof db, 'select'> = db): Promise<Unterwegs[]> {
	const [m] = await von.select().from(merker).where(eq(merker.name, MERKER));
	return m ? (JSON.parse(m.wert) as Unterwegs[]) : [];
}
/** Eine Änderung nach der anderen: Zwei Personen laden vielleicht zugleich etwas hoch. */
const aendern = (tun: (l: Unterwegs[]) => Unterwegs[]): Promise<void> =>
	db.transaction(async (tx) => {
		await tx.execute(sql`select pg_advisory_xact_lock(20261228)`);
		const wert = JSON.stringify(tun(await unterwegs(tx)));
		await tx.insert(merker).values({ name: MERKER, wert }).onConflictDoUpdate({ target: merker.name, set: { wert, am: new Date() } });
	});

/** Das Konto, dem Hochgeladenes noch gehört, solange etwas unterwegs ist. Was dieses Konto besitzt, nimmt der Lauf erst danach auf (dokumente.ts › aufnehmen). */
export async function noch_nicht_frei(): Promise<number | null> {
	return (await unterwegs()).length ? (await pl.eigenes_konto()).id : null;
}

/* ------------------------------------------------------------------ */
/* Hinein                                                              */
/* ------------------------------------------------------------------ */

export type Datei = { name: string; daten: Uint8Array };
const ist_pdf = (d: Uint8Array) => d[0] === 0x25 && d[1] === 0x50 && d[2] === 0x44 && d[3] === 0x46;
/** So viele Seiten fotografiert niemand auf einmal ab. */
const HOECHSTENS = 40;

/** `zahl`: wie viele Dokumente daraus werden. `angenommen`: welche Dateien Paperless hat, nach ihrem Platz. `fehler`, wenn es nicht alle sind: Dann schickt sie niemand ein zweites Mal. */
export type Abgelegt = { zahl: number; angenommen: number[]; fehler: string | null };

/** Alle Fotos zusammen sind ein Dokument, jedes PDF ist eins für sich. */
export async function hinzufuegen(dateien: Datei[], p: Person): Promise<Abgelegt> {
	if (dateien.length === 0) throw new EingabeFehler('Es ist nichts ausgewählt.');
	if (dateien.length > HOECHSTENS) throw new EingabeFehler(`Höchstens ${HOECHSTENS} auf einmal.`, 413);
	const alle: (Datei & { aus: number[] })[] = dateien.map((d, i) => ({ ...d, aus: [i] })).filter((d) => ist_pdf(d.daten));
	const keine_pdfs = dateien.map((_, i) => i).filter((i) => !ist_pdf(dateien[i].daten));
	const fotos = keine_pdfs.map((i) => jpeg_lesen(dateien[i].daten));
	if (fotos.some((f) => f === null)) throw new EingabeFehler('Kvit legt nur PDFs und Fotos ab.', 422);
	if (!(await pl.eigenes_konto()).darf('add_document')) throw new EingabeFehler('Das Konto von Kvit darf in Paperless nichts hinzufügen.', 403);
	if (fotos.length) alle.push({ name: `Foto vom ${tag_mit_jahr(tag_schluessel(new Date()))}.pdf`, daten: jpegs_als_pdf(fotos.filter((f) => f !== null)), aus: keine_pdfs });
	const ab: Abgelegt = { zahl: 0, angenommen: [], fehler: null };
	for (const d of alle) {
		try {
			const aufgabe = await pl.hochladen(d.name, d.daten, 'application/pdf');
			if (aufgabe) await aendern((l) => [...l, { aufgabe, name: d.name, von: p.id, seit: new Date().toISOString() }]);
		} catch (f) {
			if (!ab.zahl) throw f;
			console.error('[hinzufügen]', (f as Error).message);
			ab.fehler = `„${d.name}“ ging nicht hinaus. Was hier noch steht, liegt noch nicht in Paperless.`;
			break;
		}
		ab.zahl++;
		ab.angenommen.push(...d.aus);
	}
	bald_nachsehen();
	return ab;
}

/* ------------------------------------------------------------------ */
/* Und frei für alle                                                   */
/* ------------------------------------------------------------------ */

/** Nach so vielen Sekunden sieht Kvit nach, bevor der nächste Lauf dran ist: Wer gerade etwas fotografiert hat, wartet darauf. */
const NACHSEHEN_S = [4, 8, 14, 22, 34, 50];
function bald_nachsehen() {
	for (const s of NACHSEHEN_S) setTimeout(() => void freigeben().catch((f) => console.error('[hinzufügen]', (f as Error).message)), s * 1000).unref();
}

let gibt_frei: Promise<number> | undefined;
/** Ein Schritt des Laufs, vor dem Aufnehmen. Liefert, wie viele Dokumente dazukamen. */
export const freigeben = (jetzt = Date.now()): Promise<number> => (gibt_frei ??= alle_ansehen(jetzt).finally(() => (gibt_frei = undefined)));

function meldung(name: string, a: Exclude<pl.Aufgabe, { stand: 'fertig' }>): { titel: string; text: string; pfad: string } {
	if (a.stand === 'doppelt') {
		return a.im_papierkorb
			? { titel: 'Nicht abgelegt', text: `„${name}“ liegt in Paperless im Papierkorb und lässt sich dort zurückholen.`, pfad: '/ablage' }
			: { titel: 'Schon in der Ablage', text: `„${name}“ liegt dort bereits.`, pfad: `/dokument/${a.dokument}?von=/ablage` };
	}
	if (a.stand === 'anders') return { titel: 'Kein einzelnes Dokument', text: `Paperless hat „${name}“ aufgeteilt oder anders verarbeitet. Was daraus wurde, steht nur dort.`, pfad: '/ablage' };
	return { titel: 'Nicht abgelegt', text: `Paperless konnte „${name}“ nicht einlesen.`, pfad: '/ablage' };
}

async function alle_ansehen(jetzt: number): Promise<number> {
	const da: number[] = [];
	for (const u of await unterwegs()) {
		const zu_lange = jetzt - Date.parse(u.seit) >= AUFGEBEN_MS;
		// Klemmt einer, sind die anderen trotzdem dran.
		const ging = await ansehen(u, zu_lange).catch(async (f) => {
			console.error(`[hinzufügen] ${u.aufgabe}:`, (f as Error).message);
			// Klemmt es einen Tag lang nur hier, gibt Kvit auf. Ist Paperless ganz weg, wartet es: Dann liegt es nicht daran.
			if (!zu_lange || !(await pl.erreichbar())) return 'wartet' as const;
			await sagen(u, { titel: 'Bitte in Paperless nachsehen', text: `Ob „${u.name}“ dort richtig angekommen ist, weiß Kvit nicht.`, pfad: '/ablage' });
			return null;
		});
		if (ging === 'wartet') continue;
		await aendern((l) => l.filter((x) => x.aufgabe !== u.aufgabe));
		if (ging !== null) da.push(ging);
	}
	// Steht es noch nicht im Register, holt es der nächste Lauf. Der Auftrag ist trotzdem erledigt: Noch einmal freigegeben, wäre vielleicht wieder für alle da, was inzwischen jemand für sich genommen hat.
	for (const id of da) await register_auffrischen(id).catch((f) => console.error(`[hinzufügen] ${id} steht noch nicht in der Ablage:`, (f as Error).message));
	if (da.length) melden();
	return da.length;
}

const sagen = (u: Unterwegs, m: ReturnType<typeof meldung>) => an_person(u.von, { ...m, marke: 'hinzugefuegt' });

/** Die Nummer des Dokuments, sobald es alle sehen, denen es gehört. `null`, wenn keins daraus wurde. */
async function ansehen(u: Unterwegs, zu_lange: boolean): Promise<number | null | 'wartet'> {
	const a = await pl.aufgabe(u.aufgabe);
	if (a.stand === 'laeuft' && !zu_lange) return 'wartet';
	if (a.stand !== 'fertig') {
		await sagen(u, meldung(u.name, a));
		return null;
	}
	const konto = await pl.eigenes_konto();
	// Unmittelbar davor nachgesehen: Was jemand für sich genommen hat, gibt Kvit nicht wieder frei.
	const d = await pl.eins_kurz(a.dokument);
	// Dort hat es schon jemand wieder gelöscht.
	if (!d) return null;
	// Gibt es dort eine Regel, wem Neues gehört, oder hat es schon jemand für sich genommen, bleibt es dabei.
	if (d.owner !== konto.id) return d.id;
	// Darf Kvit dort gerade nichts ändern, wartet es damit, aber nicht ewig.
	if (!konto.darf('change_document')) {
		if (!zu_lange) return 'wartet';
		await sagen(u, { titel: 'Noch nicht für alle zu sehen', text: `„${u.name}“ liegt in Paperless. Freigeben darf Kvit es dort nicht.`, pfad: '/ablage' });
		return null;
	}
	await pl.berichtigen(d.id, { owner: null });
	return d.id;
}
