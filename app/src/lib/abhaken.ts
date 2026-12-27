/**
 * Abhaken, aus „Neu“, aus „Offen“ und vom Beleg aus, mit Rückgängig.
 *
 * Der Auftrag geht mit dem Tipp hinaus und gehört dann keiner Seite mehr
 * (lib/auftrag.ts): Wer gleich weitergeht, hat trotzdem abgehakt, und der
 * Hinweis kommt auch dort an. Die Zeile geht, sobald der Server zugestimmt hat
 * und der Haken zu sehen war, nicht erst mit den frischen Daten.
 *
 * „Rückgängig“ nimmt nur diesen einen Haken zurück. Was jemand anderes
 * inzwischen abgehakt hat, bleibt stehen (routes/offen/+page.server.ts).
 */
import { page } from '$app/state';
import { aktion } from './aktion';
import { ansagen } from './ansage';
import { auftrag, auftrag_vorbei, auftragsstand } from './auftrag';
import { hinweis_zeigen } from './hinweis.svelte';
import { frisch, nachladen, waehrend } from './nachladen';

export type Abzuhaken = { id: number; name: string };

/** So lange steht der Haken nach einem Tipp auf den Kreis mindestens da, ehe die Zeile geht. */
export const HAKEN_MS = 380;
/** Und so lange davon mindestens voll, nachdem der Server zugestimmt hat. */
const VOLL_MS = 120;
/** So lange gleiten danach die Zeilen (slide in den Listen). */
const GLEITET_MS = 300;
/** Steht etwas Wichtiges da, muss man es auch lesen können. */
const LESEN_MS = 6000;

export const gesehen_stand = (id: number) => auftragsstand(`gesehen ${id}`);
export const erledigt_stand = (id: number) => auftragsstand(`erledigt ${id}`);

type Weg = [ziel: string, felder: Record<string, string>];
type Vorgang = {
	was: 'gesehen' | 'erledigt';
	hin: (ids: string) => Weg;
	/** `vorgang`: So nennt der Server den Haken, der gemeint ist. */
	zurueck: (ids: string, vorgang?: string) => Weg;
	/** Steht nach dem Haken da, neben „Rückgängig“. */
	satz: (name: string) => string;
	/** Steht es dort, wo man gerade ist, noch da? `null`: Dort ist es nicht zu erkennen. */
	noch_da: (id: number) => boolean | null;
	/** Mindestdauer des Hakens. */
	zeigen?: number;
	/** Statt nachzuladen, wenn es geklappt hat. */
	danach?: () => Promise<unknown>;
};

const pause = (ms: number) => new Promise((weiter) => setTimeout(weiter, ms));
/** Läuft nur vorwärts. Die Uhr des Geräts kann zurückspringen, und dann stünde ein Haken eine Stunde lang da. */
const jetzt = () => performance.now();

/** Was die Seite, die gerade offen ist, über Dokumente weiß: „Neu“, „Offen“ oder ein Beleg. */
type Gezeigt = {
	dokumente?: { id: number }[];
	ansicht?: 'offen' | 'erledigt';
	gruppen?: { zeilen: { id: number }[] }[];
	id?: number;
	offen?: object | null;
	gesehen?: boolean;
};

/** Der letzte Tipp auf einen Kreis. */
let getippt = -Infinity;
/** Welche Zeilen gerade rücken, und bis wann. Ein Tipp darauf träfe die nächste und hakte ab, was niemand meinte. UIKit nimmt dabei auch keinen an. */
let rueckt = { bis: -Infinity, ids: [] as number[] };

/** So viel kürzer wird die Seite, wenn diese Zeile geht. Mit der letzten geht auch die Überschrift ihrer Gruppe. */
function hoehe(id: number): number {
	const zeile = document.querySelector(`main li:has(a[href^="/dokument/${id}?"])`);
	const gruppe = zeile?.closest('section');
	return (gruppe?.querySelectorAll('li').length === 1 ? gruppe : zeile)?.clientHeight ?? 0;
}

/** Was rückt, wenn diese Zeilen gehen: alles darunter. Ist die Seite fast ganz nach unten gerollt, wird sie dafür zu kurz, und auch alles darüber kommt nach. */
function rueckende(gehen: number[]): number[] {
	const d = page.data as Gezeigt;
	const alle = (d.dokumente ?? d.gruppen?.flatMap((g) => g.zeilen) ?? []).map((x) => x.id);
	const { scrollTop: y, scrollHeight, clientHeight } = document.documentElement;
	const kuerzer = gehen.reduce((h, id) => h + hoehe(id), 0);
	if (y > 0 && scrollHeight - clientHeight - y < kuerzer) return alle;
	const erste = alle.findIndex((id) => gehen.includes(id));
	return erste < 0 ? [] : alle.slice(erste);
}

function abhaken(dinge: Abzuhaken[], v: Vorgang): Promise<void> {
	if (v.zeigen) {
		// „Alle“ steht unter der Liste und rückt immer mit.
		if (jetzt() < rueckt.bis && (dinge.length > 1 || rueckt.ids.includes(dinge[0]?.id))) return Promise.resolve();
		getippt = jetzt();
	}
	// Jetzt festhalten: Bis die Antwort da ist, zeigt die Seite vielleicht schon etwas anderes.
	const kopien = dinge.map(({ id, name }) => ({ id, name }));
	return waehrend(
		auftrag(kopien, (d) => `${v.was} ${d.id}`, async (dran, setzen) => {
			const ids = dran.map((d) => d.id).join(',');
			const name = dran.length === 1 ? dran[0].name : `${dran.length} Dokumente`;
			const beginn = jetzt();
			const r = await aktion<{ vorgang?: string }>(...v.hin(ids));
			const dauer = jetzt() - beginn;
			if (r.ok) {
				setzen('bestaetigt');
				const { vorgang } = r.daten;
				hinweis_zeigen({ text: v.satz(name), rueckgaengig: () => zuruecknehmen(name, v.zurueck(ids, vorgang), () => dran.forEach((d) => auftrag_vorbei(`${v.was} ${d.id}`))) });
				if (v.danach) return void (await v.danach());
				const noch = v.zeigen ? Math.max(VOLL_MS, v.zeigen - dauer) : 0;
				const geht = pause(noch).then(async () => {
					// Wer mehrere nacheinander abhakt, soll treffen, was er meint: Solange er weitertippt, bleiben alle stehen.
					for (let rest; v.zeigen && (rest = getippt + v.zeigen - jetzt()) > 0; ) await pause(rest);
					const noch_dabei = jetzt() < rueckt.bis ? rueckt.ids : [];
					rueckt = { bis: jetzt() + GLEITET_MS, ids: [...noch_dabei, ...rueckende(dran.map((d) => d.id))] };
					setzen('weg');
				});
				// Das Nachladen dauert etwa so lange wie die Antwort. Käme es früher, nähme es die Zeile mit.
				await pause(Math.max(0, noch - dauer));
				// Scheitert es, bleibt die Zeile trotzdem weg. Stünde die Rechnung wieder da, überwiese jemand sie womöglich noch einmal.
				await Promise.all([geht, frisch()]);
				return;
			}
			const da = () => dran.map((d) => v.noch_da(d.id));
			const doch = () => da().every((x) => x === false);
			/** Es steht nicht mehr da. War man es selbst oder jemand anderes im selben Moment? Das weiß niemand, deshalb ohne „Rückgängig“. */
			const abgehakt = () => hinweis_zeigen({ text: `${name}: abgehakt` });
			// Die Live-Meldung war schneller: Nur die Antwort ging verloren.
			if (r.netz && doch()) return abgehakt();
			hinweis_zeigen({ text: `${name}: ${r.fehler}` }, r.netz ? LESEN_MS : undefined);
			// Jemand war schneller: Bis die frischen Daten da sind, gilt das hier schon.
			if (r.status === 409) {
				setzen('weg');
				return void (await frisch());
			}
			// Ein klares Nein: Die Zeile steht gleich wieder wie vorher da, die Daten kommen nach.
			if (!r.netz) return void nachladen();
			// Nachlesen, nicht noch einmal schicken. Bis es geklärt ist, überweist hier niemand ein zweites Mal.
			setzen('unklar');
			await frisch();
			if (doch()) abgehakt();
			else if (da().some(Boolean)) hinweis_zeigen({ text: `${name}: Das kam nicht an.` }, LESEN_MS);
		})
	);
}

/** Scheitert es an der Verbindung, bleibt „Rückgängig“ stehen: Anders wird man einen falschen Haken schwer wieder los. */
async function zuruecknehmen(name: string, weg: Weg, wieder_da: () => void): Promise<void> {
	const r = await aktion(...weg);
	if (r.ok) wieder_da();
	else hinweis_zeigen({ text: `${name}: ${r.fehler}`, rueckgaengig: r.netz ? () => zuruecknehmen(name, weg, wieder_da) : undefined });
	await nachladen();
	if (r.ok) ansagen('Rückgängig gemacht.');
}

/** Gesehen, nur für diese Person. */
export const gesehen = (dinge: Abzuhaken[], { zeigen, danach }: Pick<Vorgang, 'zeigen' | 'danach'> = {}) =>
	abhaken(dinge, {
		was: 'gesehen',
		hin: (ids) => ['/neu?/gesehen', { ids }],
		zurueck: (ids, vorgang) => ['/neu?/ungesehen', { ids, ...(vorgang && { vorgang }) }],
		satz: (name) => `${name} gesehen`,
		noch_da: (id) => {
			const d = page.data as Gezeigt;
			return d.dokumente?.some((x) => x.id === id) ?? (d.id === id ? !d.gesehen : null);
		},
		zeigen,
		danach
	});

/** Erledigt, für den ganzen Haushalt. */
export const erledigen = (d: Abzuhaken & { aufgabe: string | null }, { als = 'getan', zeigen }: { als?: 'getan' | 'unnoetig'; zeigen?: number } = {}) =>
	abhaken([d], {
		was: 'erledigt',
		hin: (id) => ['/offen?/erledigen', { id, als }],
		zurueck: (id, vorgang) => ['/offen?/oeffnen', { id, ...(vorgang && { vorgang }) }],
		satz: (name) => {
			const wort = als === 'unnoetig' ? 'Aus „Offen“ entfernt' : d.aufgabe === 'ueberweisen' ? 'Überwiesen' : 'Erledigt';
			// Auf dem Beleg selbst steht der Name schon oben.
			return page.url.pathname === `/dokument/${d.id}` ? wort : `${name}: ${wort[0].toLowerCase()}${wort.slice(1)}`;
		},
		noch_da: (id) => {
			const s = page.data as Gezeigt;
			return s.ansicht === 'offen' ? !!s.gruppen?.some((g) => g.zeilen.some((x) => x.id === id)) : s.id === id ? !!s.offen : null;
		},
		zeigen
	});
