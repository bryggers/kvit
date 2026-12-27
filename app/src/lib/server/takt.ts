/** Was Kvit von selbst tut, je Prozess ein Satz Zeitgeber. */
import { bons_lesen } from './bons';
import { aufnehmen, felder_nachholen, nachziehen, wartende_lesen } from './dokumente';
import { superuser_merken } from './einrichten';
import { erinnern, erledigte_melden, neue_melden } from './melden';
import { metriken_schicken, paperless_stand } from './metriken';
import { PaperlessFehler } from './paperless';
import { konten_nachziehen } from './paperless_konto';
import { nachtruhe_pruefen } from './push';
import { zugang_bestaetigen, zugang_nummer } from './zugang';

/** Über `globalThis`, damit ein Neuladen in `npm run dev` die alten Zeitgeber anhält, statt sie zu verdoppeln. */
const halter = globalThis as { __kvit_takt?: NodeJS.Timeout[] };
const laufend: NodeJS.Timeout[] = [];

function regelmaessig(was: string, lauf: () => Promise<unknown>, abstand: number, erster = abstand) {
	// Ein Lauf, der länger dauert als sein Abstand, wird nicht überholt.
	let beschaeftigt = false;
	const tun = async () => {
		if (beschaeftigt) return;
		beschaeftigt = true;
		try {
			await lauf();
		} catch (f) {
			console.error(`[${was}] gescheitert:`, (f as Error).message);
		} finally {
			beschaeftigt = false;
		}
	};
	const start = setTimeout(() => void tun(), erster);
	const zeit = setInterval(() => void tun(), abstand);
	for (const t of [start, zeit]) {
		t.unref();
		laufend.push(t);
	}
}

const MINUTE = 60_000;
/** Nach dem Start und dann einmal in der Stunde sieht Kvit jedes Dokument an, das es führt, nicht nur die frischen. */
const ALLES_JEDER = 60;
let laeufe = 0;

/**
 * Ein Lauf: aufnehmen, nachziehen, lesen, Kassenbons, melden. Hakt ein Schritt, laufen
 * die anderen trotzdem: Was gelesen ist, soll auch gemeldet werden. Den Rest
 * holt der nächste Lauf nach.
 */
export async function lauf() {
	const fehler: unknown[] = [];
	const alles = laeufe++ % ALLES_JEDER === 0;
	const nummer = zugang_nummer();
	for (const schritt of [aufnehmen, () => nachziehen(alles), wartende_lesen, () => bons_lesen(), neue_melden, felder_nachholen, () => konten_nachziehen(), () => superuser_merken()]) {
		try {
			await schritt();
		} catch (f) {
			fehler.push(f);
		}
	}
	const gestoert = fehler.find((f) => f instanceof PaperlessFehler);
	// Wechselte unterwegs jemand die Verbindung, galt das vielleicht noch der alten.
	if (nummer === zugang_nummer()) {
		if (gestoert) paperless_stand(false, gestoert.message, gestoert.status);
		else if (fehler.length === 0) {
			paperless_stand(true);
			await zugang_bestaetigen();
		}
	}
	if (fehler.length) throw fehler[0];
}

export function starten() {
	if (laufend.length) return;
	for (const t of halter.__kvit_takt ?? []) clearTimeout(t);
	halter.__kvit_takt = laufend;
	regelmaessig('dokumente', lauf, MINUTE, 3000);
	regelmaessig('erledigt', erledigte_melden, MINUTE, 20_000);
	regelmaessig('erinnern', erinnern, 10 * MINUTE, 30_000);
	regelmaessig('nachtruhe', nachtruhe_pruefen, MINUTE);
	regelmaessig('metriken', metriken_schicken, MINUTE);
}

export function stoppen() {
	for (const t of laufend.splice(0)) clearTimeout(t);
}
