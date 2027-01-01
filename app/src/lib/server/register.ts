/**
 * Das Register: von jedem Dokument in Paperless, wonach man es wiederfindet,
 * im Speicher. Damit zählt, begrenzt und summiert Kvit sofort, ohne für jeden
 * Tipp dort nachzufragen. Der Text bleibt in Paperless, danach fragt nur die
 * Suche (suche.ts).
 *
 * Paperless bleibt der Bestand. Einmal in der Minute holt der Lauf (takt.ts),
 * was sich dort geändert hat, und alle paar Minuten alles noch einmal: Wer in
 * Paperless viele Dokumente auf einmal ändert, hinterlässt an ihnen keinen
 * neuen Zeitpunkt. Im Lesemodus prüft jeder Lauf alle Freigaben.
 * Was Kvit selbst ändert, steht sofort hier.
 */
import { eq, isNotNull, or } from 'drizzle-orm';
import type { Filter, Wahl, Auswahl } from '#lib/ablage';
import { zeit_name } from '#lib/ablage';
import { betrag_im_titel, type Geld } from '#lib/dokument';
import { arten_zu, vertraulich } from './arten';
import { db } from './db';
import { dokument, type Dokument } from './db/schema';
import { ist_konto_von, type Wer } from './dokumente';
import { nur_lesen } from './lesemodus';
import { live_stand, melden } from './live';
import { im_papierkorb } from './papierkorb';
import * as pl from './paperless';
import { zugang_nummer } from './zugang';

export type Eintrag = {
	id: number;
	titel: string;
	absender: number | null;
	art: number | null;
	/** Datum auf dem Beleg, JJJJ-MM-TT. */
	datum: string;
	themen: number[];
	besitzer: number | null;
	seiten: number | null;
	geld: Geld | null;
	/** Dann steht nie ein Betrag da. */
	vertraulich?: true;
	/** Dieselbe Rechnung liegt schon vor (dokumente.ts › doppeltVon). */
	kopie?: boolean;
};

/**
 * Der Betrag eines Dokuments: aus dem Zusatzfeld in Paperless, sonst aus dem
 * Titel. Liste, Beleg und Summen nehmen alle diese Funktion, damit sie nie
 * Verschiedenes zeigen. Vertrauliches bleibt leer.
 */
export function betrag_von(d: Pick<pl.PlDokument, 'title' | 'custom_fields'>, art: string | null, s: Pick<pl.Stammdaten, 'felder'>): Geld | null {
	if (vertraulich(art)) return null;
	const feld = pl.feld_nummer(s, 'betrag');
	const wert = feld === undefined ? undefined : d.custom_fields.find((f) => f.field === feld)?.value;
	const m = typeof wert === 'string' ? wert.match(/^([A-Z]{3})?(-?\d+(?:\.\d+)?)$/) : null;
	if (m) return { betrag: Number(m[2]), waehrung: m[1] ?? 'EUR' };
	return betrag_im_titel(d.title);
}

const eintrag = (d: pl.PlKurz, s: pl.Stammdaten, art = pl.art_von(d, s)): Eintrag => ({
	id: d.id,
	titel: d.title,
	absender: d.correspondent,
	art: d.document_type,
	datum: d.created.slice(0, 10),
	// Der Posteingang ist kein Thema.
	themen: d.tags.filter((t) => t !== s.eingang),
	besitzer: d.owner,
	seiten: d.page_count,
	geld: ohne_geloeschten(d.id, betrag_von(d, art, s)),
	...(vertraulich(art) ? { vertraulich: true } : {})
});

/** Beträge, die eben jemand gelöscht hat, wie sie in Paperless noch stehen: Dort kommt das erst hinter der Warteschlange an. Steht da etwas anderes, ist es so weit. */
const geloescht = new Map<number, string>();
const als_text = (g: Geld) => `${g.waehrung}${g.betrag}`;
function ohne_geloeschten(id: number, g: Geld | null): Geld | null {
	const alt = geloescht.get(id);
	if (alt === undefined) return g;
	if (g && als_text(g) === alt) return null;
	geloescht.delete(id);
	return g;
}

/* ------------------------------------------------------------------ */
/* Laden und nachziehen                                                */
/* ------------------------------------------------------------------ */

type Stand = {
	/** Zu welcher Verbindung es gehört (zugang.ts). */
	verbindung: number;
	alle: Map<number, Eintrag>;
	/** Das Jüngste zuerst. */
	liste: Eintrag[];
	/** Wie die Konten heißen. */
	konten: Map<number, string>;
	/** Bis zu welcher Änderung in Paperless es reicht. */
	bis: number;
	voll_am: number;
	/** Wie lange das Laden dauerte. */
	dauer: number;
};
let stand: Stand | undefined;
let laedt: Promise<{ stand: Stand; dokumente: pl.PlKurz[] }> | undefined;
/** Beim letzten Mal antwortete Paperless nicht: Dann steht das vielleicht noch auf einer offenen Seite. */
let fehlte = false;
/** Was sich in Paperless geändert hat oder dort weg ist und Kvit in der eigenen Tabelle vielleicht noch anders führt. */
const geaendert = new Set<number>();
/**
 * Gibt sie weiter (takt.ts), bis es einmal geklappt hat. Sonst sähe die andere Person einen alten Beleg noch bis zum nächsten vollen
 * Durchgang, den in Paperless jemand für sich allein genommen hat.
 */
export async function geaenderte_nachziehen(tun: (ids: number[]) => Promise<void>): Promise<void> {
	const ids = [...geaendert];
	await tun(ids);
	for (const id of ids) geaendert.delete(id);
}

const geordnet = (alle: Map<number, Eintrag>) => [...alle.values()].sort((a, b) => (a.datum < b.datum ? 1 : a.datum > b.datum ? -1 : b.id - a.id));
const gleich = (a: Eintrag | undefined, b: Eintrag | undefined) => JSON.stringify(a) === JSON.stringify(b);

/** Alles neu, von vorn. Kommen zwei zugleich, wartet die zweite auf die erste. */
function laden() {
	return (laedt ??= (async () => {
		const [verbindung, beginn] = [zugang_nummer(), Date.now()];
		if (stand && stand.verbindung !== verbindung) (geloescht.clear(), geaendert.clear());
		const dokumente = await pl.alle_kurz();
		// Trägt eins einen Absender, den Kvit noch nicht kennt, holt es die Namen gleich neu.
		const s = await pl.stammdaten_fuer(dokumente);
		const alle = new Map(dokumente.map((d) => [d.id, eintrag(d, s)]));
		const vorher = stand?.verbindung === verbindung ? stand.alle : undefined;
		stand = { verbindung, alle, liste: geordnet(alle), konten: s.konten, bis: Math.max(0, ...dokumente.map((d) => Date.parse(d.modified))), voll_am: beginn, dauer: Date.now() - beginn };
		const anders = vorher ? [...new Set([...vorher.keys(), ...alle.keys()])].filter((id) => !gleich(vorher.get(id), alle.get(id))) : [];
		for (const id of anders) geaendert.add(id);
		if (fehlte || anders.length) melden();
		fehlte = false;
		return { stand, dokumente };
	})()
		.catch((f) => {
			fehlte = true;
			throw f;
		})
		.finally(() => (laedt = undefined)));
}

const aktuell = async (): Promise<Stand> => (stand?.verbindung === zugang_nummer() ? stand : (await laden()).stand);

/** So oft holt Kvit alles neu. Dauert das länger, weil dort sehr viel liegt, seltener: Ein Fünfzigstel der Zeit ist es höchstens. */
const VOLL_MS = 5 * 60_000;
const faellig = (s: Stand, jetzt: number) => jetzt - s.voll_am >= Math.max(VOLL_MS, s.dauer * 50);

/** Ein Schritt des Laufs: was sich seit dem letzten Mal geändert hat. */
export async function register_nachziehen(jetzt = Date.now()): Promise<pl.PlKurz[] | undefined> {
	// Freigaben können wechseln, ohne dass sich Anzahl oder Änderungsdatum ändern.
	// Im Lesemodus benutzt nachziehen() dieselbe Liste für die lokalen Belege.
	if (nur_lesen()) return (await laden()).dokumente;
	const da = stand;
	if (!da || da.verbindung !== zugang_nummer() || faellig(da, jetzt)) return void (await laden());
	const { zahl, dokumente } = await pl.zuletzt_geaendert();
	if (stand !== da) return;
	const frisch = dokumente.filter((d) => Date.parse(d.modified) > da.bis);
	// Reicht die Seite nicht bis dorthin zurück, wo Kvit schon war, fehlt etwas dazwischen.
	if (frisch.length === dokumente.length && zahl > dokumente.length) return void (await laden());
	await einsetzen(frisch, da);
	da.bis = Math.max(da.bis, ...frisch.map((d) => Date.parse(d.modified)));
	// Mehr oder weniger als erwartet: Dort ist etwas gelöscht oder zurückgeholt.
	if (da.alle.size !== zahl) await laden();
}

async function einsetzen(dokumente: pl.PlKurz[], da: Stand) {
	if (dokumente.length === 0) return;
	const s = await pl.stammdaten_fuer(dokumente);
	da.konten = s.konten;
	const neu = dokumente.map((d) => eintrag(d, s)).filter((e) => !gleich(da.alle.get(e.id), e));
	for (const e of neu) (da.alle.set(e.id, e), geaendert.add(e.id));
	if (neu.length === 0) return;
	da.liste = geordnet(da.alle);
	melden();
}

/** Kvit hat dieses Dokument eben selbst geändert, oder es kam gerade dazu: Es steht sofort richtig da, nicht erst mit dem nächsten Lauf. */
export async function register_auffrischen(id: number): Promise<void> {
	const da = await aktuell();
	const d = await pl.eins_kurz(id);
	if (d) return einsetzen([d], da);
	register_ohne(id);
}

/** Dieses Dokument gibt es nicht mehr. */
export function register_ohne(id: number): void {
	if (!stand?.alle.delete(id)) return;
	stand.liste = geordnet(stand.alle);
	melden();
}

/** Jemand hat den Betrag gelöscht. */
export function register_ohne_betrag(id: number): void {
	const e = stand?.alle.get(id);
	if (!stand || !e?.geld) return;
	geloescht.set(id, als_text(e.geld));
	stand.alle.set(id, { ...e, geld: null });
	stand.liste = geordnet(stand.alle);
	melden();
}

/** Für die Tests: Das nächste Mal von vorn. */
export const register_vergessen = () => (geloescht.clear(), geaendert.clear(), (fehlte = false), void (stand = eigenes = undefined));

type Eigenes = Pick<Eintrag, 'geld' | 'kopie'> & { fehlt: boolean };
let eigenes: { stand: number; alle: Promise<Map<number, Eigenes>> } | undefined;
/**
 * Was Kvit an den Dokumenten, die es selbst führt, besser weiß als Paperless:
 * den Betrag, den es eben gelesen oder jemand berichtigt hat, denn dort kommt er
 * erst an, wenn die Warteschlange so weit ist. Und welches Papier nur die Kopie
 * eines anderen ist. Auch beim Lesen kann eine Freigabe wegfallen, nachdem
 * das Register geladen wurde. Es gilt bis zur nächsten Änderung (live.ts).
 */
function eigenes_lesen(): Promise<Map<number, Eigenes>> {
	const jetzt = live_stand();
	if (eigenes?.stand !== jetzt) {
		const alle = db
			.select({ id: dokument.id, betrag: dokument.betrag, waehrung: dokument.waehrung, von: dokument.doppeltVon, fehlt: dokument.fehlt })
			.from(dokument)
			.where(or(isNotNull(dokument.betrag), isNotNull(dokument.doppeltVon), eq(dokument.fehlt, true)))
			.then((l) => new Map(l.map((d): [number, Eigenes] => [d.id, { fehlt: d.fehlt, geld: d.betrag === null ? null : { betrag: d.betrag, waehrung: d.waehrung }, kopie: d.von !== null }])));
		const dieses = (eigenes = { stand: jetzt, alle });
		alle.catch(() => eigenes === dieses && (eigenes = undefined));
	}
	return eigenes.alle;
}

/* ------------------------------------------------------------------ */
/* Wer was sieht                                                       */
/* ------------------------------------------------------------------ */

/** Nur gemeinsame, unvertrauliche Belege. Auch wenn die lokale Tabelle einen Besitzerwechsel noch nicht kennt. */
export async function gemeinsam_im_register() {
	const { alle } = await aktuell();
	return (id: number) => {
		const e = alle.get(id);
		return e?.besitzer === null && !e.vertraulich && !im_papierkorb(id);
	};
}

/** Alles, was diese Person sehen darf, das Jüngste zuerst, und die Namen dazu. Ein Besitzer, den Kvit nicht kennt, sperrt. */
export async function sichtbare(p: Wer): Promise<{ liste: Eintrag[]; s: pl.Stammdaten }> {
	const { liste } = await aktuell();
	const [s, eigen] = [await pl.stammdaten(), await eigenes_lesen()];
	const meine = new Set([...s.konten].filter(([, name]) => ist_konto_von(p, name)).map(([id]) => id));
	const davon = liste.filter((e) => (e.besitzer === null || meine.has(e.besitzer)) && !eigen.get(e.id)?.fehlt && !im_papierkorb(e.id));
	return {
		liste: davon.map((e) => {
			const x = eigen.get(e.id);
			if (!x) return e;
			return { ...e, kopie: x.kopie, geld: x.geld && !e.vertraulich ? x.geld : e.geld };
		}),
		s
	};
}

/**
 * Der Betrag eines Dokuments, das Kvit selbst führt: was es gelesen oder jemand eingetragen hat, sonst wie in der Ablage der aus
 * Paperless oder aus dem Titel. Es wartet dafür auf nichts, „Neu“ und „Offen“ stehen auch ohne Paperless da.
 *
 * `nennen`: ob am Beleg eine Zeile dafür steht, und sei es „keiner“. Nicht bei Vertraulichem, und nicht, solange Kvit es nicht weiß.
 */
export function betrag_hier(d: Pick<Dokument, 'id' | 'art' | 'betrag' | 'waehrung' | 'besitzer'>): { geld: Geld | null; nennen: boolean } {
	const da = stand?.verbindung === zugang_nummer() ? stand : undefined;
	const e = da?.alle.get(d.id);
	// Ändert jemand die Art in Paperless, weiß das Register es als Erstes.
	if (vertraulich(d.art) || e?.vertraulich) return { geld: null, nennen: false };
	if (d.betrag !== null) return { geld: { betrag: d.betrag, waehrung: d.waehrung }, nennen: true };
	// Nahm es in Paperless eben jemand für sich, steht hier noch einen Augenblick lang der alte Besitzer. Der Betrag dazu ist aber schon der neue.
	const passt = e !== undefined && besitzer_name(e, da!.konten) === d.besitzer;
	return { geld: passt ? e.geld : null, nennen: passt };
}

/** `null`: dem ganzen Haushalt. Ein Konto ohne Namen sperrt. So steht es auch in der eigenen Tabelle (paperless.ts › namen). */
const besitzer_name = (e: Eintrag, konten: Map<number, string>) => (e.besitzer === null ? null : (konten.get(e.besitzer) ?? `konto-${e.besitzer}`));

/** Wem es gehört, `null`: dem ganzen Haushalt. `undefined`, wenn das Register es nicht kennt oder selbst noch fehlt. Ein Konto ohne Namen sperrt. */
export async function besitzer_im_register(id: number): Promise<string | null | undefined> {
	const e = (await aktuell().catch(() => undefined))?.alle.get(id);
	return e && besitzer_name(e, (await pl.stammdaten()).konten);
}

/** Eins davon, wenn diese Person es sehen darf. */
export async function eintrag_von(id: number, p: Wer): Promise<{ e: Eintrag; absender: string | null; art: string | null } | null> {
	const { liste, s } = await sichtbare(p);
	const e = liste.find((x) => x.id === id);
	return e ? { e, absender: (e.absender && s.absender.get(e.absender)) || null, art: e.art === null ? null : (s.arten.get(e.art) ?? pl.UNBEKANNTER_TYP) } : null;
}

/* ------------------------------------------------------------------ */
/* Eingrenzen und zählen                                               */
/* ------------------------------------------------------------------ */

type Probe = (e: Eintrag) => boolean;
/** Je Merkmal eine Probe, `null`, wo nichts gewählt ist. */
function proben(f: Filter, s: Pick<pl.Stammdaten, 'arten'>): Record<keyof Filter, Probe | null> {
	const arten = f.art === null ? null : new Set(arten_zu(f.art, s));
	return {
		absender: f.absender === null ? null : f.absender === 0 ? (e) => e.absender === null : (e) => e.absender === f.absender,
		// Ein Filter ohne passenden Dokumenttyp trifft nichts, nicht alles.
		art: arten === null ? null : f.art === OHNE_ART ? (e) => e.art === null : (e) => e.art !== null && arten.has(e.art),
		zeit: f.zeit === null ? null : (e) => e.datum.startsWith(f.zeit!),
		thema: f.thema === null ? null : (e) => e.themen.includes(f.thema!)
	};
}
const OHNE_ART = 'typ-0';

export function gefiltert(liste: Eintrag[], f: Filter, s: Pick<pl.Stammdaten, 'arten'>): Eintrag[] {
	const p = Object.values(proben(f, s)).filter((x) => x !== null);
	return p.length ? liste.filter((e) => p.every((x) => x(e))) : liste;
}

const zaehlen = <K>(liste: Eintrag[], von: (e: Eintrag) => K[]) => {
	const m = new Map<K, number>();
	for (const e of liste) for (const k of von(e)) m.set(k, (m.get(k) ?? 0) + 1);
	return m;
};
const nach_namen = (a: Wahl, b: Wahl) => a.name.localeCompare(b.name, 'de');
const nach_zahl = (a: Wahl, b: Wahl) => b.zahl - a.zahl || nach_namen(a, b);

/** Die Tags, die Kvit als Themen zeigt. Heißt einer wie ein Dokumenttyp („Rechnung“), wiederholt er nur die Art. In Paperless bleibt er, wie er ist. */
export function themen_aus(s: Pick<pl.Stammdaten, 'themen' | 'arten'>): Map<number, string> {
	const typen = new Set([...s.arten.values()].map((n) => n.toLowerCase()));
	return new Map([...s.themen].filter(([, n]) => !typen.has(n.toLowerCase())));
}
export const heisst_wie_eine_art = (name: string, s: Pick<pl.Stammdaten, 'arten'>): boolean => themen_aus({ themen: new Map([[0, name]]), arten: s.arten }).size === 0;

/**
 * Was sich noch auswählen lässt und wie viel dahinter steht. Gezählt wird, was
 * die übrigen Filter übrig lassen: Ist „2026“ gewählt, stehen bei den Absendern
 * nur die mit Post aus 2026. Ein Name steht nur da, wenn diese Person etwas
 * davon sieht, denn schon der Name kann verraten, was jemand für sich ablegt.
 */
export function auswahl(liste: Eintrag[], f: Filter, s: pl.Stammdaten): Auswahl {
	const p = proben(f, s);
	const ohne = (m: keyof Filter) => {
		const uebrige = Object.entries(p).filter(([k, x]) => k !== m && x !== null).map(([, x]) => x!);
		return uebrige.length ? liste.filter((e) => uebrige.every((x) => x(e))) : liste;
	};
	const absender = [...zaehlen(ohne('absender'), (e) => [e.absender ?? 0])];
	const arten = [...zaehlen(ohne('art'), (e) => [e.art ?? 0])];
	const themen = themen_aus(s);
	return {
		absender: [
			...absender.filter(([id]) => id !== 0).map(([id, zahl]) => ({ wert: String(id), name: s.absender.get(id) ?? 'Unbekannt', zahl })).sort(nach_namen),
			...absender.filter(([id]) => id === 0).map(([, zahl]) => ({ wert: '0', name: 'Ohne Absender', zahl }))
		],
		art: [
			...arten.filter(([id]) => id !== 0).map(([id, zahl]) => ({ wert: `typ-${id}`, name: s.arten.get(id) ?? pl.UNBEKANNTER_TYP, zahl })).sort(nach_zahl),
			...arten.filter(([id]) => id === 0).map(([, zahl]) => ({ wert: OHNE_ART, name: 'Ohne Art', zahl }))
		],
		zeit: [...zaehlen(ohne('zeit'), (e) => [e.datum.slice(0, 4)])].map(([wert, zahl]) => ({ wert, name: zeit_name(wert), zahl })).sort((a, b) => b.wert.localeCompare(a.wert)),
		thema: [...zaehlen(ohne('thema'), (e) => e.themen)].filter(([id]) => themen.has(id)).map(([id, zahl]) => ({ wert: String(id), name: themen.get(id)!, zahl })).sort(nach_namen)
	};
}
