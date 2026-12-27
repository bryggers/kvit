/**
 * Offene Seiten hören hier zu (`/live`) und laden neu, sobald sich etwas
 * ändert. Ein Prozess, also reicht eine Menge im Speicher. Verpasstes
 * reicht niemand nach; wer sich verbindet, lädt einmal alles.
 */

export type Ereignis = { art: 'aenderung' };

type Hoerer = (e: Ereignis) => void;

const hoerer = new Set<Hoerer>();
/**
 * Zählt jede Meldung. Der Rahmen und jede Seite bringen die Nummer mit, die
 * ihre Daten schon kennen (`load` in routes/), und jede Meldung nennt ihre: So
 * lädt niemand noch einmal, was er eben selbst geändert und schon nachgeladen
 * hat (lib/nachlader.ts). Beginnt bei der Uhrzeit, damit sie nach einem Neustart
 * größer ist als alle davor. Ging die Uhr davor falsch, verrät es `LAUF`.
 */
let nummer = Date.now();
/** Vor der ersten Frage an die Datenbank lesen: Was bis hierher gemeldet ist, steht dann in den Daten. */
export const live_stand = () => nummer;
const LAUF = crypto.randomUUID().slice(0, 8);
/** Was mit jeder Meldung und beim Verbinden hinausgeht, und mit den Daten des Rahmens. */
export const live_nummer = () => ({ stand: nummer, lauf: LAUF });
/** Mit welcher Sitzung ein Strom geöffnet wurde und ob sie noch gilt. `wem: null` endet nur von selbst. */
export type Stromzugang = { wem: string | null; gilt: () => Promise<boolean> };

/** Offene Ströme und womit sie geöffnet wurden. */
const stroeme = new Map<() => void, string | null>();

export const strom_von_sitzung = (hash: string) => `sitzung:${hash}`;

export function anmelden(h: Hoerer): () => void {
	hoerer.add(h);
	return () => hoerer.delete(h);
}

/** Etwas ist anders, bitte neu laden. Erst aufrufen, wenn es in der Datenbank steht: Wer ab jetzt lädt, hält es für enthalten. */
export function melden(e: Ereignis = { art: 'aenderung' }) {
	nummer++;
	for (const h of hoerer) {
		try {
			h(e);
		} catch {
			hoerer.delete(h);
		}
	}
}

/**
 * Ein Strom aus Server-Sent Events. `uebersetzen` macht aus einem Ereignis
 * Name und Nutzlast, `null` lässt es weg. Alle 25 s ein `puls`: Proxys
 * halten die Verbindung sonst für tot, und der Browser merkt an seinem
 * Ausbleiben, dass sie es ist (lib/leitung.ts). Gleich zu Anfang kommt die
 * Nummer der letzten Meldung, damit die Seite weiß, ob sie etwas verpasst hat.
 *
 * Er endet mit der Sitzung, mit der er geöffnet wurde. Ob die noch gilt,
 * fragt er gleich nach dem Eintragen noch einmal: Dazwischen könnte sich
 * jemand abgemeldet haben.
 */
export function ereignisstrom(signal: AbortSignal, { wem, gilt }: Stromzugang, uebersetzen: (e: Ereignis) => { name: string; daten: unknown } | null): Response {
	let aufraeumen = () => {};
	const strom = new ReadableStream<string>({
		start(steuerung) {
			steuerung.enqueue('retry: 5000\n\n');
			const abmelden = anmelden((e) => {
				const x = uebersetzen(e);
				if (x) steuerung.enqueue(`event: ${x.name}\ndata: ${JSON.stringify(x.daten)}\n\n`);
			});
			// Erst zuhören, dann sagen, wie weit es ist: Dazwischen ginge sonst eine Meldung verloren.
			steuerung.enqueue(`event: stand\ndata: ${JSON.stringify(live_nummer())}\n\n`);
			const puls = setInterval(() => {
				try {
					steuerung.enqueue('event: puls\ndata: 1\n\n');
				} catch {
					clearInterval(puls);
				}
			}, 25_000);
			const schliessen = () => {
				aufraeumen();
				try {
					steuerung.close();
				} catch {
					/* schon zu */
				}
			};
			stroeme.set(schliessen, wem);
			aufraeumen = () => {
				abmelden();
				stroeme.delete(schliessen);
				clearInterval(puls);
			};
			signal.addEventListener('abort', schliessen);
			void gilt().then((ja) => ja || schliessen(), schliessen);
		},
		cancel: () => aufraeumen()
	});
	return new Response(strom.pipeThrough(new TextEncoderStream()), {
		headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' }
	});
}

/** Die Sitzung ist weg: Was damit offen ist, endet sofort. */
export function stroeme_schliessen(wem: string) {
	for (const [schliessen, w] of [...stroeme]) if (w === wem) schliessen();
}

/** Dasselbe für gelöschte Zeilen aus `sitzung`. */
export function sitzungen_verstummen(weg: { id: string }[]) {
	for (const s of weg) stroeme_schliessen(strom_von_sitzung(s.id));
}

/** Beim Beenden: Sonst wartet der Server auf offene Ströme. */
export function alle_stroeme_schliessen() {
	for (const s of [...stroeme.keys()]) {
		try {
			s();
		} catch {
			// schon zu
		}
	}
	stroeme.clear();
}
