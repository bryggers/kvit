/**
 * Wo Paperless steht und womit Kvit sich dort ausweist: aus den Einstellungen
 * (Tabelle `zugang`, einrichten.ts), sonst aus PAPERLESS_URL, PAPERLESS_TOKEN
 * und PAPERLESS_LINK.
 *
 * Was danach jemand in der Umgebung ändert, gilt wieder: eine neue Adresse
 * samt allem, was dort daneben steht, ein neuer Token oder Link für sich
 * allein. Ohne OpenID Connect braucht schon die Anmeldung ein Paperless, das
 * antwortet: Stimmt die gesicherte Adresse nicht mehr, käme sonst niemand
 * mehr hinein, um sie zu berichtigen.
 */
import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { DATABASE_URL, PAPERLESS_LINK, PAPERLESS_TOKEN, PAPERLESS_URL } from '$app/env/private';
import { db } from './db';
import { zugang } from './db/schema';

export type Zugang = { url: string; schluessel: string; /** Adresse im Browser, wenn sie eine andere ist. */ link: string | null };
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const DIENST = 'paperless';
const umgebung = (): Zugang => ({ url: PAPERLESS_URL, schluessel: PAPERLESS_TOKEN, link: PAPERLESS_LINK ?? null });
const abdruck = (token: string) => createHash('sha256').update(token).digest('hex');
/** Wie die Umgebung neben dem Zugang steht. */
const stand = (): Zugang => ({ ...umgebung(), schluessel: abdruck(PAPERLESS_TOKEN) });

/** Ein Prozess, also genügt es, die Zeile nach jeder Änderung neu zu lesen. */
let gesichert: Promise<typeof zugang.$inferSelect | null> | undefined;

function zeile() {
	const versuch = (gesichert ??= lesen());
	// Ein Scheitern merkt es sich nicht.
	versuch.catch(() => gesichert === versuch && (gesichert = undefined));
	return versuch;
}

async function lesen() {
	// Der Lesetest (werkzeuge/lesen-pruefen) läuft ohne Datenbank.
	if (!DATABASE_URL) return null;
	return (await db.select().from(zugang).where(eq(zugang.dienst, DIENST)))[0] ?? null;
}

export async function paperless_zugang(): Promise<Zugang> {
	const z = await zeile();
	const [dort, heute] = [umgebung(), stand()];
	if (!z?.umgebung || z.umgebung.url !== heute.url) return dort;
	const damals = z.umgebung;
	return {
		url: z.url,
		schluessel: damals.schluessel === heute.schluessel ? z.schluessel : dort.schluessel,
		link: damals.link === heute.link ? z.link : dort.link
	};
}

let nummer = 0;
/** Zählt die Wechsel: Was vor dem letzten losging, sagt über die neue Verbindung nichts. */
export const zugang_nummer = () => nummer;

/** Beim nächsten Mal neu lesen. */
export const zugang_vergessen = () => void (gesichert = undefined);

/** `dazu` geschieht im selben Zug, ganz oder gar nicht. */
export async function zugang_sichern({ url, schluessel, link }: Zugang, von: string | null, dazu: (tx: Tx) => Promise<unknown> = async () => {}) {
	const werte = { url, schluessel, link, umgebung: stand(), angelegtVon: von, geaendertAm: new Date() };
	await db.transaction(async (tx) => {
		await dazu(tx);
		await tx.insert(zugang).values({ dienst: DIENST, ...werte }).onConflictDoUpdate({ target: zugang.dienst, set: werte });
	});
	zugang_vergessen();
	nummer++;
}

/**
 * Nach einem gelungenen Lauf (takt.ts): Hat jemand die Umgebung geändert, und
 * es geht damit, ist überholt, was in der App stand. Sonst gälte es wieder,
 * sobald die Umgebung auf ihren alten Wert zurückgeht, und dort liegt dann
 * vielleicht nur noch eine alte Kopie. Ein Vertipper in der Umgebung kommt
 * nicht so weit und verwirft nichts.
 */
export async function zugang_bestaetigen(): Promise<void> {
	const [z, heute] = [await zeile(), stand()];
	const damals = z?.umgebung;
	if (damals && (damals.url !== heute.url || damals.schluessel !== heute.schluessel || damals.link !== heute.link)) await zugang_sichern(await paperless_zugang(), z.angelegtVon);
}
