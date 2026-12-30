/**
 * Mitteilungen aufs Handy (Web Push), an alle Geräte einer Person.
 *
 * Auf dem iPhone entsteht eine Anmeldung erst, wenn Kvit über „Zum
 * Home-Bildschirm“ installiert ist.
 *
 * Kein Aufruf hier wirft nach außen: Ein Lauf darf nicht scheitern, nur
 * weil ein Push-Dienst gerade nicht antwortet. Verloren geht dabei
 * nichts, das Dokument steht unter „Neu“, bis es jemand gesehen hat.
 */
import { and, eq, gt, inArray, sql } from 'drizzle-orm';
import { in_ruhe } from '#lib/zeit';
import { sendNotification, setVapidDetails, WebPushError } from 'web-push';
import { VAPID_PRIVATE_KEY, VAPID_SUBJECT } from '$app/env/private';
import { VAPID_PUBLIC_KEY } from '$app/env/public';
import { db } from './db';
import { pushAnmeldung, type PushAnmeldung } from './db/schema';
import { fertig, gemeldet, geraet_weg, type Fertig } from './zuletzt';

/** Ohne alle drei Werte gibt es keine Mitteilungen. */
export function push_bereit(): boolean {
	return Boolean(VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY && VAPID_SUBJECT);
}

let eingerichtet = false;
function einrichten(): boolean {
	if (!push_bereit()) return false;
	if (!eingerichtet) {
		setVapidDetails(VAPID_SUBJECT!, VAPID_PUBLIC_KEY!, VAPID_PRIVATE_KEY!);
		eingerichtet = true;
	}
	return true;
}

export type Mitteilung = {
	titel: string;
	text?: string;
	/** Wohin ein Tipp auf die Mitteilung führt. */
	pfad?: string;
	/** Gleiche Marke ersetzt die vorige Mitteilung (Service Worker, `tag`). */
	marke?: string;
	/** Zahl am App-Symbol. */
	zahl?: number;
	/** Dokumente, deren Mitteilungen noch gelten. Alle anderen nimmt das Gerät bei der Gelegenheit weg. */
	gilt?: number[];
};

/** Wie viele Geräte angemeldet sind, für die Metriken. */
export async function geraete_zahl(): Promise<number> {
	if (!push_bereit()) return 0;
	return db.$count(pushAnmeldung);
}

/**
 * Danach gilt der Push-Dienst als verstummt. Reißt die Verbindung mitten in
 * seiner Antwort ab, meldet `web-push` nie wieder etwas, auch das eigene
 * `timeout` greift dann nicht. Der Lauf in takt.ts wartete darauf für immer,
 * und Kvit läse und meldete nichts mehr, bis es jemand neu startet.
 */
const GEDULD_MS = 8000;
/** So lange bis zum zweiten Versuch, wenn der Push-Dienst nur kurz nicht konnte. */
const PAUSE_MS = 500;

/** Drei Tage: Auch nach einem Wochenende ohne Netz soll noch ankommen, was zu tun ist. */
const BLEIBT = { TTL: 3 * 24 * 3600, urgency: 'normal' } as const;
/** Danach steht die Frage in Kvit auch nicht mehr da. */
const FRAGE = { TTL: 270, urgency: 'high' } as const;

async function senden(g: PushAnmeldung, nutzlast: string, wie: typeof BLEIBT | typeof FRAGE) {
	let uhr: NodeJS.Timeout | undefined;
	const zu_lange = new Promise<never>((_, nein) => (uhr = setTimeout(() => nein(new Error('Der Push-Dienst antwortet nicht.')), GEDULD_MS)));
	const antwort = sendNotification(
		{ endpoint: g.endpunkt, keys: { p256dh: g.p256dh, auth: g.auth } },
		nutzlast,
		{ timeout: GEDULD_MS, ...wie }
	);
	await Promise.race([antwort, zu_lange]).finally(() => clearTimeout(uhr));
}

/** Überlastet, gestört oder die Leitung gerissen: Gleich noch einmal, dann geht es meist. Wer gar nicht antwortet, hat schon lange genug aufgehalten. */
const nur_kurz = (f: unknown) => (f instanceof WebPushError ? f.statusCode === 429 || f.statusCode >= 500 : typeof (f as { code?: unknown } | null)?.code === 'string');

async function an_geraet(g: PushAnmeldung, m: Fertig, wie: typeof BLEIBT | typeof FRAGE = BLEIBT): Promise<boolean> {
	try {
		await senden(g, m.inhalt, wie).catch(async (f) => {
			if (!nur_kurz(f)) throw f;
			await new Promise((weiter) => setTimeout(weiter, PAUSE_MS));
			await senden(g, m.inhalt, wie);
		});
		// Eine Frage steht in Kvit von selbst da. Nachzureichen ist sie nicht (lib/angetippt.ts).
		if (wie !== FRAGE) gemeldet(g.endpunkt, m);
		await db
			.update(pushAnmeldung)
			.set({ zuletztBenutztAm: new Date(), letzterFehler: null })
			.where(eq(pushAnmeldung.id, g.id));
		return true;
	} catch (fehler) {
		const code = fehler instanceof WebPushError ? fehler.statusCode : 0;
		if (code === 404 || code === 410) {
			// Die Anmeldung ist tot: vom Home-Bildschirm geworfen oder vom
			// Browser aufgeräumt. Sonst sammeln sich Leichen.
			await db.delete(pushAnmeldung).where(eq(pushAnmeldung.id, g.id)).catch(() => undefined);
			geraet_weg(g.endpunkt);
			console.warn(`[push] Anmeldung ${g.geraetename ?? g.id} ist abgelaufen, entfernt.`);
		} else {
			// `web-push` sagt nur „unexpected response code“. Woran es lag, steht in der Antwort, bei Apple etwa BadJwtToken.
			const text = fehler instanceof WebPushError ? `Antwort ${code} ${String(fehler.body ?? '').replace(/[\p{C}\s]+/gu, ' ').slice(0, 200)}`.trim() : fehler instanceof Error ? fehler.message : String(fehler);
			console.error(`[push] an ${g.geraetename ?? g.id} fehlgeschlagen:`, text);
			await db
				.update(pushAnmeldung)
				.set({ letzterFehler: `${new Date().toISOString()} ${text}`.slice(0, 300) })
				.where(eq(pushAnmeldung.id, g.id))
				.catch(() => undefined);
		}
		return false;
	}
}

/** Schickt eine Mitteilung an alle Geräte einer Person. Geräte in der Nachtruhe zählen mit und bekommen morgens eine Zusammenfassung. */
export async function an_person(benutzer_id: string, mitteilung: Mitteilung, jetzt = new Date()): Promise<number> {
	if (!einrichten()) return 0;
	const alle = await db.select().from(pushAnmeldung).where(eq(pushAnmeldung.benutzerId, benutzer_id));
	const ruhend = alle.filter((g) => in_ruhe(g.ruheVon, g.ruheBis, jetzt)).map((g) => g.id);
	if (ruhend.length) await db.update(pushAnmeldung).set({ ruheVerpasst: sql`${pushAnmeldung.ruheVerpasst} + 1` }).where(inArray(pushAnmeldung.id, ruhend));
	const m = fertig(mitteilung);
	const ergebnisse = await Promise.all(alle.filter((g) => !ruhend.includes(g.id)).map((g) => an_geraet(g, m)));
	return ergebnisse.filter(Boolean).length;
}

/**
 * Eine Frage, die nur ein paar Minuten gilt, etwa beim Anklopfen (klopfen.ts). In der Nachtruhe bleibt sie weg und zählt auch morgens nicht als
 * verpasst. `trotz_ruhe`: Die Person sitzt davor und wartet darauf. Gibt zurück, auf wie vielen Geräten sie ankam.
 */
export async function kurze_frage(benutzer_id: string, mitteilung: Mitteilung, { trotz_ruhe = false } = {}): Promise<number> {
	if (!einrichten()) return 0;
	const alle = await db.select().from(pushAnmeldung).where(eq(pushAnmeldung.benutzerId, benutzer_id));
	const m = fertig(mitteilung);
	return (await Promise.all(alle.filter((g) => trotz_ruhe || !in_ruhe(g.ruheVon, g.ruheBis, new Date())).map((g) => an_geraet(g, m, FRAGE)))).filter(Boolean).length;
}

/** Probe aus den Einstellungen, auch in der Nachtruhe. */
export async function probe(benutzer_id: string): Promise<number> {
	if (!einrichten()) return 0;
	const geraete = await db.select().from(pushAnmeldung).where(eq(pushAnmeldung.benutzerId, benutzer_id));
	const probe: Mitteilung = { titel: 'Probe', text: 'Neue Dokumente kommen auf diesem Weg an.', pfad: '/neu', marke: 'probe' };
	const m = fertig(probe);
	return (await Promise.all(geraete.map((g) => an_geraet(g, m)))).filter(Boolean).length;
}

/**
 * Ende der Nachtruhe: Wer in der Nacht etwas verpasst hat, bekommt eine
 * Zusammenfassung. Läuft jede Minute (takt.ts); am Tag tut es nichts.
 */
export async function nachtruhe_pruefen(jetzt = new Date()) {
	if (!einrichten()) return;
	const offen = await db.select().from(pushAnmeldung).where(gt(pushAnmeldung.ruheVerpasst, 0));
	for (const g of offen) {
		if (in_ruhe(g.ruheVon, g.ruheBis, jetzt)) continue;
		const n = g.ruheVerpasst;
		// Erst zurücksetzen: Eine Zusammenfassung lieber verlieren als doppelt schicken.
		const [frei] = await db
			.update(pushAnmeldung)
			.set({ ruheVerpasst: 0 })
			.where(and(eq(pushAnmeldung.id, g.id), eq(pushAnmeldung.ruheVerpasst, n)))
			.returning({ id: pushAnmeldung.id });
		if (!frei) continue;
		const nutzlast: Mitteilung = { titel: 'Während der Nachtruhe', text: n === 1 ? 'Eine Mitteilung kam leise an.' : `${n} Mitteilungen kamen leise an.`, pfad: '/', marke: 'nachtruhe' };
		await an_geraet(g, fertig(nutzlast));
	}
}
