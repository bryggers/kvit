/**
 * Verbindung mit Styr, der App für Einkaufsliste und Vorrat: Was auf einem
 * Kassenbon steht, räumt Styr ein (bons.ts).
 *
 * Es geht in eine Richtung: Kvit fragt, Styr antwortet. Adresse und Schlüssel
 * trägt jemand in den Einstellungen ein (Tabelle `zugang`), gesichert wird
 * erst, wenn Styr damit antwortet. Kvit meldet sich dabei dort an, damit die
 * Verbindung auch in Styr zu sehen und zu trennen ist.
 *
 * Styr bekommt nur, was in den Schrank kommt: Namen und Mengen. Beträge und
 * das Dokument selbst bleiben hier.
 */
import { eq } from 'drizzle-orm';
import { adresse_glatt } from '#lib/styr';
import { VERSION } from '#lib/fassung';
import { db } from './db';
import { zugang } from './db/schema';
import { merken, merker_lesen } from './dokumente';
import { EingabeFehler } from './fehler';
import { melden } from './live';

export class StyrFehler extends Error {
	constructor(
		/** Ein fertiger Satz für die Oberfläche. */
		message: string,
		/** HTTP-Status, 0 = gar keine Antwort. */
		readonly status: number
	) {
		super(message);
		this.name = 'StyrFehler';
	}
	/** Styr hat geantwortet und wollte nicht. Dann ist sicher nichts geschehen. Bleibt die Antwort aus, weiß man es nicht. */
	get abgelehnt() {
		return this.status >= 400 && this.status < 500;
	}
}

const STYR = eq(zugang.dienst, 'styr');
type Zugang = { url: string; schluessel: string };

/** Ein Prozess, also genügt es, nach jeder Änderung neu zu lesen. */
let gemerkt: Promise<Zugang | null> | undefined;
export function styr_zugang(): Promise<Zugang | null> {
	const versuch = (gemerkt ??= db.select({ url: zugang.url, schluessel: zugang.schluessel }).from(zugang).where(STYR).then(([z]) => z ?? null));
	// Ein Scheitern merkt es sich nicht.
	versuch.catch(() => gemerkt === versuch && (gemerkt = undefined));
	return versuch;
}
export const styr_vergessen = () => {
	gemerkt = undefined;
	Object.assign(stand, { fehler: null, gesehen: false });
};

/** Warum es zuletzt nicht ging, für die Einstellungen. `gesehen`: Seit dem letzten Nachsehen stand das irgendwo. */
const stand: { fehler: string | null; gesehen: boolean } = { fehler: null, gesehen: false };
/**
 * War Styr weg und ist wieder da? Der Lauf fragt das einmal in der Minute und
 * sagt es dann den offenen Seiten. Nicht bei jedem Aufruf: Geht es bei einem
 * Bon und beim anderen nicht, lüden sich sonst zwei offene Belege gegenseitig
 * ohne Ende neu.
 */
export async function styr_wieder_da(): Promise<boolean> {
	if (!stand.gesehen) return false;
	if (!(await kassenbon('wissen').catch(() => null))) return false;
	stand.gesehen = false;
	return true;
}

const NICHT_DA = 'Styr antwortet gerade nicht.';

async function ruf<T>(z: Zugang, methode: 'GET' | 'POST' | 'DELETE', pfad: string, inhalt: unknown, ms: number): Promise<T> {
	let r: Response;
	try {
		r = await fetch(`${z.url}${pfad}`, {
			method: methode,
			headers: { authorization: `Bearer ${z.schluessel}`, ...(inhalt === undefined ? {} : { 'content-type': 'application/json' }) },
			body: inhalt === undefined ? undefined : JSON.stringify(inhalt),
			// Umleitungen folgt Kvit nicht: Der Schlüssel bleibt beim Ziel.
			redirect: 'manual',
			signal: AbortSignal.timeout(ms)
		});
	} catch (f) {
		console.warn('[styr] nicht erreichbar:', (f as Error).message);
		throw new StyrFehler(NICHT_DA, 0);
	}
	const d = (await r.json().catch(() => null)) as (T & { fehler?: unknown }) | null;
	if (r.ok && d) return d;
	const satz = (typeof d?.fehler === 'string' && d.fehler.trim()) || null;
	if (r.status === 401) throw new StyrFehler('Styr kennt den Schlüssel nicht mehr. Bitte neu verbinden.', 401);
	// 404 ohne Satz, eine Umleitung oder eine HTML-Seite: Das ist gar kein Styr.
	throw new StyrFehler(satz ?? (r.status >= 500 ? NICHT_DA : 'Unter dieser Adresse antwortet kein Styr.'), satz || r.status >= 500 ? r.status : 0);
}

/** So lange wartet, wer gerade auf die Seite sieht, höchstens. */
export const GEDULD_MS = 5000;

/** Ein Befehl `kassenbon.…` in Styr (dort docs/kassenbon.md). `null`: Es ist keins verbunden. */
export async function kassenbon<T>(befehl: 'wissen' | 'abgleichen' | 'einraeumen' | 'merken' | 'vergessen' | 'zuruecknehmen', eingabe: unknown = {}, ms = GEDULD_MS): Promise<T | null> {
	const z = await styr_zugang();
	if (!z) return null;
	try {
		const { ergebnis } = await ruf<{ ergebnis: T }>(z, 'POST', `/api/v1/befehle/kassenbon.${befehl}`, eingabe, ms);
		stand.fehler = null;
		return ergebnis;
	} catch (f) {
		// Eine Eingabe, die Styr ablehnt, ist keine Störung der Verbindung. Sonst sagt „wissen“, ob es an diesem Bon liegt oder ob niemand antwortet.
		if (f instanceof StyrFehler && ![400, 404, 409].includes(f.status)) {
			if (befehl === 'wissen' || f.status === 401) Object.assign(stand, { fehler: f.message, gesehen: true });
			else void kassenbon('wissen').catch(() => undefined);
		}
		throw f;
	}
}

/* ------------------------------------------------------------------ */
/* Einstellungen                                                       */
/* ------------------------------------------------------------------ */

/** Was von allein geschieht. Steht in `merker`, nicht am Zugang: Beim Neuverbinden bleibt es, wie es war. */
const SELBST = 'styr_selbst';
const LISTE = 'styr_liste';
export type Verhalten = {
	/** Bekanntes gleich einräumen, ohne zu fragen. Vorgabe nein. */
	selbst: boolean;
	/** Gekauftes auch von der Einkaufsliste nehmen, wenn es dort niemand abgehakt hat. Vorgabe ja. */
	liste: boolean;
};
export const verhalten = async (): Promise<Verhalten> => ({ selbst: (await merker_lesen(SELBST)) === 'an', liste: (await merker_lesen(LISTE)) !== 'aus' });
export async function verhalten_setzen(was: keyof Verhalten, an: boolean) {
	await merken(was === 'selbst' ? SELBST : LISTE, an ? 'an' : 'aus');
}

/** Für die Einstellungen: Adresse und Stand, nie der Schlüssel. */
export async function styr_stand(): Promise<({ url: string; fehler: string | null } & Verhalten) | null> {
	const z = await styr_zugang();
	return z && { url: z.url, fehler: stand.fehler, ...(await verhalten()) };
}

type Info = { app?: unknown; version?: unknown; funktionen?: { kassenbons?: unknown } };

/**
 * Prüft Adresse und Schlüssel, meldet Kvit dort an und sichert erst dann. Ohne
 * neuen Schlüssel gilt der alte weiter, aber nur für dieselbe Adresse, sonst
 * bekäme ihn ein vertippter Server zu sehen.
 */
export async function styr_verbinden(e: { url: string; schluessel: string }, o: { von: string; eigene: string }): Promise<void> {
	const url = adresse_glatt(e.url);
	if (!url) throw new EingabeFehler('Bitte die Adresse von Styr angeben, etwa https://styr.example.org.');
	const alt = await styr_zugang();
	const schluessel = e.schluessel.trim() || (alt?.url === url ? alt.schluessel : '');
	// Ein Kopfzeilenwert: ohne Umbrüche und Sonderzeichen. Sonst stünde er in der Fehlermeldung von `fetch` und damit im Log.
	if (!/^[\x21-\x7e]{1,1000}$/.test(schluessel)) throw new EingabeFehler('Bitte den Schlüssel aus Styr einsetzen, ohne Leerzeichen.');
	const z = { url, schluessel };
	try {
		const info = await ruf<Info>(z, 'GET', '/api/v1/info', undefined, 8000);
		if (info.app !== 'styr') throw new EingabeFehler('Unter dieser Adresse antwortet kein Styr.', 422);
		if (info.funktionen?.kassenbons !== true) throw new EingabeFehler(`Dieses Styr${typeof info.version === 'string' ? ` (${info.version})` : ''} kennt noch keine Kassenbons. Bitte dort zuerst aktualisieren.`, 422);
		await ruf(z, 'POST', '/api/v1/verbund', { app: 'kvit', url: o.eigene, version: VERSION }, 8000);
	} catch (f) {
		if (!(f instanceof StyrFehler)) throw f;
		throw new EingabeFehler(f.status === 401 ? 'Styr kennt diesen Schlüssel nicht.' : f.status === 0 && f.message === NICHT_DA ? 'Unter dieser Adresse antwortet niemand.' : f.message, 422);
	}
	const werte = { ...z, angelegtVon: o.von, geaendertAm: new Date() };
	await db.insert(zugang).values({ dienst: 'styr', ...werte }).onConflictDoUpdate({ target: zugang.dienst, set: werte });
	styr_vergessen();
	console.log(`[styr] verbunden: ${url}`);
	melden();
}

/** Erst hier, dann dort. Antwortet Styr nicht, bleibt sein Schlüssel eben bestehen, bis ihn dort jemand löscht. */
export async function styr_trennen(): Promise<void> {
	const [z] = await db.delete(zugang).where(STYR).returning();
	styr_vergessen();
	if (!z) return;
	await ruf(z, 'DELETE', '/api/v1/verbund/kvit', undefined, 5000).catch((f) => console.warn('[styr] weiß nichts vom Trennen:', (f as Error).message));
	console.log('[styr] getrennt');
	melden();
}
