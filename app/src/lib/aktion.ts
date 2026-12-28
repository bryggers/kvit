/**
 * Eine Formular-Aktion von SvelteKit aus Code aufrufen (Wischen,
 * Rückgängig), ohne Formular auf der Seite. Antwortet mit den Daten der
 * Aktion oder mit der Fehlermeldung, die sie mit `fail()` gab.
 */
import { deserialize } from '$app/forms';
import { erreichbar } from './erreichbar';
import { NICHT_ERREICHT } from './netz';

/**
 * So lange darf eine Antwort dauern. Meist ist sie in einem Augenblick da,
 * trödelt Paperless, drei Sekunden später (server/dokumente.ts). Danach
 * hängt der Aufruf, und der Haken stünde für immer unbestätigt da.
 */
export const FRIST_MS = 8000;
/** Was länger dauern darf, fragt so oft nach, ob der Server überhaupt da ist. Ist er weg, etwa weil das VPN aus ist, hört es auf. */
const NACHSEHEN_MS = 8000;

/**
 * `netz` heißt: Es kam keine Antwort. Neu laden ginge vielleicht genauso
 * wenig (lib/nachladen.ts), und ob es ankam, weiß nur der Server. Deshalb erst
 * nachlesen und nie von selbst ein zweites Mal schicken (lib/abhaken.ts).
 */
export type Ergebnis<T> = { ok: true; daten: T } | { ok: false; fehler: string; netz: boolean; status?: number };

/** `felder` als `FormData`, wenn Dateien dabei sind. */
export async function aktion<T = Record<string, unknown>>(ziel: string, felder: Record<string, string> | FormData, frist = FRIST_MS): Promise<Ergebnis<T>> {
	const form = felder instanceof FormData ? felder : new FormData();
	if (form !== felder) for (const [k, v] of Object.entries(felder)) form.set(k, v);
	const halt = new AbortController();
	const ende = setTimeout(() => halt.abort(), frist);
	const nachsehen = setInterval(() => void erreichbar().then((da) => da || halt.abort()), NACHSEHEN_MS);
	try {
		const antwort = await fetch(ziel, {
			method: 'POST',
			body: form,
			headers: { 'x-sveltekit-action': 'true' },
			signal: halt.signal
		});
		const r = deserialize(await antwort.text());
		if (r.type === 'success') return { ok: true, daten: (r.data ?? {}) as T };
		if (r.type === 'failure') return { ok: false, fehler: String(r.data?.fehler ?? 'Das ging nicht.'), netz: false, status: r.status };
		// Ohne Sitzung antwortet hooks.server.ts selbst, mit einem Satz statt einem Ergebnis. Sonst ist es ein Proxy davor, und der weiß nicht, ob es ankam.
		if (r.type !== 'error' && antwort.status >= 500) return { ok: false, fehler: NICHT_ERREICHT, netz: true };
		return { ok: false, fehler: antwort.status === 401 ? 'Du bist nicht mehr angemeldet.' : 'Das ging nicht.', netz: false };
	} catch {
		return { ok: false, fehler: halt.signal.aborted ? 'Kvit antwortet nicht. Ob es ankam, ist noch unklar.' : NICHT_ERREICHT, netz: true };
	} finally {
		clearTimeout(ende);
		clearInterval(nachsehen);
	}
}
