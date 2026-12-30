/**
 * Bremse gegen das Durchprobieren von Passwörtern. Fehlversuche zählt der
 * Server im Speicher, je Benutzername und Adresse zusammen, und jedes für sich. Nach
 * fünf (je Adresse zwanzig, je Name von überall fünfzig) ist 15 Minuten Pause, jede weitere Sperre dauert doppelt so
 * lang. Ein Neustart setzt das zurück; für einen Haushalt genügt das.
 */
import { absender } from './absender';

type Zaehler = { fehl: number; gesperrt_bis: number; stufe: number; zuletzt: number };

export const SPERRE_MS = 15 * 60 * 1000;
/** Je Name und Absender. */
const GRENZE_NAME = 5;
const GRENZE_ADRESSE = 20;
/** Je Name von überall. Weit höher: Sonst sperrte, wer nur den Namen kennt, die Person mit fünf Versuchen auch zu Hause aus. */
const GRENZE_UEBERALL = 50;
/** So lange ohne Fehlversuch, dann ist alles vergessen. */
const VERGESSEN_MS = 24 * 60 * 60 * 1000;
/** Wer mit immer neuen Namen kommt, soll nicht den Speicher füllen. Dann geht der älteste Zähler, nie alle auf einmal. */
const HOECHSTENS = 10_000;

const zaehler = new Map<string, Zaehler>();

/** Für Tests. */
export const bremse_zuruecksetzen = () => zaehler.clear();
export const bremse_groesse = () => zaehler.size;

function holen(schluessel: string, jetzt: number): Zaehler {
	let z = zaehler.get(schluessel);
	if (z && jetzt - z.zuletzt > VERGESSEN_MS && z.gesperrt_bis < jetzt) {
		zaehler.delete(schluessel);
		z = undefined;
	}
	z ??= { fehl: 0, gesperrt_bis: 0, stufe: 0, zuletzt: jetzt };
	// Hinten einreihen: Vorn stehen dann immer die, an denen am längsten niemand etwas versucht hat.
	zaehler.delete(schluessel);
	if (zaehler.size >= HOECHSTENS) for (const [k, x] of zaehler) if (x.gesperrt_bis < jetzt) { zaehler.delete(k); break; }
	zaehler.set(schluessel, z);
	return z;
}

/** Zählt einen Versuch als gescheitert. Zurück kommt, was ihn wieder zurücknimmt. */
function fehlversuch(schluessel: string, grenze: number, jetzt: number): () => void {
	const z = holen(schluessel, jetzt);
	const stufe = z.stufe;
	z.zuletzt = jetzt;
	z.fehl++;
	if (z.fehl < grenze) return () => void (z.fehl = Math.max(0, z.fehl - 1));
	const bis = (z.gesperrt_bis = jetzt + SPERRE_MS * 2 ** z.stufe);
	z.stufe = Math.min(z.stufe + 1, 6);
	z.fehl = 0;
	return () => {
		if (z.gesperrt_bis !== bis) return;
		z.gesperrt_bis = 0;
		z.stufe = stufe;
		z.fehl += grenze - 1;
	};
}

/** Millisekunden, die die Sperre noch dauert, oder 0. */
function gesperrt(schluessel: string, jetzt: number): number {
	const z = zaehler.get(schluessel);
	return z && z.gesperrt_bis > jetzt ? z.gesperrt_bis - jetzt : 0;
}

/** "einer Minute", "15 Minuten", "2 Stunden" – für „Bitte in … noch einmal versuchen“. */
export function wartezeit_text(ms: number): string {
	const min = Math.ceil(ms / 60_000);
	if (min < 90) return min === 1 ? 'einer Minute' : `${min} Minuten`;
	return `${Math.round(min / 60)} Stunden`;
}

/** Was ein Versuch war: `gut` vergisst die Fehlversuche des Namens, `falsch` zählt, `offen` zählt nicht (das Passwort stimmte, es fehlt noch etwas). */
export type Urteil = 'gut' | 'falsch' | 'offen';

/**
 * Prüft hinter der Bremse. `warten_ms` sagt, wie lange noch gesperrt ist:
 * schon vorher, dann läuft `pruefen` gar nicht erst, oder seit eben.
 *
 * Gezählt wird vorher, und bei Erfolg zurückgenommen: Zählte ein Versuch
 * erst danach, kämen hundert gleichzeitige alle an der Sperre vorbei. Wirft
 * `pruefen`, weil Paperless nicht antwortet, war das kein falsches
 * Passwort und zählt auch nicht.
 */
export async function gebremst<T>(name: string, adresse: string, pruefen: () => Promise<{ urteil: Urteil; wert: T }>, jetzt = Date.now()): Promise<{ wert?: T; warten_ms: number }> {
	const [k_name, von] = [`name:${name.trim().toLowerCase()}`, absender(adresse)];
	const zaehlt: [string, number][] = [[`von:${von} ${k_name}`, GRENZE_NAME], [k_name, GRENZE_UEBERALL], [`adresse:${von}`, GRENZE_ADRESSE]];
	const sperre = () => Math.max(...zaehlt.map(([k]) => gesperrt(k, jetzt)));
	if (sperre() > 0) return { warten_ms: sperre() };

	const zurueck = zaehlt.map(([k, grenze]) => fehlversuch(k, grenze, jetzt));
	const zuruecknehmen = () => zurueck.forEach((f) => f());
	let r: { urteil: Urteil; wert: T };
	try {
		r = await pruefen();
	} catch (f) {
		zuruecknehmen();
		throw f;
	}
	if (r.urteil !== 'falsch') zuruecknehmen();
	if (r.urteil === 'gut') for (const [k] of zaehlt) if (k.endsWith(k_name)) zaehler.delete(k);
	return { wert: r.wert, warten_ms: r.urteil === 'falsch' ? sperre() : 0 };
}
