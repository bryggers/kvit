/**
 * Die offene Leitung zum Server (`/live`). Sie sagt Bescheid, wenn etwas
 * anders ist, und kommt von selbst wieder:
 *
 * - Antwortet der Server mit einem Fehler, etwa beim Neustart oder vom Proxy
 *   davor, gibt der Browser eine `EventSource` für immer auf. Kvit fragt
 *   dann alle paar Sekunden nach und verbindet neu.
 * - Friert iOS die App im Hintergrund ein oder wechselt das Netz, ist die
 *   Leitung tot, ohne dass es jemand sagt. Deshalb schickt der Server alle
 *   25 Sekunden ein Lebenszeichen; bleibt es aus, wird neu verbunden.
 * - Hängt die Verbindung, etwa weil das VPN aus ist, kommt nicht einmal ein
 *   Fehler. Sie gilt deshalb erst als offen, wenn der Server sich meldet.
 * - Im Hintergrund sieht niemand zu. Nach kurzer Schonzeit ruht alles: keine
 *   Leitung, keine Uhr, keine Nachfragen. Kommt die App nach vorn, verbindet
 *   sie sich neu und lädt einmal alles.
 *
 * Neu geladen wird erst, wenn die Leitung steht. Vorher scheiterte es auch.
 */
import { tag_schluessel } from './zeit';

/** Ohne Lebenszeichen so lange, gilt die Leitung als tot. */
const STILLE_MS = 60_000;
/** So lange braucht das nächste Lebenszeichen höchstens. Fehlt es nach einem kurzen Blick woandershin, wird gleich neu verbunden. */
const PULS_MS = 30_000;
const NOCHMAL_MS = 3000;
/** So lange darf sie weg sein, bevor es dasteht: Kommt die App aus dem Hintergrund, verbindet sie sich neu, und das Band blitzte sonst jedes Mal kurz auf. */
const WACKLER_MS = 5000;
/** So lange bleibt sie im Hintergrund noch stehen. Wer nur kurz in die Mitteilungen sieht, braucht keine neue. */
const SCHONZEIT_MS = 3000;

/**
 * Aus `onMount` oder einem Effekt. Gibt das Aufräumen zurück. `gemeldet`: Der
 * Server nennt die Nummer seiner letzten Meldung und welcher Lauf zählt, bei
 * jeder Änderung und beim Verbinden. `verpasst`: Es ist auf jeden Fall neu zu laden.
 */
export function leitung({ gemeldet, verpasst, steht }: { gemeldet: (nummer?: number, lauf?: string) => void; verpasst: () => void; steht: (ja: boolean) => void }): () => void {
	let quelle: EventSource | undefined;
	let zuletzt = Date.now();
	let takt: ReturnType<typeof setInterval> | undefined;
	let nochmal: ReturnType<typeof setTimeout> | undefined;
	let ausfall: ReturnType<typeof setTimeout> | undefined;
	let schonzeit: ReturnType<typeof setTimeout> | undefined;
	/** Die laufende Nachfrage. Wer neu verbindet, hält sie an: Zwei nebeneinander ersetzten sonst die heile Leitung. */
	let frage: AbortController | undefined;
	/** Im Hintergrund, nichts läuft. */
	let ruht = false;
	/** Sobald sie wieder steht, einmal alles laden. */
	let alles = false;
	/** Der Tag, von dem „heute“ und „morgen“ auf der Seite ausgehen. */
	let tag = tag_schluessel(new Date());

	function kommt_wieder() {
		clearTimeout(ausfall);
		ausfall = undefined;
		steht(true);
	}
	const wackelt = () => (ausfall ??= setTimeout(() => steht(false), WACKLER_MS));

	function oeffnen() {
		clearTimeout(nochmal);
		frage?.abort();
		quelle?.close();
		const q = (quelle = new EventSource('/live'));
		zuletzt = Date.now();
		wackelt();
		const lebt = () => {
			zuletzt = Date.now();
			kommt_wieder();
			const heute = tag_schluessel(new Date());
			if (!alles && heute === tag) return;
			alles = false;
			tag = heute;
			verpasst();
		};
		const nummer = (e: Event) => {
			lebt();
			const { stand, lauf } = JSON.parse((e as MessageEvent<string>).data) as { stand?: number; lauf?: string };
			gemeldet(stand, lauf);
		};
		q.onopen = lebt;
		q.addEventListener('puls', lebt);
		// Gleich nach dem Verbinden. So weiß die Seite, ob sie etwas verpasst hat, seit ihre Daten kamen.
		q.addEventListener('stand', nummer);
		q.addEventListener('aenderung', nummer);
		q.onerror = () => {
			if (q !== quelle) return;
			wackelt();
			if (q.readyState === EventSource.CLOSED) nochmal = setTimeout(() => void nachfragen(), NOCHMAL_MS);
		};
	}

	/** Ist der Server wieder da? Eine `EventSource` verrät nicht, warum sie zu ist. 401 heißt: Die Sitzung ist vorbei, neu laden führt zur Anmeldung. */
	async function nachfragen() {
		const halt = (frage = new AbortController());
		const status = await fetch('/live', { signal: halt.signal, cache: 'no-store' }).then((r) => r.status, () => 0);
		// Inzwischen neu verbunden, oder die Seite ist weg.
		if (halt.signal.aborted) return;
		halt.abort();
		if (status === 200) oeffnen();
		else if (status === 401) verpasst();
		else nochmal = setTimeout(() => void nachfragen(), NOCHMAL_MS);
	}

	function anfangen() {
		oeffnen();
		takt = setInterval(() => {
			if (document.visibilityState === 'visible' && Date.now() - zuletzt > STILLE_MS) oeffnen();
		}, 10_000);
	}
	function aufhoeren() {
		clearInterval(takt);
		clearTimeout(nochmal);
		clearTimeout(ausfall);
		ausfall = undefined;
		clearTimeout(schonzeit);
		frage?.abort();
		quelle?.close();
		quelle = undefined;
	}

	anfangen();
	let versteckt = 0;
	const sicht = () => {
		clearTimeout(schonzeit);
		if (document.visibilityState === 'hidden') {
			versteckt = Date.now();
			schonzeit = setTimeout(() => {
				ruht = true;
				aufhoeren();
			}, SCHONZEIT_MS);
			return;
		}
		// Nur kurz weg, und sie steht noch. Hielt iOS die App an, ehe die Schonzeit um war, sagt das nur die Uhr.
		const jetzt = Date.now();
		if (!ruht && jetzt - versteckt < SCHONZEIT_MS && jetzt - zuletzt < PULS_MS && quelle?.readyState === EventSource.OPEN) return;
		ruht = false;
		alles = true;
		// Die Wartezeit fürs Band beginnt von vorn.
		kommt_wieder();
		aufhoeren();
		anfangen();
	};
	const netz = () => {
		if (!ruht) oeffnen();
	};
	document.addEventListener('visibilitychange', sicht);
	window.addEventListener('online', netz);
	return () => {
		aufhoeren();
		document.removeEventListener('visibilitychange', sicht);
		window.removeEventListener('online', netz);
	};
}
