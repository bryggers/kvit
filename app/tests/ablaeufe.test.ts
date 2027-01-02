/**
 * Zufällige, wiederholbare Abläufe über alles, was Kvit mit Belegen tut, gegen
 * ein einfaches Gegenmodell: Belege kommen an, werden gelesen und noch einmal
 * gelesen, zwei Personen haken ab, nehmen zurück und berichtigen, in Paperless
 * löscht jemand oder ändert Besitzer und Eingang, und immer wieder ist etwas
 * gestört oder geschieht mitten in etwas anderem. Was dabei gelten muss, steht
 * in `mitteilung`, `ansehen` und `am_ende`.
 *
 * Scheitert ein Ablauf, dampft der Test ihn auf den kürzesten ein, der noch
 * ebenso scheitert. Der gehört dann in BEKANNT. Einen einzelnen wiederholen:
 * `SAAT=17 npx vitest run tests/ablaeufe.test.ts`, länger suchen: `SEKUNDEN=600`.
 * Gegen eine echte Postgres kommt mit `ZUGLEICH=1` echte Gleichzeitigkeit dazu.
 */
import { Readable } from 'node:stream';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { asc, eq } from 'drizzle-orm';
import { db } from '#lib/server/db';
import { benutzer, dokument, gesehen, type Dokument } from '#lib/server/db/schema';
import * as dok from '#lib/server/dokumente';
import { ZU_ALT } from '#lib/server/lesen/pruefen';
import { tage_dazu, tage_zwischen } from '#lib/server/lesen/text';
import { erinnern, erledigte_melden, neue_melden, wieder_offen_melden } from '#lib/server/melden';
import { PaperlessFehler, stammdaten } from '#lib/server/paperless';
import { umfang_setzen } from '#lib/server/umfang';
import { bitte_ansehen } from '#lib/dokument';
import { tag_schluessel } from '#lib/zeit';
import { IBANS, LEER, welt_bauen, welt_starten, type Dok, type Fund, type Welt } from '../werkzeuge/probewelt/welt';
import { leeren, person, postfach, type Post } from './hilfe';

/* ------------------------------------------------------------------ */
/* Schritte                                                            */
/* ------------------------------------------------------------------ */

type Was = 'rechnung' | 'zweite' | 'mahnung' | 'monat' | 'verein' | 'brief' | 'abbuchung' | 'unklar';
type Lesart = 'richtig' | 'abbuchung' | 'unklar' | 'antworten' | 'betrag';
type Stoerung = 'ki' | 'guthaben' | 'paperless' | 'antwort' | 'schreiben' | 'eins';
/**
 * `d` und `zu` zählen durch, was gerade infrage kommt, `p` ist Anna (fehlt)
 * oder Ben (1). So bleibt jeder Schritt gültig, wenn beim Eindampfen andere
 * wegfallen.
 */
type Schritt =
	/** `alt`: so viele Tage liegt das Belegdatum zurück. `frist` in Tagen, sonst neun, `null`: ohne. `sucht`: Die KI von Paperless ist noch dran. `nummer`: eine bleibt frei, die ein späteres Dokument bekommt. */
	| { tu: 'kommt'; was: Was; zu?: number; wem?: number; scan?: true; alt?: number; frist?: number | null; sucht?: true; nummer?: 'frei' | 'nachzuegler' }
	| { tu: 'lauf'; alles?: true }
	| { tu: 'zeit'; min: number; alles?: true }
	| { tu: 'erledigen' | 'unnoetig' | 'oeffnen' | 'gesehen' | 'ungesehen' | 'neu_lesen'; d?: number; p?: 1 }
	| { tu: 'berichtigen'; d?: number; p?: 1; betrag?: number; faellig?: number | null; absender?: string }
	| { tu: 'ki_liest'; d?: number; wie: Lesart }
	| { tu: 'loeschen' | 'in_den_eingang' | 'aus_dem_eingang'; d?: number }
	| { tu: 'besitzer'; d?: number; wem?: number }
	| { tu: 'umfang'; umfang: 'alles' | 'offen'; p?: 1 }
	| { tu: 'stoerung'; was: Stoerung; aus?: true }
	/** `b` geschieht, während `a` auf die `n`-te Antwort von Paperless, der KI oder dem Push-Dienst wartet. */
	| { tu: 'mitten'; a: Schritt; n: number; b: Schritt }
	| { tu: 'zugleich'; l: Schritt[] };
type Tun = Schritt['tu'];

/** Was früher einmal schiefging, eingedampft, und kurze Abläufe zu dem, was leicht schiefgeht. */
const BEKANNT: [string, Schritt[]][] = [
	['zu alt, von Hand unter „Offen“, noch einmal gelesen', [{ tu: 'kommt', was: 'rechnung', alt: 50 }, { tu: 'lauf' }, { tu: 'oeffnen' }, { tu: 'neu_lesen' }]],
	['zwei Vereine, derselbe Betrag, derselbe Zweck', [{ tu: 'kommt', was: 'rechnung' }, { tu: 'kommt', was: 'verein' }]],
	['das Original wechselt den Besitzer', [{ tu: 'kommt', was: 'rechnung' }, { tu: 'kommt', was: 'zweite' }, { tu: 'lauf' }, { tu: 'besitzer', wem: 9 }]],
	['erst die Erinnerung, dann die erste Mitteilung', [{ tu: 'kommt', was: 'rechnung', scan: true, frist: 0 }]],
	['eine Kopie rückt nach', [{ tu: 'kommt', was: 'rechnung' }, { tu: 'kommt', was: 'zweite' }, { tu: 'lauf' }, { tu: 'loeschen' }]],
	['die Rechnung rückt nach, nicht die Mahnung', [{ tu: 'kommt', was: 'rechnung' }, { tu: 'kommt', was: 'mahnung' }, { tu: 'kommt', was: 'zweite' }, { tu: 'lauf' }, { tu: 'loeschen' }]],
	['berichtigt, dann noch einmal gelesen', [{ tu: 'kommt', was: 'brief' }, { tu: 'lauf' }, { tu: 'berichtigen', betrag: 60 }, { tu: 'neu_lesen' }]],
	['Mahnung zum Vormonat, dann die nächste Monatsrechnung', [{ tu: 'kommt', was: 'rechnung', alt: 32 }, { tu: 'lauf' }, { tu: 'erledigen' }, { tu: 'kommt', was: 'mahnung' }, { tu: 'lauf' }, { tu: 'kommt', was: 'monat' }]],
	['zweimal gemahnt, nachdem bezahlt ist', [{ tu: 'kommt', was: 'rechnung', alt: 30 }, { tu: 'lauf' }, { tu: 'erledigen' }, { tu: 'kommt', was: 'mahnung' }, { tu: 'lauf' }, { tu: 'kommt', was: 'mahnung' }]],
	['gemahnt und dann bezahlt', [{ tu: 'kommt', was: 'rechnung' }, { tu: 'kommt', was: 'mahnung' }, { tu: 'lauf' }, { tu: 'unnoetig', p: 1 }]],
	['das Feld „Erledigt am“ entsteht mitten im Lauf', [{ tu: 'kommt', was: 'rechnung' }, { tu: 'lauf' }, { tu: 'kommt', was: 'rechnung' }, { tu: 'mitten', a: { tu: 'lauf' }, n: 3, b: { tu: 'erledigen' } }, { tu: 'oeffnen' }]],
	['„bezahlt“ gelesen, von Hand unter „Offen“, noch einmal gelesen', [{ tu: 'kommt', was: 'abbuchung' }, { tu: 'lauf' }, { tu: 'oeffnen' }, { tu: 'neu_lesen' }]],
	['zwei, die jemand beide offen haben will', [{ tu: 'kommt', was: 'rechnung' }, { tu: 'kommt', was: 'zweite' }, { tu: 'lauf' }, { tu: 'oeffnen' }, { tu: 'neu_lesen', d: 1 }]],
	['abgehakt, dann als Abbuchung gelesen', [{ tu: 'kommt', was: 'rechnung' }, { tu: 'lauf' }, { tu: 'erledigen' }, { tu: 'ki_liest', wie: 'abbuchung' }, { tu: 'neu_lesen' }]],
	['berichtigt, während Kvit noch einmal liest', [{ tu: 'kommt', was: 'rechnung' }, { tu: 'lauf' }, { tu: 'mitten', a: { tu: 'neu_lesen' }, n: 2, b: { tu: 'berichtigen', betrag: 40 } }]],
	['zweimal berichtigt, und Paperless nimmt gerade nichts an', [{ tu: 'kommt', was: 'rechnung' }, { tu: 'lauf' }, { tu: 'stoerung', was: 'schreiben' }, { tu: 'mitten', a: { tu: 'berichtigen', betrag: 40 }, n: 1, b: { tu: 'berichtigen', betrag: 60 } }]],
	['das Guthaben für die KI ist leer', [{ tu: 'stoerung', was: 'guthaben' }, { tu: 'kommt', was: 'rechnung' }, { tu: 'lauf' }]],
	['die erste Fassung gehört nur Anna', [{ tu: 'kommt', was: 'rechnung', wem: 3 }, { tu: 'kommt', was: 'zweite' }]],
	['Paperless nimmt beim Abhaken nichts an', [{ tu: 'kommt', was: 'rechnung' }, { tu: 'lauf' }, { tu: 'stoerung', was: 'schreiben' }, { tu: 'erledigen' }]],
	['Haken, während Kvit den Eingang holt', [{ tu: 'kommt', was: 'brief' }, { tu: 'lauf' }, { tu: 'mitten', a: { tu: 'lauf' }, n: 2, b: { tu: 'gesehen' } }]],
	['Haken gesetzt und zurückgenommen', [{ tu: 'kommt', was: 'brief' }, { tu: 'lauf' }, { tu: 'gesehen' }, { tu: 'ungesehen' }]],
	['das Zurücknehmen scheitert', [{ tu: 'kommt', was: 'brief' }, { tu: 'lauf' }, { tu: 'gesehen' }, { tu: 'stoerung', was: 'schreiben' }, { tu: 'ungesehen' }]],
	['die Bestätigung geht verloren', [{ tu: 'kommt', was: 'brief' }, { tu: 'lauf' }, { tu: 'stoerung', was: 'antwort' }, { tu: 'gesehen' }]],
	['die Bestätigung geht verloren, dann zurückgenommen', [{ tu: 'kommt', was: 'brief' }, { tu: 'lauf' }, { tu: 'stoerung', was: 'antwort' }, { tu: 'gesehen' }, { tu: 'stoerung', was: 'antwort', aus: true }, { tu: 'ungesehen' }]],
	['hin- und hergeschaltet', [{ tu: 'kommt', was: 'brief' }, { tu: 'lauf' }, { tu: 'umfang', umfang: 'offen' }, { tu: 'kommt', was: 'brief' }, { tu: 'lauf' }, { tu: 'umfang', umfang: 'alles' }]],
	['Ben bekommt erst nach einer Weile alles', [{ tu: 'kommt', was: 'brief' }, { tu: 'kommt', was: 'rechnung' }, { tu: 'lauf' }, { tu: 'umfang', umfang: 'alles', p: 1 }, { tu: 'zeit', min: 5 }, { tu: 'kommt', was: 'brief' }, { tu: 'lauf' }]],
	['abgehakt, während Kvit nach dem Rest des Stapels fragt', [{ tu: 'kommt', was: 'rechnung', scan: true }, { tu: 'lauf' }, { tu: 'mitten', a: { tu: 'zeit', min: 5 }, n: 9, b: { tu: 'erledigen' } }]],
	['abgehakt, während die Mitteilungen hinausgehen', [{ tu: 'kommt', was: 'rechnung', scan: true }, { tu: 'kommt', was: 'rechnung', scan: true }, { tu: 'lauf' }, { tu: 'mitten', a: { tu: 'zeit', min: 5 }, n: 11, b: { tu: 'erledigen', d: 1 } }]]
];

const zufall = (s: number) => () => {
	s = (s + 0x6d2b79f5) | 0;
	let t = Math.imul(s ^ (s >>> 15), 1 | s);
	t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
	return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** Zuerst eine Rechnung, meist mit einer zweiten Fassung oder Mahnung, dann drei bis sechzehn Schritte. */
function erfinden(z: () => number): Schritt[] {
	const eins = <T>(...l: T[]) => l[Math.floor(z() * l.length)];
	const wohl = <T>(p: number, x: T) => (z() < p ? x : undefined);
	/** Gern noch einmal derselbe Beleg: Erst dann kommt sich etwas in die Quere. */
	let zuletzt = 0;
	const d = () => (z() < 0.55 ? zuletzt : (zuletzt = Math.floor(z() * 12))) || undefined;
	const kommt = (was: Was = eins('rechnung', 'rechnung', 'zweite', 'zweite', 'zweite', 'zweite', 'mahnung', 'mahnung', 'monat', 'verein', 'brief', 'abbuchung', 'unklar')): Schritt => ({
		tu: 'kommt', was, zu: d(), wem: wohl(0.25, eins(3, 4, 9)), scan: wohl(0.3, true), alt: eins(undefined, undefined, 2, 5, 12, 30, 50),
		frist: eins(undefined, null, 0, 2, 14, 30, 60), sucht: wohl(0.1, true), nummer: wohl(0.15, eins('frei', 'nachzuegler'))
	});
	const zeit = (): Schritt => ({ tu: 'zeit', min: eins(1, 1, 5, 20, 90, 700, 1440, 3 * 1440, 9 * 1440, 25 * 1440), alles: wohl(0.3, true) });
	const tippen = (): Schritt => {
		const wer = { d: d(), p: wohl(0.5, 1 as const) };
		const tu = eins('erledigen', 'erledigen', 'unnoetig', 'oeffnen', 'oeffnen', 'gesehen', 'ungesehen', 'neu_lesen', 'neu_lesen', 'berichtigen');
		return tu === 'berichtigen' ? { tu, ...wer, ...eins<object>({ betrag: eins(40, 60) }, { faellig: eins(null, 1, 3, 20) }, { absender: 'Lüders & Sohn' }) } : { tu, ...wer };
	};
	const drueben = (): Schritt =>
		eins<Schritt>({ tu: 'ki_liest', d: d(), wie: eins('richtig', 'abbuchung', 'unklar', 'antworten', 'betrag') }, { tu: 'loeschen', d: d() }, { tu: 'besitzer', d: d(), wem: eins(undefined, 3, 4, 9) }, { tu: eins('in_den_eingang', 'aus_dem_eingang'), d: d() });
	const lange = (): Schritt => eins<Schritt>({ tu: 'lauf', alles: wohl(0.3, true) }, { tu: 'lauf' }, { tu: 'neu_lesen', d: d() }, zeit());
	const einer = (x = z()): Schritt => {
		if (x < 0.16) return kommt();
		if (x < 0.3) return zeit();
		if (x < 0.53) return tippen();
		if (x < 0.64) return drueben();
		if (x < 0.65) return { tu: 'umfang', umfang: eins('alles', 'offen'), p: wohl(0.5, 1 as const) };
		if (x < 0.66) return { tu: 'zugleich', l: Array.from({ length: 6 }, () => ({ ...kommt(), scan: true }) as Schritt) };
		if (x < 0.72) return { tu: 'stoerung', was: eins('ki', 'guthaben', 'paperless', 'antwort', 'schreiben', 'eins'), aus: wohl(0.4, true) };
		if (GLEICHZEITIG && x < 0.84) return { tu: 'zugleich', l: [lange(), z() < 0.6 ? tippen() : lange(), ...(z() < 0.4 ? [lange()] : [])] };
		return { tu: 'mitten', a: z() < 0.75 ? lange() : tippen(), n: 1 + Math.floor(z() * 14), b: z() < 0.7 ? tippen() : z() < 0.6 ? drueben() : { tu: 'lauf' } };
	};
	const l = [kommt('rechnung'), { tu: 'lauf' } as Schritt, ...(z() < 0.6 ? [kommt(eins('zweite', 'zweite', 'zweite', 'mahnung')), { tu: 'lauf' } as Schritt] : []), ...Array.from({ length: 3 + Math.floor(z() * 14) }, () => einer())];
	return JSON.parse(JSON.stringify(l)) as Schritt[];
}
/** In PGlite kommt ohnehin alles nacheinander. */
const GLEICHZEITIG = process.env.ZUGLEICH === '1';

/* ------------------------------------------------------------------ */
/* Das Gegenmodell                                                     */
/* ------------------------------------------------------------------ */

type Rechnung = { zweck: string; betrag: number; absender: string; iban: string; tag: string; /** Hier darf mehr als eine offen sein, etwa weil es jemand so wollte. */ mehrere: boolean; /** Davon muss nicht jede Person gehört haben. */ leise: boolean };
/** Was über einen Beleg gilt, ohne in die Datenbank zu sehen. */
type Beleg = {
	d: Dok;
	r: Rechnung;
	was: Was;
	/** Beim Ablegen zu alt, und keine Frist, die noch kommt. */
	alt: boolean;
	/** Wann zuletzt jemand „Noch einmal lesen“ wollte, und wann es jemand selbst unter „Offen“ stellte. */
	wunsch: number;
	auf: number;
	hand: { betrag?: [am: number, wert: number | null]; faellig?: [am: number, wert: string | null] };
	erledigt: { von: string; als: string } | null;
	haken: Set<string>;
	/** Was die KI zuletzt dazu gesagt hat. */
	gelesen?: Fund;
	/** Seither kam etwas dazwischen, nach dem dieselbe Mitteilung noch einmal kommen darf. */
	epoche: number;
	/** Wer es sehen oder abhaken muss, hat sich geändert: Dann passen Eingangs-Tag und alte Mitteilungen vielleicht nicht mehr. */
	andere_leute: boolean;
};

let w: Welt;
let server: Awaited<ReturnType<typeof welt_starten>>['server'];
let personen: dok.Person[] = [];
/** Seit wann jemand auch bekommt, was keine Aufgabe hat. Zählt vom ersten Mal an, auch wenn es zwischendurch anders war. */
let alles_seit: number[] = [];
let belege: Beleg[] = [];
let rechnungen: Rechnung[] = [];
/** Was nach dem vorigen Schritt in der Datenbank stand. */
let stand = new Map<number, Dokument>();
let stoerungen = new Set<Stoerung>();
let kaputt = 0;
let [uhr, schritt_nr, basis, naechste] = [0, 0, 0, 0];
let freie: number[] = [];
type Verstoss = { regel: string; text: string };
let verstoss: Verstoss | undefined;
const melden = (regel: string, text: string) => void (verstoss ??= { regel, text });
const nummer = (id: number) => `#${id - basis}`;
const beleg = (id: number) => belege.find((b) => b.d.id === id)!;
const heute = () => tag_schluessel(new Date());
const stellen = (min: number) => vi.setSystemTime((uhr += min * 60_000));

/* ------------------------------------------------------------------ */
/* Paperless, die KI und der Push-Dienst                               */
/* ------------------------------------------------------------------ */

let mitten: { n: number; tun: () => Promise<unknown> } | undefined;
let nebenher: Promise<unknown>[] = [];
let regung = 0;
/** Hier wartet Kvit auf jemand anderen. Was mittendrin geschehen soll, geschieht jetzt; wartet es seinerseits auf das, was hier läuft, geht es danach weiter. */
async function punkt() {
	regung++;
	if (!mitten || --mitten.n > 0) return;
	const { tun } = mitten;
	mitten = undefined;
	let fertig = false;
	nebenher.push(tun().finally(() => (fertig = true)));
	for (let [still, vorher] = [0, regung]; !fertig && still < 8; still = vorher === regung ? still + 1 : 0) (vorher = regung), await new Promise((r) => setTimeout(r, 2));
}

/** Fragt die Attrappe ohne Umweg über das Netz. So passen in dieselbe Zeit viel mehr Abläufe. */
const fragen = (weg: string, o?: RequestInit) =>
	new Promise<Response>((r) => {
		const q = Object.assign(Readable.from(o?.body ? [Buffer.from(String(o.body))] : []), { url: weg.replace(/^https?:\/\/[^/]+/, ''), method: o?.method ?? 'GET', headers: { authorization: 'Token test' } });
		let status = 200;
		const s = { writeHead: (n: number) => ((status = n), s), end: (x?: string) => r(new Response(x, { status })) };
		server.emit('request', q as never, s as never);
	});

/** Was Paperless und die KI antworten, mit allem, was schiefgehen kann. */
async function antwort(weg: string, o?: RequestInit): Promise<Response> {
	const status = (s: number) => new Response('{}', { status: s, headers: { 'x-should-retry': 'false' } });
	const was = String(o?.body);
	if (weg.includes('/v1/messages')) {
		if (stoerungen.has('ki') || stoerungen.has('guthaben')) return status(stoerungen.has('ki') ? 529 : 400);
		const titel = was.match(/Titel laut Archiv: (.*?)\\n/)?.[1];
		const b = belege.find((x) => x.d.title === titel)!;
		b.gelesen = b.d.fund;
		return Response.json({ id: 'msg', type: 'message', role: 'assistant', model: 'probe', content: [{ type: 'text', text: JSON.stringify(b.d.fund) }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } });
	}
	// Die Fundstellen auf der Seite spielen hier keine Rolle.
	if (weg.includes('/preview/')) return status(404);
	if (stoerungen.has('paperless')) return status(503);
	if (stoerungen.has('eins') && weg.includes(`/api/documents/${kaputt}/`)) return status(500);
	if ((o?.method ?? 'GET') === 'GET') return fragen(weg, o);
	if (stoerungen.has('schreiben')) return status(503);
	// Ein Feld gibt es nur einmal, und eine unbekannte Nummer lehnt Paperless im Ganzen ab.
	if (weg.includes('custom_fields') && w.felder.some((f) => was.includes(`"name":"${f.name}"`))) return status(400);
	if (weg.includes('bulk_edit') && (JSON.parse(was) as { documents: number[] }).documents.some((id) => !w.dokumente.some((d) => d.id === id))) return status(400);
	const a = await fragen(weg, o);
	// Getan ist es, nur die Bestätigung geht verloren.
	return stoerungen.has('antwort') ? status(504) : a;
}

vi.mock('web-push', () => ({
	setVapidDetails: () => {},
	WebPushError: class extends Error {},
	sendNotification: async (abo: { endpoint: string }, nutzlast: string) => {
		const m = { ...(JSON.parse(nutzlast) as Post), an: abo.endpoint };
		await mitteilung(m);
		postfach.push(m);
		await punkt();
	}
}));

/* ------------------------------------------------------------------ */
/* Was ein Schritt tut                                                 */
/* ------------------------------------------------------------------ */

const KONTEN = new Map<number | null, string | null>([[null, null], [3, 'anna'], [4, 'ben'], [9, 'scanner']]);
const ABSENDER = [['Schornsteinfeger Lüders', IBANS.feger], ['Glanz & Gloria', IBANS.glanz], ['Tierversicherung Weser', IBANS.tier]] as const;

/** Ein Lauf wie in takt.ts, nur steht fest, ob er alles ansieht. Mehr als einer zugleich läuft auch dort nie. */
let laeuft = false;
async function lauf(alles = false) {
	if (laeuft) return;
	laeuft = true;
	for (const schritt of [dok.aufnehmen, () => dok.nachziehen(alles), dok.wartende_lesen, neue_melden, dok.felder_nachholen]) await schritt().catch(() => {});
	laeuft = false;
}

/** Text des Belegs und was die KI darin findet. */
function beschriften(b: Beleg, wie: Lesart, frist: number | null) {
	const { r, d } = b;
	const [kam, bis, kurz] = [tag_schluessel(d.added), tage_dazu(d.created, Math.max(frist ?? 9, 1)), b.was === 'mahnung' ? 'Zahlungserinnerung' : 'Rechnung'];
	const betrag = wie === 'betrag' ? r.betrag + 5 : r.betrag;
	b.alt = tage_zwischen(d.created, kam) > 45 && !(frist && tage_dazu(d.created, frist) >= kam);
	d.content = `${r.absender}\n${kurz} ${r.zweck}\nEndbetrag ${betrag.toFixed(2).replace('.', ',')} EUR\nBitte überweisen oder antworten bis zum ${bis.split('-').reverse().join('.')}, vielen Dank\nIBAN ${r.iban}`;
	const zahlweise = wie === 'abbuchung' || wie === 'unklar' ? wie : b.was === 'abbuchung' || b.was === 'unklar' ? b.was : 'ueberweisen';
	d.fund =
		wie === 'antworten' || (wie === 'richtig' && b.was === 'brief')
			? { ...LEER, kurz: 'Einladung', betrag: b.was === 'brief' ? null : betrag, waehrung: 'EUR', faellig: bis, antwort: 'Zum Ausflug anmelden' }
			: { ...LEER, kurz, zahlweise, betrag, waehrung: 'EUR', zahlung_wortlaut: 'überweisen', iban: r.iban, zweck: r.zweck, ...(frist === 2 ? { faellig: bis } : { frist_tage: frist }) };
}

function kommt(s: Extract<Schritt, { tu: 'kommt' }>) {
	const zahlbar = rechnungen.filter((r) => belege.some((b) => b.r === r && !['brief', 'abbuchung', 'unklar'].includes(b.was)));
	const andere = zahlbar[(s.zu ?? 0) % (zahlbar.length || 1)];
	const was = andere || ['brief', 'abbuchung', 'unklar'].includes(s.was) ? s.was : 'rechnung';
	const [absender, iban] = ABSENDER[rechnungen.length % 3];
	const dazu = (mehr: Partial<Rechnung>) => rechnungen[rechnungen.push({ zweck: `RE-${1000 + rechnungen.length}`, betrag: [53.13, 60][rechnungen.length % 2], absender, iban, tag: tage_dazu(heute(), -(s.alt ?? 0)), ...mehr, mehrere: false, leise: false }) - 1];
	const gleiche = (r: Rechnung) => rechnungen.filter((x) => x.zweck === r.zweck);
	let r: Rechnung;
	if (was === 'zweite' || was === 'mahnung') r = andere;
	else if (was === 'monat') {
		// Dieselbe Nummer, aber der jüngste Monat, zu dem es noch keine gibt.
		let tag = heute();
		while (gleiche(andere).some((x) => Math.abs(tage_zwischen(x.tag, tag)) < 12)) tag = tage_dazu(tag, -30);
		r = dazu({ ...andere, tag });
	} else {
		// Ein anderer Verein mit anderem Konto will denselben Betrag für denselben Zweck.
		const verein = was === 'verein' ? ABSENDER.find(([, x]) => !gleiche(andere).some((y) => y.iban === x)) : undefined;
		r = dazu(verein ? { zweck: andere.zweck, betrag: andere.betrag, tag: tage_dazu(andere.tag, (s.alt ?? 0) % 4), absender: verein[0], iban: verein[1] } : {});
	}
	const created = was === 'mahnung' ? heute() : was === 'zweite' ? tage_dazu(r.tag, (s.alt ?? 0) % 6) : r.tag;
	if (s.nummer === 'frei') freie.push(++naechste);
	const id = basis + ((s.nummer === 'nachzuegler' && freie.shift()) || ++naechste);
	// Kein Beleg trägt ein Datum aus der Zukunft.
	const d = w.ablegen({ id, absender: r.absender, art: was === 'brief' ? 'Brief' : 'Rechnung', title: `${was} ${r.zweck} ${belege.length}`, content: '', created: created > heute() ? heute() : created, added: new Date(Date.now() - 60_000).toISOString(), owner: s.wem ?? null, quelle: s.scan ? 'folder_consume' : 'email_consume' });
	const b: Beleg = { d, r, was, alt: false, wunsch: 0, auf: 0, hand: {}, erledigt: null, haken: new Set(), epoche: 0, andere_leute: false };
	beschriften(b, 'richtig', s.frist === undefined ? 9 : s.frist);
	if (s.sucht) w.ki_laeuft.add(id);
	r.leise ||= s.wem !== undefined;
	// Sehen sie nicht dieselben Personen, oder liest Kvit die Mahnung vor der Rechnung, sind zwei besser als keine.
	if (belege.some((x) => x.r === r && (x.d.owner !== d.owner || (was === 'mahnung' ? x.was !== was && !x.gelesen : x.was === 'mahnung')))) r.mehrere = true;
	belege.push(b);
	// Tragen mehrere Monate dieselbe Nummer, ist nicht sicher, zu welchem eine Mahnung gehört. Dann soll lieber jemand nachsehen.
	const monate = gleiche(r).filter((x) => x.iban === r.iban);
	if (monate.length > 1 && belege.some((x) => x.was === 'mahnung' && monate.includes(x.r))) for (const x of monate) x.mehrere = true;
}

const offen = (z?: Dokument) => !!z && z.aufgabe !== null && z.erledigtAm === null;
const wer = (s: Schritt) => personen[('p' in s && s.p) || 0];
/** Bei welchen Belegen der Schritt gerade etwas bewirkt. Sonst träfen die meisten ins Leere. */
const passt: Partial<Record<Tun, (b: Beleg, s: Schritt) => boolean>> = {
	erledigen: (b) => offen(stand.get(b.d.id)),
	unnoetig: (b) => offen(stand.get(b.d.id)),
	berichtigen: (b) => offen(stand.get(b.d.id)),
	oeffnen: (b) => !offen(stand.get(b.d.id)),
	gesehen: (b, s) => !b.haken.has(wer(s).id),
	ungesehen: (b, s) => b.haken.has(wer(s).id),
	neu_lesen: () => true,
	ki_liest: () => true,
	loeschen: (b) => w.dokumente.includes(b.d),
	besitzer: (b) => w.dokumente.includes(b.d),
	in_den_eingang: (b) => w.dokumente.includes(b.d) && !b.d.tags.length,
	aus_dem_eingang: (b) => w.dokumente.includes(b.d) && !!b.d.tags.length
};

/** Ein Fehler hieße „Interner Fehler“ am Bildschirm. Erlaubt ist er nur, wenn es den Beleg eben nicht mehr gibt. */
const tun = (s: Schritt): Promise<unknown> => ausfuehren(s).catch((f: Error) => /foreign key/.test(`${f.message} ${f.cause}`) || melden('Fehler', `${JSON.stringify(s)}: ${f.message} ${f.cause ?? ''}`));

async function ausfuehren(s: Schritt): Promise<unknown> {
	if (s.tu === 'mitten') {
		mitten = { n: s.n, tun: () => tun(s.b) };
		await tun(s.a);
		if (mitten) (mitten = undefined), await tun(s.b);
		return Promise.all(nebenher.splice(0));
	}
	if (s.tu === 'zugleich') return Promise.all(s.l.map(tun));
	const jetzt = ++schritt_nr;
	stellen(0.05);
	if (s.tu === 'kommt') return kommt(s);
	if (s.tu === 'lauf') return lauf(s.alles);
	if (s.tu === 'stoerung') return s.was === 'eins' && (kaputt = belege.at(-1)?.d.id ?? 0), s.aus ? stoerungen.delete(s.was) : stoerungen.add(s.was);
	if (s.tu === 'zeit') {
		stellen(s.min);
		// Erinnert wird nur am Tag.
		if (s.min >= 700) stellen((((35 - new Date(uhr).getUTCHours()) % 24) + 0.2) * 60);
		await lauf(s.alles);
		await erledigte_melden();
		if (!laeuft) (laeuft = true), await erinnern().finally(() => (laeuft = false));
		return;
	}
	if (s.tu === 'umfang') {
		const [i, { id }] = [s.p ?? 0, wer(s)];
		await umfang_setzen(id, s.umfang);
		[personen[i]] = await db.select().from(benutzer).where(eq(benutzer.id, id));
		if (s.umfang === 'alles') alles_seit[i] = Math.min(alles_seit[i], uhr);
		for (const b of belege) b.andere_leute = b.r.leise = true;
		return;
	}
	const wahl = belege.filter((b) => stand.has(b.d.id) && passt[s.tu]!(b, s));
	const b = wahl[(s.d ?? 0) % (wahl.length || 1)];
	if (!b) return;
	const { d, r } = b;
	const verwandt = belege.filter((x) => x.r.zweck === r.zweck);
	const p = wer(s);
	switch (s.tu) {
		case 'ki_liest':
			if (s.wie !== 'richtig') r.mehrere = true;
			return beschriften(b, s.wie, 9);
		case 'loeschen':
			w.dokumente = w.dokumente.filter((x) => x !== d);
			// Ohne die Rechnung steht die Mahnung für sich, und eine spätere Fassung der Rechnung auch.
			for (const x of verwandt) x.epoche++, (x.r.leise = true), (x.r.mehrere ||= verwandt.some((y) => y.was === 'mahnung'));
			return;
		case 'besitzer':
			d.owner = s.wem ?? null;
			b.andere_leute = true;
			for (const x of verwandt) x.epoche++, (x.r.mehrere = x.r.leise = true);
			return;
		case 'in_den_eingang':
		case 'aus_dem_eingang': {
			// Jemand räumt in Paperless selbst auf. Damit feststeht, was davor war, gleicht Kvit erst ab.
			if (stoerungen.size || laeuft) return;
			for (let i = 0; i < 2; i++) await dok.nachziehen(), stellen(0.05);
			const drin = s.tu === 'in_den_eingang';
			if (!(await db.$count(dokument, eq(dokument.id, d.id))) || !!d.tags.length === drin) return;
			d.tags = drin ? [2] : [];
			b.haken = new Set(drin ? [] : personen.map((x) => x.id));
			return dok.nachziehen();
		}
	}
	// Was man nicht sieht, kann man nicht antippen (zugriff.ts).
	const da = await dok.eines(d.id, p);
	if (!da) return;
	const vorher = { ...b, haken: new Set(b.haken) };
	b.epoche++;
	switch (s.tu) {
		case 'erledigen':
		case 'unnoetig': {
			const als = s.tu === 'unnoetig' ? 'unnoetig' : 'getan';
			Object.assign(b, { erledigt: { von: p.id, als }, auf: 0, haken: new Set([...b.haken, p.id]) });
			if (!(await dok.erledigen(d.id, als, p))) Object.assign(b, vorher);
			return;
		}
		case 'oeffnen': {
			Object.assign(b, { erledigt: null, auf: jetzt });
			r.mehrere = r.leise = true;
			const z = await dok.wieder_oeffnen(d.id, p);
			if (z && da.erledigtAm && da.erledigtGemeldet) await wieder_offen_melden(z, p);
			return;
		}
		case 'gesehen':
		case 'ungesehen':
			if (s.tu === 'gesehen') b.haken.add(p.id);
			else b.haken.delete(p.id);
			return dok.gesehen_setzen([d.id], s.tu === 'gesehen', p);
		case 'neu_lesen':
			b.wunsch = jetzt;
			return dok.neu_lesen(d.id);
		case 'berichtigen': {
			const faellig = typeof s.faellig === 'number' ? tage_dazu(heute(), s.faellig) : s.faellig;
			if (s.betrag !== undefined && s.betrag !== da.betrag) b.hand.betrag = [jetzt, s.betrag];
			if (faellig !== undefined && faellig !== da.faellig) b.hand.faellig = [jetzt, faellig];
			r.mehrere = true;
			// Antwortet Paperless nicht, steht der Fehler da, und es ist nichts geändert.
			return dok.berichtigen(d.id, { betrag: s.betrag, faellig, absender: s.absender }, p).catch((f) => (f instanceof PaperlessFehler && s.absender ? null : Promise.reject(f)));
		}
	}
}

/* ------------------------------------------------------------------ */
/* Was immer gilt                                                      */
/* ------------------------------------------------------------------ */

const darf = (p: dok.Person, z: Dokument) => z.besitzer === null || z.besitzer === p.benutzername;
/** Steht bei dieser Person unter „Neu“: was sie bekommt und noch nicht abgehakt hat. */
/** „Bitte ansehen“ bekommt auch, wer nur Offenes bekommt, solange es niemand getan hat: Vielleicht steht eine Frist darin. */
const anzusehen = (z: Dokument) => z.doppeltVon === null && z.stand !== 'wartet' && bitte_ansehen(z) && beleg(z.id).haken.size === 0;
const ist_neu = (p: dok.Person, z: Dokument) => darf(p, z) && !beleg(z.id).haken.has(p.id) && (z.aufgabe !== null || anzusehen(z) || (p.umfang === 'alles' && z.hinzugefuegtAm.getTime() >= alles_seit[personen.indexOf(p)]));
const FORDERT = /bitte(?: bis .*| heute noch)? überweisen|(?:Tage Zeit|noch offen|ist die Frist|letzte Tag|Tagen offen): /i;
const ERINNERT = /^(?:Seit \d+ Tagen offen|Die Frist ist vorbei|Heute ist der letzte Tag|Morgen ist die Frist|Noch \d+ Tage Zeit|Bitte .+ überweisen, danach ist )/;
const aus_marke = (m: Post) => Number(m.marke.match(/^dokument-(\d+)$/)?.[1]);

/** Für jede einzelne Mitteilung, in dem Moment, in dem sie hinausgeht. */
async function mitteilung(m: Post) {
	const id = Number(m.pfad.match(/^\/dokument\/(\d+)$/)?.[1]);
	if (!id) return;
	const zeile = async (x: number) => (await db.select().from(dokument).where(eq(dokument.id, x)))[0] as Dokument | undefined;
	const [z, b, was] = [await zeile(id), beleg(id), `${m.an} zu ${nummer(id)}: „${m.text}“`];
	// Verschwand es erst in diesem Augenblick, konnte Kvit es noch nicht wissen.
	if (!z) return stand.has(id) || melden('M1', `${was}, das gibt es nicht`);
	// Wechselte der Besitzer erst in diesem Augenblick, wusste die andere Person ohnehin schon davon.
	const fremd = (x?: Dokument) => !!x?.besitzer && x.besitzer !== m.an;
	if (fremd(z) && (fremd(stand.get(id)) || !stand.has(id))) melden('M2', `${was}, gehört aber ${z.besitzer}`);
	if (FORDERT.test(m.text) && !offen(z) && !(z.doppeltVon && offen(await zeile(z.doppeltVon)))) melden('M3', `${was}, ist aber nicht (mehr) offen`);
	if (FORDERT.test(m.text) && !m.gilt.includes(aus_marke(m))) melden('M4', `${was}, verschwindet bei der nächsten Gelegenheit vom Handy`);
	const vorher = postfach.filter((x) => x.an === m.an && x.pfad === m.pfad && (x as { epoche?: number }).epoche === b.epoche);
	Object.assign(m, { epoche: b.epoche });
	if (vorher.some((x) => x.text === m.text)) melden('M5', `${was}, zum zweiten Mal`);
	if (FORDERT.test(m.text) && !ERINNERT.test(m.text) && vorher.some((x) => ERINNERT.test(x.text))) melden('M6', `${was}, nach einer Erinnerung`);
}

/** Nach jedem Schritt. */
async function ansehen() {
	const alle = new Map((await db.select().from(dokument).orderBy(asc(dokument.id))).map((z) => [z.id, z]));
	const haken = await db.select().from(gesehen);
	for (const z of alle.values()) {
		const [b, war, was] = [beleg(z.id), stand.get(z.id), nummer(z.id)];
		if (z.doppeltVon !== null) {
			// Eine Kopie hat ein Original, das selbst zu überweisen ist oder war, um dieselbe Rechnung geht und das alle sehen, die auch sie sehen.
			const [o, wovon] = [alle.get(z.doppeltVon), `${was} ist Kopie von ${nummer(z.doppeltVon)}`];
			if (z.aufgabe !== null || z.erledigtAm) melden('K1', `${wovon} und hat selbst eine Aufgabe`);
			if (!o) melden('K2', `${wovon}, das es nicht gibt`);
			else if (o.doppeltVon !== null || o.aufgabe !== 'ueberweisen') melden('K3', `${wovon}, das selbst keine Überweisung ist`);
			else if (personen.some((p) => darf(p, z) && !darf(p, o))) melden('K4', `${wovon}, das nicht alle sehen, die ${was} sehen`);
			else {
				const r = beleg(o.id).r;
				// Eine Mahnung passt zu jedem Monat. Und war eine Nummer nicht zu lesen, zählen Absender, Tag und Betrag.
				const auch = b.was === 'mahnung' ? r.zweck === b.r.zweck && r.iban === b.r.iban : (!o.zweck || !z.zweck) && o.absender === z.absender && o.datum === z.datum;
				if (r !== b.r && !auch) melden('K5', `${wovon}, das ist aber eine andere Rechnung`);
				if (b.was !== 'mahnung' && beleg(o.id).was === 'mahnung') melden('K7', `${wovon}, das ist aber eine Mahnung`);
				if (b.was === 'mahnung' && !war?.doppeltVon && stand.get(o.id)?.erledigtAm && o.erledigtAm) melden('K6', `${wovon}, das war aber schon abgehakt`);
			}
		} else if (z.zahlweise === 'ueberweisen' && z.aufgabe === null && !(b.alt && z.zweifel.includes(ZU_ALT))) melden('O1', `${was} ist zu überweisen und steht nirgends`);

		// Von einer Kopie, die nachrückt, hörten alle schon über das Original.
		if (war?.doppeltVon && offen(z)) b.r.leise = true;

		// Abgehakt bleibt abgehakt, und nichts hakt sich von selbst ab. Wer nachrückt, ist erledigt wie das Original.
		if (z.erledigtAm && !b.erledigt && war?.doppeltVon) b.erledigt = belege.find((x) => x.r.zweck === b.r.zweck && x.erledigt?.von === z.erledigtVon && x.erledigt.als === z.erledigtAls)?.erledigt ?? null;
		if (!!z.erledigtAm !== !!b.erledigt || (b.erledigt && (z.erledigtVon !== b.erledigt.von || z.erledigtAls !== b.erledigt.als || !z.aufgabe))) melden('E1', `${was}: ${b.erledigt ? `${b.erledigt.als} gilt nicht mehr` : 'abgehakt hat das niemand'}`);

		// Offen bleibt offen, bis es jemand abhakt oder Kvit auf Wunsch noch einmal liest und sicher etwas anderes findet. Was jemand selbst dorthin gestellt hat, nimmt kein Lesen weg.
		const anders_gelesen = !b.auf && b.wunsch && ['abbuchung', 'keine'].includes(String(b.gelesen?.zahlweise));
		if (!offen(z) && !b.erledigt && !anders_gelesen && (b.auf || offen(war))) melden('O2', `${was} war offen und ist es nicht mehr`);
		if (offen(z) && offen(war) && war?.faellig && !z.faellig && !b.hand.faellig && b.gelesen?.zahlweise === 'unklar') melden('O3', `${was} hatte eine Frist und hat keine mehr`);
		// Was jemand berichtigt hat, gilt, bis Kvit auf Wunsch noch einmal liest.
		for (const k of ['betrag', 'faellig'] as const) if (b.hand[k] && b.hand[k][0] > b.wunsch && z[k] !== b.hand[k][1]) melden('B1', `${was}: ${k} ist ${z[k]} statt ${b.hand[k][1]}`);

		const ist = haken.filter((h) => h.dokumentId === z.id).map((h) => h.benutzerId);
		if (ist.sort().join() !== [...b.haken].sort().join()) melden('H1', `${was}: gesehen von ${ist.length} statt ${b.haken.size}`);
	}
	// „Neu“ ist, was jemand bekommt und noch nicht abgehakt hat. Umschalten blendet etwas aus, hakt es aber nicht ab.
	for (const p of personen) {
		const [ist, soll] = [(await dok.neue(p)).map((x) => x.d.id), [...alle.values()].filter((z) => ist_neu(p, z)).map((z) => z.id)].map((l) => l.sort((a, b) => a - b).map(nummer).join(', '));
		if (ist !== soll) melden('N1', `Bei ${p.benutzername} steht unter „Neu“: ${ist || 'nichts'}, richtig wäre: ${soll || 'nichts'}`);
	}
	// Von derselben Rechnung ist nur eine offen, sonst zahlt sie jemand zweimal.
	for (const r of rechnungen) {
		const l = [...alle.values()].filter((z) => beleg(z.id).r === r && offen(z));
		if (!r.mehrere && l.length > 1) melden('O4', `${l.map((z) => nummer(z.id)).join(' und ')} sind dieselbe Rechnung und beide offen`);
	}
	stand = alle;
}

/** Alles ist wieder erreichbar, und Kvit hatte Zeit: Dann stimmt auch, was in Paperless und auf den Handys steht. */
async function am_ende() {
	for (const b of belege) if (w.dokumente.includes(b.d) !== stand.has(b.d.id)) melden('P1', `${nummer(b.d.id)} ${stand.has(b.d.id) ? 'gibt es nicht mehr' : 'fehlt'}`);
	for (const z of stand.values()) {
		const [b, was] = [beleg(z.id), nummer(z.id)];
		const { d } = b;
		if (z.stand === 'wartet' || (z.stand === 'ungelesen' && Date.now() - z.hinzugefuegtAm.getTime() < 14 * 86_400_000)) melden('L1', `${was} ist immer noch ${z.stand}`);
		if (b.gelesen?.zahlweise === 'ueberweisen' && !z.erledigtAm && z.zahlweise !== 'ueberweisen') melden('L2', `${was} ist zu überweisen, hier steht ${z.zahlweise}`);
		const dort = [d.title, w.absender.find((x) => x.id === d.correspondent)?.name, d.created, KONTEN.get(d.owner)];
		if ([z.titel, z.absender, z.datum, z.besitzer].join() !== dort.join()) melden('P2', `${was} ist dort ${dort}, hier ${[z.titel, z.absender, z.datum, z.besitzer]}`);
		const felder = Object.fromEntries(d.custom_fields.map((f) => [w.felder.find((x) => x.id === f.field)!.name, f.value]));
		const soll = { Betrag: z.betrag === null ? undefined : `EUR${z.betrag.toFixed(2)}`, 'Erledigt am': z.erledigtAls === 'getan' ? tag_schluessel(z.erledigtAm!) : undefined, 'Fällig am': z.aufgabe && z.faellig && z.erledigtAls !== 'unnoetig' ? z.faellig : undefined };
		for (const [k, wert] of Object.entries(soll)) if (felder[k] !== wert && !(k === 'Fällig am' && b.hand.faellig && !offen(z))) melden(`P3 ${k}`, `${was}: in Paperless ${felder[k]}, richtig wäre ${wert}`);
		const fehlt = personen.some((p) => p.umfang === 'alles' && ist_neu(p, z));
		if (!b.andere_leute && (d.tags.length ? b.haken.size && !fehlt : fehlt)) melden('P4', `${was} haben ${fehlt ? 'nicht ' : ''}alle gesehen, im Eingang liegt es ${d.tags.length ? 'noch' : 'nicht mehr'}`);
		for (const p of personen) if (offen(z) && darf(p, z) && !b.r.leise && !postfach.some((x) => x.an === p.benutzername && (x.pfad.endsWith(`/${z.id}`) || x.marke === 'stapel'))) melden('M7', `${p.benutzername} hat von ${was} nie etwas gehört`);
	}
	// Auf dem Handy steht zu jeder Marke nur die letzte Mitteilung. Was abgehakt ist, fordert dort niemand anderen mehr auf, außer es gehörte zwischendurch nur einer Person.
	for (const m of new Map(postfach.map((x) => [`${x.an} ${x.marke}`, x])).values()) {
		const z = stand.get(aus_marke(m));
		const o = z?.doppeltVon ? stand.get(z.doppeltVon) : z;
		if (FORDERT.test(m.text) && o?.erledigtAm && o.erledigtGemeldet && !beleg(o.id).andere_leute && m.an !== personen.find((p) => p.id === o.erledigtVon)?.benutzername) melden('M8', `Bei ${m.an} steht noch „${m.text}“, ${nummer(o.id)} ist aber abgehakt`);
	}
	for (const p of personen) {
		const l = [...(await dok.offene(p)), ...(await dok.neue(p)).map((x) => x.d), ...(await dok.erledigte(p, { bis: null })).zeilen.map((x) => x.d)];
		for (const z of l) if (![null, p.benutzername].includes(KONTEN.get(beleg(z.id).d.owner)!)) melden('S1', `${p.benutzername} sieht ${nummer(z.id)}`);
	}
}

/* ------------------------------------------------------------------ */
/* Ein Ablauf                                                          */
/* ------------------------------------------------------------------ */

/** Mit Winterzeit, Jahreswechsel und Sommerzeit auf dem Weg. */
const BEGINN = ['2026-10-20T08:00:00Z', '2026-11-03T08:00:00Z', '2026-12-28T08:00:00Z', '2027-03-15T08:00:00Z'];

/** Der erste Verstoß, oder nichts. */
async function ablauf(saat: number, schritte: Schritt[]): Promise<Verstoss | undefined> {
	uhr = Date.parse(BEGINN[saat % BEGINN.length]);
	stellen(0);
	await leeren();
	w = welt_bauen();
	w.konten.push({ id: 9, username: 'scanner' });
	personen = [await person('anna'), await person('ben', saat % 3 ? 'offen' : 'alles')];
	alles_seit = [0, saat % 3 ? Infinity : 0];
	[belege, rechnungen, freie, nebenher, stoerungen, stand] = [[], [], [], [], new Set(), new Map()];
	[verstoss, mitten, laeuft, schritt_nr, naechste] = [undefined, undefined, false, 0, 0];
	// Eigene Nummern je Ablauf: Was Kvit sich im Speicher merkt, überlebt den einzelnen.
	basis += 1000;
	w.ablegen({ id: basis, title: 'Bestand', content: 'alt', tags: [], added: '2026-01-01T09:00:00Z' });
	await stammdaten(true);
	await dok.aufnehmen();
	const danach = [1, 1, 40, 1560, 1560, 1].map((min) => ({ tu: 'zeit', min, alles: true }) as Schritt);
	for (const s of [...schritte, null, ...danach]) {
		if (!s) stoerungen.clear(), w.ki_laeuft.clear();
		else await tun(s), await ansehen();
		if (gefunden()) return gefunden();
	}
	await am_ende();
	return gefunden();
}
const gefunden = () => verstoss;

/** Kürzere und einfachere Fassungen eines Schritts. */
function einfacher(s: Schritt): Schritt[][] {
	if (s.tu === 'zugleich') return [s.l, ...s.l.map((x) => [x]), ...s.l.map((_, i) => [{ ...s, l: s.l.filter((__, j) => j !== i) }])].filter((l) => l.length);
	if (s.tu === 'mitten') return [[s.a], [s.b], [s.a, s.b], ...(s.n > 1 ? [[{ ...s, n: s.n - 1 }]] : []), ...(['a', 'b'] as const).flatMap((k) => einfacher(s[k]).filter((l) => l.length === 1).map(([x]) => [{ ...s, [k]: x }]))];
	const ohne = Object.keys(s).filter((k) => !['tu', 'was', 'wie', 'min', 'umfang'].includes(k)).map((k) => [Object.fromEntries(Object.entries(s).filter(([x]) => x !== k)) as Schritt]);
	return s.tu === 'zeit' && s.min > 1 ? [[{ tu: 'lauf' }], [{ ...s, min: 1 }], ...ohne] : ohne;
}

/** Lässt weg, was für denselben Verstoß nicht nötig ist. */
async function eindampfen(saat: number, l: Schritt[], regel: string): Promise<Schritt[]> {
	const auch = async (x: Schritt[]) => (await ablauf(saat, x))?.regel === regel && ((l = x), true);
	for (let weiter = true; weiter; ) {
		weiter = false;
		for (let n = Math.max(1, l.length >> 1); n >= 1; n >>= 1) for (let i = 0; i < l.length; ) (await auch(l.toSpliced(i, n))) ? (weiter = true) : (i += n);
		for (let i = 0; i < l.length; i++) for (const x of einfacher(l[i])) if (await auch(l.toSpliced(i, 1, ...x))) { weiter = true; break; }
	}
	return l;
}

const ANFANG = performance.now();
beforeAll(async () => {
	server = (await welt_starten(() => w)).server;
	vi.stubGlobal('fetch', async (u: unknown, o?: RequestInit) => {
		const a = await antwort(String(u), o);
		await punkt();
		return a;
	});
	for (const art of ['error', 'warn', 'log'] as const) vi.spyOn(console, art).mockImplementation(() => {});
	vi.useFakeTimers({ toFake: ['Date'] });
});
afterAll(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	server.close();
});

test.each(BEKANNT)('%s', async (_, schritte) => expect(await ablauf(1, schritte)).toBeUndefined());

/** So lange, bis die ganze Datei zehn Sekunden gelaufen ist, auf jedem Rechner dieselben der Reihe nach. */
test('zufällige Abläufe', async () => {
	const bis = Math.max(ANFANG + Number(process.env.SEKUNDEN ?? 10) * 1000, performance.now() + 2000);
	const nur = Number(process.env.SAAT ?? 0);
	for (let saat = nur || 1; nur ? saat === nur : performance.now() < bis; saat++) {
		const schritte = erfinden(zufall(saat));
		const v = await ablauf(saat, schritte);
		if (!v) continue;
		const kurz = await eindampfen(saat, schritte, v.regel);
		const nochmal = await ablauf(saat, kurz);
		expect.fail(`Saat ${saat}, ${nochmal?.regel ?? v.regel}: ${nochmal?.text ?? v.text}\n${kurz.map((s) => `\t${JSON.stringify(s)}`).join(',\n')}`);
	}
}, 7_200_000);
