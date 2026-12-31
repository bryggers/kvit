/**
 * Zahlen über Kvit selbst, im Textformat von Prometheus. Nur Zahlen,
 * keine Inhalte. Kvit schickt sie jede Minute an `METRIK_URL`
 * (VictoriaMetrics nimmt das so), Prometheus holt sie sich unter /metrics.
 */
import { sql } from 'drizzle-orm';
import { METRIK_URL } from '$app/env/private';
import { tag_schluessel } from '#lib/zeit';
import { db } from './db';
import { dokument } from './db/schema';
import { ist_offen, vorhanden } from './dokumente';
import { verbrauch } from './lesen/ki';
import { melden } from './live';
import { geraete_zahl } from './push';

/** Wann Paperless zuletzt geantwortet hat, und warum gerade nicht. */
const stand = { am: null as Date | null, fehler: null as string | null, /** Paperless antwortet, nimmt aber den Token nicht mehr an. */ abgewiesen: false };
export function paperless_stand(gut?: boolean, fehler: string | null = null, status = 0) {
	const vorher = stand.fehler !== null;
	if (gut === true) Object.assign(stand, { am: new Date(), fehler: null, abgewiesen: false });
	// Ohne `detail` weist nicht Paperless ab, sondern etwas davor (paperless.ts › befund_deuten).
	if (gut === false) Object.assign(stand, { fehler, abgewiesen: status === 401 && /"detail"/.test(fehler ?? '') });
	// „Paperless antwortet nicht“ steht auf den offenen Seiten, und dort soll es auch wieder verschwinden.
	if ((stand.fehler !== null) !== vorher) melden();
	return { ...stand };
}

/** Warum eine Seite gerade leer bleibt. Mit einem widerrufenen Token hilft Warten nicht. */
export const paperless_weg = () => (stand.abgewiesen ? 'Paperless kennt den Token von Kvit nicht mehr.' : 'Paperless antwortet gerade nicht.');

export async function metriken_text(jetzt = new Date()): Promise<string> {
	const heute = tag_schluessel(jetzt);
	const [z] = await db
		.select({
			neu: sql<number>`count(*) filter (where ${dokument.eingang})::int`,
			offen: sql<number>`count(*) filter (where ${ist_offen})::int`,
			ueberfaellig: sql<number>`count(*) filter (where ${ist_offen} and ${dokument.faellig} < ${heute})::int`,
			wartet: sql<number>`count(*) filter (where ${dokument.stand} = 'wartet')::int`,
			ungelesen: sql<number>`count(*) filter (where ${dokument.stand} = 'ungelesen' and ${dokument.eingang})::int`
		})
		.from(dokument)
		.where(vorhanden);
	const satz = (name: string, art: 'gauge' | 'counter', hilfe: string, werte: [string, number][]) =>
		[`# HELP ${name} ${hilfe}`, `# TYPE ${name} ${art}`, ...werte.map(([l, w]) => `${name}${l} ${w}`)].join('\n');
	return (
		[
			satz('kvit_dokumente', 'gauge', 'Dokumente nach Stand: neu, offen, ueberfaellig, wartet, ungelesen', Object.entries(z).map(([k, n]) => [`{stand="${k}"}`, n])),
			satz('kvit_geraete', 'gauge', 'Geraete, die fuer Mitteilungen angemeldet sind', [['', await geraete_zahl()]]),
			satz('kvit_paperless_zeitstempel', 'gauge', 'Wann Paperless zuletzt geantwortet hat, in Sekunden seit 1970', [['', Math.floor((stand.am?.getTime() ?? 0) / 1000)]]),
			satz('kvit_ki_anfragen_total', 'counter', 'Mit KI gelesene Dokumente seit dem Start', [['', verbrauch.anfragen]]),
			satz('kvit_ki_tokens_total', 'counter', 'Tokens an und von der KI seit dem Start', [['{richtung="hinein"}', verbrauch.hinein], ['{richtung="heraus"}', verbrauch.heraus]]),
			satz('kvit_metriken_zeitstempel', 'gauge', 'Wann diese Zahlen entstanden, in Sekunden seit 1970', [['', Math.floor(jetzt.getTime() / 1000)]])
		].join('\n') + '\n'
	);
}

/** `http://name:passwort@server/…` nimmt `fetch` nicht an und schriebe das Passwort in seine Fehlermeldung. */
export function metrik_ziel(adresse: string): { url: string; kopf: Record<string, string> } {
	const u = new URL(adresse);
	// Ein loses % ist keine Kodierung, dann gilt es, wie es dasteht.
	const wer = [u.username, u.password].map((s) => (/%(?![\da-f]{2})/i.test(s) ? s : decodeURIComponent(s))).join(':');
	u.username = u.password = '';
	return { url: u.href, kopf: wer === ':' ? {} : { authorization: `Basic ${Buffer.from(wer).toString('base64')}` } };
}

export async function metriken_schicken() {
	if (!METRIK_URL) return;
	const { url, kopf } = metrik_ziel(METRIK_URL);
	const r = await fetch(url, { method: 'POST', headers: kopf, body: await metriken_text(), signal: AbortSignal.timeout(5000) });
	if (!r.ok) throw new Error(`Metriken: ${r.status}`);
}
