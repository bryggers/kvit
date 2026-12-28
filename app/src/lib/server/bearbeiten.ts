/**
 * Was ein Mensch an Dokumenten ändert, egal ob Kvit sie selbst führt oder ob sie
 * schon vorher in Paperless lagen: Angaben berichtigen, Themen zuordnen, in den
 * Papierkorb legen. Es gilt sofort, auch im Register (register.ts).
 */
import { inArray } from 'drizzle-orm';
import type { Wahl } from '#lib/ablage';
import { betrag_im_titel } from '#lib/dokument';
import { vertraulich } from './arten';
import { db } from './db';
import { dokument } from './db/schema';
import * as dok from './dokumente';
import type { Berichtigung, Person } from './dokumente';
import { EingabeFehler } from './fehler';
import * as pl from './paperless';
import { weglegen, zurueckholen } from './papierkorb';
import { betrag_hier, heisst_wie_eine_art, register_auffrischen, register_ohne, register_ohne_betrag, sichtbare, themen_aus, type Eintrag } from './register';
import { paperless_zugang, zugang_nummer } from './zugang';

/** Nur, was diese Person sehen darf. Der Rest zählt, als gäbe es ihn nicht. */
async function davon(ids: number[], p: Person): Promise<Eintrag[]> {
	const { liste } = await sichtbare(p);
	const gefragt = new Set(ids);
	return liste.filter((e) => gefragt.has(e.id));
}

/** Solange die KI von Paperless an einem Dokument arbeitet, schreibt sie gleich selbst dorthin: Entweder ihre Tags wären weg oder das, was hier jemand einträgt. */
async function frei(id: number, ki_an = pl.ki_wache()): Promise<void> {
	if (await ki_an(id)) throw new EingabeFehler('Paperless arbeitet noch an diesem Dokument. Bitte gleich noch einmal.', 409);
}
/** Sonst meldete Kvit etwas als geändert, das dort nie ankam (PAPERLESS_NUR_LESEN). */
async function darf_aendern(): Promise<void> {
	if (!(await pl.eigenes_konto()).darf('change_document')) throw new EingabeFehler('Das Konto von Kvit darf in Paperless nichts ändern.', 403);
}

/* ------------------------------------------------------------------ */
/* Angaben                                                             */
/* ------------------------------------------------------------------ */

/** `false`, wenn es das Dokument nicht gibt. */
export const berichtigen = (id: number, w: Berichtigung, p: Person): Promise<boolean> =>
	pl.allein(id, async () => {
		const gefuehrt = await dok.eines(id, p);
		const [e] = await davon([id], p).catch((f) => {
			// Betrag und Frist führt Kvit selbst, dafür braucht es Paperless nicht. Nur wo es selbst keinen Betrag hat, steht dort vielleicht einer.
			if (gefuehrt && (w.betrag === undefined || gefuehrt.betrag !== null)) return [];
			throw f;
		});
		if (!gefuehrt && !e) return false;
		const s = gefuehrt ? null : await pl.stammdaten();
		const jetzt = gefuehrt ?? { titel: e.titel, datum: e.datum, absender: (e.absender && s!.absender.get(e.absender)) || null, art: e.art === null ? null : (s!.arten.get(e.art) ?? pl.UNBEKANNTER_TYP) };
		const { geld: bisher, nennen } = gefuehrt ? betrag_hier(gefuehrt) : { geld: e.geld, nennen: !e.vertraulich };
		// Wer trotzdem einen einträgt, überschriebe in Paperless den richtigen, ohne es zu wissen. Benennt dort jemand die Art um, weiß das Register es etwas später.
		if (w.betrag !== undefined && (!nennen || vertraulich(jetzt.art))) throw new EingabeFehler('Bei Vertraulichem zeigt und ändert Kvit keinen Betrag.', 422);
		const anderer_betrag = w.betrag !== undefined && w.betrag !== (bisher?.betrag ?? null);
		// Sonst käme er von dort gleich wieder (register.ts › betrag_von).
		if (anderer_betrag && w.betrag === null && betrag_im_titel(w.titel?.trim() || jetzt.titel)) throw new EingabeFehler('Der Betrag steht auch im Titel. Bitte dort mit löschen.', 422);
		// Titel, Absender, Art und Datum gehen gleich hinaus, bei einem Dokument von vor Kvit auch der Betrag.
		const betrag_dort = anderer_betrag && !gefuehrt;
		if (dok.aendert_dort(w, jetzt) || betrag_dort) {
			await darf_aendern();
			if (betrag_dort && !(await pl.hat_betragsfeld())) throw new EingabeFehler('In Paperless gibt es kein Feld für den Betrag.', 409);
			await frei(id);
		}
		if (gefuehrt) await dok.berichtigen(id, w, p, bisher);
		else {
			const { dort } = await dok.angaben_dort(w, jetzt);
			if (Object.keys(dort).length) await pl.berichtigen(id, dort);
			if (betrag_dort) await pl.betrag_setzen(id, w.betrag == null ? null : `${bisher?.waehrung ?? 'EUR'}${w.betrag.toFixed(2)}`);
		}
		await auffrischen(id);
		// Bei einem, das Kvit führt, kommt das dort erst später an, und bis dahin stünde in der Ablage noch der alte.
		if (gefuehrt && anderer_betrag && w.betrag === null) register_ohne_betrag(id);
		return true;
	});

/** Geändert ist es dann schon. Klappt nur das nicht, holt es der nächste Lauf nach, und niemand soll es für gescheitert halten. */
const auffrischen = (id: number) => register_auffrischen(id).catch((f) => console.error(`[ablage] ${id} noch nicht aufgefrischt:`, (f as Error).message));

/* ------------------------------------------------------------------ */
/* Themen                                                              */
/* ------------------------------------------------------------------ */

/** Alle Themen, und wie viele dieser Dokumente schon dazugehören. */
export async function themen_von(ids: number[], p: Person): Promise<{ dokumente: number; themen: Wahl[] }> {
	const [l, s] = [await davon(ids, p), await pl.stammdaten()];
	const { liste } = await sichtbare(p);
	// Ein Thema, von dem diese Person nichts sieht, nennt Kvit nicht: Der Name kann schon etwas verraten.
	const benutzt = new Set(liste.flatMap((e) => e.themen));
	return {
		dokumente: l.length,
		themen: [...themen_aus(s)].filter(([id]) => benutzt.has(id)).map(([id, name]) => ({ wert: String(id), name, zahl: l.filter((e) => e.themen.includes(id)).length })).sort((a, b) => a.name.localeCompare(b.name, 'de'))
	};
}

/** So viele fragt Kvit zugleich an. Mehr nähme Paperless nur übel. */
const ZUGLEICH = 4;
/** Themen dazu und weg, `neu`: ein Name, den es noch nicht gibt. Liefert, bei wie vielen es ging. */
export async function themen_setzen(ids: number[], w: { dazu: number[]; weg: number[]; neu: string | null }, p: Person): Promise<number> {
	const l = await davon(ids, p);
	if (l.length) await darf_aendern();
	const dazu = [...w.dazu];
	if (w.neu) {
		const name = w.neu.trim().slice(0, 128);
		const s = await pl.stammdaten(true);
		// Kvit blendet solche aus (register.ts › themen_aus): Es wäre gesichert und nirgends mehr zu sehen.
		if (heisst_wie_eine_art(name, s)) throw new EingabeFehler(`„${name}“ gibt es schon als Art. Ein Thema braucht einen anderen Namen.`, 422);
		const da = [...s.themen].find(([, n]) => n.toLowerCase() === name.toLowerCase());
		const id = da?.[0] ?? (await pl.thema_anlegen(name));
		if (id) dazu.push(id);
	}
	const bekannt = (await pl.stammdaten()).themen;
	if ([...dazu, ...w.weg].some((t) => !bekannt.has(t))) throw new EingabeFehler('Dieses Thema gibt es nicht mehr.', 409);
	const [reihe, ki_an] = [[...l], pl.ki_wache()];
	let ging = 0;
	let fehler: unknown;
	await Promise.all(
		Array.from({ length: ZUGLEICH }, async () => {
			for (let e = reihe.shift(); e; e = reihe.shift()) {
				try {
					const { id } = e;
					await pl.allein(id, async () => {
						await frei(id, ki_an);
						await pl.themen_aendern(id, dazu, w.weg, () => dok.eingang_gewollt(id));
					});
					ging++;
					await auffrischen(id);
				} catch (f) {
					fehler ??= f;
				}
			}
		})
	);
	if (fehler && ging === 0) throw fehler;
	return ging;
}

/* ------------------------------------------------------------------ */
/* Papierkorb                                                          */
/* ------------------------------------------------------------------ */

/** Was noch zu überweisen ist, verschwände aus „Offen“, und niemand erinnerte mehr daran. */
async function etwas_offen(ids: number[]): Promise<boolean> {
	const l = await db.select({ aufgabe: dokument.aufgabe, erledigtAm: dokument.erledigtAm }).from(dokument).where(inArray(dokument.id, ids));
	return l.some((d) => d.aufgabe && !d.erledigtAm);
}

/** Länger darf die Prüfung davor nicht dauern: Dann gibt die App auf (lib/aktion.ts › FRIST_MS), sagt, sie wisse nicht, ob es ankam, und „Rückgängig“ böte niemand mehr an. */
export const GEDULD_MS = 6000;
/**
 * Mit Bedenkzeit (papierkorb.ts). Liefert den Auftrag und wie viele es sind, `null`, wenn es keins davon (mehr) gibt.
 *
 * Er gilt nur dem Paperless, das von Anfang an verbunden war: In einem anderen ist dieselbe Nummer vielleicht etwas ganz anderes.
 */
export async function in_den_papierkorb(ids: number[], p: Person): Promise<{ auftrag: string; zahl: number } | null> {
	const beginn = Date.now();
	const [verbindung, an] = [zugang_nummer(), await paperless_zugang()];
	const noch_dasselbe = () => {
		if (zugang_nummer() !== verbindung) throw new EingabeFehler('Kvit ist inzwischen mit einem anderen Paperless verbunden.', 409);
	};
	const l = (await davon(ids, p)).map((e) => e.id);
	if (!l.length) return null;
	// Sonst wäre es zwölf Sekunden lang weg und stünde dann ohne ein Wort wieder da.
	if (!(await pl.eigenes_konto()).darf('delete_document')) throw new EingabeFehler('Das Konto von Kvit darf in Paperless nichts löschen.', 403);
	if (await etwas_offen(l)) throw new EingabeFehler(l.length === 1 ? 'Das ist noch offen. Erst abhaken, dann wegwerfen.' : 'Darunter ist etwas, das noch offen ist. Erst abhaken, dann wegwerfen.', 409);
	noch_dasselbe();
	if (Date.now() - beginn > GEDULD_MS) throw new EingabeFehler('Paperless antwortet gerade sehr langsam. Es liegt alles noch da.', 503);
	return weglegen(l, p.id, async (id) => {
		// Las Kvit es beim Weglegen gerade, ist jetzt vielleicht etwas zu überweisen. Dann steht es wieder da.
		await dok.zu_ende_gelesen(id);
		if (await etwas_offen([id])) return;
		noch_dasselbe();
		await pl.in_den_papierkorb(id, an);
		await dok.entfernen(id);
		register_ohne(id);
	});
}
export const aus_dem_papierkorb = (auftrag: string, p: Person): number => zurueckholen(auftrag, p.id);
