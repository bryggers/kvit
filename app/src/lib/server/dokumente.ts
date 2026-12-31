/**
 * Die Dokumente, um die Kvit sich kümmert: aufnehmen, lesen, abhaken.
 *
 * Kvit fragt jede Minute, was seit dem letzten bekannten Dokument
 * dazugekommen ist (takt.ts). War eine Seite weg, holt der nächste Lauf
 * alles nach. Gemeldet wird erst, wenn die KI von Paperless den Titel
 * gesetzt und Kvit das Dokument gelesen hat (melden.ts).
 */
import { and, asc, desc, eq, exists, gte, inArray, isNotNull, isNull, lt, lte, notExists, notInArray, or, sql, type SQL } from 'drizzle-orm';
import { nur_lesen } from './lesemodus';
import { tag_mit_monat, type Geld } from '#lib/dokument';
import type { Stueck } from '#lib/nachschub';
import { tag_schluessel } from '#lib/zeit';
import { db } from './db';
import { benutzer, bon, dokument, gesehen, merker, type Benutzer, type Dokument } from './db/schema';
import { iban_vergleichen, KiFehler, lesen, type Gelesen, type IbanVergleich } from './lesen';
import { ZU_ALT } from './lesen/pruefen';
import { ibans_finden, kennung, tage_zwischen } from './lesen/text';
import { noch_nicht_frei } from './hinzufuegen';
import { melden } from './live';
import { im_papierkorb, papierkorb_nummern } from './papierkorb';
import * as pl from './paperless';
import { ist_paperless_konto } from './paperless_konto';
import { stellen_finden } from './seiten';
import { paperless_zugang, zugang_nummer } from './zugang';

const MINUTE = 60_000;
/** Länger wartet Kvit nicht auf die KI von Paperless. */
export const HOECHSTENS_WARTEN_MS = 15 * MINUTE;
/** So oft versucht Kvit, ein Dokument zu lesen, dann kommt der Push ohne Einzelheiten. */
const VERSUCHE = 10;
/** So weit sieht Kvit zurück, ob noch ein Dokument mit kleinerer Nummer aufgetaucht ist. */
const NACHZUEGLER_MS = 60 * MINUTE;
const TAG = 24 * 60 * MINUTE;
/** So viele verschwundene Dokumente prüft ein Lauf nach, die übrigen der nächste. */
const EINZELN_FRAGEN = 20;

/* ------------------------------------------------------------------ */
/* Merker                                                              */
/* ------------------------------------------------------------------ */

export async function merker_lesen(name: string): Promise<string | null> {
	const [m] = await db.select().from(merker).where(eq(merker.name, name));
	return m?.wert ?? null;
}

export async function merken(name: string, wert: string) {
	await db.insert(merker).values({ name, wert }).onConflictDoUpdate({ target: merker.name, set: { wert, am: new Date() } });
}

/* ------------------------------------------------------------------ */
/* Zusatzfelder in Paperless                                           */
/* ------------------------------------------------------------------ */

/** So lange wartet, wer gerade tippt, höchstens auf Paperless. Danach geht es im Hintergrund weiter, und was scheitert, holt der nächste Lauf nach. */
const GEDULD_MS = 3000;
function dort_nachtragen(was: string, ...arbeit: Promise<unknown>[]): Promise<unknown> {
	const alles = Promise.all(arbeit.map((p) => p.catch((f) => console.error(`[${was}] in Paperless noch nicht eingetragen:`, (f as Error).message))));
	return Promise.race([alles, new Promise((r) => setTimeout(r, GEDULD_MS).unref())]);
}

type Felder = Parameters<typeof pl.felder_setzen>[1];

/**
 * Was dort noch einzutragen ist. Je Dokument eins nach dem anderen, sonst
 * kämen „erledigt“ und gleich darauf „doch offen“ vielleicht verkehrt herum
 * an. Antwortet Paperless nicht, bleibt es hier stehen und geht mit dem
 * nächsten Lauf hinaus; nur ein Neustart von Kvit vergisst es.
 */
const einzutragen = new Map<number, Felder>();
const wird_eingetragen = new Map<number, Promise<void>>();
/** Wann es für ein Dokument wieder lohnt, wenn Paperless zwar antwortet, aber gerade nicht will. */
const zurueckgestellt = new Map<number, { mal: number; ab: number }>();
/** Damit sagt Paperless, dass es dieses Feld oder Dokument so nicht gibt. Das ändert auch die Zeit nicht. */
const ABGELEHNT = [400, 404];

function vermerken(id: number, felder: Felder): Promise<void> {
	if (nur_lesen()) return Promise.resolve();
	einzutragen.set(id, { ...einzutragen.get(id), ...felder });
	let p = wird_eingetragen.get(id);
	if (p) return p;
	p = vermerken_bis_leer(id).finally(() => wird_eingetragen.delete(id));
	wird_eingetragen.set(id, p);
	return p;
}

async function vermerken_bis_leer(id: number) {
	for (let f = einzutragen.get(id); f; f = einzutragen.get(id)) {
		einzutragen.delete(id);
		try {
			await pl.felder_setzen(id, f);
			zurueckgestellt.delete(id);
		} catch (fehler) {
			if (!(fehler instanceof pl.PaperlessFehler && ABGELEHNT.includes(fehler.status))) einzutragen.set(id, { ...f, ...einzutragen.get(id) });
			throw fehler;
		}
	}
}

/** Antwortet Paperless gar nicht, wartet alles auf den nächsten Lauf. Lehnt es nur dieses eine ab (Rechte, zu viele Anfragen), kommt es immer seltener dran. */
export async function felder_nachholen(jetzt = Date.now()) {
	for (const id of [...einzutragen.keys()]) {
		const z = zurueckgestellt.get(id);
		if (z && z.ab > jetzt) continue;
		try {
			await vermerken(id, {});
		} catch (f) {
			if (!(f instanceof pl.PaperlessFehler) || f.status < 400 || f.status >= 500) throw f;
			const mal = (z?.mal ?? 0) + 1;
			if (einzutragen.has(id)) zurueckgestellt.set(id, { mal, ab: jetzt + Math.min(2 ** mal, 360) * MINUTE });
			console.error(`[felder] ${id}: noch nicht vermerkt:`, f.message);
		}
	}
}

/* ------------------------------------------------------------------ */
/* Aufnehmen                                                           */
/* ------------------------------------------------------------------ */

async function angaben(d: pl.PlKurz) {
	const { absender, art, besitzer } = await pl.namen(d);
	const { eingang } = await pl.stammdaten();
	return {
		titel: d.title,
		absender,
		art,
		besitzer,
		datum: d.created.slice(0, 10),
		eingang: eingang !== null && d.tags.includes(eingang)
	};
}

/**
 * Was neu in Paperless ist. Beim allerersten Lauf gilt alles Vorhandene
 * als bekannt; nur was dort noch im Posteingang liegt, kommt still dazu.
 */
export async function aufnehmen(): Promise<number> {
	const merk = await merker_lesen('letztes_dokument');
	if (merk === null) {
		const [hoechste, eingang] = [await pl.hoechste_id(), await pl.im_eingang()];
		for (const d of eingang) await eintragen(d, 'hochgeladen', new Date());
		await merken('erstes_dokument', String(hoechste));
		await merken('letztes_dokument', String(hoechste));
		return eingang.length;
	}
	const bis = Number(merk);
	const ab = await merker_lesen('erstes_dokument');
	// Bestand von vor diesem Merker: Was es bis hierher gibt, gilt als bekannt.
	if (ab === null) await merken('erstes_dokument', merk);
	// Was eben jemand hochgeladen hat, gehört in Paperless noch dem Konto von Kvit, und niemand sähe es. Es wartet, bis es freigegeben
	// ist, und Kvit merkt sich seine Nummer: Dauert das länger als eine Stunde, stünde es sonst in keiner Liste mehr, die Kvit noch ansieht.
	const vorher = await noch_nicht_frei();
	const gewartet = await noch_wartende();
	const gefunden = [...(await pl.dokumente_nach(bis, new Date(Date.now() - NACHZUEGLER_MS))), ...(gewartet.length ? await pl.mehrere(gewartet) : [])];
	// Und noch einmal: Lädt jemand genau jetzt etwas hoch, steht es vielleicht schon in der Antwort.
	const gesperrt = vorher ?? (await noch_nicht_frei());
	const alle = [...new Map(gefunden.map((d) => [d.id, d])).values()].filter((d) => d.id > Number(ab ?? merk)).sort((a, b) => a.id - b.id);
	const wartet = (d: pl.PlDokument) => gesperrt !== null && d.owner === gesperrt;
	const bekannt = new Set(alle.length ? (await db.select({ id: dokument.id }).from(dokument).where(inArray(dokument.id, alle.map((d) => d.id)))).map((x) => x.id) : []);
	const neue = alle.filter((d) => !bekannt.has(d.id) && !wartet(d));
	const wartende = alle.filter((d) => !bekannt.has(d.id) && wartet(d)).map((d) => d.id);
	if (neue.length) {
		const aelteste = Math.min(...neue.map((d) => new Date(d.added).getTime()));
		// Die Aufgabe beginnt vor dem Eintrag; bei langer Warteschlange Stunden vorher.
		const quellen = await pl.quellen(new Date(aelteste - 24 * 60 * MINUTE));
		for (const d of neue) await eintragen(d, quellen.get(d.id) ?? 'hochgeladen', null);
	}
	// Erst danach: Bricht es mittendrin ab, kommt der Rest beim nächsten Mal dran.
	if (wartende.join() !== gewartet.join()) await merken(ZURUECKGESTELLT, JSON.stringify(wartende));
	const hoechste = Math.max(bis, ...alle.map((d) => d.id));
	if (hoechste > bis) await merken('letztes_dokument', String(hoechste));
	return neue.length;
}
/** Die Nummern, die noch warten (`aufnehmen`). */
const ZURUECKGESTELLT = 'zurueckgestellt';
const noch_wartende = async () => JSON.parse((await merker_lesen(ZURUECKGESTELLT)) ?? '[]') as number[];

async function eintragen(d: pl.PlDokument, quelle: string, gemeldetAm: Date | null) {
	await db
		.insert(dokument)
		.values({ id: d.id, ...(await angaben(d)), hinzugefuegtAm: new Date(d.added), dateiname: d.original_file_name, quelle, gemeldetAm })
		.onConflictDoNothing();
}

/**
 * Was Kvit zuletzt am Eingangs-Tag geändert hat, bis es dort angekommen ist.
 * Paperless arbeitet das hinter seiner Warteschlange ab, und liest es gerade
 * einen Stapel ein, dauert es Minuten. So lange sagt das alte Tag dort nichts:
 * Es hat niemand zurückgelegt. Steht da, was Kvit wollte, war es Kvit selbst,
 * auch wenn die Bestätigung unterwegs verloren ging, und was danach anders
 * ist, war jemand in Paperless.
 *
 * `hin_und_her`: Davor war noch das Gegenteil unterwegs, etwa abgehakt und
 * gleich zurückgenommen. Dann sieht der Anfang aus wie das Ende, und Kvit
 * verlässt sich eine Stunde lang auf keins von beiden.
 */
const selbst_gesetzt = new Map<number, { drin: boolean; am: number; hin_und_her: boolean }>();
/** Ob es im Posteingang liegen soll, solange das dort noch nicht angekommen ist. Sonst `undefined`. */
export const eingang_gewollt = (id: number): boolean | undefined => selbst_gesetzt.get(id)?.drin;
/** Für die Tests: Nichts ist unterwegs. */
export const eingang_vergessen = () => selbst_gesetzt.clear();
/** Danach kommt es wohl nicht mehr an. */
const EINGANG_MERKEN_MS = 60 * MINUTE;

async function eingang_setzen(ids: number[], drin: boolean): Promise<void> {
	if (ids.length === 0) return;
	const merke = () =>
		ids.forEach((id) => {
			const davor = selbst_gesetzt.get(id);
			selbst_gesetzt.set(id, { drin, am: Date.now(), hin_und_her: davor !== undefined && (davor.hin_und_her || davor.drin !== drin) });
		});
	merke();
	try {
		// Darf Kvit dort nichts ändern, bleibt es beim alten Stand. Sonst sähe der nächste Abgleich das Tag und hielte es für frisch gesetzt.
		if (await pl.eingang_setzen(ids, drin)) await db.update(dokument).set({ eingang: drin }).where(inArray(dokument.id, ids));
	} finally {
		merke();
	}
}

/**
 * Bei welchen Dokumenten nachzusehen ist, ob das Eingangs-Tag noch zu den
 * Haken passt. Immer nur ein Aufruf zugleich, sonst überholten sich „abhaken“
 * und „zurücknehmen“. Was scheitert, bleibt für den nächsten Lauf stehen.
 */
const anzusehen = new Set<number>();
let gleicht_an: Promise<void> | undefined;

function eingang_nachziehen(ids: number[]): Promise<void> {
	if (nur_lesen()) return Promise.resolve();
	for (const id of ids) anzusehen.add(id);
	return (gleicht_an ??= eingang_angleichen().finally(() => (gleicht_an = undefined)));
}

/** Der Posteingang in Paperless ist leer, sobald alle, die alles bekommen, ein Dokument abgehakt haben. */
async function eingang_angleichen() {
	while (anzusehen.size) {
		const ids = [...anzusehen];
		anzusehen.clear();
		const l = await db.select({ id: dokument.id, eingang: dokument.eingang, offen: sql<boolean>`${wartet_auf_haken()}` }).from(dokument).where(inArray(dokument.id, ids));
		for (const drin of [false, true]) {
			const falsch = l.filter((d) => d.offen === drin && d.eingang !== drin).map((d) => d.id);
			try {
				await eingang_setzen(falsch, drin);
			} catch (f) {
				for (const id of ids) anzusehen.add(id);
				throw f;
			}
		}
	}
}

/**
 * Titel, Absender, Besitzer und Posteingang nachziehen, wenn sich in
 * Paperless etwas geändert hat: jede Minute für das, was frisch oder offen
 * ist, und für `auch`, wo das Register etwas Neues sah. Mit `alles` für jedes
 * Dokument, das Kvit führt. Im Lesemodus kommt der ganze Bestand vom Register.
 */
export async function nachziehen(alles = false, auch: number[] = [], bestand?: pl.PlKurz[]): Promise<void> {
	// Hat in Paperless jemand sehr viele auf einmal geändert, ist es einfacher, alle anzusehen.
	if (auch.length > 1000) [alles, auch] = [true, []];
	const beginn = Date.now();
	const verbindung = zugang_nummer();
	const eingang = await pl.im_eingang();
	/** Ohne Eingangs-Tag in Paperless sagt „nicht im Eingang“ nichts. */
	const hat_eingang = (await pl.stammdaten()).eingang !== null;
	const drin = new Set(eingang.map((d) => d.id));
	const bekannt = await db
		.select({ id: dokument.id, fehlt: dokument.fehlt, eingang: dokument.eingang, titel: dokument.titel, absender: dokument.absender, art: dokument.art, datum: dokument.datum, besitzer: dokument.besitzer, offen: sql<boolean>`(${von_selbst_offen})` })
		.from(dokument)
		.where(
			alles || bestand
				? undefined
				: or(
						eq(dokument.eingang, true),
						ist_offen,
						// Eine Weile lang kann noch jemand den Titel ändern.
						gte(dokument.hinzugefuegtAm, new Date(Date.now() - 14 * TAG)),
						// Und was Kvit dort geändert hat, bis es angekommen ist.
						inArray(dokument.id, [...drin, ...selbst_gesetzt.keys(), ...auch])
					)
		);
	const da = new Map(bekannt.map((b) => [b.id, b]));
	const bis = Number((await merker_lesen('letztes_dokument')) ?? 0);
	const erstes = Number((await merker_lesen('erstes_dokument')) ?? bis);
	const wartet = await noch_wartende();
	let anders = false;

	// In Paperless von Hand zurück in den Posteingang gelegt: aufnehmen, aber nicht noch einmal melden.
	for (const d of eingang) {
		// Ganz frisch und noch unbekannt: Das nimmt der nächste Lauf als Neues auf, mit Mitteilung.
		const frisch = d.id > erstes && beginn - new Date(d.added).getTime() < NACHZUEGLER_MS;
		// Und was noch auf seine Freigabe wartet, kommt danach dazu, ebenso.
		if (da.has(d.id) || d.id > bis || frisch || wartet.includes(d.id)) continue;
		await eintragen(d, 'hochgeladen', new Date());
		anders = true;
	}

	const rest = bestand ?? (await pl.mehrere(bekannt.filter((b) => !drin.has(b.id)).map((b) => b.id)));
	// Zog Paperless unterwegs um, kam ein Teil vielleicht schon von dort. Der nächste Lauf sieht neu nach.
	if (verbindung !== zugang_nummer()) return;
	const frisch = new Map([...rest, ...eingang].map((d) => [d.id, d]));
	const fehlt = bekannt.filter((b) => !frisch.has(b.id));
	if (nur_lesen()) {
		// Eine entzogene Freigabe und ein gelöschter Beleg fehlen beide in der Liste.
		const weg = fehlt.filter((b) => !b.fehlt).map((b) => b.id);
		if (weg.length) await ausblenden(weg);
	}
	for (const b of bekannt) {
		const d = frisch.get(b.id);
		if (!d) continue;
		const { eingang: drin_jetzt, ...a } = await angaben(d);
		if (b.fehlt || a.titel !== b.titel || a.absender !== b.absender || a.art !== b.art || a.datum !== b.datum || a.besitzer !== b.besitzer) {
			// Nach einer Freigabe ist der aktuelle Eingang der Ausgangspunkt. Die bisherigen Haken bleiben.
			const neu = b.fehlt ? { ...a, fehlt: false, eingang: drin_jetzt, neuSeit: new Date() } : a;
			if (a.besitzer === b.besitzer) await db.update(dokument).set(neu).where(eq(dokument.id, b.id));
			else await umziehen(b.id, neu);
			anders = true;
		}
		// Hier noch offen, dort schon erledigt: Aus einer Sicherung kam ein älterer Stand zurück, oder jemand hat es dort eingetragen. Sonst zahlte es jemand zweimal.
		const erledigt = b.offen && !einzutragen.has(b.id) ? await pl.schon_erledigt(d) : null;
		if (erledigt) {
			await db.update(dokument).set({ ...war_getan(erledigt), dranVon: null, dranSeit: null }).where(and(eq(dokument.id, b.id), von_selbst_offen));
			anders = true;
		}
		const selbst = selbst_gesetzt.get(b.id);
		// Tippt gerade jemand auf „Gesehen“, ist die Antwort von eben schon alt.
		if (b.fehlt || !hat_eingang || (selbst?.am ?? 0) >= beginn) continue;
		// Ändert gerade jemand die Themen, bringt deren Liste vielleicht noch das alte Tag mit (paperless.ts › themen_aendern).
		if (selbst?.drin === drin_jetzt && !selbst.hin_und_her && !pl.wird_geaendert(b.id)) selbst_gesetzt.delete(b.id);
		if (drin_jetzt === b.eingang || (selbst && selbst.drin !== drin_jetzt)) continue;
		await db.update(dokument).set({ eingang: drin_jetzt }).where(eq(dokument.id, b.id));
		if (selbst?.drin === drin_jetzt) {
			// Nahm inzwischen jemand den Haken zurück, passt das Tag nicht mehr dazu.
			anzusehen.add(b.id);
			continue;
		}
		// Kvit war es nicht, also jemand in Paperless.
		if (drin_jetzt) {
			await db.update(dokument).set({ neuSeit: new Date() }).where(eq(dokument.id, b.id));
			await db.delete(gesehen).where(eq(gesehen.dokumentId, b.id));
		} else {
			const alle = db.select({
				dokumentId: sql<number>`${b.id}`.as('dokument_id'),
				benutzerId: benutzer.id,
				am: sql<Date>`now()`.as('am'),
				nurLokal: sql<boolean>`${nur_lesen()}::boolean`.as('nur_lokal')
			}).from(benutzer);
			await db.insert(gesehen).select(alle).onConflictDoNothing();
		}
		anders = true;
	}
	// Mit dem Dokument gingen hier auch Haken und „erledigt“ verloren. Deshalb fragt Kvit nach jedem einzeln nach, ehe es eins vergisst.
	// Erst jetzt: Klemmt es bei einem, gehört alles andere trotzdem schon der richtigen Person, ehe Mitteilungen hinausgehen.
	let klemmt: unknown;
	if (!nur_lesen()) {
		const sicher = alles || fehlt.some((b) => b.besitzer) ? await sieht_alles() : true;
		for (const b of fehlt.filter((b) => sicher || !b.besitzer).slice(0, EINZELN_FRAGEN)) {
			try {
				if (await pl.eines(b.id)) continue;
				await entfernen(b.id);
				anders = true;
			} catch (f) {
				klemmt ??= f;
			}
		}
	}
	// Scheitert das, ist nichts davon geschehen, und der nächste volle Lauf holt es nach. Das Übrige hier hängt nicht daran.
	if (alles && (await altes_abhaken().catch((f) => (console.error('[neu] nichts abgehakt:', (f as Error).message), false)))) anders = true;
	await eingang_aufraeumen();
	for (const [id, s] of selbst_gesetzt) if (s.am < beginn - EINGANG_MERKEN_MS) selbst_gesetzt.delete(id);
	if (anders) melden();
	if (klemmt) throw klemmt;
}

/**
 * Paperless ist umgezogen (einrichten.ts): Dort liegt vielleicht noch im
 * Posteingang, was hier seit dem Export abgehakt wurde. Zurückgelegt hat es
 * niemand. Die Haken bleiben, und der nächste Lauf räumt den Eingang dort auf.
 */
export const eingang_uebernehmen = (drin: number[], tx: Tx) => tx.update(dokument).set({ eingang: drin.length ? sql`${inArray(dokument.id, drin)}` : false }).where(vorhanden);

/** So lange steht etwas in „Neu“. Zu überweisen bleibt es danach trotzdem, in „Offen“. */
const NEU_TAGE = 90;
/** Wann zuletzt nach Altem gesehen wurde, einmal in der Stunde. */
const ALTES = 'altes_abgehakt';
/** Kvit konnte es nicht lesen oder weiß nicht, ob etwas zu tun ist: „Bitte ansehen“ (lib/dokument.ts). */
const verstanden = and(eq(dokument.stand, 'gelesen'), sql`${dokument.zahlweise} is distinct from 'unklar'`)!;

/**
 * Nach neunzig Tagen gilt etwas von selbst als gesehen. Sonst sammelt sich über die Jahre alles, was jemand nie
 * abhakt, meist bei dem, dessen Rechnungen die andere Person bezahlt. Ein gewöhnlicher Haken: Auch der Posteingang in
 * Paperless leert sich damit. `true`, wenn es etwas zu tun gab.
 *
 * - Gezählt wird nur, solange es jemand ansehen konnte: ab der ersten Anmeldung dieser Person, und ohne die Tage, an
 *   denen Kvit stand.
 * - Was Kvit nicht verstanden hat, bleibt stehen. Es steht nicht in „Offen“, also sähe es sonst niemand mehr.
 */
async function altes_abhaken(): Promise<boolean> {
	const jetzt = new Date();
	const vorbei = new Date(jetzt.getTime() - NEU_TAGE * TAG);
	const n = await db.transaction(async (tx) => {
		const [zuletzt] = await tx.select().from(merker).where(eq(merker.name, ALTES)).for('update');
		const stand_still = zuletzt ? jetzt.getTime() - new Date(zuletzt.wert).getTime() : 0;
		// Was seit dem Start dazukam, liegt damit nicht in der Zukunft.
		if (stand_still > TAG) await tx.update(dokument).set({ neuSeit: sql`least(now(), ${dokument.neuSeit} + ${stand_still / TAG} * interval '24 hours')` });
		const ab_heute = { wert: jetzt.toISOString(), am: jetzt };
		await tx.insert(merker).values({ name: ALTES, ...ab_heute }).onConflictDoUpdate({ target: merker.name, set: ab_heute });

		const abgehakt = new Set<number>();
		for (const p of await tx.select().from(benutzer).where(lt(benutzer.angelegtAm, vorbei))) {
			const seine = tx
				.select({
					dokumentId: dokument.id,
					benutzerId: sql<string>`${p.id}::uuid`.as('benutzer_id'),
					am: sql<Date>`now()`.as('am'),
					nurLokal: sql<boolean>`${nur_lesen()}::boolean`.as('nur_lokal')
				})
				.from(dokument)
				.where(and(ist_neu(p), verstanden, lt(dokument.neuSeit, vorbei)));
			for (const g of await tx.insert(gesehen).select(seine).onConflictDoNothing().returning({ id: gesehen.dokumentId })) abgehakt.add(g.id);
		}
		return abgehakt.size;
	});
	if (n) console.log(`[neu] ${n === 1 ? 'Ein Dokument gilt' : `${n} Dokumente gelten`} nach ${NEU_TAGE} Tagen als gesehen.`);
	return n > 0;
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Was Original und was Kopie ist, entscheidet immer nur einer zugleich. Sonst wird etwas die Kopie von einem Dokument, das im selben Moment verschwindet. */
const der_reihe_nach = <T>(tun: (tx: Tx) => Promise<T>): Promise<T> =>
	db.transaction(async (tx) => {
		await tx.execute(sql`select pg_advisory_xact_lock(20261224)`);
		return tun(tx);
	});

/** Ob Kvits Konto zuletzt auch sah, was einer Person gehört. */
let sah_alles = true;
export const kein_superuser = () => !nur_lesen() && !sah_alles;
/**
 * Im Schreibmodus löscht Kvit private Belege nur, wenn der Token noch einem Superuser gehört.
 * Sonst kann 404 auch eine fehlende Freigabe bedeuten. Bei Belegen ohne Besitzer könnte
 * inzwischen jemand das Dokument für sich genommen haben.
 */
async function sieht_alles(): Promise<boolean> {
	const befund = await pl.pruefen(await paperless_zugang());
	// Nur ein Aussetzer sagt nichts über das Konto.
	if ('gestoert' in befund) return false;
	const ja = 'konto' in befund && befund.konto.superuser;
	if (!ja && sah_alles) console.warn('[paperless] Kvits Konto ist dort kein Superuser. Private Belege brauchen eine Freigabe.');
	return (sah_alles = ja);
}

/** Auch nach einem Neustart bleibt der Beleg verborgen, bis Paperless ihn wieder liefert. */
async function ausblenden(ids: number[]) {
	await db.update(dokument).set({ fehlt: true }).where(inArray(dokument.id, ids));
	melden();
}

/** In Paperless gelöscht: Dann gibt es dazu auch nichts mehr zu tun. */
export async function entfernen(id: number) {
	const erben = await der_reihe_nach(async (tx) => {
		const [weg] = await tx.delete(dokument).where(eq(dokument.id, id)).returning();
		// Den Kassenbon dazu kennt Kvit noch eine Weile (bons.ts › aufraeumen). Gehörte der Beleg nur einer Person, bleibt es dabei.
		if (weg?.besitzer) await tx.update(bon).set({ besitzer: weg.besitzer }).where(eq(bon.dokumentId, id));
		return weg ? nachruecken(tx, weg) : [];
	});
	await erben_vermerken(erben);
}

/** Wem es in Paperless gehört, hat sich geändert: Original und Kopie sehen dann vielleicht nicht mehr dieselben Personen. */
async function umziehen(id: number, a: Angaben) {
	const erben = await der_reihe_nach(async (tx) => {
		const [war] = await tx.select().from(dokument).where(eq(dokument.id, id)).for('update');
		if (!war) return [];
		// Wer es erst jetzt sehen darf, für den ist es neu.
		const [jetzt] = await tx.update(dokument).set({ ...a, neuSeit: new Date() }).where(eq(dokument.id, id)).returning();
		if (jetzt.besitzer === null) await kopien_finden(tx, jetzt);
		const [original] = jetzt.doppeltVon ? await tx.select().from(dokument).where(eq(dokument.id, jetzt.doppeltVon)) : [];
		return [...(await nachruecken(tx, war, jetzt)), ...(original ? await nachruecken(tx, original, original) : [])];
	});
	await erben_vermerken(erben);
}

/** Sehen es jetzt alle, hat vielleicht schon jemand dieselbe Rechnung nur für sich. Bei ihm stünde sie sonst zweimal unter „Offen“. */
async function kopien_finden(tx: Tx, o: Dokument) {
	if (o.aufgabe !== 'ueberweisen' || o.betrag === null || o.doppeltVon) return;
	const eigene = await tx
		.select()
		.from(dokument)
		.where(and(vorhanden, isNotNull(dokument.besitzer), eq(dokument.betrag, o.betrag), eq(dokument.aufgabe, 'ueberweisen'), isNull(dokument.erledigtAm), isNull(dokument.doppeltVon), eq(dokument.vonHand, false)));
	for (const k of eigene) {
		const original = await original_suchen(tx, k.id, k, k as Pick<Gelesen, 'kurz' | 'betrag' | 'zweck' | 'iban'>);
		if (original?.id !== o.id || (o.iban && k.iban && o.iban !== k.iban)) continue;
		// Eine Mahnung zu etwas Abgehaktem bleibt offen, wie beim Lesen. Und „muss nicht überwiesen werden“ sagte jemand nur über seine eigene.
		if (o.erledigtAm && (ist_mahnung(k) || o.erledigtAls === 'unnoetig')) continue;
		await tx.update(dokument).set({ aufgabe: null, doppeltVon: o.id }).where(eq(dokument.id, k.id));
		await tx.update(dokument).set({ doppeltVon: o.id }).where(eq(dokument.doppeltVon, k.id));
	}
}

/** Gehört die Kopie noch zu diesem Original? Dann ist es selbst zu überweisen, wer sie sieht, sieht auch das Original, und solange es offen ist, geht es um denselben Betrag. Eine Rechnung gehört nie zu einer Mahnung. */
const gehoert_zu = (o: Dokument, kopie: Dokument) =>
	o.aufgabe === 'ueberweisen' && (o.besitzer === null || o.besitzer === kopie.besitzer) && (o.erledigtAm !== null || o.betrag === kopie.betrag) && (!ist_mahnung(o) || ist_mahnung(kopie));

/**
 * Das Original einer doppelten Rechnung fällt weg oder ist nicht mehr, was es
 * war (`jetzt`): Was nicht mehr dazugehört, rückt nach, offen oder erledigt
 * wie das Original. Sonst verschwände die Rechnung ganz. Zuerst die Kopien,
 * die alle sehen, Rechnungen vor Mahnungen, dann die älteste: Zu ihr gehören
 * die übrigen.
 */
async function nachruecken(tx: Tx, war: Dokument, jetzt?: Dokument): Promise<Dokument[]> {
	const kopien = await tx.select().from(dokument).where(eq(dokument.doppeltVon, war.id)).orderBy(asc(dokument.id));
	kopien.sort((a, b) => Number(a.besitzer !== null) - Number(b.besitzer !== null) || Number(ist_mahnung(a)) - Number(ist_mahnung(b)));
	const { aufgabe, aufgabeText, erledigtAm, erledigtVon, erledigtAls, erledigtGemeldet, dranVon, dranSeit, erinnert } = war;
	const erben: Dokument[] = [];
	for (const k of kopien) {
		if (jetzt && gehoert_zu(jetzt, k)) continue;
		const original = erben.find((e) => gehoert_zu(e, k));
		const [e] = await tx
			.update(dokument)
			// Mit der Aufgabe ist es auch für die neu, die nur Offenes bekommen.
			.set(original ? { doppeltVon: original.id } : { doppeltVon: null, neuSeit: new Date(), aufgabe, aufgabeText, erledigtAm, erledigtVon, erledigtAls, erledigtGemeldet, dranVon, dranSeit, ...(k.faellig === war.faellig ? { erinnert } : {}) })
			// Stellte es jemand eben selbst unter „Offen“, bleibt es dabei.
			.where(and(eq(dokument.id, k.id), eq(dokument.doppeltVon, war.id)))
			.returning();
		if (e && !original) erben.push(e);
	}
	return erben;
}

/** Wer nachrückt, trägt in Paperless dasselbe wie das Original: die Frist, oder wann es erledigt war. */
async function erben_vermerken(erben: Dokument[]) {
	for (const e of erben) {
		await vermerken(e.id, { ...felder_von(e), ...(e.erledigtAls === 'getan' ? { erledigt: tag_schluessel(e.erledigtAm!) } : {}) }).catch((f) =>
			console.error(`[nachgerückt] ${e.id}: Zusatzfelder nicht gesetzt:`, (f as Error).message)
		);
	}
}

/** Betrag und Frist, wie sie in Paperless stehen sollen. */
const felder_von = (d: Dokument): Felder => ({
	...(d.betrag !== null ? { betrag: `${d.waehrung}${d.betrag.toFixed(2)}` } : {}),
	...(d.aufgabe && d.faellig && d.erledigtAls !== 'unnoetig' ? { faellig: d.faellig } : {})
});

/* ------------------------------------------------------------------ */
/* Lesen                                                               */
/* ------------------------------------------------------------------ */

/** Aufgegeben heißt nicht vergessen: War die Claude-API gestört oder das Guthaben leer, versucht Kvit es so viele Stunden später wieder. */
const NACHLESEN_STUNDEN = [1, 2, 4, 8, 24];
/** Danach nur noch einmal in der Woche: Was sich nie lesen lässt, kostet sonst jeden Tag eine Anfrage. */
const NACHLESEN_SELTENER_TAGE = 14;
const NACHLESEN_TAGE = 90;
const nachlesen = new Map<number, { mal: number; ab: number; vorgezogen?: boolean }>();
/** Was seit dem letzten Erfolg der KI scheiterte. Sind es mehrere, lag es wohl an ihr: Liest sie wieder, ist alles dran, was wartet. Jedes nur einmal, sonst kostet, was sich nie lesen lässt, nach jedem neuen Beleg eine Anfrage. */
const gescheitert = new Set<number>();
/** Danach ist erst einmal das Melden dran, der Rest kommt mit dem nächsten Lauf. */
const LESEN_HOECHSTENS_MS = 2 * MINUTE;

export async function wartende_lesen(jetzt = new Date()): Promise<number> {
	const aufgegeben = sql<boolean>`${dokument.stand} = 'ungelesen'`;
	const [selten, zuletzt] = [NACHLESEN_SELTENER_TAGE, NACHLESEN_TAGE].map((tage) => new Date(jetzt.getTime() - tage * TAG));
	// Nach zwei Wochen nur noch, was niemand abgehakt hat: Was jemand längst von Hand überwiesen hat, stünde sonst wieder unter „Offen“.
	const unbeachtet = notExists(db.select({ eins: sql`1` }).from(gesehen).where(eq(gesehen.dokumentId, dokument.id)));
	// Was noch ruht, bleibt draußen, sonst belegt es die vierzig Plätze.
	const ruht = [...nachlesen].filter(([, n]) => n.ab > jetzt.getTime()).map(([id]) => id);
	const wartend = await db
		.select()
		.from(dokument)
		// Was schon vor Kvit im Eingang lag, zählt ab dem Tag, an dem Kvit es aufnahm (`gemeldetAm`).
		.where(and(vorhanden, or(eq(dokument.stand, 'wartet'), and(aufgegeben, or(gte(dokument.hinzugefuegtAm, zuletzt), gte(dokument.gemeldetAm, zuletzt)), or(gte(dokument.hinzugefuegtAm, selten), unbeachtet), ruht.length ? notInArray(dokument.id, ruht) : undefined))))
		// Was schon vor Kvit im Eingang lag, hält den Brief von heute nicht auf, auch wenn der einen zweiten Versuch braucht. Und was klemmt, die anderen nicht.
		.orderBy(aufgegeben, sql`${dokument.gemeldetAm} is not null`, asc(dokument.versuche), asc(dokument.id))
		.limit(40);
	// Scheitert gerade alles, genügt von dem Aufgegebenen eins als Probe. Liest die KI es, ist gleich das Übrige dran.
	const probe = wartend.find((w) => w.stand !== 'wartet');
	const dran = gescheitert.size > 1 ? wartend.filter((w) => w.stand === 'wartet' || w === probe) : wartend;
	if (dran.length === 0) return 0;
	const ki = await pl.ki_arbeitet_an();
	const beginn = Date.now();
	let fertig = 0;
	try {
		for (const w of dran) {
			if (Date.now() - beginn > LESEN_HOECHSTENS_MS) break;
			const alter = jetzt.getTime() - w.hinzugefuegtAm.getTime();
			// Eine halbe Minute Vorlauf: Paperless legt die Aufgabe für seine KI erst nach dem Einlesen an.
			if (alter < 30_000 || (ki.has(w.id) && alter < HOECHSTENS_WARTEN_MS)) continue;
			if ((await einlesen(w, jetzt)) !== 'spaeter') fertig++;
		}
	} finally {
		if (fertig) melden();
	}
	return fertig;
}

/** `spaeter`: noch ein Versuch im nächsten Lauf. `aufgegeben`: erst einmal ohne Einzelheiten weiter. */
type Ausgang = 'gelesen' | 'aufgegeben' | 'spaeter';
const liest = new Map<number, Promise<Ausgang>>();
/** Zwei zugleich für dasselbe Dokument wären doppelt bezahlt: Wer dazukommt, wartet auf den ersten. */
function einlesen(w: Dokument, jetzt = new Date()): Promise<Ausgang> {
	// Was in den Papierkorb kommt, ruht (papierkorb.ts). Erst hier gefragt: Fände es jetzt noch eine Überweisung, ginge die mit dem Dokument unter.
	if (im_papierkorb(w.id)) return Promise.resolve('spaeter');
	let p = liest.get(w.id);
	if (!p) liest.set(w.id, (p = bewacht(w, jetzt).finally(() => liest.delete(w.id))));
	return p;
}

/**
 * So oft darf Kvit beim selben Dokument abstürzen, dann gibt es auf. Ein gebautes PDF von zwei Kilobyte kann den Speicher füllen, und das kommt in
 * keinem `catch` an: Nach dem Neustart wäre es gleich wieder dran, und das für immer.
 */
const ABSTUERZE = 3;
async function bewacht(w: Dokument, jetzt: Date): Promise<Ausgang> {
	const name = `liest_${w.id}`;
	const mal = Number((await merker_lesen(name)) ?? 0);
	if (mal >= ABSTUERZE) {
		await db
			.update(dokument)
			.set({ stand: 'gelesen', zahlweise: 'unklar', gelesenMit: 'regel:abgebrochen', zweifel: ['Kvit konnte dieses Dokument nicht zu Ende lesen. Bitte selbst ansehen.'] })
			.where(eq(dokument.id, w.id));
		await db.delete(merker).where(eq(merker.name, name));
		console.error(`[lesen] ${w.id}: ${ABSTUERZE}-mal dabei abgestürzt, Kvit liest es nicht mehr.`);
		return 'aufgegeben';
	}
	await merken(name, String(mal + 1));
	try {
		return await lesen_und_sichern(w, jetzt);
	} finally {
		await db.delete(merker).where(eq(merker.name, name));
	}
}

/** Liest Kvit es gerade, bis es damit fertig ist: Was dabei herauskommt, gilt schon. */
export const zu_ende_gelesen = async (id: number): Promise<void> => void (await liest.get(id)?.catch(() => undefined));

type Angaben = Omit<Awaited<ReturnType<typeof angaben>>, 'eingang'>;

/** Liest ein Dokument und sichert, was dabei herauskam. Wirft nur, wenn Paperless ganz weg ist. */
async function lesen_und_sichern(w: Dokument, jetzt: Date): Promise<Ausgang> {
	let a: Partial<Angaben> = {};
	try {
		const d = await pl.eines(w.id);
		if (!d) {
			if (nur_lesen()) {
				await ausblenden([w.id]);
				return 'spaeter';
			}
			// Bis Kvits Konto es wieder sieht, zählt das als Versuch wie jeder andere.
			if (w.besitzer && !(await sieht_alles())) throw new Error('Paperless zeigt es Kvits Konto nicht.');
			await entfernen(w.id);
			return 'gelesen';
		}
		// Den Eingang führt nachziehen(); hier könnte er schon wieder alt sein.
		const { eingang: _, ...frisch } = await angaben(d);
		a = frisch;
		const erstes = Number((await merker_lesen('erstes_dokument')) ?? 0);
		// Ob ein Beleg alt ist und was „sofort“ heißt, zählt ab dem Tag, an dem er zu Kvit kam, auch wenn es ihn später noch einmal liest und noch einmal meldet. Was älter ist als Kvit, kam, als Kvit es aufnahm.
		const g = await lesen(d, tag_schluessel((w.id > erstes ? null : w.gemeldetAm) ?? w.hinzugefuegtAm));
		const vergleich = g.aufgabe === 'ueberweisen' && g.iban ? await iban_vergleichen(d, g.iban) : null;
		const stellen = await stellen_finden(w.id, g.markieren).catch((f) => {
			console.warn(`[lesen] ${w.id}: Fundstellen nicht gefunden:`, (f as Error).message);
			return [];
		});
		const erledigt = await pl.schon_erledigt(d);
		const e = await sichern(w, frisch, g, vergleich, stellen, erstes, ibans_finden(d.content ?? ''), erledigt);
		nachlesen.delete(w.id);
		if (g.gelesenMit === 'ki') {
			if (gescheitert.size > 1) for (const n of nachlesen.values()) if (!n.vorgezogen) Object.assign(n, { ab: 0, vorgezogen: true });
			gescheitert.clear();
		}
		if (!e) return 'gelesen';
		// Was nach dem vorigen Lesen dort stand und nicht mehr gilt, kommt wieder weg.
		await vermerken(w.id, { ...(w.betrag !== null ? { betrag: null } : {}), ...(w.faellig !== null ? { faellig: null } : {}), ...felder_von(e) }).catch((f) => console.error(`[lesen] ${w.id}: Zusatzfelder nicht gesetzt:`, (f as Error).message));
		return 'gelesen';
	} catch (f) {
		// Antwortet Paperless gar nicht, liegt es nicht an diesem Dokument: kein Versuch, der nächste Lauf macht weiter.
		if (f instanceof pl.PaperlessFehler && !(await pl.erreichbar())) throw f;
		if (f instanceof KiFehler) gescheitert.add(w.id);
		const aufgeben = w.versuche + 1 >= VERSUCHE || (f instanceof KiFehler && !f.spaeter);
		// Was beim vorigen Lesen herauskam, gilt weiter.
		const schon_gelesen = w.gelesenMit !== null;
		let dann = '';
		if (aufgeben && !schon_gelesen) {
			const bisher = nachlesen.get(w.id);
			const mal = bisher?.mal ?? 0;
			const lange_her = jetzt.getTime() - Math.max(w.hinzugefuegtAm.getTime(), w.gemeldetAm?.getTime() ?? 0) > NACHLESEN_SELTENER_TAGE * TAG;
			const stunden = lange_her ? 7 * 24 : NACHLESEN_STUNDEN[Math.min(mal, NACHLESEN_STUNDEN.length - 1)];
			nachlesen.set(w.id, { ...bisher, mal: mal + 1, ab: jetzt.getTime() + stunden * 60 * MINUTE });
			dann = `, noch einmal in ${stunden} Std.`;
		}
		console.error(`[lesen] ${w.id} gescheitert${dann}:`, (f as Error).message);
		if (a.besitzer !== undefined && a.besitzer !== w.besitzer) await umziehen(w.id, a as Angaben);
		await db
			.update(dokument)
			.set({ ...a, versuche: Math.min(w.versuche + 1, 1000), ...(aufgeben ? { stand: schon_gelesen ? 'gelesen' : 'ungelesen' } : {}) })
			.where(eq(dokument.id, w.id));
		return aufgeben ? 'aufgegeben' : 'spaeter';
	}
}

/**
 * Trägt ein, was beim Lesen herauskam, neben dem, was inzwischen jemand
 * entschieden hat: Von Hand berichtigt, unter „Offen“ gestellt oder
 * abgehakt gilt mehr als gelesen.
 */
async function sichern(w: Dokument, a: Angaben, g: Gelesen, vergleich: IbanVergleich | null, stellen: Dokument['stellen'], erstes: number, konten: string[], erledigt: string | null): Promise<Dokument | null> {
	const { markieren: _, ...werte } = g;
	let erben: Dokument[] = [];
	const e = await der_reihe_nach(async (tx) => {
		const [da] = await tx.select().from(dokument).where(eq(dokument.id, w.id)).for('update');
		if (!da) return null;
		const von_hand = (k: 'betrag' | 'faellig' | 'aufgabe') => (da.gelesenMit === null ? da[k] !== null : da[k] !== w[k]);
		// Hat jemand während des Lesens Titel, Absender oder Datum berichtigt, kennt die Antwort von vorhin das noch nicht.
		for (const k of Object.keys(a) as (keyof Angaben)[]) if (da[k] !== w[k]) a = { ...a, [k]: da[k] };
		const neu = { ...werte, doppeltVon: null as number | null };
		// Ein Betrag gilt nie ohne seine Währung.
		if (von_hand('betrag')) [neu.betrag, neu.waehrung] = [da.betrag, da.waehrung];
		if (von_hand('faellig')) neu.faellig = da.faellig;
		// Was jemand selbst unter „Offen“ gestellt hat, nimmt kein Lesen dort wieder weg. Alles andere nur, wenn es etwas Sicheres findet: „unklar“ oder „zu alt“ genügt nicht.
		const bleibt = da.aufgabe !== null && (da.vonHand ? neu.aufgabe !== 'ueberweisen' : !neu.aufgabe && ['unklar', 'ueberweisen'].includes(neu.zahlweise));
		if (da.erledigtAm || bleibt || von_hand('aufgabe')) {
			neu.aufgabe = da.aufgabe as Gelesen['aufgabe'];
			neu.aufgabeText = da.aufgabeText;
			neu.zahlweise = da.zahlweise as Gelesen['zahlweise'];
			neu.zweifel = neu.zweifel.filter((z) => z !== ZU_ALT);
			// Was diesmal nicht zu lesen war, gilt weiter wie bisher: Ohne Frist erinnerte niemand mehr daran.
			const { betrag, faellig, empfaenger, iban, bic, zweck } = da;
			for (const [k, alt] of Object.entries({ betrag, faellig, empfaenger, iban, bic, zweck })) if (alt !== null && (bleibt || neu[k as 'zweck'] === null)) Object.assign(neu, { [k]: alt, ...(k === 'betrag' ? { waehrung: da.waehrung } : {}) });
		} else if (neu.aufgabe === 'ueberweisen') {
			const original = await original_suchen(tx, w.id, a, neu);
			if (original?.erledigtAm && ist_mahnung({ ...a, ...neu })) neu.zweifel = [...neu.zweifel, await schon_abgehakt(tx, original)];
			// Nur was noch keine Überweisung war, kann eine Kopie sein. Sonst hielten sich zwei am Ende gegenseitig dafür, und keine stünde mehr da.
			else if (original?.iban && neu.iban && original.iban !== neu.iban && !konten.includes(original.iban)) {
				// Dieselbe Rechnung mit zwei Konten: Eine davon kann gefälscht sein, und welche, weiß Kvit nicht. Beide bleiben stehen, und beide sagen es.
				neu.zweifel = [...neu.zweifel, ZWEI_KONTEN];
				if (!original.zweifel.includes(ZWEI_KONTEN)) await tx.update(dokument).set({ zweifel: [...original.zweifel, ZWEI_KONTEN] }).where(eq(dokument.id, original.id));
			} else if (original && da.aufgabe !== 'ueberweisen') Object.assign(neu, { aufgabe: null, doppeltVon: original.id });
		}
		const [e] = await tx
			.update(dokument)
			.set({
				...a,
				...neu,
				...(vergleich ? { ibanVergleich: vergleich.stand, ibanZuletzt: vergleich.zuletzt } : neu.iban && neu.iban === da.iban ? {} : { ibanVergleich: null, ibanZuletzt: null }),
				stellen,
				// Eine andere Frist als vorher erinnert von vorn.
				erinnert: neu.faellig === da.faellig ? da.erinnert : 0,
				// Erst jetzt stellt sich heraus, dass etwas zu tun ist: Das soll auch erfahren, wer nur Offenes bekommt.
				gemeldetAm: neu.aufgabe && !da.aufgabe && w.id > erstes ? null : da.gemeldetAm,
				// Und die neunzig Tage beginnen neu, auch wenn es seit eben jemand anders sehen darf.
				...((neu.aufgabe && !da.aufgabe) || a.besitzer !== da.besitzer ? { neuSeit: new Date() } : {}),
				// Auch beim erneuten Lesen kann erstmals eine Aufgabe entstehen, die in Paperless schon erledigt ist.
				...(erledigt && neu.aufgabe && !da.erledigtAm && !da.vonHand ? war_getan(erledigt) : {}),
				stand: 'gelesen'
			})
			.where(eq(dokument.id, w.id))
			.returning();
		// Doch keine Überweisung, oder über einen anderen Betrag: Seine Kopien stehen dann wieder für sich.
		erben = await nachruecken(tx, da, e);
		return e;
	});
	await erben_vermerken(erben);
	return e;
}

const ZWEI_KONTEN = 'Diese Rechnung kam zweimal, mit verschiedenen Bankverbindungen. Vor dem Überweisen beim Absender nachfragen.';

/** Gelesen, aber ob und wie viel bezahlt ist, war dem Text nicht zu entnehmen. */
export const zahlung_unklar = and(
	isNull(dokument.aufgabe),
	or(
		eq(dokument.stand, 'ungelesen'),
		and(
			eq(dokument.stand, 'gelesen'),
			or(
				isNull(dokument.zahlweise),
				eq(dokument.zahlweise, 'unklar'),
				// Ohne Dokument-KI bedeutet „keine“ nur, dass keine Zahlungsanweisung gefunden wurde.
				and(eq(dokument.gelesenMit, 'regel:keine-ki'), eq(dokument.zahlweise, 'keine'))
			)
		)
	)
)!;
/**
 * Der Kassenbon ging auf den Cent auf (bons.ts): Dann ist er bezahlt, und den Betrag kennt Kvit auch, wenn die
 * Texterkennung nichts Brauchbares fand. Was schon gelesen ist oder jemand eingetragen hat, bleibt.
 */
export async function vom_bon_ergaenzen(id: number, summe: number, waehrung: string): Promise<void> {
	const [d] = await db
		.update(dokument)
		.set({ betrag: sql`coalesce(${dokument.betrag}, ${summe})`, waehrung: sql`case when ${dokument.betrag} is null then ${waehrung} else ${dokument.waehrung} end`, zahlweise: 'bezahlt', kurz: 'Einkauf', zweifel: [], stand: 'gelesen' })
		.where(and(eq(dokument.id, id), zahlung_unklar))
		.returning();
	if (d) await vermerken(id, felder_von(d)).catch((f) => console.error(`[bon] ${id}: Zusatzfelder nicht gesetzt:`, (f as Error).message));
}

/** Mail und Brief zur selben Rechnung tragen fast dasselbe Datum. Eine Woche später ist es vielleicht schon die nächste. */
const DOPPELT_TAGE = 6;
/** Eine Mahnung nennt dieselbe Rechnung noch einmal, oft Wochen später. */
const MAHNUNG = /mahnung|zahlungserinnerung/i;
const MAHNUNG_TAGE = 180;
export const ist_mahnung = (d: Pick<Dokument, 'kurz' | 'titel'>) => MAHNUNG.test(`${d.kurz ?? ''} ${d.titel}`);

/**
 * Dieselbe Rechnung kommt gern zweimal: erst per Mail, dann als Brief.
 * Bezahlt wird sie nur einmal. Gleicher Betrag und gleicher Zweck genügen
 * dafür nicht: Musikschule oder Kita schicken jeden Monat denselben Betrag
 * mit derselben Kundennummer. Lieber steht eine zu viel unter „Offen“ als
 * eine zu wenig: Ein Original ist nur, was selbst eine Aufgabe ist oder war
 * und was alle sehen, die auch dieses Dokument sehen.
 */
async function original_suchen(tx: Tx, id: number, a: Angaben, g: Pick<Gelesen, 'kurz' | 'betrag' | 'zweck' | 'iban'>): Promise<Dokument | null> {
	if (g.betrag === null) return null;
	const mahnung = ist_mahnung({ ...a, ...g });
	const andere = await tx
		.select()
		.from(dokument)
		.where(
			and(
				vorhanden,
				sql`${dokument.id} <> ${id}`,
				sql`${dokument.betrag} = ${g.betrag}`,
				eq(dokument.aufgabe, 'ueberweisen'),
				isNull(dokument.doppeltVon),
				or(isNull(dokument.besitzer), a.besitzer === null ? undefined : eq(dokument.besitzer, a.besitzer))
			)
		)
		.orderBy(asc(dokument.id));
	// Mit Nummer: Anderer Absender und anderes Konto, dann ist es eine andere Rechnung. Zwei Vereine wollen beide 60 € „Beitrag 2027“.
	// Ohne Nummer müssen Absender, Tag und Bankverbindung stimmen, und den Absender muss es geben.
	const gleich = (x: Dokument) => {
		const [absender, konto] = [a.absender !== null && x.absender === a.absender, !x.iban || !g.iban || x.iban === g.iban];
		return g.zweck && x.zweck ? kennung(x.zweck) === kennung(g.zweck) && (absender || konto) : absender && konto && x.datum === a.datum;
	};
	const nah = (x: Dokument) => {
		const tage = tage_zwischen(x.datum, a.datum);
		// Was in derselben Woche kommt wie eine Mahnung und selbst keine ist, ist schon die nächste Monatsrechnung.
		if (!mahnung) return !ist_mahnung(x) && Math.abs(tage) <= DOPPELT_TAGE;
		// Gemahnt wird nur, was vorher kam.
		return ist_mahnung(x) ? Math.abs(tage) <= MAHNUNG_TAGE : tage >= 0 && tage <= MAHNUNG_TAGE;
	};
	const dieselbe = andere.filter((x) => nah(x) && gleich(x));
	const offene = dieselbe.filter((x) => !x.erledigtAm);
	// Liegt sie mit zwei Konten da, ist diese hier die Kopie von der mit demselben.
	if (!mahnung) return offene.find((x) => x.iban === g.iban) ?? offene[0] ?? dieselbe[0] ?? null;
	// Tragen alle Monate dieselbe Nummer, geht es um den, der offen und schon fällig ist, sonst um den zuletzt abgehakten.
	return offene.find((x) => ist_mahnung(x) || x.faellig === null || x.faellig < a.datum) ?? dieselbe.findLast((x) => x.erledigtAm) ?? offene[0] ?? null;
}

/** So beginnt der Satz an einer Mahnung zu etwas, das hier schon abgehakt ist: Vielleicht hat es sich nur überschnitten. */
export const SCHON_ABGEHAKT = 'Dieselbe Rechnung ist schon abgehakt';
async function schon_abgehakt(tx: Tx, d: Dokument): Promise<string> {
	const [von] = d.erledigtVon ? await tx.select({ anzeigename: benutzer.anzeigename }).from(benutzer).where(eq(benutzer.id, d.erledigtVon)) : [];
	return `${SCHON_ABGEHAKT}, am ${tag_mit_monat(tag_schluessel(d.erledigtAm!), tag_schluessel(new Date()))}${von ? ` von ${vorname(von)}` : ''}.`;
}

/**
 * Noch einmal lesen, auf Wunsch von der Seite des Belegs aus. Bis das
 * Ergebnis da ist, bleibt alles, wie es war; abgehakt bleibt abgehakt.
 * `false`, wenn es nicht ging.
 */
export async function neu_lesen(id: number): Promise<boolean> {
	const [vorher] = await db.select().from(dokument).where(and(vorhanden, eq(dokument.id, id)));
	if (!vorher) return false;
	await db.update(dokument).set({ stand: 'wartet', versuche: 0 }).where(eq(dokument.id, id));
	// Ist Paperless gerade weg, holt es der nächste Lauf nach.
	const wie = await einlesen({ ...vorher, versuche: VERSUCHE - 1 }).catch((f) => (console.error(`[lesen] ${id}:`, (f as Error).message), 'spaeter' as const));
	melden();
	return wie === 'gelesen';
}

/* ------------------------------------------------------------------ */
/* Wer was sieht                                                       */
/* ------------------------------------------------------------------ */

export type Person = Pick<Benutzer, 'id' | 'oidcSub' | 'benutzername' | 'anzeigename' | 'umfang' | 'neuAb' | 'allesAb'>;
/** Was es braucht, um zu entscheiden, wem ein Dokument gehört. */
export type Wer = Pick<Person, 'benutzername' | 'oidcSub'>;

/**
 * Gehört dieses Konto in Paperless der Person? Wer sich damit anmeldet,
 * heißt hier genau wie dort, und „anna“ und „ANNA“ können in Paperless zwei
 * sein. Ein Anbieter schreibt den Namen vielleicht anders groß.
 */
export const ist_konto_von = (p: Wer, konto: string) => (ist_paperless_konto(p.oidcSub) ? konto === p.benutzername : konto.toLowerCase() === p.benutzername.toLowerCase());

/** Gehört ein Dokument in Paperless jemandem, geht es nur diese Person etwas an. */
export const darf_sehen = (p: Wer, besitzer: string | null) => besitzer === null || ist_konto_von(p, besitzer);
const gehoert_dazu = (p: Wer): SQL => or(isNull(dokument.besitzer), ist_paperless_konto(p.oidcSub) ? eq(dokument.besitzer, p.benutzername) : sql`lower(${dokument.besitzer}) = ${p.benutzername.toLowerCase()}`)!;
/** Und was gerade in den Papierkorb gelegt wurde, ist schon weg. */
const sichtbar = (p: Wer): SQL => {
	const weg = papierkorb_nummern();
	return and(vorhanden, gehoert_dazu(p), weg.length ? notInArray(dokument.id, weg) : undefined)!;
};

export const vorhanden = eq(dokument.fehlt, false);
export const ist_offen = and(isNotNull(dokument.aufgabe), isNull(dokument.erledigtAm))!;
/** Offen, ohne dass jemand es wieder geöffnet hat. Nur dann gilt, was in Paperless unter „Erledigt am“ steht (`YYYY-MM-DD`). Wer es ausfüllte, ist nicht zu sehen, und die anderen wissen es schon. */
const von_selbst_offen = and(ist_offen, eq(dokument.vonHand, false))!;
const war_getan = (tag: string) => ({ erledigtAm: new Date(`${tag}T12:00:00`), erledigtAls: 'getan', erledigtGemeldet: true });

export const vorname = (p: Pick<Person, 'anzeigename'>) => p.anzeigename.trim().split(/\s+/)[0] || p.anzeigename;

/**
 * „Neu“ ist für jede Person, was ihr gemeldet wird und was sie noch nicht
 * abgehakt hat: alles, oder nur das, was eine Handlung braucht. Hat die
 * andere Person es schon erledigt, steht es trotzdem noch da. Umschalten
 * zwischen beidem hakt nichts ab (umfang.ts).
 */
/** Bitte ansehen (lib/dokument.ts), und noch niemand hat es getan. Was noch wartet, zählt nicht. */
const liegt_da = and(
	isNull(dokument.doppeltVon),
	or(eq(dokument.stand, 'ungelesen'), and(eq(dokument.stand, 'gelesen'), eq(dokument.zahlweise, 'unklar'))),
	sql`not exists (select 1 from ${gesehen} where ${gesehen.dokumentId} = ${dokument.id})`
)!;
const ist_neu = (p: Person): SQL =>
	and(
		sichtbar(p),
		gte(dokument.hinzugefuegtAm, p.neuAb),
		p.umfang !== 'alles' ? or(isNotNull(dokument.aufgabe), liegt_da) : p.allesAb ? or(isNotNull(dokument.aufgabe), liegt_da, gte(dokument.hinzugefuegtAm, p.allesAb)) : undefined,
		sql`not exists (select 1 from ${gesehen} where ${gesehen.dokumentId} = ${dokument.id} and ${gesehen.benutzerId} = ${p.id})`
	)!;

export async function neue(p: Person) {
	return db
		.select({ d: dokument, von: benutzer.anzeigename })
		.from(dokument)
		.leftJoin(benutzer, eq(dokument.erledigtVon, benutzer.id))
		.where(ist_neu(p))
		.orderBy(desc(dokument.hinzugefuegtAm), desc(dokument.id))
		.limit(500);
}

export async function ist_gesehen(id: number, p: Person): Promise<boolean> {
	return (await db.$count(dokument, and(eq(dokument.id, id), ist_neu(p)))) === 0;
}

/** Das Dringendste zuerst; ohne Frist ans Ende. */
export async function offene(p: Person): Promise<Dokument[]> {
	return db.select().from(dokument).where(and(ist_offen, sichtbar(p))).orderBy(sql`${dokument.faellig} asc nulls last`, asc(dokument.id));
}

/** So viel Erledigtes kommt auf einmal, der Rest beim Rollen (lib/nachschub.svelte.ts). */
const ERLEDIGTE = 60;
/** Wann abgehakt und welche Nummer, als Text, der sich ordnen lässt. Bis auf die Mikrosekunde: Gerundet fiele an der Naht eines heraus. */
const stelle = sql<string>`to_char(${dokument.erledigtAm} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') || '_' || lpad(${dokument.id}::text, 10, '0')`;
export const ist_stelle = (s: string | null): s is string => /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z_\d{10}$/.test(s ?? '') && !Number.isNaN(Date.parse(s!.split('_')[0]));
const dort = (s: string) => {
	const [zeit, id] = s.split('_');
	return sql`(${zeit}::timestamptz, ${id}::bigint)`;
};

/** Das Jüngste zuerst. `vor`: hinter welcher Stelle es weitergeht. `bis`: alles bis dorthin, `null`: bis zum Ende. */
export async function erledigte(p: Person, { vor, bis }: { vor?: string; bis?: string | null } = {}): Promise<Stueck<{ d: Dokument; von: string | null; stelle: string }>> {
	const hier = sql`(${dokument.erledigtAm}, ${dokument.id})`;
	const zeilen = await db
		.select({ d: dokument, von: benutzer.anzeigename, stelle })
		.from(dokument)
		.leftJoin(benutzer, eq(dokument.erledigtVon, benutzer.id))
		.where(and(isNotNull(dokument.erledigtAm), sichtbar(p), vor ? sql`${hier} < ${dort(vor)}` : undefined, bis ? sql`${hier} >= ${dort(bis)}` : undefined))
		.orderBy(desc(dokument.erledigtAm), desc(dokument.id))
		.limit(bis === undefined ? ERLEDIGTE + 1 : 100_000);
	if (bis !== undefined) return { zeilen, weiter: bis };
	return zeilen.length > ERLEDIGTE ? { zeilen: zeilen.slice(0, ERLEDIGTE), weiter: zeilen[ERLEDIGTE - 1].stelle } : { zeilen, weiter: null };
}

export type Zahlen = { neu: number; offen: number; dringend: number };

/** Für die Plaketten: Neues, Offenes und was heute dran oder überfällig ist. */
export async function zahlen(p: Person, heute = tag_schluessel(new Date())): Promise<Zahlen> {
	const [z] = await db
		.select({
			neu: sql<number>`count(*) filter (where ${ist_neu(p)})::int`,
			offen: sql<number>`count(*) filter (where ${ist_offen})::int`,
			dringend: sql<number>`count(*) filter (where ${ist_offen} and ${dokument.faellig} <= ${heute})::int`
		})
		.from(dokument)
		.where(sichtbar(p));
	return z;
}

/** Zu welchen Dokumenten eine Mitteilung noch gilt; alle anderen räumt das Gerät weg. */
export async function gueltige(p: Person): Promise<number[]> {
	const z = await db
		.select({ id: dokument.id })
		.from(dokument)
		.where(and(or(ist_neu(p), ist_offen), sichtbar(p)))
		.orderBy(desc(dokument.id))
		.limit(200);
	return z.map((x) => x.id);
}

export async function eines(id: number, p: Person): Promise<Dokument | null> {
	const [d] = await db.select().from(dokument).where(and(eq(dokument.id, id), sichtbar(p)));
	return d ?? null;
}

/* ------------------------------------------------------------------ */
/* Abhaken                                                             */
/* ------------------------------------------------------------------ */

/** Abhaken oder den Haken zurücknehmen, mit `am` nur, was genau dann abgehakt wurde. Gilt nur für diese Person. */
export async function gesehen_setzen(ids: number[], an: boolean, p: Person, am?: Date): Promise<number[]> {
	const da = await db.select({ id: dokument.id }).from(dokument).where(and(inArray(dokument.id, ids), sichtbar(p)));
	if (da.length === 0) return [];
	const zeilen = da.map((x) => ({ dokumentId: x.id, benutzerId: p.id, am, nurLokal: nur_lesen() }));
	if (an) await db.insert(gesehen).values(zeilen).onConflictDoNothing();
	else
		// Beides zugleich: Dazwischen hakte es sonst vielleicht gleich wieder der Lauf ab, der Altes abräumt.
		await db.transaction(async (tx) => {
			const zurueck = await tx.delete(gesehen).where(and(eq(gesehen.benutzerId, p.id), inArray(gesehen.dokumentId, da.map((x) => x.id)), am && eq(gesehen.am, am))).returning({ id: gesehen.dokumentId });
			if (zurueck.length) await tx.update(dokument).set({ neuSeit: new Date() }).where(inArray(dokument.id, zurueck.map((x) => x.id)));
		});
	melden();
	const nummern = da.map((x) => x.id);
	await dort_nachtragen(`gesehen ${nummern.join(', ')}`, eingang_nachziehen(nummern));
	return nummern;
}

/** Fehlt noch der Haken von jemandem, der alles bekommt? Gewartet wird nur auf das, was bei dieser Person unter „Neu“ steht (`ist_neu`). */
const wartet_auf_haken = () => exists(
	db
		.select({ eins: sql`1` })
		.from(benutzer)
		.where(
			and(
				eq(benutzer.umfang, 'alles'),
				lte(benutzer.neuAb, dokument.hinzugefuegtAm),
				or(isNull(benutzer.allesAb), lte(benutzer.allesAb, dokument.hinzugefuegtAm), isNotNull(dokument.aufgabe)),
				or(
					isNull(dokument.besitzer),
					// Wie `ist_konto_von`.
					sql`case when ${benutzer.oidcSub} like 'paperless:%' then ${dokument.besitzer} = ${benutzer.benutzername} else lower(${dokument.besitzer}) = lower(${benutzer.benutzername}) end`
				),
				notExists(db.select({ eins: sql`1` }).from(gesehen).where(and(eq(gesehen.dokumentId, dokument.id), eq(gesehen.benutzerId, benutzer.id))))
			)
		)
);

/** Was abgehakt ist und in Paperless trotzdem noch im Eingang liegt, dazu alles, was beim letzten Mal scheiterte. */
async function eingang_aufraeumen() {
	if (nur_lesen()) return;
	const abgehakt = exists(db.select({ eins: sql`1` }).from(gesehen).where(eq(gesehen.dokumentId, dokument.id)));
	// Das automatische Aufräumen darf keine im Lesemodus gesetzten Haken nachtragen.
	const freigegeben = notExists(db.select({ eins: sql`1` }).from(gesehen).where(and(eq(gesehen.dokumentId, dokument.id), eq(gesehen.nurLokal, true))));
	const l = await db.select({ id: dokument.id }).from(dokument).where(and(vorhanden, eq(dokument.eingang, true), abgehakt, freigegeben, sql`not ${wartet_auf_haken()}`)).limit(200);
	const laeuft = gleicht_an !== undefined;
	const fertig = eingang_nachziehen(l.map((x) => x.id));
	// Räumt schon jemand auf, nimmt der diese mit, und der Lauf braucht nicht darauf zu warten.
	if (!laeuft) await fertig.catch((f) => console.error('[eingang] nicht aufgeräumt:', (f as Error).message));
}

/** `getan` = überwiesen, angemeldet, beantwortet. `unnoetig` = war gar nicht nötig. */
export type Erledigt = 'getan' | 'unnoetig';

export async function erledigen(id: number, als: Erledigt, p: Person): Promise<Dokument | null> {
	const erledigtAm = new Date();
	const [d] = await db
		.update(dokument)
		.set({ erledigtAm, erledigtVon: p.id, erledigtAls: als, erledigtGemeldet: false, dranVon: null, dranSeit: null })
		.where(and(eq(dokument.id, id), ist_offen, sichtbar(p)))
		.returning();
	if (!d) return null;
	alle_dran.delete(id);
	await db.insert(gesehen).values({ dokumentId: id, benutzerId: p.id, nurLokal: nur_lesen() }).onConflictDoNothing();
	melden();
	await dort_nachtragen(`erledigt ${id}`, eingang_nachziehen([id]), vermerken(id, als === 'getan' ? { erledigt: tag_schluessel(erledigtAm) } : { faellig: null }));
	return d;
}

/**
 * Den Haken wieder wegnehmen, oder etwas doch unter „Offen“ stellen, das Kvit
 * nicht für offen hielt (`haken` ist `null`). Nur, solange genau dieser Haken
 * gilt: Zwischen Nachsehen und Öffnen kann ihn jemand zurückgenommen und selbst
 * abgehakt haben. Ohne Angabe gilt der, der jetzt dasteht.
 */
export async function wieder_oeffnen(id: number, p: Person, gemeint?: Date | null): Promise<Dokument | null> {
	const d = await eines(id, p);
	if (!d) return null;
	const haken = gemeint === undefined ? d.erledigtAm : gemeint;
	const [neu] = await db
		.update(dokument)
		.set({
			aufgabe: d.aufgabe ?? 'ueberweisen',
			zahlweise: d.aufgabe ? d.zahlweise : 'ueberweisen',
			// Wer nur Offenes bekommt, sieht es jetzt zum ersten Mal.
			...(d.aufgabe ? {} : { neuSeit: new Date() }),
			zweifel: d.zweifel.filter((z) => z !== ZU_ALT),
			erledigtAm: null,
			erledigtVon: null,
			erledigtAls: null,
			doppeltVon: null,
			vonHand: true
		})
		.where(and(eq(dokument.id, id), sichtbar(p), haken ? eq(dokument.erledigtAm, haken) : isNull(dokument.erledigtAm)))
		.returning();
	// Eben in Paperless gelöscht, oder es gilt ein anderer Haken.
	if (!neu) return null;
	melden();
	await dort_nachtragen(`offen ${id}`, vermerken(id, { erledigt: null, ...(neu.faellig ? { faellig: neu.faellig } : {}) }));
	return neu;
}

/** Wer den Haken gesetzt hat. `null`: niemand Bekanntes, etwa Kvit selbst. */
export async function abgehakt_von(d: Pick<Dokument, 'erledigtVon'>): Promise<{ id: string; name: string } | null> {
	if (!d.erledigtVon) return null;
	const [b] = await db.select({ id: benutzer.id, anzeigename: benutzer.anzeigename }).from(benutzer).where(eq(benutzer.id, d.erledigtVon));
	return b ? { id: b.id, name: vorname(b) } : null;
}

/** Wer die IBAN kopiert oder den GiroCode öffnet, ist dran. Das sieht die andere Person, damit nicht beide zahlen. */
export const DRAN_MS = 60 * MINUTE;
/**
 * Je Beleg alle, die gerade dran sind, und seit wann. Am Beleg selbst steht nur, wer zuletzt dazukam. Reichte das,
 * nähme, wer als Zweites öffnet, sich selbst die Warnung. Nur im Speicher: Nach einem Neustart gilt der am Beleg.
 */
const alle_dran = new Map<number, Map<string, Date>>();

export async function dran(id: number, p: Person) {
	const seit = new Date();
	const [war] = await db.select({ von: dokument.dranVon, seit: dokument.dranSeit }).from(dokument).where(eq(dokument.id, id));
	const r = await db
		.update(dokument)
		.set({ dranVon: p.id, dranSeit: seit })
		.where(and(eq(dokument.id, id), ist_offen, sichtbar(p)))
		.returning({ id: dokument.id });
	if (!r.length) return;
	for (const [beleg, wer] of alle_dran) if ([...wer.values()].every((s) => seit.getTime() - s.getTime() > DRAN_MS)) alle_dran.delete(beleg);
	const wer = alle_dran.get(id) ?? new Map<string, Date>(war?.von && war.seit ? [[war.von, war.seit]] : []);
	alle_dran.set(id, wer.set(p.id, seit));
	melden();
}

/** Wer außer mir ist gerade dran? Bei mehreren, wer zuletzt dazukam. */
export async function andere_dran(d: Pick<Dokument, 'id' | 'dranVon' | 'dranSeit'>, p: Person, jetzt = Date.now()): Promise<{ name: string; seit: string } | null> {
	if (!d.dranVon || !d.dranSeit) return null;
	const wer = [...new Map(alle_dran.get(d.id)).set(d.dranVon, d.dranSeit)].filter(([id, seit]) => id !== p.id && jetzt - seit.getTime() <= DRAN_MS).sort(([, a], [, b]) => b.getTime() - a.getTime());
	if (!wer.length) return null;
	const [id, seit] = wer[0];
	const [b] = await db.select({ anzeigename: benutzer.anzeigename }).from(benutzer).where(eq(benutzer.id, id));
	return b ? { name: vorname(b), seit: seit.toISOString() } : null;
}

/* ------------------------------------------------------------------ */
/* Berichtigen                                                         */
/* ------------------------------------------------------------------ */

export type Berichtigung = { titel?: string; absender?: string; art?: string; datum?: string; betrag?: number | null; faellig?: string | null };

type DortGefuehrt = Pick<Dokument, 'titel' | 'datum' | 'absender' | 'art'>;
/** Was davon Paperless führt und wirklich anders ist. */
function anderes({ titel, datum, absender, art }: Berichtigung, jetzt: DortGefuehrt): Pick<Berichtigung, keyof DortGefuehrt> {
	const neu = { titel: titel?.trim(), datum, absender: absender?.trim(), art };
	return Object.fromEntries(Object.entries(neu).filter(([k, w]) => w && w !== jetzt[k as keyof DortGefuehrt]));
}
export const aendert_dort = (w: Berichtigung, jetzt: DortGefuehrt) => Object.keys(anderes(w, jetzt)).length > 0;

/** Dasselbe in den Nummern von Paperless (`dort`) und wie Kvit es selbst festhält (`hier`). Einen Absender, den es noch nicht gibt, legt es an. */
export async function angaben_dort(w: Berichtigung, jetzt: DortGefuehrt) {
	const dort: Parameters<typeof pl.berichtigen>[1] = {};
	const hier: Partial<Dokument> = {};
	const { titel, datum, absender: name, art } = anderes(w, jetzt);
	if (titel) dort.title = hier.titel = titel;
	if (datum) dort.created = hier.datum = datum;
	if (art) {
		const treffer = [...(await pl.stammdaten()).arten].find(([, n]) => n === art);
		if (treffer) [dort.document_type, hier.art] = treffer;
	}
	if (name) {
		const treffer = [...(await pl.stammdaten()).absender].find(([, n]) => n.toLowerCase() === name.toLowerCase());
		dort.correspondent = treffer?.[0] ?? (await pl.absender_anlegen(name));
		hier.absender = treffer?.[1] ?? name;
	}
	return { dort, hier };
}

/**
 * Was ein Mensch ändert, gilt. Absender, Art, Datum und Titel führt
 * Paperless: Antwortet es nicht, ist nichts geändert, und der Fehler steht
 * da. Betrag und Frist führt Kvit, dorthin kommen sie sonst später. `dort_steht`:
 * der Betrag, der in Paperless steht, wenn Kvit selbst keinen gefunden hat.
 */
export async function berichtigen(id: number, w: Berichtigung, p: Person, dort_steht: Geld | null = null): Promise<boolean> {
	const d = await eines(id, p);
	if (!d) return false;
	const { dort, hier } = await angaben_dort(w, d);
	if (Object.keys(dort).length) await pl.berichtigen(id, dort);
	const felder: Felder = {};
	const bisher = d.betrag === null ? dort_steht : { betrag: d.betrag, waehrung: d.waehrung };
	if (w.betrag !== undefined && w.betrag !== (bisher?.betrag ?? null)) {
		hier.betrag = w.betrag;
		hier.waehrung = bisher?.waehrung ?? d.waehrung;
		felder.betrag = w.betrag === null ? null : `${hier.waehrung}${w.betrag.toFixed(2)}`;
	}
	if (w.faellig !== undefined && w.faellig !== d.faellig) felder.faellig = hier.faellig = w.faellig;
	if (Object.keys(hier).length) {
		// Neue Frist, neue Erinnerung.
		await db
			.update(dokument)
			.set({
				...hier,
				...(hier.faellig !== undefined ? { erinnert: 0 } : {}),
				// Wartet „Noch einmal lesen“ noch auf Paperless, überschriebe es, was hier steht.
				...(Object.keys(felder).length ? { stand: sql`case when ${dokument.gelesenMit} is null then ${dokument.stand} else 'gelesen' end` } : {})
			})
			.where(eq(dokument.id, id));
		melden();
	}
	if (Object.keys(felder).length) await dort_nachtragen(`berichtigt ${id}`, vermerken(id, felder));
	return true;
}
