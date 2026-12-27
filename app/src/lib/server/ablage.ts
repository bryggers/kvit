/** Der ganze Bestand aus Paperless, als Zeilen nach Monat. */
import { betrag_im_titel, geld, tag_im_monat, tag_kurz, titel_kuerzen, type Geld, type Zeile } from '#lib/dokument';
import { tag_schluessel } from '#lib/zeit';
import { arten_zu, KNOEPFE, knoepfe, vertraulich, type Knopf } from './arten';
import type { Dokument } from './db/schema';
import { ist_konto_von, type Person, type Wer } from './dokumente';
import * as pl from './paperless';

export type Ablagezeile = Zeile & { monat: string };

/** Der Betrag für eine Zeile oder Mitteilung. Lohn und anderes Vertrauliche steht dort nie mit Betrag. */
export const betrag_zeigen = (d: Pick<Dokument, 'betrag' | 'waehrung' | 'art'>) => (d.betrag === null || vertraulich(d.art) ? null : geld(d.betrag, d.waehrung));

/** Eine Summe mitten im Titel, mit oder ohne Klammern und Währung. Ein Datum („31.12.26“) ist keine. */
const SUMME = /[([]?\s*(?:€|EUR|CHF|USD|\$|£)?\s?(?<![\d.,])(?!\d{1,2}\.\d{1,2}\.(?:\d{4}|\d{2})(?!\d))\d[\d.,'’ ]*[.,]\d{2}(?!\d|[.,]\d)\s?(?:€|EUR|CHF|USD|\$|£)?\s*[)\]]?/g;

/** Der Titel als zweite Zeile (titel_kuerzen). Bei Vertraulichem auch ohne eine Summe, die jemand hineingeschrieben hat. */
export function zweite_zeile(titel: string, absender: string | null, art: string | null): string {
	const t = titel_kuerzen(titel, absender);
	return vertraulich(art) ? t.replace(SUMME, ' ').replace(/\s+/g, ' ').replace(/[\s:–-]+$/, '').trim() || (art ?? '') : t;
}

/**
 * Der Betrag eines Dokuments, das Kvit nicht selbst führt: aus dem
 * Zusatzfeld in Paperless, sonst aus dem Titel. Liste und Beleg nehmen
 * beide diese Funktion, damit sie nie Verschiedenes zeigen. Vertrauliches bleibt leer.
 */
export function betrag_von(d: Pick<pl.PlDokument, 'title' | 'custom_fields'>, art: string | null, s: Pick<pl.Stammdaten, 'felder'>): Geld | null {
	if (vertraulich(art)) return null;
	const feld = pl.feld_nummer(s, 'betrag');
	const wert = feld === undefined ? undefined : d.custom_fields.find((f) => f.field === feld)?.value;
	const m = typeof wert === 'string' ? wert.match(/^([A-Z]{3})?(-?\d+(?:\.\d+)?)$/) : null;
	if (m) return { betrag: Number(m[2]), waehrung: m[1] ?? 'EUR' };
	return betrag_im_titel(d.title);
}

export async function ablage_seite(p: Person, o: { seite: number; suche: string; filter: string | null }): Promise<{ zahl: number; weiter: boolean; zeilen: Ablagezeile[] }> {
	const bekannt = await pl.stammdaten();
	const arten = o.filter ? arten_zu(o.filter, bekannt) : [];
	// Gibt es zu einem Filter keinen Dokumenttyp, ist die Antwort leer und nicht der ganze Bestand.
	if (o.filter && arten.length === 0) return { zahl: 0, weiter: false, zeilen: [] };
	const r = await pl.ablage({ seite: o.seite, suche: o.suche, art: arten, meins: (konto) => ist_konto_von(p, konto) });
	const s = await pl.stammdaten_fuer(r.dokumente).catch(() => bekannt);
	const heute = tag_schluessel(new Date());
	// Gefundenes steht nach Treffer und nicht unter seinem Monat, darüber steht also kein Jahr.
	const wann = (tag: string) => (o.suche ? tag_kurz(tag, heute) : tag_im_monat(tag));
	return {
		zahl: r.zahl,
		weiter: r.weiter,
		zeilen: r.dokumente.map((d) => {
			const absender = (d.correspondent && s.absender.get(d.correspondent)) || null;
			const art = pl.art_von(d, s);
			const b = betrag_von(d, art, s);
			return {
				id: d.id,
				name: absender ?? 'Ohne Absender',
				unter: zweite_zeile(d.title, absender, art),
				betrag: b ? geld(b.betrag, b.waehrung) : null,
				marke: { text: wann(d.created.slice(0, 10)), ton: '' as const },
				monat: d.created.slice(0, 7)
			};
		})
	};
}

/** Je Person und Typ: Ist etwas davon für sie zu sehen? Zehn Minuten gemerkt. */
const zu_sehen = new Map<string, { ja: boolean; am: number }>();
const MERKZEIT_MS = 10 * 60_000;

/**
 * Die Knöpfe für diese Person. Einen eigenen Typ nennt Kvit nur, wenn sie
 * auch etwas davon sieht: Schon der Name eines Typs kann verraten, was
 * jemand anderes für sich abgelegt hat.
 */
export async function ablage_knoepfe(p: Wer): Promise<Knopf[]> {
	const s = await pl.stammdaten();
	const sieht = async (k: Knopf) => {
		if (!k.wert.startsWith('typ-')) return true;
		const name = `${p.oidcSub}|${p.benutzername}|${k.wert}`;
		const da = zu_sehen.get(name);
		if (da && Date.now() - da.am < MERKZEIT_MS) return da.ja;
		const ja = (await pl.ablage({ seite: 1, je: 1, art: arten_zu(k.wert, s), meins: (konto) => ist_konto_von(p, konto) })).zahl > 0;
		if (zu_sehen.size > 1000) zu_sehen.clear();
		zu_sehen.set(name, { ja, am: Date.now() });
		return ja;
	};
	const aus: Knopf[] = [];
	for (const k of knoepfe(s)) if (aus.length < KNOEPFE && (await sieht(k))) aus.push(k);
	return aus;
}
