/**
 * Verbindung mit Styr, der App für Einkaufsliste und Vorrat: Was auf einem
 * Kassenbon steht, räumt Styr ein (bons.ts).
 *
 * Es geht in eine Richtung: Kvit fragt, Styr antwortet. Adresse und Schlüssel
 * stehen in der Tabelle `zugang`. Entweder trägt sie jemand in den
 * Einstellungen ein, oder eine der beiden Apps klopft bei der anderen an
 * (klopfen.ts), dann bringt Styr den Schlüssel. Gesichert wird erst, wenn Styr
 * damit antwortet. Kvit meldet sich dabei dort an, damit die Verbindung auch
 * in Styr zu sehen und zu trennen ist.
 *
 * Ob sie gilt, entscheidet allein Styr: Dort hängt sie an diesem Schlüssel.
 * Kvit glaubt deshalb niemandem, dass getrennt sei, es fragt nach
 * (`styr_nachsehen`).
 *
 * Styr bekommt nur, was in den Schrank kommt: Namen und Mengen. Beträge und
 * das Dokument selbst bleiben hier.
 */
import { and, eq } from 'drizzle-orm';
import { EIGENE_ADRESSE } from '$app/env/private';
import { nachbarn } from '#lib/nachbar';
import { adresse_glatt } from '#lib/styr';
import { VERSION } from '#lib/fassung';
import { db } from './db';
import { zugang } from './db/schema';
import { merken, merker_lesen } from './dokumente';
import { EingabeFehler } from './fehler';
import type { Einlass, Welche } from './klopfen';
import { kurz_lesen, kurzer_satz } from './kurz';
import { melden } from './live';
import { keine_antwort, woran } from './woran';

export class StyrFehler extends Error {
	constructor(
		/** Ein fertiger Satz für die Oberfläche. */
		message: string,
		/** HTTP-Status, 0 = gar keine Antwort. */
		readonly status: number,
		/** Gesagt hat es Styr selbst, nicht ein Proxy davor. */
		readonly von_styr = false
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
		console.warn('[styr] nicht erreichbar:', woran(f));
		throw Object.assign(new StyrFehler(NICHT_DA, 0), { cause: f });
	}
	const d = await kurz_lesen(r).catch(() => null);
	if (r.ok && d) return d as T;
	const satz = kurzer_satz(d);
	if (r.status === 401) throw new StyrFehler('Styr kennt den Schlüssel nicht mehr. Bitte neu verbinden.', 401, satz !== null);
	// 404 ohne Satz, eine Umleitung oder eine HTML-Seite: Das ist gar kein Styr.
	throw new StyrFehler(satz ?? (r.status >= 500 ? NICHT_DA : 'Unter dieser Adresse antwortet kein Styr.'), satz || r.status >= 500 ? r.status : 0, satz !== null);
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

/* ------------------------------------------------------------------ */
/* Verbinden und Trennen                                               */
/* ------------------------------------------------------------------ */

/** Unter welchen Adressen Styr Kvit erreichen könnte, die wahrscheinlichste zuerst. */
export const eigene_adressen = (): string[] => [...new Set([EIGENE_ADRESSE, process.env.ORIGIN].map((a) => (a ? adresse_glatt(a) : null)).filter((a) => a !== null))];

/** Und wo es im Browser aufgeht. Dorthin führt in Styr „Kvit öffnen“. */
export const im_browser = (): string | null => eigene_adressen().at(-1) ?? null;

/** Eins nach dem anderen. Was Kvit dabei in Styr aufruft, wartet dort nie auf Kvit, also warten die beiden nicht aufeinander. */
let reihe: Promise<unknown> = Promise.resolve();
function der_reihe_nach<T>(f: () => Promise<T>): Promise<T> {
	const dran = reihe.then(f, f);
	reihe = dran.catch(() => undefined);
	return dran;
}

async function sichern(z: Zugang, von: string) {
	const werte = { ...z, angelegtVon: von, geaendertAm: new Date() };
	await db.insert(zugang).values({ dienst: 'styr', ...werte }).onConflictDoUpdate({ target: zugang.dienst, set: werte });
	styr_vergessen();
	console.log(`[styr] verbunden: ${z.url}`);
	melden();
}
async function loeschen({ url, schluessel }: Zugang) {
	await db.delete(zugang).where(and(STYR, eq(zugang.url, url), eq(zugang.schluessel, schluessel)));
	styr_vergessen();
	console.log('[styr] getrennt');
	melden();
}

/** Ein Kopfzeilenwert: ohne Umbrüche und Sonderzeichen. Sonst stünde er in der Fehlermeldung von `fetch` und damit im Log. */
export const ist_schluessel = (w: unknown): w is string => typeof w === 'string' && /^[\x21-\x7e]{1,1000}$/.test(w);

type Info = { app?: unknown; version?: unknown; funktionen?: { kassenbons?: unknown } };
/** Ist es ein Styr, und kennt es Kassenbons? Dann trägt Kvit sich dort ein, mit der Adresse, unter der es zu erreichen ist. */
async function vorstellen(z: Zugang, eigene: string) {
	const info = await ruf<Info>(z, 'GET', '/api/v1/info', undefined, 8000);
	if (info.app !== 'styr') throw new EingabeFehler('Unter dieser Adresse antwortet kein Styr.', 422);
	if (info.funktionen?.kassenbons !== true) throw new EingabeFehler(`Dieses Styr${typeof info.version === 'string' ? ` (${info.version})` : ''} kennt noch keine Kassenbons. Bitte dort zuerst aktualisieren.`, 422);
	await ruf(z, 'POST', '/api/v1/verbund', { app: 'kvit', url: eigene, link: im_browser(), version: VERSION }, 8000);
}

/**
 * Prüft Adresse und Schlüssel, meldet Kvit dort an und sichert erst dann. Ohne
 * neuen Schlüssel gilt der alte weiter, aber nur für dieselbe Adresse, sonst
 * bekäme ihn ein vertippter Server zu sehen.
 */
export const styr_verbinden = (e: { url: string; schluessel: string }, o: { von: string; eigene: string }): Promise<void> =>
	der_reihe_nach(async () => {
		const url = adresse_glatt(e.url);
		if (!url) throw new EingabeFehler('Bitte die Adresse von Styr angeben, etwa https://styr.example.org.');
		const alt = await styr_zugang();
		const schluessel = e.schluessel.trim() || (alt?.url === url ? alt.schluessel : '');
		if (!ist_schluessel(schluessel)) throw new EingabeFehler('Bitte den Schlüssel aus Styr einsetzen, ohne Leerzeichen.');
		const z = { url, schluessel };
		try {
			await vorstellen(z, o.eigene);
		} catch (f) {
			if (!(f instanceof StyrFehler)) throw f;
			throw new EingabeFehler(f.status === 401 ? 'Styr kennt diesen Schlüssel nicht.' : f.status === 0 && f.message === NICHT_DA ? keine_antwort(f) : f.message, 422);
		}
		await sichern(z, o.von);
	});

/** Kvit hat dort angeklopft, und in Styr hat jemand „Erlauben“ getippt: Es bringt den Schlüssel. Ausprobiert wird er wie ein eingetippter. Scheitert es, liest den Satz jemand in Styr. */
export const styr_uebernehmen = (z: Zugang, von: string): Promise<void> =>
	der_reihe_nach(async () => {
		const alt = await styr_zugang();
		if (alt && alt.url !== z.url) throw new EingabeFehler('Kvit ist schon mit einem anderen Styr verbunden.', 409);
		const paar = nachbarn(eigene_adressen(), 'kvit', 'styr').find((n) => n.dort === z.url);
		if (!paar) throw new EingabeFehler('Diese Adresse kennt Kvit nicht.', 403);
		try {
			await vorstellen(z, paar.eigene);
		} catch (f) {
			if (!(f instanceof StyrFehler)) throw f;
			throw new EingabeFehler(f.status ? f.message : 'Kvit erreicht Styr unter dieser Adresse nicht.', 422);
		}
		await sichern(z, von);
	});

/**
 * Umgekehrt: Styr hat hier angeklopft, und jemand hat „Erlauben“ getippt. Für den Schlüssel vom Klopfen gibt Styr Kvit seinen eigenen. Kam Styr
 * inzwischen auf dem anderen Weg herein, weil beide zugleich tippten, bleibt es dabei.
 */
export const styr_eintauschen = ({ url, schluessel, eigene, davor }: Einlass, von: string): Promise<{ gegenseitig: true } | { gegenseitig: false; grund: string }> =>
	der_reihe_nach(async () => {
		const da = await styr_zugang();
		if (da && da.schluessel !== davor) return da.url === url ? { gegenseitig: true as const } : { gegenseitig: false as const, grund: 'Kvit wurde inzwischen mit einem anderen Styr verbunden.' };
		try {
			const r = await ruf<{ schluessel?: unknown }>({ url, schluessel }, 'POST', '/api/v1/verbund', { app: 'kvit', url: eigene, link: im_browser(), version: VERSION, brauche_schluessel: true }, 8000);
			if (!ist_schluessel(r.schluessel)) throw new StyrFehler(NICHT_DA, 0);
			const neu = { url, schluessel: r.schluessel };
			// Hat drüben jemand im selben Augenblick abgebrochen, gilt er schon nicht mehr.
			if (await abgelaufen(neu)) return { gegenseitig: false, grund: 'Styr hat es zurückgenommen.' };
			await sichern(neu, von);
			return { gegenseitig: true };
		} catch (f) {
			if (!(f instanceof StyrFehler)) throw f;
			return { gegenseitig: false, grund: f.status ? f.message : 'Styr antwortet nicht.' };
		}
	});

/** So viele Millisekunden nach dem vorigen Versuch meldet Kvit sich noch einmal ab. */
export const ABMELDEN = { nochmal: [2000, 8000, 30_000, 120_000, 600_000] };
/**
 * Styr soll wissen, dass getrennt ist: Sonst stünde Kvit dort weiter, und der Schlüssel gälte noch. Startet es gerade neu, klappt es ein wenig
 * später. Hat jemand Kvit inzwischen mit demselben Schlüssel wieder verbunden, bleibt es dabei.
 */
async function abmelden(z: Zugang, mal = 0): Promise<void> {
	if ((await styr_zugang())?.schluessel === z.schluessel) return;
	try {
		await ruf(z, 'DELETE', '/api/v1/verbund/kvit', undefined, 5000);
	} catch (f) {
		console.warn('[styr] weiß nichts vom Trennen:', (f as Error).message);
		const nein = (f as StyrFehler).abgelehnt && (f as StyrFehler).von_styr;
		if (mal < ABMELDEN.nochmal.length && !nein) setTimeout(() => void der_reihe_nach(() => abmelden(z, mal + 1)), ABMELDEN.nochmal[mal]).unref();
	}
}

/** Erst hier, dann dort. `nur`: Es geht um die Verbindung zu dieser Adresse, mit `schluessel` um genau diese. */
export const styr_trennen = (nur?: Welche): Promise<void> =>
	der_reihe_nach(async () => {
		const da = await styr_zugang();
		if (!da || (nur && (da.url !== nur.url || (nur.schluessel && da.schluessel !== nur.schluessel)))) return;
		await loeschen(da);
		await abmelden(da);
	});

/** Kennt Styr diesen Schlüssel nicht mehr? Nur wenn es das selbst sagt. Antwortet niemand oder ein Proxy, heißt das nichts. */
const abgelaufen = (z: Zugang) => ruf(z, 'GET', '/api/v1/info', undefined, GEDULD_MS).then(() => false, (f) => f instanceof StyrFehler && f.status === 401 && f.von_styr);

let sieht_nach: Promise<void> | undefined;
let noch_einmal = false;
/** So viel Zeit liegt mindestens zwischen zwei Nachfragen, denn winken kann jeder im Netz. */
export const WINK = { pause: 1000 };
let zuletzt_gefragt = -Infinity;
/**
 * Gilt die Verbindung noch? Wenn nicht, hat dort jemand getrennt oder den Schlüssel widerrufen, und sie endet auch hier. Kvit sieht nach, wenn
 * Styr winkt (`DELETE /api/v1/verbund/styr`) und wenn jemand die Einstellungen öffnet. Winkt es, während es schon nachsieht, sieht es danach noch
 * einmal nach: Die Antwort von eben war vielleicht zu früh.
 */
export function styr_nachsehen(): Promise<void> {
	if (sieht_nach) noch_einmal = true;
	return (sieht_nach ??= (async () => {
		do {
			const noch = zuletzt_gefragt + WINK.pause - performance.now();
			if (noch > 0 && (await styr_zugang())) await new Promise((weiter) => setTimeout(weiter, noch));
			noch_einmal = false;
			await der_reihe_nach(async () => {
				const da = await styr_zugang();
				if (!da) return;
				const tot = await abgelaufen(da);
				zuletzt_gefragt = performance.now();
				if (tot) await loeschen(da);
			});
		} while (noch_einmal);
	})().finally(() => (sieht_nach = undefined)));
}
