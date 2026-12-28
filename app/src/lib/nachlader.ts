/**
 * Wann die Seite ihre Daten neu holt: nach eigenem Abhaken, auf eine
 * Live-Meldung und wenn sie eine Weile nicht zuhören konnte.
 *
 * Immer eins nach dem anderen. SvelteKit verwirft ein laufendes Nachladen,
 * sobald das nächste beginnt, und die abgehakte Zeile ginge erst mit dem letzten.
 *
 * Hakt man selbst etwas ab, lädt Kvit nach, und kurz darauf meldet `/live`
 * dieselbe Änderung noch einmal. Jede Meldung trägt deshalb eine Nummer, und
 * jede Seite bringt die mit, die ihre Daten schon kennen (server/live.ts). Nur
 * was darüber hinausgeht, lädt noch einmal. So geht auch nichts verloren, was
 * jemand anderes im selben Moment tut: Das hat eine höhere Nummer. Ebenso, wenn
 * eine andere Seite mit Daten ankommt, die vor der letzten Meldung losgingen.
 *
 * Scheitert es, bleibt die Seite, wie sie ist (lib/still.ts), und Kvit versucht
 * es weiter, bis Frisches da ist.
 *
 * Ohne SvelteKit, damit es sich prüfen lässt; verdrahtet in lib/nachladen.ts.
 */

/** Was kurz nacheinander gemeldet wird, holt ein Nachladen. */
const SAMMELN_MS = 150;
/** Länger hält ein eigener Auftrag eine Meldung nicht auf: Vielleicht hängt er, und die Meldung ist von jemand anderem. Aber lange genug, um mehrere Belege nacheinander abzuhaken, ohne dass die Zeilen dazwischen rücken. */
const EIGENES_MS = 6000;
/** Kam nichts Frisches an, so bald noch einmal. */
const NOCHMAL_MS = 3000;
/** So oft höchstens nacheinander, ohne dass die Daten weiterkommen, etwa weil die Sitzung vorbei ist. */
const VERSUCHE = 3;
/** Länger hält auch `nicht_vor` keins auf. */
const HOECHSTENS_MS = 30_000;

const pause = (ms: number) => new Promise<void>((weiter) => setTimeout(weiter, ms));

export type Nachlader = ReturnType<typeof nachlader>;

export function nachlader({ laden, stand, lauf, sichtbar, nicht_vor = () => 0 }: {
	/** Holt die Daten. `true`: Sie stehen frisch da. Kommt immer zum Ende, mit `abbruch` gleich. */
	laden: (abbruch: AbortSignal) => Promise<boolean>;
	/** Bis zu welcher Meldung die gezeigten Daten reichen. */
	stand: () => number;
	/** Welcher Lauf des Servers dabei gezählt hat. */
	lauf: () => string | undefined;
	/** Wartet, bis die App wieder zu sehen ist. */
	sichtbar: () => Promise<void>;
	/** Vorher beginnt keins (nach `performance.now()`): Mitten im Abhaken rückten sonst die Zeilen. */
	nicht_vor?: () => number;
}) {
	/** Die höchste Nummer, von der diese Seite gehört hat. */
	let gemeldet = 0;
	/** Laden, egal welche Nummer. */
	let muss = false;
	let laeuft: Promise<boolean> | null = null;
	let naechstes: Promise<boolean> | null = null;
	let halt: AbortController | undefined;
	/** Das wievielte zuletzt begann. */
	let nr = 0;
	/** Wer auf Frisches wartet, und ab dem wievielten es für ihn frisch ist. */
	const wartende = new Map<() => void, number>();
	const eigene = new Set<Promise<unknown>>();
	let wartet = false;
	/** Die App kam eben nach vorn: nicht erst ruhen. */
	let eilig = false;
	/** Bis dahin beginnt das nächste, auch wenn immer noch jemand abhakt. */
	let spaetestens = Infinity;
	/** Und nur bis dahin lässt sich das laufende anhalten. */
	let frist = 0;
	/** Beendet die Ruhe vor dem nächsten Versuch. */
	let weiter: (() => void) | undefined;

	/** Die Seite zeigt etwas von vor der letzten Meldung. */
	const veraltet = () => gemeldet > stand();
	const noetig = () => muss || veraltet();

	function frisch_bis(n: number) {
		for (const [fertig, ab] of wartende) {
			if (ab > n) continue;
			wartende.delete(fertig);
			fertig();
		}
	}
	const ruhe = (ms: number) =>
		new Promise<void>((fertig) => {
			const uhr = setTimeout(() => weiter?.(), ms);
			weiter = () => {
				clearTimeout(uhr);
				weiter = undefined;
				fertig();
			};
		});

	/** Gleich neu holen. Läuft schon eins, begann es vielleicht vor der Änderung: Danach kommt dann noch eins, für alle zusammen, die so lange warten. */
	function jetzt(bis = performance.now() + HOECHSTENS_MS): Promise<boolean> {
		spaetestens = Math.min(spaetestens, bis);
		return (naechstes ??= (async () => {
			await laeuft;
			for (let rest; (rest = Math.min(nicht_vor(), spaetestens) - performance.now()) > 0; ) await pause(Math.min(rest, 100));
			naechstes = null;
			[frist, spaetestens] = [spaetestens, Infinity];
			muss = false;
			const n = ++nr;
			const { signal } = (halt = new AbortController());
			const dieses: Promise<boolean> = laden(signal)
				// Abgebrochen ist nie frisch, auch wenn sich etwas tat: Dann kam eine andere Seite dazwischen, vielleicht mit älteren Daten.
				.then((kam) => kam && !signal.aborted, () => false)
				.finally(() => {
					if (laeuft === dieses) laeuft = null;
				});
			laeuft = dieses;
			const frisch = await dieses;
			if (frisch) frisch_bis(n);
			else {
				muss = true;
				// Ein eigener Auftrag wartet jetzt selbst darauf und hält nichts mehr auf.
				eigene.clear();
				void bald(NOCHMAL_MS);
			}
			return frisch;
		})());
	}

	async function bald(nach: number) {
		if (wartet) return;
		wartet = true;
		let bis = performance.now() + HOECHSTENS_MS;
		// Kommt die App nach vorn, zählt jeder Augenblick.
		if (nach) await ruhe(nach);
		for (let mal = 0; noetig() && mal < VERSUCHE; ) {
			await sichtbar();
			// Ein eigener Auftrag lädt gleich selbst nach.
			if (eigene.size) await Promise.race([Promise.allSettled(eigene), pause(EIGENES_MS)]);
			// Wartet schon eins, gilt für beide die frühere Frist.
			await (naechstes ? jetzt(bis) : laeuft);
			if (!noetig()) break;
			eilig = false;
			const vorher = stand();
			if (await jetzt(bis)) mal = stand() === vorher ? mal + 1 : 0;
			else if (!eilig) await ruhe(NOCHMAL_MS);
			bis = performance.now() + HOECHSTENS_MS;
		}
		wartet = false;
	}

	/** Jetzt gleich, nicht erst nach der Ruhe zwischen zwei Versuchen. */
	function sofort() {
		eilig = true;
		void bald(0);
		weiter?.();
	}

	return {
		/** Einmal. `false`: Es kam nichts Frisches an, dann versucht Kvit es von selbst weiter. */
		jetzt: () => jetzt(),
		/** Es soll jetzt nichts rücken: Was gerade lädt, beginnt von vorn, sobald `nicht_vor` es zulässt, spätestens zu seiner Frist. */
		anhalten() {
			if (!laeuft || performance.now() >= frist) return;
			halt?.abort();
			void jetzt(frist);
		},
		/** Löst sich ein, sobald die Seite zeigt, was jetzt gilt, und sei es erst beim fünften Versuch oder auf einer anderen Seite. */
		frisch: () =>
			new Promise<void>((fertig) => {
				wartende.set(fertig, nr + 1);
				void jetzt();
			}),
		/** Eine andere Seite ist da, mit eigenen Daten. */
		gewechselt() {
			if (!veraltet()) frisch_bis(Infinity);
			if (noetig()) sofort();
		},
		/**
		 * Der Server meldet eine Änderung, oder sagt beim Verbinden, wie weit er
		 * ist. Nach einem Neustart zählt er neu, vielleicht von weiter unten. Dann
		 * sagt der Vergleich nichts, und auch nicht, wenn er gar keine Nummer nennt.
		 */
		gemeldet(nummer?: number, von?: string) {
			if (nummer === undefined || von !== lauf()) {
				muss = true;
				gemeldet = 0;
			}
			gemeldet = Math.max(gemeldet, nummer ?? 0);
			if (noetig()) void bald(SAMMELN_MS);
		},
		/** Eine Weile hat niemand zugehört, oder der Tag hat gewechselt. Was davor begann, kommt vielleicht nie an. */
		verpasst() {
			muss = true;
			if (laeuft) spaetestens = Math.min(spaetestens, frist);
			halt?.abort();
			sofort();
		},
		/** Solange der Auftrag läuft, warten Meldungen kurz auf ihn. */
		waehrend<T>(auftrag: Promise<T>): Promise<T> {
			eigene.add(auftrag);
			void auftrag.catch(() => undefined).then(() => eigene.delete(auftrag));
			return auftrag;
		}
	};
}
