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
import { SvelteMap } from 'svelte/reactivity';
import { page } from '$app/state';
import { aktion } from './aktion';
import { ansagen } from './ansage';
import { auftrag, auftragsstand, noch_ein_tipp, wird_offen, type Auftragsstand } from './auftrag';
import { selber_fleck } from './doppelklick';
import { hinweis_abnehmbar, hinweis_zeigen } from './hinweis.svelte';
import { anhalten, erst_wenn, frisch, gemeldet, nachladen, seite_voraus, waehrend } from './nachladen';

export type Abzuhaken = { id: number; name: string };

/** So lange steht der Haken nach einem Tipp auf den Kreis mindestens da, ehe die Zeile geht. */
export const HAKEN_MS = 380;
/** Und so lange davon mindestens voll, nachdem der Server zugestimmt hat. */
const VOLL_MS = 120;
/**
 * Mit dem Finger bleibt Abgehaktes an seiner Stelle, bis so lange niemand mehr tippt, und geht dann zusammen, wie in
 * Styr. Jede Zeile für sich ging sonst genau dann, wenn jemand die nächste antippte.
 */
const RUHE_MS = 2500;
/** Mit dem Finger nimmt noch ein Tipp auf denselben Kreis den Haken zurück. So kurz danach war er nur doppelt. */
const DOPPELT_MS = 600;
/** Hakt jemand mit der Maus mehrere untereinander ab, bleiben sie nach jedem weiteren Klick so lange stehen und gehen am Ende zusammen. */
const REIHE_MS = 900;
/** Ist die Maus danach noch unterwegs, wahrscheinlich zum nächsten Kreis, wartet die Zeile, bis sie so lange ruht. */
const MAUS_RUHT_MS = 300;
/** Liegt sie auf einem, rückt unter ihr nichts weg, bis sie klickt oder weitergeht. Aber nicht ewig. */
const HOECHSTENS_MS = 5000;
/** So lange gleiten danach die Zeilen (slide in den Listen). */
const GLEITET_MS = 300;
/** Und so lange braucht man, bis man sieht, was jetzt wo steht. */
const SEHEN_MS = 200;
/** Wer am selben Fleck weitertippt, meint, was dort nachrückt. So lange vor dem Ende steht es schon fast. */
const FAST_DA_MS = 100;
/** Steht etwas Wichtiges da, muss man es auch lesen können. */
const LESEN_MS = 6000;

/** `stand`: Erst Daten ab dieser Nummer wissen davon (server/live.ts). */
type Antwort = { vorgang?: string; stand?: number; lauf?: string };
/**
 * Die Haken, die der Server bestätigt hat. Was noch eintrifft und älter ist, etwa die Liste, die beim Zurückgehen schon
 * unterwegs war, zeigte die Rechnung sonst wieder offen, und ohne Verbindung bliebe es dabei.
 */
const bestaetigt = new SvelteMap<string, Antwort>();
function zustand(sache: string): Auftragsstand | undefined {
	const { stand, lauf } = bestaetigt.get(sache) ?? {};
	return auftragsstand(sache) ?? (stand && (seite_voraus(stand, lauf) ?? 0) < 0 ? 'weg' : undefined);
}
export const gesehen_stand = (id: number) => zustand(`gesehen ${id}`);
export const erledigt_stand = (id: number) => zustand(`erledigt ${id}`);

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

/** Der letzte Tipp auf einen Kreis, und der davor. */
let getippt = -Infinity;
let vorher_getippt = -Infinity;
/** Womit jemand gerade drückt, und wann er losließ. Der Klick kommt gleich danach, wenn überhaupt. Tastatur und VoiceOver drücken ohne Zeiger. */
let zeiger: { finger: boolean; los: number } | null = null;
const los = () => void (zeiger && (zeiger.los = jetzt()));
const kein_klick = () => void (zeiger = null);
/** Drückt gerade jemand auf einen Kreis, oder kommt der Klick noch? */
const gedrueckt = () => !!zeiger && jetzt() < zeiger.los + KLICK_MS;
/** Daraus wurde Rollen, es war kein Tipp. Beginnt jemand daneben zu rollen, ändert das nichts. */
const gerollt = () => void (zeiger?.los === Infinity && ([zeiger, getippt] = [null, vorher_getippt]));
const KLICK_MS = 400;
/** War es zuletzt ein Finger, und auf welcher Seite? Nur dort bleibt Abgehaktes länger stehen. */
let finger = false;
let dort = '';
/** Wann sich die Maus zuletzt bewegt hat. */
let bewegt = -Infinity;
let horcht = false;
function horchen() {
	if (horcht) return;
	horcht = true;
	window.addEventListener?.('pointermove', (e) => void (e.pointerType === 'mouse' && (bewegt = jetzt())), { passive: true });
}
/** Der letzte Klick auf einen Kreis, auch wenn er nicht galt, und ob davor schon einer kam. */
let geklickt = -Infinity;
let reihe = false;
/** Was die Liste gerade zeigt, wofür ihre Kreise stehen und auf welcher Seite. */
let liste = { wo: '', was: 'gesehen' as Vorgang['was'], ids: [] as number[] };
/**
 * Bis dahin rückt nichts: So lange bleibt Abgehaktes stehen, und kein Nachladen beginnt, denn frische Daten nähmen es mit.
 * Mit dem Finger, bis eine Weile niemand mehr tippt, es sei denn, es ist nichts Offenes mehr da. Mit der Maus, bis der Haken
 * zu sehen war und sie ruht.
 */
function ruht_bis(): number {
	const sachen = liste.ids.map((id) => `${liste.was} ${id}`);
	// Als Erstes, damit die Liste noch einmal fragt, sobald sich daran etwas ändert (`nachruecken`).
	const alles_ab = sachen.every(auftragsstand);
	if (dort !== page.url.pathname || dort !== liste.wo) return 0;
	if (!finger) return Math.max(getippt + (reihe ? REIHE_MS : HAKEN_MS), maus());
	if (sachen.some(wird_offen)) return Infinity;
	return alles_ab && !gedrueckt() ? 0 : getippt + RUHE_MS;
}
erst_wenn(ruht_bis);
/** Bis dahin bleibt eine Zeile mindestens stehen. Wer mehrere nacheinander abhakt, soll treffen, was er meint. `zeigen` fehlt nach dem Wischen und nach dem Abhaken im Beleg. */
const steht_bis = (zeigen?: number) => Math.max(zeigen ? getippt + zeigen : 0, ruht_bis());
function maus(): number {
	if (gedrueckt()) return getippt + HOECHSTENS_MS;
	if (bewegt <= getippt) return 0;
	const liegt = !!document.querySelector('main .kreis:not(.gehakt):hover');
	return liegt ? getippt + HOECHSTENS_MS : Math.min(bewegt + MAUS_RUHT_MS, getippt + HOECHSTENS_MS);
}
/** Es liegt schon wieder jemand auf einem: So lange rückt nichts, sonst träfe das Loslassen die nächste Zeile und gälte nicht. */
export function aufgesetzt(e: PointerEvent): void {
	[vorher_getippt, getippt] = [getippt, jetzt()];
	zeiger = { finger: e.pointerType !== 'mouse', los: Infinity };
	dort = page.url.pathname;
	// Kämen gleich Daten an, träfe der Klick oder der nächste Tipp eine andere Zeile.
	anhalten();
	window.addEventListener?.('pointerup', los, true);
	window.addEventListener?.('pointercancel', gerollt);
	// Wer zur Tastatur greift, klickt hier nicht mehr.
	window.addEventListener?.('keydown', kein_klick, true);
}
/** Der letzte Tipp mit dem Finger, der galt. */
let galt = { sache: '', um: -Infinity };
/** Welche Zeilen gerade rücken, und bis wann. Ein Tipp darauf träfe die nächste und hakte ab, was niemand meinte. UIKit nimmt dabei auch keinen an. */
let rueckt = { bis: -Infinity, ids: [] as number[] };
const gerueckt = (dinge: Abzuhaken[]) =>
	jetzt() < rueckt.bis + (selber_fleck() ? -FAST_DA_MS : SEHEN_MS) &&
	// „Alle“ steht unter der Liste und rückt immer mit.
	(dinge.length > 1 || rueckt.ids.includes(dinge[0]?.id));

/** So viel kürzer wird die Seite, wenn diese Zeile geht. Mit der letzten geht auch die Überschrift ihrer Gruppe. */
function hoehe(id: number): number {
	const zeile = document.querySelector(`main li:has(a[href^="/dokument/${id}?"])`);
	const gruppe = zeile?.closest('section');
	return (gruppe?.querySelectorAll('li').length === 1 ? gruppe : zeile)?.clientHeight ?? 0;
}

/**
 * Eine Liste sagt hier, was gleich untereinander steht, noch bevor es zu sehen ist. Warum, ist egal: der eigene Haken,
 * die andere Person oder ein neuer Beleg. Ab der ersten Stelle, an der es anders ist, rückt alles. Ist die Seite fast
 * ganz nach unten gerollt, wird sie zu kurz, und auch alles darüber kommt nach.
 */
export function nachruecken(): (ids: number[]) => void {
	let davor: number[] = [];
	return (ids) => {
		const ab = davor.findIndex((id, i) => id !== ids[i]);
		const gehen = davor.filter((id) => !ids.includes(id));
		davor = ids;
		const wo = page.url.pathname;
		liste = { wo, was: wo === '/neu' ? 'gesehen' : 'erledigt', ids };
		// Was gerade lädt, begann vielleicht, als nichts Offenes mehr da war. Jetzt steht wieder etwas da.
		if (ruht_bis() > jetzt() && finger) anhalten();
		if (ab < 0) return;
		const { scrollTop: y, scrollHeight, clientHeight } = document.documentElement;
		const kuerzer = gehen.reduce((h, id) => h + hoehe(id), 0);
		const alle = y > 0 && scrollHeight - clientHeight - y < kuerzer;
		const noch_dabei = jetzt() < rueckt.bis ? rueckt.ids : [];
		rueckt = { bis: jetzt() + GLEITET_MS, ids: [...noch_dabei, ...(alle ? ids : ids.slice(ab))] };
	};
}

/** Als käme die Live-Meldung mit der Antwort: Was jetzt noch eintrifft und älter ist, gilt nicht als frisch, auch ohne Verbindung zu `/live`. */
const gehoert = ({ stand, lauf }: Antwort) => void (stand && gemeldet(stand, lauf));

/** Was zuletzt zu einem Beleg hinausging. */
const hinaus = new Map<string, Promise<unknown>>();
/** Schickt das Nächste zu einem Beleg erst, wenn das davor beantwortet ist, auch wenn dessen Auftrag schon vorbei ist: „Rückgängig“ unten geht auch danach noch. */
function schicken(sachen: string[], weg: Weg) {
	const davor = sachen.flatMap((s) => hinaus.get(s) ?? []);
	const dieses = davor.length ? Promise.all(davor).then(() => aktion<Antwort>(...weg)) : aktion<Antwort>(...weg);
	for (const s of sachen) hinaus.set(s, dieses);
	void dieses.then(() => sachen.forEach((s) => hinaus.get(s) === dieses && hinaus.delete(s)));
	return dieses;
}

const ids_von = (dinge: Abzuhaken[]) => dinge.map((d) => d.id).join(',');
const name_von = (dinge: Abzuhaken[]) => (dinge.length === 1 ? dinge[0].name : `${dinge.length} Dokumente`);

function abhaken(dinge: Abzuhaken[], v: Vorgang): Promise<void> {
	if (v.zeigen) {
		// Wer am selben Fleck weitertippt, wartet darauf, dass die nächste nachrückt.
		reihe = !selber_fleck() && jetzt() - geklickt < REIHE_MS;
		geklickt = jetzt();
		finger = gedrueckt() && zeiger!.finger;
		dort = page.url.pathname;
		kein_klick();
		if (gerueckt(dinge)) return Promise.resolve();
		getippt = jetzt();
		horchen();
		if (finger && dinge.length === 1) {
			const sache = `${v.was} ${dinge[0].id}`;
			const tipp = noch_ein_tipp<Vorgang>(sache);
			// Solange unklar ist, ob der letzte ankam, sagt ein Tipp nichts.
			if (auftragsstand(sache) && !tipp) return Promise.resolve();
			if (galt.sache === sache && jetzt() - galt.um < DOPPELT_MS) return Promise.resolve();
			galt = { sache, um: jetzt() };
			if (tipp) return Promise.resolve(void tipp(v));
		}
	}
	return losschicken(dinge, v);
}

/**
 * Je Beleg geschieht immer nur eins nach dem anderen: Wer noch einmal tippt, ehe die Antwort da ist, meint den Stand
 * danach. Was eine Antwort ändert, betrifft nur den eigenen Auftrag, denn vielleicht läuft schon der nächste.
 */
function losschicken(dinge: Abzuhaken[], v: Vorgang): Promise<void> {
	/** Bis die Zeile gehen darf. Tippt jemand weiter, dauert es länger, geht die Maus weg, ist es früher so weit. */
	const warten = async (voll = 0) => {
		for (let rest; (rest = Math.max(voll, steht_bis(v.zeigen)) - jetzt()) > 0; ) await pause(Math.min(rest, 100));
	};
	const sache = (d: Abzuhaken) => `${v.was} ${d.id}`;
	// Jetzt festhalten: Bis die Antwort da ist, zeigt die Seite vielleicht schon etwas anderes.
	const kopien = dinge.map(({ id, name }) => ({ id, name }));
	return waehrend(
		auftrag<Abzuhaken, Vorgang>(kopien, sache, async (dran, setzen) => {
			const name = name_von(dran);
			/** Wo noch jemand getippt hat, ehe die Antwort da war, und wofür. Noch einer hebt das wieder auf. */
			const noch_einmal = new Map<Abzuhaken, Vorgang>();
			const merken = (d: Abzuhaken, wie: Vorgang) => void (noch_einmal.delete(d) || noch_einmal.set(d, wie));
			const tipp = (d: Abzuhaken, wie: Vorgang) => {
				merken(d, wie);
				setzen('unterwegs', { nur: [d], tipp, offen: noch_einmal.has(d) });
			};
			setzen('unterwegs', { tipp });
			const r = await schicken(dran.map(sache), v.hin(ids_von(dran)));
			if (r.ok) {
				gehoert(r.daten);
				const meine = r.daten;
				for (const d of dran) bestaetigt.set(sache(d), meine);
				let hinweis_weg = () => {};
				/** Rücknahmen, die noch keine Antwort haben. */
				const zuruecknahmen = new Set<Promise<unknown>>();
				/** Überall oder nur bei einem Beleg. Scheitert es an der Verbindung, bleibt „Rückgängig“ stehen: Anders wird man einen falschen Haken schwer wieder los. */
				const zurueck = async (nur: Abzuhaken[]): Promise<void> => {
					hinweis_weg();
					setzen('unterwegs', { nur, wenn: 'bestaetigt', tipp: merken, offen: true });
					const antwort = schicken(nur.map(sache), v.zurueck(ids_von(nur), meine.vorgang));
					zuruecknahmen.add(antwort);
					const r = await antwort;
					zuruecknahmen.delete(antwort);
					const doch = nur.flatMap((d) => (noch_einmal.has(d) ? [{ d, wie: noch_einmal.get(d)! }] : []));
					for (const { d } of doch) noch_einmal.delete(d);
					if (r.ok) {
						gehoert(r.daten);
						for (const d of nur) if (bestaetigt.get(sache(d)) === meine) bestaetigt.delete(sache(d));
						setzen(null, { nur });
						for (const { d, wie } of doch) void losschicken([d], wie);
					} else {
						setzen('bestaetigt', { nur, wenn: 'unterwegs', tipp: (d) => zurueck([d]) });
						hinweis_weg = hinweis_abnehmbar({ text: `${name_von(nur)}: ${r.fehler}`, rueckgaengig: r.netz ? () => von_unten(nur) : undefined });
					}
					await nachladen();
					if (r.ok) ansagen('Rückgängig gemacht.');
				};
				/** Dazwischen lag ein Tipp woanders: Der nächste auf den Kreis ist kein doppelter. */
				const von_unten = (nur: Abzuhaken[]) => ((galt.um = -Infinity), zurueck(nur));
				setzen('bestaetigt', { tipp: (d) => zurueck([d]) });
				const bleibt = dran.filter((d) => !noch_einmal.has(d));
				for (const d of dran) if (noch_einmal.delete(d)) void zurueck([d]);
				if (bleibt.length) hinweis_weg = hinweis_abnehmbar({ text: v.satz(name_von(bleibt)), rueckgaengig: () => von_unten(bleibt) });
				if (v.danach) return void (await v.danach());
				// Weiß die Seite schon mehr als diese Antwort, stimmt, was sie zeigt. Steht der Beleg noch da, hat ihn inzwischen jemand wieder geöffnet.
				if (meine.stand && (seite_voraus(meine.stand, meine.lauf) ?? -1) >= 0) return;
				await warten(v.zeigen ? jetzt() + VOLL_MS : 0);
				// Scheitert das Nachladen, bleibt die Zeile trotzdem weg. Stünde die Rechnung wieder da, überwiese jemand sie womöglich noch einmal.
				setzen('weg', { wenn: 'bestaetigt' });
				// Nicht früher: Es nähme die Zeile mit, und die nächste rückte unter die Maus.
				await frisch();
				// Ist eine noch unterwegs, zeigt es die Zeile so lange.
				while (zuruecknahmen.size) await Promise.all(zuruecknahmen);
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
				setzen('bestaetigt');
				await warten();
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
