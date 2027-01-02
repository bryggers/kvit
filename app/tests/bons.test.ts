/** Kassenbons an der Probewelt: lesen, melden, in Styr einräumen und zurück, auch wenn etwas klemmt. */
import { afterAll, afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { eq, inArray } from 'drizzle-orm';
import { db } from '#lib/server/db';
import { bon, dokument, type Bon } from '#lib/server/db/schema';
import * as bons from '#lib/server/bons';
import * as dok from '#lib/server/dokumente';
import { live_stand } from '#lib/server/live';
import { neue_melden, STAPEL_RUHE_MS } from '#lib/server/melden';
import { styr_stand, verhalten_setzen } from '#lib/server/styr';
import { neue_mit_bon, zeile_neu } from '#lib/server/zeilen';
import { tag_schluessel } from '#lib/zeit';
import { actions as beleg, load as beleg_laden } from '../src/routes/dokument/[id]/+page.server';
import { GET as wissen } from '../src/routes/dokument/wissen/+server';
import { load as neu_laden } from '../src/routes/neu/+page.server';
import { IBANS, kassenbon, LEER, posten, type Welt } from '../werkzeuge/probewelt/welt';
import { an, fangen, leeren, person, postfach, styr_an, welt_an, welt_aus } from './hilfe';
import { ki_setzen, umgebung_setzen } from './umgebung';

let w: Welt;
let anna: dok.Person;
beforeEach(async () => {
	await leeren();
	w = await welt_an();
	anna = await person('anna');
	w.ablegen({ title: 'Bestand', content: 'alt', tags: [], added: '2026-01-01T09:00:00Z' });
	await dok.aufnehmen();
});
afterAll(welt_aus);

const MINUTE = 60_000;
const TAG = 24 * 60 * MINUTE;
const vorhin = (min: number) => new Date(Date.now() - min * MINUTE).toISOString();
/** Was in einer Mitteilung oder Zeile steht, mit gewöhnlichen Leerzeichen. */
const glatt = (s: string | null | undefined) => s?.replace(/\s/g, ' ');

/** Milch und Spaghetti kennt der Vorrat, Butter steht nur auf der Liste, Tulpen kommen nirgendwohin. */
const ZEILEN = [
	posten('H-MILCH 1L', 2.3, 'Milch', { anzahl: 2, packung: '1 l' }),
	posten('SPAGHETTI 500G', 1.98, 'Spaghetti', { anzahl: 2, packung: '500 g' }),
	posten('MOEHREN LOSE', 1.29, 'Möhren', { gewicht_kg: 0.86 }),
	posten('BUTTER 250G', 1.99, 'Butter', { packung: '250 g' }),
	posten('TULPEN BUNT', 2.99, 'Blumen', { art: 'anderes', bekannt: null }),
	posten('PFAND', 0.25, 'Pfand', { art: 'pfand' })
];
const SUMME = '10,80 €';
let nr = 0;
type Bonwahl = Partial<Parameters<typeof kassenbon>[0]>;
/** Legt einen Bon ab, wie er aus dem Scanner kommt. Jeder hat seinen Titel, daran erkennt ihn die nachgebaute KI. */
const einkaufen = (o: Bonwahl = {}, mehr: Partial<Parameters<Welt['ablegen']>[0]> = {}) =>
	w.ablegen({ art: 'Beleg', title: `Einkauf ${++nr}`, added: vorhin(5), quelle: 'folder_consume', ...kassenbon({ laden: 'NordKauf', zeilen: ZEILEN, uhrzeit: `10:${String(nr % 60).padStart(2, '0')}`, ...o }), ...mehr });

const lauf = async (jetzt = new Date()) => {
	await dok.aufnehmen();
	await dok.nachziehen();
	await dok.wartende_lesen(jetzt);
	await bons.bons_lesen(jetzt);
	await neue_melden(jetzt);
};
const gelesen = async (id: number): Promise<Bon> => (await db.select().from(bon).where(eq(bon.dokumentId, id)))[0];
const von = async (id: number) => (await db.select().from(dokument).where(eq(dokument.id, id)))[0];
/** In Paperless gelöscht, und Kvit hat es gemerkt. */
async function loeschen(...weg: { id: number }[]) {
	w.dokumente = w.dokumente.filter((x) => !weg.some((d) => d.id === x.id));
	await dok.nachziehen(true);
	expect(await db.$count(dokument, inArray(dokument.id, weg.map((d) => d.id)))).toBe(0);
}
const staende = async (id: number, p = anna) => Object.fromEntries((await bons.einkauf(id, p))!.zeilen.map((z) => [z.name, z.stand]));
const befehle = (welcher: string) => w.styr.anfragen.filter((a) => a.weg.endsWith(`kassenbon.${welcher}`)).map((a) => a.eingabe as any);

const ereignis = (id: number, p = anna, felder: Record<string, string> = {}) =>
	({ locals: { benutzer: p }, depends: () => {}, url: new URL('https://kvit.test/'), params: { id: String(id) }, request: new Request('https://kvit.test/', { method: 'POST', body: new URLSearchParams(felder) }) }) as never;
/** Eine Aktion, wie der Browser sie aufruft: Status und Satz, wenn es nicht ging. */
async function tippen(was: 'einraeumen' | 'ausraeumen' | 'zuordnen' | 'vergessen' | 'artikel' | 'lesen', id: number, felder: Record<string, string> = {}, p = anna) {
	// Die Seite schickt mit, was in der Zeile stand.
	const text: Record<string, string> = felder.nr && !('text' in felder) ? { text: ZEILEN[Number(felder.nr) - 1].text } : {};
	const { wert, wurf } = await fangen(() => (beleg[was] as (e: never) => Promise<any>)(ereignis(id, p, { ...text, ...felder })));
	return wurf ? { status: wurf.status } : wert?.status ? { status: wert.status, fehler: wert.data.fehler } : { status: 200, ...wert };
}

describe('Artikel aus Paperless', () => {
	const klar = 'NordKauf\nKassenbon\n31.12.2026 12:00\nBon-Nr 1234\nMilch 1L 2 Stk 2,00\nSUMME EUR 2,00\nBar bezahlt';
	const unscharf = klar.replace('2 Stk 2,00', '2 Stk 1,00');
	const modus = (BONERKENNUNG: 'auto' | 'paperless' | 'aus') => umgebung_setzen({ KI_NUR_BONS: true, BONERKENNUNG });
	beforeEach(styr_an);
	afterEach(() => { umgebung_setzen(); ki_setzen(); });

	test('ohne Anbieter liest Kvit Artikel und bucht erst nach Bestätigung', async () => {
		ki_setzen('aus');
		const d = w.ablegen({ title: 'Scan', content: klar, added: vorhin(4) });
		await lauf();
		expect(await gelesen(d.id)).toMatchObject({ stand: 'gelesen', summe: 2, bereit: 1, eingeraeumt: false });
		expect(befehle('einraeumen')).toHaveLength(0);
		expect(befehle('abgleichen')[0].zeilen).toMatchObject([{ text: 'Milch 1L', anzahl: 2, packung: { menge: 1, einheit: 'l' } }]);
		expect(await tippen('einraeumen', d.id)).toMatchObject({ status: 200 });
		expect(w.ki_anfragen).toBe(0);
	});

	test('bei einem Bon ohne Dokumenttyp übernimmt Kvit den geprüften Endbetrag aus dem Paperless-Text', async () => {
		modus('paperless');
		const content = 'Frischemarkt\nKassenbon\nBon-Nr 4321\nÄpfel 1,50 A\n0,750 kg x 2,00 EUR/kg\nPfand 0,25 B\nCoupon 0,10-\nSUMME EUR 1,65\nBar bezahlt';
		const d = w.ablegen({ title: 'Scan', content, added: vorhin(4) });
		await lauf();
		expect(await gelesen(d.id)).toMatchObject({ summe: 1.65, bezahlt: true });
		expect(await von(d.id)).toMatchObject({ betrag: 1.65, waehrung: 'EUR', zahlweise: 'bezahlt', kurz: 'Einkauf', aufgabe: null });
	});

	test('auch ein zuvor lokal gelesener Bon bekommt den fehlenden Betrag ohne zweite Buchung', async () => {
		modus('paperless');
		const d = einkaufen({}, { content: klar });
		await lauf();
		expect(await tippen('einraeumen', d.id)).toMatchObject({ status: 200 });
		await db.update(dokument).set({ betrag: null, zahlweise: 'keine', kurz: 'Beleg' }).where(eq(dokument.id, d.id));
		await lauf();
		expect(await von(d.id)).toMatchObject({ betrag: 2, zahlweise: 'bezahlt' });
		expect(befehle('einraeumen')).toHaveLength(1);
	});

	test('ein ungeklärter Bon bekommt keinen Betrag und gilt nicht als bezahlt', async () => {
		modus('paperless');
		const d = einkaufen({}, { content: unscharf });
		await lauf();
		expect(await von(d.id)).toMatchObject({ betrag: null, zahlweise: 'keine' });
	});

	test('eine fehlende Packungsgröße wird nicht als Literzahl geraten', async () => {
		modus('paperless');
		const d = einkaufen({}, { content: klar.replace('Milch 1L', 'Milch') });
		await lauf();
		expect(await staende(d.id)).toEqual({ Milch: 'menge_fehlt' });
		expect(befehle('einraeumen')).toHaveLength(0);
	});

	test('ein kurzer Supermarktbon braucht für den lokalen Abgleich keinen Bon-Titel', async () => {
		modus('auto');
		const d = einkaufen({}, { title: 'Scan', art: undefined, content: 'REWE\nMilch 1L 2,00\nSUMME 2,00 EUR\nGirocard 2,00' });
		await lauf();
		expect(await gelesen(d.id)).toMatchObject({ stand: 'gelesen', summe: 2, bereit: 1 });
		expect(w.ki_anfragen).toBe(0);
	});

	test('ein unklarer kurzer Scan bekommt durch die lokale Prüfung keine Bildfreigabe', async () => {
		modus('auto');
		einkaufen({}, { title: 'Scan', art: undefined, content: 'REWE\nMilch 1L 1,00\nSUMME 2,00 EUR\nGirocard 2,00' });
		await lauf();
		expect(w.ki_anfragen).toBe(0);
	});

	test('„Noch einmal lesen“ gibt das Bild eines zuvor nur lokal erkannten Bons nicht frei', async () => {
		modus('paperless');
		const d = einkaufen({}, { title: 'Scan', art: undefined, content: 'REWE\nMilch 1L 2,00\nSUMME 2,00 EUR\nGirocard 2,00' });
		await lauf();
		expect(await gelesen(d.id)).toMatchObject({ stand: 'gelesen', summe: 2 });
		d.content = 'Einladung zur Jahrestagung';
		modus('auto');
		await tippen('lesen', d.id);
		expect(w.ki_anfragen).toBe(0);
		expect(await gelesen(d.id)).toMatchObject({ stand: 'gelesen', summe: 2 });
	});

	test('bei Aus auch mit gespeichertem Anbieter keine Erkennung, nach dem Einschalten holt Kvit den Bon nach', async () => {
		modus('aus');
		const d = einkaufen({}, { content: klar });
		await lauf();
		expect(await gelesen(d.id)).toBeUndefined();
		expect(await bons.koennte_bon_sein(await von(d.id))).toBe(false);
		modus('paperless');
		await lauf();
		expect(await gelesen(d.id)).toMatchObject({ stand: 'gelesen', summe: 2 });
		expect(w.ki_anfragen).toBe(0);
	});

	test('auch mit Anbieter geht nur der unvollständige Bon als Bild hinaus', async () => {
		modus('auto');
		const ganz = einkaufen({}, { title: 'Erster Scan', content: klar });
		const rest = einkaufen({}, { title: 'Zweiter Scan', content: unscharf });
		await lauf();
		expect(await gelesen(ganz.id)).toMatchObject({ stand: 'gelesen', summe: 2 });
		expect(await gelesen(rest.id)).toMatchObject({ stand: 'gelesen', summe: 10.8 });
		expect(w.ki_anfragen).toBe(1);
	});

	test('bei einem Lesefehler bleibt der Bon lokal, auch bei manuellem Versuch, und ist nach einer Korrektur lesbar', async () => {
		modus('paperless');
		const d = einkaufen({}, { title: 'Scan', content: unscharf });
		await lauf();
		expect(await bons.noch_ungelesen(d.id)).toMatch(/Paperless/);
		expect(await tippen('artikel', d.id)).toMatchObject({ status: 422 });
		expect(befehle('abgleichen')).toHaveLength(0);
		d.content = klar;
		expect(await tippen('artikel', d.id)).toMatchObject({ status: 200 });
		expect(await gelesen(d.id)).toMatchObject({ stand: 'gelesen', summe: 2 });
		expect(w.ki_anfragen).toBe(0);
	});

	test('eine spätere Freigabe zur Bildprüfung holt nur passende offene Bons nach', async () => {
		modus('paperless');
		const d = einkaufen({}, { content: unscharf });
		const brief = einkaufen({}, { title: 'Brief', content: 'Einladung zur Jahrestagung', art: undefined });
		await lauf();
		await tippen('artikel', brief.id);
		expect(w.ki_anfragen).toBe(0);
		modus('auto');
		await lauf();
		expect(await gelesen(d.id)).toMatchObject({ stand: 'gelesen', summe: 10.8 });
		expect(w.ki_anfragen).toBe(1);
	});

	test('keine Artikel aus einer Rechnung oder einem Lohnzettel, auch auf Wunsch', async () => {
		modus('paperless');
		for (const art of ['Rechnung', 'Lohnabrechnung']) {
			const d = einkaufen({}, { art, content: klar });
			await lauf();
			expect(await tippen('artikel', d.id)).toMatchObject({ status: 422 });
		}
		expect(befehle('abgleichen')).toHaveLength(0);
		expect(w.ki_anfragen).toBe(0);
	});
});

describe('KI nur für Kassenbons', () => {
	beforeEach(() => umgebung_setzen({ KI_NUR_BONS: true }));
	afterEach(() => umgebung_setzen());

	test('ohne Styr geht auch vom Bon nichts an die KI', async () => {
		einkaufen();
		await lauf();
		expect(w.ki_anfragen).toBe(0);
	});

	test('nur das Bonbild geht hinaus, Brief und Dokumenttexte bleiben im Haus', async () => {
		await styr_an();
		const bilder: number[] = [];
		w.ki_stoerung = (f) => { bilder.push(f.bilder); return undefined; };
		const d = einkaufen({}, { title: 'Scan', art: undefined });
		w.ablegen({ title: 'Brief', content: 'Die Vereinsversammlung findet wie geplant am Freitag statt.', added: vorhin(4) });
		await lauf();
		expect(bilder).toEqual([1]);
		expect(await gelesen(d.id)).toMatchObject({ stand: 'gelesen', summe: 10.8, bereit: 2, eingeraeumt: false });
	});

	test('weder der Name Einkauf noch ein schmales Blatt allein geben ein Bild frei', async () => {
		await styr_an();
		einkaufen({}, { title: 'Einkauf', content: 'Erinnerung an den nächsten Einkauf im September.', art: undefined });
		einkaufen({}, { title: 'Kassenbon', art: 'Rechnung' });
		einkaufen({}, { title: 'Kassenbon', art: 'Lohnabrechnung' });
		await lauf();
		expect(w.ki_anfragen).toBe(0);
	});

	test('ein Rücksendebrief mit drei allgemeinen Merkmalen bleibt im Haus', async () => {
		await styr_an();
		einkaufen({}, { art: undefined, title: 'Rücksendung', content: 'Bitte senden Sie die Artikel zurück. Bei Kartenzahlung erstatten wir den Betrag.' });
		await lauf();
		expect(w.ki_anfragen).toBe(0);
	});

	test('auf einem Lastschriftbon darf eine IBAN stehen', async () => {
		await styr_an();
		const d = einkaufen({}, { title: 'Scan', content: 'Bon-Nr 1234\nSUMME EUR 10,80\nGirocard\nLastschrift IBAN DE*****1234' });
		await lauf();
		expect(await gelesen(d.id)).toMatchObject({ stand: 'gelesen', summe: 10.8, bezahlt: false });
	});

	test('ein Anhang mit weiteren Seiten geht nicht automatisch mit dem Bon hinaus', async () => {
		await styr_an();
		einkaufen({}, { title: 'Kassenbon', page_count: 2 });
		await lauf();
		expect(w.ki_anfragen).toBe(0);
	});

	test('bei einer Zahlungsaufforderung hilft auch der Titel Kassenbon nicht', async () => {
		await styr_an();
		const d = einkaufen({}, { title: 'Kassenbon', content: 'Bitte überweisen Sie 10,80 EUR bis nächsten Freitag.' });
		await lauf();
		await tippen('artikel', d.id);
		expect(w.ki_anfragen).toBe(0);
	});

	test('einen übersehenen Bon kann man am Beleg selbst lesen lassen', async () => {
		await styr_an();
		const d = einkaufen({}, { title: 'Scan', art: undefined, content: 'Das Foto ist schwer lesbar. Keine weiteren Angaben zum Dokument.' });
		await lauf();
		expect(await bons.koennte_bon_sein(await von(d.id))).toBe(true);
		expect(w.ki_anfragen).toBe(0);
		expect(await tippen('artikel', d.id)).toMatchObject({ status: 200 });
		expect(await gelesen(d.id)).toMatchObject({ stand: 'gelesen', bereit: 2 });
	});
});

describe('Ohne Styr', () => {
	test('bleibt alles, wie es war: keine Anfrage mehr, kein Wort davon', async () => {
		const d = einkaufen();
		await lauf();
		expect(w.ki_anfragen).toBe(1);
		expect(await gelesen(d.id)).toBeUndefined();
		expect(await bons.einkauf(d.id, anna)).toBeNull();
		expect(await bons.koennte_bon_sein(await von(d.id))).toBe(false);
		expect(postfach.map((p) => [glatt(p.titel), p.text])).toEqual([[`Neues Dokument: ${SUMME}`, 'Einkauf. Bezahlt.']]);
	});

	test('nach dem Trennen stehen an gelesenen Bons keine Marken mehr, der Laden bleibt', async () => {
		await styr_an();
		const d = einkaufen();
		await lauf();
		await db.execute('delete from zugang');
		(await import('#lib/server/styr')).styr_vergessen();
		expect((await bons.bon_marken([d.id])).get(d.id)).toMatchObject({ verbunden: false, laden: 'NordKauf', bereit: 0, eingeraeumt: false });
		expect(await bons.einkauf(d.id, anna)).toBeNull();
	});
});

describe('Lesen', () => {
	beforeEach(styr_an);

	test('eine Mitteilung sagt, was einzuräumen ist, und der Laden steht im Titel', async () => {
		const d = einkaufen();
		await lauf();
		expect(postfach.map((p) => [glatt(p.titel), p.text, p.pfad])).toEqual([[`NordKauf: ${SUMME}`, 'Einkauf. 2 Sachen zum Einräumen.', `/dokument/${d.id}`]]);
		expect(await gelesen(d.id)).toMatchObject({ stand: 'gelesen', laden: 'NordKauf', summe: 10.8, stimmt: true, bezahlt: true, bereit: 2, versuche: 0, eingeraeumt: false, eingeraeumtAm: null });
		expect(await staende(d.id)).toEqual({ Milch: 'bereit', Spaghetti: 'bereit', Möhren: 'menge_fehlt', Butter: 'neu', Blumen: 'ohne' });
		await lauf();
		expect([w.ki_anfragen, postfach.length]).toEqual([2, 1]);
	});

	test('Styr bekommt Namen und Mengen, aber keinen Preis, keinen Titel und keine Summe', async () => {
		const d = einkaufen({}, { title: 'Einkauf für Bens Geburtstag' });
		await lauf();
		const [b] = befehle('abgleichen');
		expect(b).toMatchObject({ beleg: `kvit:${d.id}`, laden: 'NordKauf' });
		expect(b.zeilen[0]).toEqual({ nr: 1, text: 'H-MILCH 1L', name: 'Milch', vorschlag: 'Milch', anzahl: 2, gewicht: null, packung: { menge: 1, einheit: 'l' } });
		// Blumen gehen ohne Namen mit: Styr rät dann nichts, erkennt sie aber wieder.
		expect(b.zeilen[4]).toMatchObject({ text: 'TULPEN BUNT', name: null, vorschlag: null });
		expect(JSON.stringify(w.styr.anfragen)).not.toMatch(/2\.3|1\.98|10\.8|Geburtstag|preis|summe/i);
	});

	test('die KI sieht das Bild und die Namen aus Styr, sonst nichts aus dem Haushalt', async () => {
		const fragen: { bilder: number; text: string }[] = [];
		w.ki_stoerung = (f) => void fragen.push(f);
		einkaufen();
		await lauf();
		expect(fragen.map((f) => f.bilder)).toEqual([0, 1]);
		expect(fragen[1].text).toMatch(/<bekannt>\nButter\nEier\n[^]*Tomaten\n<\/bekannt>/);
		expect(fragen[1].text).not.toMatch(/anna|ben\b/i);
	});

	test('was kein Bon ist, sieht Kvit einmal an und dann nie wieder', async () => {
		const d = w.ablegen({ art: 'Beleg', title: 'Einkauf Kartenbeleg', added: vorhin(5), content: 'Kartenzahlung\nTerminal 123\nBetrag 12,00 EUR\nkontaktlos, vielen Dank', fund: { ...LEER, kurz: 'Kartenbeleg', zahlweise: 'bezahlt', betrag: 12 } });
		await lauf();
		await lauf();
		expect(await gelesen(d.id)).toMatchObject({ stand: 'keiner', posten: [] });
		expect(w.ki_anfragen).toBe(2);
		expect(await bons.einkauf(d.id, anna)).toBeNull();
	});

	test('wonach es nicht aussieht, das geht nicht als Bild hinaus', async () => {
		// Eigene Nummern: Geöffnete Dateien merkt sich Kvit, und unter den ersten liegt von oben noch ein Bon.
		const brief = w.ablegen({ id: 7301, art: 'Brief', title: 'Brief', added: vorhin(5), content: 'Sehr geehrte Familie Muster, anbei das Protokoll der letzten Sitzung.' });
		const lohn = w.ablegen({ absender: 'Muster AG', art: 'Lohnabrechnung', title: 'Einkauf Kassenbon', added: vorhin(5), content: 'Entgeltabrechnung Auszahlung 2.540,18 EUR und noch etwas Text dazu' });
		const rechnung = w.ablegen({
			art: 'Rechnung', title: 'Einkauf auf Rechnung', added: vorhin(5), content: `Rechnung RE-1\nEndbetrag 53,13 EUR\nBitte überweisen\nIBAN ${IBANS.feger}`,
			fund: { ...LEER, kurz: 'Rechnung', zahlweise: 'ueberweisen', betrag: 53.13, waehrung: 'EUR', zahlung_wortlaut: 'überweisen', frist_tage: 9, iban: IBANS.feger, zweck: 'RE-1' }
		});
		const bilder: number[] = [];
		w.ki_stoerung = (f) => void bilder.push(f.bilder);
		await lauf();
		expect(bilder.every((n) => n === 0)).toBe(true);
		for (const d of [brief, lohn, rechnung]) expect((await gelesen(d.id)).stand).toBe('keiner');
	});

	test('wegen einer Überweisung oder eines dicken Hefts holt Kvit nicht einmal die Datei', async () => {
		const geholt: string[] = [];
		w.unterwegs = (weg) => void (weg.includes('/preview') && geholt.push(weg));
		const fund = { ...LEER, kurz: 'Rechnung', zahlweise: 'ueberweisen', betrag: 53.13, waehrung: 'EUR', zahlung_wortlaut: 'überweisen', frist_tage: 9, iban: IBANS.feger, zweck: 'RE-1' };
		w.ablegen({ id: 7801, art: 'Rechnung', title: 'Einkauf auf Rechnung', added: vorhin(5), content: `Rechnung RE-1\nEndbetrag 53,13 EUR\nBitte überweisen\nIBAN ${IBANS.feger}`, fund });
		const heft = einkaufen({}, { id: 7802, page_count: 12 });
		await lauf();
		geholt.length = 0;
		await db.delete(bon);
		await bons.bons_lesen();
		expect(geholt).toEqual([]);
		expect(await gelesen(heft.id)).toMatchObject({ stand: 'keiner' });
	});

	test('Vertrauliches geht auch dann nicht hinaus, wenn es jemand verlangt', async () => {
		const lohn = w.ablegen({ absender: 'Muster AG', art: 'Lohnabrechnung', title: 'Lohn', added: vorhin(5), content: 'Entgeltabrechnung Auszahlung 2.540,18 EUR und noch etwas Text dazu' });
		await lauf();
		expect(await bons.koennte_bon_sein(await von(lohn.id))).toBe(false);
		expect(await tippen('artikel', lohn.id)).toEqual({ status: 422, fehler: 'Kvit findet darauf keine Artikel.' });
		expect(w.ki_anfragen).toBe(0);
	});

	test('ergeben die Preise nicht die Summe, liest Kvit noch einmal, und das zweite Lesen gilt, wenn es aufgeht', async () => {
		const d = einkaufen({ zeilen: ZEILEN.slice(1), summe: 10.8 });
		const texte: string[] = [];
		w.ki_stoerung = ({ bilder, text }) => {
			if (!bilder) return;
			texte.push(text);
			if (texte.length === 2) d.bon!.zeilen = ZEILEN;
		};
		await lauf();
		expect(texte).toHaveLength(2);
		expect(texte[1]).toContain('Beim ersten Lesen ergaben 5 Zeilen zusammen 8,50, die Summe war 10,80.');
		expect(await gelesen(d.id)).toMatchObject({ stimmt: true });
		expect((await gelesen(d.id)).posten).toHaveLength(5);
	});

	test('geht es auch dann nicht auf, steht das dabei', async () => {
		const d = einkaufen({ summe: 99 });
		await lauf();
		expect(w.ki_anfragen).toBe(3);
		expect(await bons.einkauf(d.id, anna)).toMatchObject({ stimmt: false, fehler: null });
	});

	test('fand die Texterkennung nichts, kommt der Betrag vom Bon', async () => {
		const d = einkaufen({}, { content: '' });
		await lauf();
		expect(await von(d.id)).toMatchObject({ betrag: 10.8, zahlweise: 'bezahlt', kurz: 'Einkauf', stand: 'gelesen', zweifel: [], aufgabe: null });
		expect(glatt(postfach[0].titel)).toBe(`NordKauf: ${SUMME}`);
	});

	test('eine Rechnung auf schmalem Papier wird davon nicht bezahlt', async () => {
		const fund = { ...LEER, kurz: 'Zettel', zahlweise: 'unklar' };
		for (const [art, content] of [['Rechnung', ''], ['Beleg', 'Bitte überweisen Sie den Betrag binnen zwei Wochen.']]) {
			const d = einkaufen({}, { art, content, fund });
			await lauf();
			expect(await gelesen(d.id), art).toMatchObject({ stand: 'gelesen' });
			expect((await von(d.id)).zahlweise, art).not.toBe('bezahlt');
		}
	});

	test('im Urlaub sind es Kronen, und ohne Währung gilt die Summe nicht als Betrag', async () => {
		const [kronen, ohne] = [einkaufen({ waehrung: 'DKK' }, { content: '' }), einkaufen({ waehrung: 'Taler' }, { content: '' })];
		await lauf();
		expect(await von(kronen.id)).toMatchObject({ betrag: 10.8, waehrung: 'DKK' });
		expect(await von(ohne.id)).toMatchObject({ betrag: null });
		expect(await gelesen(ohne.id)).toMatchObject({ stand: 'gelesen', bereit: 2, bezahlt: false });
	});

	test('wird er in Paperless eben erst zu Lohn, geht sein Bild nicht mehr hinaus', async () => {
		const d = einkaufen();
		await dok.aufnehmen();
		await dok.wartende_lesen();
		d.document_type = w.arten.find((a) => a.name === 'Lohnabrechnung')!.id;
		await bons.bons_lesen();
		expect(w.ki_anfragen).toBe(1);
	});

	test('nach dem Trennen geht kein Bild mehr hinaus, auch nicht aus einem laufenden Durchgang', async () => {
		for (let i = 0; i < 3; i++) einkaufen();
		const bilder: number[] = [];
		w.ki_stoerung = ({ bilder: n }) => {
			if (!n) return;
			bilder.push(n);
			void db.execute('delete from zugang').then(async () => (await import('#lib/server/styr')).styr_vergessen());
		};
		await lauf();
		expect(bilder).toHaveLength(1);
		// Die anderen beiden sind nicht gescheitert, sondern warten, bis wieder jemand verbindet.
		expect((await db.select().from(bon)).map((b) => b.stand)).toEqual(['gelesen']);
	});

	test('was jemand eingetragen hat, bleibt', async () => {
		const d = einkaufen({}, { content: '' });
		await dok.aufnehmen();
		await dok.wartende_lesen();
		await db.update(dokument).set({ betrag: 7.5 }).where(eq(dokument.id, d.id));
		await bons.bons_lesen();
		expect(await von(d.id)).toMatchObject({ betrag: 7.5, zahlweise: 'bezahlt' });
	});

	test('wird Styr erst später verbunden, liest Kvit die letzten sieben Tage nach, ohne sich noch einmal zu melden', async () => {
		await db.execute('delete from zugang');
		(await import('#lib/server/styr')).styr_vergessen();
		const [alt, neu] = [einkaufen(), einkaufen()];
		await lauf();
		await db.update(dokument).set({ hinzugefuegtAm: new Date(Date.now() - 8 * TAG) }).where(eq(dokument.id, alt.id));
		await styr_an();
		await lauf();
		expect(await gelesen(alt.id)).toBeUndefined();
		expect(await gelesen(neu.id)).toMatchObject({ stand: 'gelesen', bereit: 2 });
		expect(postfach).toHaveLength(2);
	});

	test('ein verlesenes Jahr gilt nicht: Dann zählt der Tag, an dem der Bon kam', async () => {
		const d = einkaufen({ tag: '2006-05-04' });
		await lauf();
		expect(await gelesen(d.id)).toMatchObject({ tag: null });
		expect(befehle('abgleichen')[0]).toMatchObject({ tag: (await von(d.id)).datum, uhrzeit: null });
	});
});

describe('Einräumen', () => {
	beforeEach(styr_an);

	test('ein Tipp räumt ein, nimmt es von der Liste und hakt den Beleg ab', async () => {
		const d = einkaufen();
		await lauf();
		expect(await tippen('einraeumen', d.id)).toEqual({ status: 200, gebucht: 2, zeilen: [1, 2], neu: true });
		expect(befehle('einraeumen')).toMatchObject([{ person: 'anna', liste: true, nur_sichere: false }]);
		expect([w.styr.vorrat.Milch.menge, w.styr.vorrat.Spaghetti.menge]).toEqual([3, 1250]);
		expect(await gelesen(d.id)).toMatchObject({ bereit: 0, eingeraeumtVon: anna.id });
		expect((await dok.zahlen(anna)).neu).toBe(0);
		const e = (await bons.einkauf(d.id, anna))!;
		expect(e.eingeraeumt).toMatch(/^Du hast eingeräumt: \d\d:\d\d$/);
		expect(await staende(d.id)).toMatchObject({ Milch: 'gebucht', Spaghetti: 'gebucht', Möhren: 'menge_fehlt', Butter: 'neu' });
	});

	test('zweimal getippt räumt einmal ein', async () => {
		const d = einkaufen();
		await lauf();
		await tippen('einraeumen', d.id);
		const davor = (await gelesen(d.id)).eingeraeumtAm;
		expect(await tippen('einraeumen', d.id)).toEqual({ status: 200, gebucht: 0, zeilen: [], neu: false });
		expect(w.styr.vorrat.Milch.menge).toBe(3);
		expect((await gelesen(d.id)).eingeraeumtAm).toEqual(davor);
	});

	test('zurückgenommen steht alles da wie vorher und lässt sich wieder einräumen', async () => {
		const d = einkaufen();
		await lauf();
		await tippen('einraeumen', d.id);
		expect(await tippen('ausraeumen', d.id)).toEqual({ status: 200 });
		expect([w.styr.vorrat.Milch.menge, w.styr.vorrat.Spaghetti.menge]).toEqual([1, 250]);
		expect(await gelesen(d.id)).toMatchObject({ bereit: 2, eingeraeumtAm: null, eingeraeumtVon: null });
		expect(await tippen('einraeumen', d.id)).toMatchObject({ status: 200, gebucht: 2 });
	});

	test('fehlt die Menge, sagt sie jemand, und dann kommt es mit', async () => {
		const d = einkaufen();
		await lauf();
		expect(await tippen('zuordnen', d.id, { nr: '3', lebensmittel: 'Möhren', menge: '6 Stück' })).toEqual({ status: 200 });
		expect(befehle('merken')).toMatchObject([{ nr: 3, lebensmittel: 'Möhren', menge: '6 Stück', ort: null, person: 'anna', liste: true }]);
		expect(await gelesen(d.id)).toMatchObject({ bereit: 3, eingeraeumtAm: null });
		expect(await tippen('einraeumen', d.id)).toMatchObject({ gebucht: 3 });
		expect(w.styr.vorrat.Möhren.menge).toBe(9);
	});

	test('Neues kommt erst mit, wenn es jemand aufnimmt', async () => {
		const d = einkaufen();
		await lauf();
		await tippen('zuordnen', d.id, { nr: '4', lebensmittel: 'Butter', menge: '250 g', ort: 'kueche' });
		await tippen('einraeumen', d.id);
		expect(w.styr.vorrat.Butter).toEqual({ menge: 250, einheit: 'g', ort: 'kueche' });
		expect(w.styr.liste).toEqual(['Spülmittel']);
	});

	test('das Plus lässt sich zurücknehmen', async () => {
		const d = einkaufen();
		await lauf();
		const davor = await staende(d.id);
		await tippen('zuordnen', d.id, { nr: '4', lebensmittel: 'Butter', menge: '250 g' });
		expect(await gelesen(d.id)).toMatchObject({ bereit: 3 });
		expect(await tippen('vergessen', d.id, { nr: '4' })).toEqual({ status: 200 });
		expect(await staende(d.id)).toEqual(davor);
		expect(await gelesen(d.id)).toMatchObject({ bereit: 2 });
	});

	test('was der Vorrat nicht führt, aber auf der Einkaufsliste steht, sagt die Zeile', async () => {
		const d = einkaufen();
		await lauf();
		await tippen('zuordnen', d.id, { nr: '4', nie: 'ja' });
		const e = (await bons.einkauf(d.id, anna))!;
		expect([e.liste, e.zeilen.filter((z) => z.auf_der_liste).map((z) => [z.name, z.stand])]).toEqual([true, [['Butter', 'ohne']]]);
	});

	test('„Nie in den Vorrat“ gilt auch für den nächsten Bon', async () => {
		const d = einkaufen();
		await lauf();
		await tippen('zuordnen', d.id, { nr: '2', nie: 'ja', lebensmittel: 'Spaghetti' });
		expect(befehle('merken')).toMatchObject([{ nr: 2, lebensmittel: null }]);
		expect(await gelesen(d.id)).toMatchObject({ bereit: 1 });
		const zweiter = einkaufen();
		await lauf();
		expect(postfach.at(-1)?.text).toBe('Einkauf. 1 Sache zum Einräumen.');
		expect(await gelesen(zweiter.id)).toMatchObject({ bereit: 1 });
	});

	test('was Styr nicht annimmt, steht als Satz da, und ohne Lebensmittel geht nichts hinaus', async () => {
		const d = einkaufen();
		await lauf();
		expect(await tippen('zuordnen', d.id, { nr: '3', lebensmittel: 'Möhren', menge: 'viele' })).toEqual({ status: 400, fehler: 'Bitte Menge und Einheit angeben, etwa „500 g“ oder „2 Packungen“.' });
		expect(await tippen('zuordnen', d.id, { nr: '3', lebensmittel: '  ', menge: '6 Stück' })).toEqual({ status: 400, fehler: 'Bitte ein Lebensmittel angeben.' });
		expect(befehle('merken')).toHaveLength(1);
		expect(await styr_stand()).toMatchObject({ fehler: null });
	});

	test('die Liste bleibt, wenn es so eingestellt ist', async () => {
		await verhalten_setzen('liste', false);
		const d = einkaufen();
		await lauf();
		await tippen('einraeumen', d.id);
		expect(befehle('einraeumen')).toMatchObject([{ liste: false }]);
	});

	test('an einem Beleg ohne Artikel gibt es nichts einzuräumen', async () => {
		const d = w.ablegen({ art: 'Brief', title: 'Brief', added: vorhin(5), content: 'Sehr geehrte Familie Muster, anbei das Protokoll der letzten Sitzung.' });
		await lauf();
		expect(await tippen('einraeumen', d.id)).toEqual({ status: 404, fehler: 'Auf diesem Beleg stehen keine Artikel.' });
	});
});

describe('Von selbst', () => {
	beforeEach(styr_an);
	/** Milch hat schon einmal jemand eingeräumt, alles andere ist neu. */
	const kennt_milch = () => w.styr.gemerkt.set('H-MILCH 1L', { lebensmittel: 'Milch', menge: null });

	test('geschieht nichts, solange es niemand einschaltet', async () => {
		kennt_milch();
		einkaufen();
		await lauf();
		expect(befehle('einraeumen')).toEqual([]);
	});

	test('räumt es nur ein, was jemand schon einmal bestätigt hat, und sagt das auch', async () => {
		await verhalten_setzen('selbst', true);
		kennt_milch();
		const d = einkaufen();
		await lauf();
		expect(befehle('einraeumen')).toMatchObject([{ nur_sichere: true, person: null }]);
		expect(await staende(d.id)).toMatchObject({ Milch: 'gebucht', Spaghetti: 'bereit' });
		expect(postfach.map((p) => p.text)).toEqual(['Einkauf. Ist eingeräumt, 1 Sache noch nicht.']);
		expect(await bons.einkauf(d.id, anna)).toMatchObject({ eingeraeumt: expect.stringMatching(/^Von selbst eingeräumt: /) });
		// Gesehen hat ihn damit noch niemand.
		expect((await dok.zahlen(anna)).neu).toBe(1);
	});

	test.each<[string, Bonwahl, object]>([
		['wenn die Preise nicht aufgehen', { summe: 99 }, {}],
		['wenn der Einkauf länger her ist', { tag: new Date(Date.now() - 5 * TAG).toISOString().slice(0, 10) }, {}],
		['wenn der Tag nicht zu lesen war', { tag: 'verwischt' }, {}],
		['wenn er Jahre her ist und erst heute eingescannt', { tag: '2024-05-04' }, {}],
		['wenn der Beleg einer Person gehört', {}, { owner: 3 }]
	])('nie, %s', async (_, o, mehr) => {
		await verhalten_setzen('selbst', true);
		kennt_milch();
		const d = einkaufen(o, mehr);
		await lauf();
		expect(befehle('einraeumen')).toEqual([]);
		expect(await gelesen(d.id)).toMatchObject({ bereit: 2, eingeraeumtAm: null });
	});
});

describe('Von selbst und von Hand zugleich', () => {
	beforeEach(async () => {
		await styr_an();
		await verhalten_setzen('selbst', true);
		w.styr.gemerkt.set('H-MILCH 1L', { lebensmittel: 'Milch', menge: null });
	});

	test('„Rückgängig“ nimmt nur zurück, was der Tipp getan hat', async () => {
		const d = einkaufen();
		await lauf();
		const getan = await tippen('einraeumen', d.id);
		expect(getan).toMatchObject({ gebucht: 1, zeilen: [2], neu: true });
		expect((await dok.zahlen(anna)).neu).toBe(0);
		await tippen('ausraeumen', d.id, { zeilen: '2', neu: 'ja' });
		expect([w.styr.vorrat.Milch.menge, w.styr.vorrat.Spaghetti.menge]).toEqual([3, 250]);
		expect(await staende(d.id)).toMatchObject({ Milch: 'gebucht', Spaghetti: 'bereit' });
		// Er steht auch wieder unter „Neu“.
		expect((await dok.zahlen(anna)).neu).toBe(1);
	});

	test('was jemand zurückgenommen hat, räumt Kvit nie wieder von selbst ein', async () => {
		const d = einkaufen();
		await lauf();
		await tippen('ausraeumen', d.id);
		expect(w.styr.vorrat.Milch.menge).toBe(1);
		await tippen('lesen', d.id);
		await lauf();
		expect(w.styr.vorrat.Milch.menge).toBe(1);
		expect(await gelesen(d.id)).toMatchObject({ vonSelbst: false, bereit: 2, eingeraeumtAm: null });
	});

	test('nimmt ihn währenddessen jemand für sich, bleibt er liegen', async () => {
		const d = einkaufen();
		await dok.aufnehmen();
		await dok.wartende_lesen();
		d.owner = 3;
		await bons.bons_lesen();
		expect(befehle('einraeumen')).toEqual([]);
	});

	test('derselbe Bon ohne lesbare Uhrzeit fällt nicht als doppelt auf: Dann soll ihn jemand ansehen', async () => {
		const zwei = [einkaufen({ uhrzeit: '' }), einkaufen({ uhrzeit: '' })];
		await lauf();
		expect(await Promise.all(zwei.map((d) => gelesen(d.id)))).toMatchObject([{ uhrzeit: null, eingeraeumtAm: expect.any(Date) }, { uhrzeit: null, eingeraeumtAm: null, bereit: 2 }]);
		expect(w.styr.vorrat.Milch.menge).toBe(3);
	});

	test.each<[string, Bonwahl, Bonwahl, object]>([
		['war beim ersten Scan die Uhrzeit nicht zu lesen', { uhrzeit: '' }, { uhrzeit: '17:43' }, {}],
		['war sie es beim zweiten nicht', { uhrzeit: '17:43' }, { uhrzeit: '' }, {}],
		['ist beim zweiten eine Minute verlesen', { uhrzeit: '17:43' }, { uhrzeit: '17:48' }, {}],
		['gehört der erste nur einer Person', { uhrzeit: '17:43' }, { uhrzeit: '17:43' }, { owner: 3 }]
	])('%s, räumt Kvit den zweiten nicht von selbst ein', async (_, eins, zwei, mehr) => {
		const erster = einkaufen(eins, mehr);
		await lauf();
		if ('owner' in mehr) await tippen('einraeumen', erster.id);
		expect(w.styr.vorrat.Milch.menge).toBe(3);
		const zweiter = einkaufen(zwei);
		await lauf();
		expect(await gelesen(zweiter.id)).toMatchObject({ doppeltVon: null, eingeraeumt: false, bereit: expect.any(Number) });
		expect(w.styr.vorrat.Milch.menge).toBe(3);
		// Dass es derselbe sein könnte, steht nur am zweiten, und nur, wenn beide allen gehören.
		expect((await bons.einkauf(zweiter.id, anna))!.vielleicht?.id).toBe('owner' in mehr ? undefined : erster.id);
		expect((await bons.einkauf(erster.id, anna))!.vielleicht).toBeNull();
		// Räumt jemand den späteren ein und nimmt den ersten zurück, steht es an dem.
		await tippen('ausraeumen', erster.id);
		expect((await bons.einkauf(erster.id, anna))!.vielleicht).toBeNull();
		await tippen('einraeumen', zweiter.id);
		expect((await bons.einkauf(erster.id, anna))!.vielleicht?.id).toBe(zweiter.id);
	});

	test('ein Storno, zu dem kein Artikel zu finden ist: Dann soll es jemand ansehen, außer er kommt besser gelesen noch einmal', async () => {
		const storno = posten('SAHNE', -0.8, 'Sahne', { art: 'storno' });
		const d = einkaufen({ uhrzeit: '17:43', zeilen: [...ZEILEN, posten('EIS', 0.8, 'Eis'), storno] });
		await lauf();
		expect(await gelesen(d.id)).toMatchObject({ stimmt: true, stornoOffen: true, eingeraeumt: false, bereit: 2 });
		await loeschen(d);
		const neu = einkaufen({ uhrzeit: '17:43', zeilen: [...ZEILEN, posten('SAHNE', 0.8, 'Sahne'), storno] }, { id: 7710 });
		await lauf();
		expect(await gelesen(neu.id)).toMatchObject({ stornoOffen: false, eingeraeumt: true });
		expect(w.styr.vorrat.Milch.menge).toBe(3);
	});

	test('ist so ein Bon eingeräumt und gelöscht, gelten am zweiten seine Zeilen, und von selbst kommt nichts dazu', async () => {
		const storno = posten('SAHNE', -0.8, 'Sahne', { art: 'storno' });
		const erster = einkaufen({ uhrzeit: '17:43', zeilen: [...ZEILEN, posten('EIS', 0.8, 'Eis'), storno] });
		await lauf();
		await tippen('einraeumen', erster.id);
		await loeschen(erster);
		w.styr.gemerkt.set('MOEHREN LOSE', { lebensmittel: 'Möhren', menge: { menge: 5, einheit: 'Stück' } });
		const neu = einkaufen({ uhrzeit: '17:43', zeilen: [...ZEILEN, posten('SAHNE', 0.8, 'Sahne'), storno] }, { id: 7713 });
		await lauf();
		expect(await gelesen(neu.id)).toMatchObject({ nummer: erster.id, stornoOffen: true, eingeraeumt: true, bereit: 1 });
		expect([w.styr.vorrat.Milch.menge, w.styr.vorrat.Möhren.menge]).toEqual([3, 3]);
	});

	test('beim Neulesen räumt jemand ein und nimmt es zurück: Danach geschieht nichts mehr von selbst', async () => {
		await verhalten_setzen('selbst', false);
		const d = einkaufen();
		await lauf();
		await verhalten_setzen('selbst', true);
		let los!: () => void;
		const weiter = new Promise<void>((r) => (los = r));
		let sieht_bild = false;
		w.ki_stoerung = ({ bilder }) => void (sieht_bild ||= bilder > 0);
		w.unterwegs = (weg) => (weg === '/v1/messages' && sieht_bild ? weiter : undefined);
		const lesen = tippen('lesen', d.id);
		await vi.waitFor(() => expect(sieht_bild).toBe(true));
		await tippen('einraeumen', d.id);
		await tippen('ausraeumen', d.id);
		los();
		await lesen;
		await lauf();
		expect(w.styr.vorrat.Milch.menge).toBe(1);
		expect(await gelesen(d.id)).toMatchObject({ vonSelbst: false, eingeraeumt: false });
	});

	test('fällt Styr zwischen Lesen und Einräumen aus, holt es der nächste Lauf nach, auch wenn dazwischen jemand den Beleg ansieht', async () => {
		w.ki_stoerung = ({ bilder }) => void (bilder && (w.styr.gestoert = true));
		const d = einkaufen();
		await lauf();
		expect(await gelesen(d.id)).toMatchObject({ stand: 'gelesen', abgeglichenAm: null, versuche: 0 });
		// Was gerade niemand weiß, steht auch nicht da.
		expect((await bons.bon_marken([d.id])).get(d.id)).toMatchObject({ laden: 'NordKauf', eingeraeumt: false, bereit: 0 });
		w.styr.gestoert = false;
		expect(await staende(d.id)).toMatchObject({ Milch: 'bereit' });
		await lauf();
		expect(await gelesen(d.id)).toMatchObject({ bereit: 1, eingeraeumtAm: expect.any(Date) });
		expect(w.styr.vorrat.Milch.menge).toBe(3);
		expect(w.ki_anfragen).toBe(2);
	});
});

describe('Styr bucht, aber die Antwort geht verloren', () => {
	beforeEach(styr_an);
	const verloren = (was: string) => (w.styr.stoerung = (b) => (b === was ? 'verloren' : undefined));

	test('der Beleg zeigt trotzdem, dass eingeräumt ist und von wem, und es lässt sich zurücknehmen', async () => {
		const d = einkaufen();
		await lauf();
		verloren('einraeumen');
		expect(await tippen('einraeumen', d.id)).toEqual({ status: 503, fehler: 'Styr antwortet gerade nicht.' });
		w.styr.stoerung = undefined;
		expect((await bons.einkauf(d.id, anna))!.eingeraeumt).toMatch(/^Du hast eingeräumt: /);
		await lauf();
		expect(await gelesen(d.id)).toMatchObject({ eingeraeumt: true, eingeraeumtVon: anna.id, bereit: 0 });
		await tippen('ausraeumen', d.id);
		expect(w.styr.vorrat.Milch.menge).toBe(1);
	});

	test.each([1, 2])('gehen noch %i verloren, steht da, dass eingeräumt ist, aber kein Name, der falsch sein könnte', async (mal) => {
		const ben = await person('ben');
		const d = einkaufen();
		await lauf();
		verloren('einraeumen');
		await tippen('einraeumen', d.id);
		for (let i = 0; i < mal; i++) await tippen('einraeumen', d.id, {}, ben);
		w.styr.stoerung = undefined;
		for (const p of [anna, ben]) expect((await bons.einkauf(d.id, p))!.eingeraeumt).toBe('Ist eingeräumt.');
		expect(w.styr.vorrat.Milch.menge).toBe(3);
	});

	test('solange niemand weiß, ob es ankam, steht auch das nicht da', async () => {
		const d = einkaufen();
		await lauf();
		verloren('einraeumen');
		await tippen('einraeumen', d.id);
		w.styr.gestoert = true;
		expect(await bons.einkauf(d.id, anna)).toMatchObject({ eingeraeumt: null, fehler: 'Styr antwortet gerade nicht.' });
		expect((await bons.bon_marken([d.id])).get(d.id)).toMatchObject({ eingeraeumt: false, bereit: 0 });
	});

	test('kam die Anfrage gar nicht an, steht auch nichts davon da', async () => {
		const d = einkaufen();
		await lauf();
		w.styr.stoerung = (b) => (b === 'einraeumen' ? 503 : undefined);
		await tippen('einraeumen', d.id);
		expect((await bons.einkauf(d.id, anna))!.eingeraeumt).toBeNull();
		await lauf();
		expect(await gelesen(d.id)).toMatchObject({ eingeraeumt: false, eingeraeumtAm: null, eingeraeumtVon: null, bereit: 2 });
	});

	test('danach noch einmal gelesen, behalten die Zeilen ihre Nummern, und nichts wird doppelt gebucht', async () => {
		const d = einkaufen();
		await lauf();
		verloren('einraeumen');
		await tippen('einraeumen', d.id);
		w.styr.stoerung = undefined;
		await db.update(bon).set({ eingeraeumt: false, eingeraeumtAm: null, eingeraeumtVon: null });
		d.bon!.zeilen = [...ZEILEN].reverse();
		await tippen('lesen', d.id);
		expect((await gelesen(d.id)).posten[0].text).toBe('H-MILCH 1L');
		await tippen('einraeumen', d.id);
		expect(w.styr.vorrat.Spaghetti.menge).toBe(1250);
	});
});

describe('Während jemand tippt', () => {
	beforeEach(styr_an);

	test('räumt jemand ein, während Kvit neu liest, gelten die alten Nummern weiter', async () => {
		const d = einkaufen();
		await lauf();
		d.bon!.zeilen = [...ZEILEN].reverse();
		let los!: () => void;
		const weiter = new Promise<void>((r) => (los = r));
		w.unterwegs = (weg) => (weg === '/v1/messages' ? weiter : undefined);
		const lesen = tippen('lesen', d.id);
		await new Promise((r) => setTimeout(r, 200));
		expect(await tippen('einraeumen', d.id)).toMatchObject({ gebucht: 2 });
		los();
		await lesen;
		expect((await gelesen(d.id)).posten[0].text).toBe('H-MILCH 1L');
		await tippen('einraeumen', d.id);
		expect([w.styr.vorrat.Milch.menge, w.styr.vorrat.Spaghetti.menge]).toEqual([3, 1250]);
	});

	test('eine Seite von vor dem neuen Lesen ordnet nicht die falsche Zeile zu', async () => {
		const d = einkaufen();
		await lauf();
		d.bon!.zeilen = [...ZEILEN].reverse();
		await tippen('lesen', d.id);
		const alt = { status: 409, fehler: 'Der Bon wurde inzwischen neu gelesen. Bitte noch einmal ansehen.' };
		expect(await tippen('zuordnen', d.id, { nr: '3', lebensmittel: 'Butter', menge: '250 g', text: 'BUTTER MILD' })).toEqual(alt);
		expect(await tippen('vergessen', d.id, { nr: '1', text: 'H-MILCH 1L' })).toEqual(alt);
		expect(befehle('merken')).toEqual([]);
	});
});

describe('Derselbe Bon noch einmal eingescannt', () => {
	beforeEach(styr_an);

	test('liegt schon vor und bucht nichts, auch nicht von selbst', async () => {
		await verhalten_setzen('selbst', true);
		const erster = einkaufen({ uhrzeit: '17:43' });
		await lauf();
		await tippen('einraeumen', erster.id);
		const zweiter = einkaufen({ uhrzeit: '17:43' });
		await lauf();
		expect(await gelesen(zweiter.id)).toMatchObject({ doppeltVon: erster.id, bereit: 0 });
		expect(postfach.at(-1)?.text).toBe('Einkauf. Liegt schon vor.');
		expect(await tippen('einraeumen', zweiter.id)).toEqual({ status: 409, fehler: 'Diesen Bon gibt es schon einmal.' });
		expect(await bons.einkauf(zweiter.id, anna)).toMatchObject({ doppelt: { id: erster.id }, zeilen: [] });
		expect(w.styr.vorrat.Milch.menge).toBe(3);
	});

	test('ist der erste gelöscht, gilt der zweite, und Styr weiß noch, was eingeräumt ist', async () => {
		const erster = einkaufen({ uhrzeit: '17:43' });
		await lauf();
		await tippen('einraeumen', erster.id);
		const zweiter = einkaufen({ uhrzeit: '17:43' });
		await lauf();
		await db.delete(dokument).where(eq(dokument.id, erster.id));
		expect(await bons.einkauf(zweiter.id, anna)).toMatchObject({ doppelt: null });
		expect(await staende(zweiter.id)).toMatchObject({ Milch: 'gebucht', Spaghetti: 'gebucht', Butter: 'neu' });
		expect((await bons.bon_marken([zweiter.id])).get(zweiter.id)).toMatchObject({ doppelt: false });
		expect(await tippen('einraeumen', zweiter.id)).toMatchObject({ status: 200, gebucht: 0 });
		expect(w.styr.vorrat.Milch.menge).toBe(3);
	});

	test.each([false, true])('löscht jemand den ersten, ehe etwas eingeräumt ist, ist der zweite dran (von selbst: %s)', async (selbst) => {
		w.styr.gemerkt.set('H-MILCH 1L', { lebensmittel: 'Milch', menge: null });
		const [erster, zweiter] = [einkaufen({ uhrzeit: '17:43' }), einkaufen({ uhrzeit: '17:43' })];
		await lauf();
		const marke = async () => (await bons.bon_marken([zweiter.id])).get(zweiter.id);
		expect(await marke()).toMatchObject({ doppelt: true, bereit: 0 });
		// Solange es den ersten gibt, fragt auch niemand jede Minute nach.
		const [anfragen, stand] = [w.styr.anfragen.length, live_stand()];
		await bons.bons_lesen();
		expect([w.styr.anfragen.length, live_stand()]).toEqual([anfragen, stand]);
		await verhalten_setzen('selbst', selbst);
		w.dokumente.splice(w.dokumente.indexOf(erster), 1);
		await db.delete(dokument).where(eq(dokument.id, erster.id));
		await bons.bons_lesen();
		expect(await marke()).toMatchObject({ doppelt: false, bereit: selbst ? 1 : 2, eingeraeumt: selbst });
		expect(w.styr.vorrat.Milch.menge).toBe(selbst ? 3 : 1);
	});

	test('der zweite wurde anders gelesen: Es gelten die Zeilen des ersten, denn unter diesen Nummern kennt sie Styr', async () => {
		const erster = einkaufen({ uhrzeit: '17:43' });
		await lauf();
		const mehr = [posten('KAUGUMMI', 0, 'Kaugummi'), ...ZEILEN].map((z, i) => (i === 0 ? { ...z, preis: 0.99 } : z));
		const zweiter = einkaufen({ uhrzeit: '17:43', laden: 'Nord Kauf', zeilen: mehr, summe: 10.8 });
		await lauf();
		await tippen('einraeumen', erster.id);
		await db.delete(dokument).where(eq(dokument.id, erster.id));
		// Schon beim ersten Ansehen, auch der Laden.
		expect(await bons.einkauf(zweiter.id, anna)).toMatchObject({ laden: 'NordKauf', zeilen: { length: 5 } });
		expect(await staende(zweiter.id)).toMatchObject({ Milch: 'gebucht', Spaghetti: 'gebucht' });
		expect(await gelesen(zweiter.id)).toMatchObject({ laden: 'NordKauf', posten: { length: 5 } });
		expect((await bons.einkauf(zweiter.id, anna))!.eingeraeumt).toMatch(/^Du hast eingeräumt: /);
		await tippen('einraeumen', zweiter.id);
		expect([w.styr.vorrat.Milch.menge, w.styr.vorrat.Spaghetti.menge]).toEqual([3, 1250]);
	});

	test('erst gelöscht, dann besser noch einmal eingescannt: Es ist derselbe, auch von selbst bucht er nichts doppelt', async () => {
		await verhalten_setzen('selbst', true);
		w.styr.gemerkt.set('H-MILCH 1L', { lebensmittel: 'Milch', menge: null });
		const [erster, anderer] = [einkaufen({ uhrzeit: '17:43' }), einkaufen({ uhrzeit: '18:00', zeilen: ZEILEN.slice(3), summe: undefined })];
		await lauf();
		await tippen('einraeumen', erster.id);
		await loeschen(erster, anderer);
		const neu = einkaufen({ uhrzeit: '17:43' }, { id: 7701 });
		await lauf();
		expect(await gelesen(neu.id)).toMatchObject({ doppeltVon: erster.id, nummer: erster.id, eingeraeumt: true, eingeraeumtVon: anna.id, bereit: 0 });
		expect([w.styr.vorrat.Milch.menge, w.styr.vorrat.Spaghetti.menge]).toEqual([3, 1250]);
		expect(await bons.einkauf(neu.id, anna)).toMatchObject({ doppelt: null, eingeraeumt: expect.stringMatching(/^Du hast eingeräumt: /) });
		// Was nie eingeräumt war, behält Kvit nicht, und Eingeräumtes einen Monat.
		expect((await db.select({ id: bon.dokumentId }).from(bon)).map((b) => b.id).sort()).toEqual([erster.id, neu.id].sort());
		await bons.bons_lesen(new Date(Date.now() + 31 * TAG));
		expect((await db.select({ id: bon.dokumentId }).from(bon)).map((b) => b.id)).toEqual([neu.id]);
		// Der zweite weiß es dann selbst, auch nach dem nächsten Einräumen.
		await tippen('einraeumen', neu.id);
		expect([w.styr.vorrat.Milch.menge, w.styr.vorrat.Spaghetti.menge]).toEqual([3, 1250]);
	});

	test('war der erste verlesen und nichts davon eingeräumt, gilt der bessere zweite, auch von selbst', async () => {
		await verhalten_setzen('selbst', true);
		for (const text of ['H-MILCH 1L', 'SPAGHETTI 500G']) w.styr.gemerkt.set(text, { lebensmittel: text === 'H-MILCH 1L' ? 'Milch' : 'Spaghetti', menge: null });
		const schlecht = [posten('SPAGHETTI 500G', 4.95, 'Spaghetti', { anzahl: 5, packung: '500 g' }), ...ZEILEN.slice(2)];
		const erster = einkaufen({ uhrzeit: '17:43', zeilen: schlecht, summe: 10.8 });
		await lauf();
		const zweiter = einkaufen({ uhrzeit: '17:43' });
		await lauf();
		expect(await gelesen(zweiter.id)).toMatchObject({ doppeltVon: erster.id });
		await loeschen(erster);
		await lauf();
		expect([w.styr.vorrat.Milch.menge, w.styr.vorrat.Spaghetti.menge]).toEqual([3, 1250]);
		expect(await bons.einkauf(zweiter.id, anna)).toMatchObject({ stimmt: true, doppelt: null, eingeraeumt: expect.stringMatching(/^Von selbst eingeräumt/) });
		expect(await gelesen(zweiter.id)).toMatchObject({ doppeltVon: null, nummer: null });
	});

	test('schlecht gelesen und eingeräumt, gelöscht und besser eingescannt: Zurückgenommen gilt wieder, was auf dem neuen steht', async () => {
		const schlecht = [posten('SPAGHETTI 500G', 4.95, 'Spaghetti', { anzahl: 5, packung: '500 g' }), ...ZEILEN.slice(2)];
		const texte = async (id: number) => (await gelesen(id)).posten.map((z) => z.text);
		for (const zurueck of ['am ersten', 'am zweiten', 'in Styr']) {
			const erster = einkaufen({ uhrzeit: '17:43', zeilen: schlecht, summe: 10.8 });
			await lauf();
			await tippen('einraeumen', erster.id, {}, anna);
			expect(w.styr.vorrat.Spaghetti.menge).toBe(2750);
			if (zurueck === 'am ersten') await tippen('ausraeumen', erster.id);
			await loeschen(erster);
			if (zurueck === 'in Styr') {
				w.styr.gebucht.clear();
				w.styr.vorrat.Spaghetti.menge = 250;
			}
			const neu = einkaufen({ uhrzeit: '17:43' }, { id: 7711 + nr });
			await lauf();
			if (zurueck === 'am zweiten') {
				expect(await texte(neu.id)).toEqual(['SPAGHETTI 500G', 'MOEHREN LOSE', 'BUTTER 250G', 'TULPEN BUNT']);
				await tippen('ausraeumen', neu.id);
				await tippen('lesen', neu.id);
				// Eingeräumt ist damit nichts mehr, auch nicht vielleicht.
				expect((await bons.einkauf(neu.id, anna))!.vielleicht).toBeNull();
			}
			expect([zurueck, await texte(neu.id)]).toEqual([zurueck, ['H-MILCH 1L', 'SPAGHETTI 500G', 'MOEHREN LOSE', 'BUTTER 250G', 'TULPEN BUNT']]);
			await tippen('einraeumen', neu.id);
			expect([w.styr.vorrat.Milch.menge, w.styr.vorrat.Spaghetti.menge]).toEqual([3, 1250]);
			await tippen('ausraeumen', neu.id);
			await loeschen(neu);
			await db.delete(bon);
		}
	});

	test('eingeräumt, gelöscht und neu eingescannt, aber die Uhrzeit ist anders gelesen: Kvit sagt, dass er vielleicht schon eingeräumt ist', async () => {
		const erster = einkaufen({ uhrzeit: '17:48' });
		await lauf();
		await tippen('einraeumen', erster.id);
		await loeschen(erster);
		await bons.bons_lesen();
		const neu = einkaufen({ uhrzeit: '17:43' }, { id: 7706 });
		await verhalten_setzen('selbst', true);
		await lauf();
		expect(await bons.einkauf(neu.id, anna)).toMatchObject({ doppelt: null, vielleicht: { id: null }, eingeraeumt: null });
		expect(w.styr.vorrat.Milch.menge).toBe(3);
		// Gibt es noch einen, den man ansehen kann, führt der Hinweis dorthin.
		const dritter = einkaufen({ uhrzeit: '17:45' }, { id: 7714 });
		await lauf();
		expect((await bons.einkauf(dritter.id, anna))!.vielleicht).toMatchObject({ id: neu.id });
		await loeschen(dritter);
		w.dokumente.push(erster);
		await lauf();
		expect((await bons.einkauf(neu.id, anna))!.vielleicht).toMatchObject({ id: erster.id });
		// Einmal selbst eingeräumt, steht es nicht mehr da.
		await tippen('einraeumen', neu.id);
		expect((await bons.einkauf(neu.id, anna))!.vielleicht).toBeNull();
	});

	test('am zweiten zurückgenommen, noch ehe Kvit das Löschen des ersten merkt, und den ersten aus dem Papierkorb geholt: Nirgends steht, er sei eingeräumt', async () => {
		for (const wo of ['in Kvit', 'in Styr']) {
			const [erster, zweiter] = [einkaufen({ uhrzeit: '17:43' }), einkaufen({ uhrzeit: '17:43' })];
			await lauf();
			await tippen('einraeumen', erster.id);
			await loeschen(erster);
			if (wo === 'in Kvit') await tippen('ausraeumen', zweiter.id);
			else {
				await bons.einkauf(zweiter.id, anna);
				await bons.bons_lesen();
				w.styr.gebucht.clear();
				await bons.einkauf(zweiter.id, anna);
			}
			await tippen('lesen', zweiter.id);
			await bons.bons_lesen();
			const dritter = einkaufen({ uhrzeit: '17:49' });
			await lauf();
			expect([wo, (await bons.einkauf(dritter.id, anna))!.vielleicht]).toMatchObject([wo, { id: zweiter.id }]);
			await loeschen(zweiter);
			await bons.bons_lesen();
			expect([wo, (await bons.einkauf(dritter.id, anna))!.vielleicht]).toEqual([wo, null]);
			w.dokumente.push(erster);
			await lauf();
			expect((await bons.bon_marken([erster.id])).get(erster.id)).toMatchObject({ eingeraeumt: false });
			await loeschen(erster, dritter);
			await db.delete(bon);
			Object.assign(w.styr.vorrat, { Milch: { menge: 1, einheit: 'l', ort: 'kueche' } });
		}
	});

	test('am zweiten nimmt es jemand zurück und räumt neu ein: Am dritten steht nicht der Name vom ersten', async () => {
		const ben = await person('ben');
		const erster = einkaufen({ uhrzeit: '17:43' });
		await lauf();
		w.styr.stoerung = (b) => (b === 'einraeumen' ? 'verloren' : undefined);
		await tippen('einraeumen', erster.id);
		w.styr.stoerung = undefined;
		await loeschen(erster);
		const zweiter = einkaufen({ uhrzeit: '17:43' }, { id: 7716 });
		await lauf();
		await tippen('ausraeumen', zweiter.id, {}, ben);
		// Auch als vielleicht eingeräumt gilt der gelöschte damit nicht mehr.
		const anderer = einkaufen({ uhrzeit: '17:49' }, { id: 7717 });
		await lauf();
		expect((await bons.einkauf(anderer.id, anna))!.vielleicht).toMatchObject({ id: zweiter.id });
		await loeschen(zweiter);
		await bons.bons_lesen();
		expect((await bons.einkauf(anderer.id, anna))!.vielleicht).toBeNull();
		w.dokumente.push(zweiter);
		await loeschen(anderer);
		await lauf();
		await tippen('einraeumen', zweiter.id, {}, ben);
		await loeschen(zweiter);
		const dritter = einkaufen({ uhrzeit: '17:43' }, { id: 7718 });
		await lauf();
		expect((await bons.einkauf(dritter.id, anna))!.eingeraeumt).not.toMatch(/^Du/);
		expect(w.styr.vorrat.Milch.menge).toBe(3);
	});

	test('die Antwort ging verloren, und dann ist der Beleg weg: Auch der ist vielleicht eingeräumt', async () => {
		const erster = einkaufen({ uhrzeit: '17:48' });
		await lauf();
		w.styr.stoerung = (b) => (b === 'einraeumen' ? 'verloren' : undefined);
		await tippen('einraeumen', erster.id);
		w.styr.stoerung = undefined;
		await loeschen(erster);
		const neu = einkaufen({ uhrzeit: '17:43' }, { id: 7715 });
		await lauf();
		expect((await bons.einkauf(neu.id, anna))!.vielleicht).toEqual({ id: null });
	});

	test('am zweiten zurückgenommen: Auch der dritte räumt sich nicht von selbst ein', async () => {
		await verhalten_setzen('selbst', true);
		w.styr.gemerkt.set('H-MILCH 1L', { lebensmittel: 'Milch', menge: null });
		const erster = einkaufen({ uhrzeit: '17:43' });
		await lauf();
		await loeschen(erster);
		const zweiter = einkaufen({ uhrzeit: '17:43' }, { id: 7708 });
		await lauf();
		expect(await gelesen(zweiter.id)).toMatchObject({ eingeraeumt: true });
		await tippen('ausraeumen', zweiter.id);
		await loeschen(zweiter);
		const dritter = einkaufen({ uhrzeit: '17:43' }, { id: 7709 });
		await lauf();
		expect(await gelesen(dritter.id)).toMatchObject({ vonSelbst: false, eingeraeumt: false });
		expect(w.styr.vorrat.Milch.menge).toBe(1);
	});

	test('vor Wochen eingeräumt, heute gelöscht: Kvit kennt ihn noch einen Monat', async () => {
		const erster = einkaufen({ uhrzeit: '17:43' });
		await lauf();
		await tippen('einraeumen', erster.id);
		await db.update(bon).set({ versuchtAm: new Date(Date.now() - 40 * TAG) });
		await loeschen(erster);
		await bons.bons_lesen();
		const neu = einkaufen({ uhrzeit: '17:43' }, { id: 7712 });
		await lauf();
		expect(await staende(neu.id)).toMatchObject({ Milch: 'gebucht', Spaghetti: 'gebucht' });
	});

	test.each([true, false])('liest jemand den ersten danach neu und räumt ihn ein, passen die Nummern nach dem Löschen trotzdem (von selbst: %s)', async (selbst) => {
		const [erster, zweiter] = [einkaufen({ uhrzeit: '17:43' }), einkaufen({ uhrzeit: '17:43' })];
		await lauf();
		erster.bon!.zeilen = [...ZEILEN].reverse();
		await tippen('lesen', erster.id);
		await tippen('einraeumen', erster.id);
		await verhalten_setzen('selbst', selbst);
		await loeschen(erster);
		await lauf();
		if (!selbst) await tippen('einraeumen', zweiter.id);
		expect([w.styr.vorrat.Milch.menge, w.styr.vorrat.Spaghetti.menge]).toEqual([3, 1250]);
		expect(await staende(zweiter.id)).toMatchObject({ Milch: 'gebucht', Spaghetti: 'gebucht' });
	});

	test('auch der dritte Scan ist derselbe, wenn es die ersten beiden nicht mehr gibt', async () => {
		const [erster, zweiter] = [einkaufen({ uhrzeit: '17:43' }), einkaufen({ uhrzeit: '17:43' })];
		await lauf();
		await loeschen(erster);
		await lauf();
		await tippen('einraeumen', zweiter.id);
		await loeschen(zweiter);
		const dritter = einkaufen({ uhrzeit: '17:43' }, { id: 7703 });
		await lauf();
		expect(await staende(dritter.id)).toMatchObject({ Milch: 'gebucht', Spaghetti: 'gebucht' });
		expect(await tippen('einraeumen', dritter.id)).toMatchObject({ gebucht: 0 });
		expect(w.styr.vorrat.Milch.menge).toBe(3);
	});

	test('zurückgenommen, gelöscht und neu eingescannt: Von selbst kommt es nicht wieder', async () => {
		await verhalten_setzen('selbst', true);
		w.styr.gemerkt.set('H-MILCH 1L', { lebensmittel: 'Milch', menge: null });
		const erster = einkaufen({ uhrzeit: '17:43' });
		await lauf();
		await tippen('ausraeumen', erster.id);
		await loeschen(erster);
		const neu = einkaufen({ uhrzeit: '17:43' }, { id: 7704 });
		await lauf();
		expect(w.styr.vorrat.Milch.menge).toBe(1);
		expect(await gelesen(neu.id)).toMatchObject({ vonSelbst: false, eingeraeumt: false, bereit: 2 });
	});

	test('gehörte der gelöschte nur einer Person, steht am neuen nichts davon, und von selbst geschieht nichts', async () => {
		await verhalten_setzen('selbst', true);
		w.styr.gemerkt.set('H-MILCH 1L', { lebensmittel: 'Milch', menge: null });
		const erster = einkaufen({ uhrzeit: '17:43' }, { owner: 3 });
		await lauf();
		await tippen('einraeumen', erster.id);
		await loeschen(erster);
		const neu = einkaufen({ uhrzeit: '17:43' }, { id: 7705 });
		await lauf();
		expect(await gelesen(neu.id)).toMatchObject({ doppeltVon: null, eingeraeumt: false });
		expect(await bons.einkauf(neu.id, await person('ben'))).toMatchObject({ doppelt: null, vielleicht: null, eingeraeumt: null });
		expect(w.styr.vorrat.Milch.menge).toBe(3);
	});

	test('aus dem Papierkorb zurück, gilt er wieder wie vorher', async () => {
		const d = einkaufen();
		await lauf();
		await tippen('einraeumen', d.id);
		await loeschen(d);
		await bons.bons_lesen();
		expect(await gelesen(d.id)).toMatchObject({ geloeschtAm: expect.any(Date) });
		w.dokumente.push(d);
		await lauf();
		expect(await gelesen(d.id)).toMatchObject({ geloeschtAm: null, eingeraeumt: true, eingeraeumtVon: anna.id });
		expect(await tippen('einraeumen', d.id)).toMatchObject({ gebucht: 0 });
	});

	test('gelöscht und neu eingescannt, räumt Kvit von selbst ein, was inzwischen bekannt ist, und nur das', async () => {
		await verhalten_setzen('selbst', true);
		w.styr.gemerkt.set('H-MILCH 1L', { lebensmittel: 'Milch', menge: null });
		const erster = einkaufen({ uhrzeit: '17:43' });
		await lauf();
		expect([w.styr.vorrat.Milch.menge, w.styr.vorrat.Spaghetti.menge]).toEqual([3, 250]);
		w.styr.gemerkt.set('SPAGHETTI 500G', { lebensmittel: 'Spaghetti', menge: null });
		w.dokumente.splice(w.dokumente.indexOf(erster), 1);
		await db.delete(dokument).where(eq(dokument.id, erster.id));
		einkaufen({ uhrzeit: '17:43' }, { id: 7702 });
		await lauf();
		expect([w.styr.vorrat.Milch.menge, w.styr.vorrat.Spaghetti.menge]).toEqual([3, 1250]);
	});

	test('eine Minute später ist es ein anderer Einkauf', async () => {
		einkaufen({ uhrzeit: '17:43' });
		const zweiter = einkaufen({ uhrzeit: '17:44' });
		await lauf();
		expect(await gelesen(zweiter.id)).toMatchObject({ doppeltVon: null, bereit: 2 });
	});

	test('nimmt jemand den ersten danach für sich, steht am zweiten nichts mehr davon', async () => {
		const erster = einkaufen({ uhrzeit: '17:43' });
		const zweiter = einkaufen({ uhrzeit: '17:43' });
		await lauf();
		await db.update(dokument).set({ besitzer: 'ben' }).where(eq(dokument.id, erster.id));
		expect(await bons.einkauf(zweiter.id, anna)).toMatchObject({ doppelt: null });
		expect((await bons.bon_marken([zweiter.id])).get(zweiter.id)).toMatchObject({ doppelt: false });
		expect(await tippen('einraeumen', zweiter.id)).toMatchObject({ gebucht: 2 });
	});

	test('gehört der erste nur einer Person, erfährt die andere nichts davon', async () => {
		einkaufen({ uhrzeit: '17:43' }, { owner: 4 });
		const zweiter = einkaufen({ uhrzeit: '17:43' });
		await lauf();
		expect(await gelesen(zweiter.id)).toMatchObject({ doppeltVon: null });
	});
});

describe('Zwei Personen', () => {
	beforeEach(styr_an);

	test('wer eingeräumt hat, steht mit Namen da', async () => {
		const ben = await person('ben');
		const d = einkaufen();
		await lauf();
		await tippen('einraeumen', d.id);
		expect((await bons.einkauf(d.id, ben))!.eingeraeumt).toMatch(/^Anna hat eingeräumt: /);
		expect((await dok.zahlen(ben)).neu).toBe(1);
	});

	test('räumt danach jemand den Rest ein, steht der letzte Name da, und wer nichts mehr fand, war es nicht', async () => {
		const ben = await person('ben');
		await verhalten_setzen('selbst', true);
		w.styr.gemerkt.set('H-MILCH 1L', { lebensmittel: 'Milch', menge: null });
		const d = einkaufen();
		await lauf();
		expect((await bons.einkauf(d.id, ben))!.eingeraeumt).toMatch(/^Von selbst eingeräumt: /);
		await tippen('einraeumen', d.id);
		await tippen('einraeumen', d.id, {}, ben);
		expect((await bons.einkauf(d.id, ben))!.eingeraeumt).toMatch(/^Anna hat eingeräumt: /);
		// Das steht auch da, ehe Styr geantwortet hat.
		expect(((await beleg_laden(ereignis(d.id, ben))) as any).eingeraeumt).toMatch(/^Anna hat eingeräumt: /);
	});

	test('nach „Rückgängig“ und nach einem Tipp, der nie ankam, steht kein falscher Name da', async () => {
		const ben = await person('ben');
		await verhalten_setzen('selbst', true);
		w.styr.gemerkt.set('H-MILCH 1L', { lebensmittel: 'Milch', menge: null });
		const d = einkaufen();
		await lauf();
		w.styr.stoerung = (b) => (b === 'einraeumen' ? 503 : undefined);
		await tippen('einraeumen', d.id, {}, ben);
		w.styr.stoerung = undefined;
		expect((await bons.einkauf(d.id, anna))!.eingeraeumt).toBe('Ist eingeräumt.');
		const { zeilen } = (await tippen('einraeumen', d.id)) as unknown as { zeilen: number[] };
		expect((await bons.einkauf(d.id, ben))!.eingeraeumt).toMatch(/^Anna hat eingeräumt: /);
		await tippen('ausraeumen', d.id, { zeilen: zeilen.join(), neu: '' });
		expect((await bons.einkauf(d.id, ben))!.eingeraeumt).toBe('Ist eingeräumt.');
	});

	test('tippen beide zugleich, steht da, wer wirklich eingeräumt hat', async () => {
		const ben = await person('ben');
		const d = einkaufen();
		await lauf();
		const beide = (await Promise.all([tippen('einraeumen', d.id), tippen('einraeumen', d.id, {}, ben)])) as unknown as { gebucht: number }[];
		expect(beide.map((r) => r.gebucht)).toEqual([2, 0]);
		expect(await gelesen(d.id)).toMatchObject({ eingeraeumtVon: anna.id });
	});

	test('lehnt Styr das Einräumen ab, bleibt alles, wie es war', async () => {
		const d = einkaufen();
		await lauf();
		const davor = await gelesen(d.id);
		w.styr.stoerung = (b) => (b === 'einraeumen' ? 400 : undefined);
		expect(await tippen('einraeumen', d.id)).toEqual({ status: 400, fehler: 'Das nimmt Styr nicht an.' });
		expect(await gelesen(d.id)).toMatchObject({ eingeraeumtAm: null, eingeraeumtVon: null, abgeglichenAm: davor.abgeglichenAm, bereit: 2 });
	});

	test('eine ältere Antwort überschreibt nicht, was inzwischen jemand eingeräumt hat', async () => {
		const d = einkaufen();
		await lauf();
		// In Styr hat sich seitdem etwas geändert, das Ansehen brächte es mit.
		w.styr.gemerkt.set('SPAGHETTI 500G', { lebensmittel: null, menge: null });
		let los!: () => void;
		const weiter = new Promise<void>((r) => (los = r));
		w.unterwegs = (weg) => (weg.endsWith('kassenbon.abgleichen') ? weiter : undefined);
		const ansehen = bons.einkauf(d.id, anna);
		await new Promise((r) => setTimeout(r, 100));
		w.unterwegs = undefined;
		await tippen('einraeumen', d.id);
		los();
		await ansehen;
		expect(await gelesen(d.id)).toMatchObject({ eingeraeumt: true, eingeraeumtVon: anna.id, bereit: 0 });
	});

	test('an den Bon der anderen Person kommt niemand heran', async () => {
		const ben = await person('ben');
		const d = einkaufen({}, { owner: 3 });
		await lauf();
		expect(an('ben')).toEqual([]);
		for (const was of ['einraeumen', 'ausraeumen', 'artikel', 'lesen'] as const) expect(await tippen(was, d.id, {}, ben), was).toEqual({ status: 404 });
		for (const was of ['zuordnen', 'vergessen'] as const) expect(await tippen(was, d.id, { nr: '1', nie: 'ja' }, ben), was).toEqual({ status: 404 });
		expect(befehle('einraeumen')).toEqual([]);
		expect(await tippen('einraeumen', d.id)).toMatchObject({ gebucht: 2 });
	});
});

describe('Zeilen und Seite', () => {
	beforeEach(styr_an);
	const zu_tun = async () => ((await neu_laden(ereignis(0))) as { dokumente: { zu_tun: boolean }[] }).dokumente.filter((d) => d.zu_tun);
	const marke = async (id: number) => {
		const x = (await neue_mit_bon(anna)).find((x) => x.d.id === id)!;
		return zeile_neu(x.d, x.von, anna, undefined, x.b);
	};

	test('unter „Neu“ steht der Laden, und was zu tun ist', async () => {
		const ben = await person('ben');
		const [d, zweiter] = [einkaufen({ uhrzeit: '17:43' }), einkaufen({ uhrzeit: '17:43' })];
		await lauf();
		expect(await marke(d.id)).toMatchObject({ name: 'NordKauf', unter: 'Einkauf', marke: { text: 'einräumen', ton: 'or' } });
		expect((await marke(zweiter.id)).marke).toEqual({ text: 'liegt schon vor', ton: '' });
		expect((await zu_tun()).length).toBe(1);
		await tippen('einraeumen', d.id, {}, ben);
		expect((await marke(d.id)).marke).toEqual({ text: 'eingeräumt', ton: '' });
		expect(await zu_tun()).toEqual([]);
	});

	test('ist noch zu überweisen, geht das vor', async () => {
		const d = einkaufen();
		await lauf();
		await db.update(dokument).set({ aufgabe: 'ueberweisen' }).where(eq(dokument.id, d.id));
		expect((await marke(d.id)).marke).toMatchObject({ text: 'überweisen' });
	});

	test('ein Stapel sagt mit, bei wie vielen etwas zu tun ist', async () => {
		for (let i = 0; i < 4; i++) w.ablegen({ art: 'Brief', title: `Brief ${i}`, added: vorhin(5), content: 'Sehr geehrte Familie Muster, anbei das Protokoll der letzten Sitzung.' });
		for (let i = 0; i < 2; i++) einkaufen();
		await lauf();
		await neue_melden(new Date(Date.now() + STAPEL_RUHE_MS));
		expect(postfach.map((p) => [p.titel, p.text, p.pfad])).toEqual([['6 neue Dokumente', 'Bei 2 ist etwas zu tun.', '/neu']]);
	});

	test('inzwischen anders eingeräumt: Wer es ansieht, liest es danach auch in der Liste nicht mehr', async () => {
		const d = einkaufen();
		await lauf();
		// Als hätte es jemand über die Station gebucht: Styr hält nichts mehr für bereit.
		for (const text of ['H-MILCH 1L', 'SPAGHETTI 500G']) w.styr.gemerkt.set(text, { lebensmittel: null, menge: null });
		await bons.einkauf(d.id, anna);
		expect((await marke(d.id)).marke).toMatchObject({ text: 'bezahlt' });
	});

	test('der Beleg lädt sofort, die Artikel kommen nach, und „Einräumen“ steht gleich da', async () => {
		const d = einkaufen();
		await lauf();
		const seite = (await beleg_laden(ereignis(d.id))) as any;
		expect(seite).toMatchObject({ name: 'NordKauf', bereit: 2, artikel_lesen: false });
		expect(seite.einkauf).toBeInstanceOf(Promise);
		expect((await seite.einkauf).zeilen[0]).toEqual({ nr: 1, text: 'H-MILCH 1L', name: 'Milch', gedruckt: '2 × H-MILCH 1L', stand: 'bereit', sicher: false, menge: '2 l', einheit: 'l', schon: null, ort: 'kueche', gewicht: null, auf_der_liste: false });
		expect((await seite.einkauf).zeilen[2]).toMatchObject({ gedruckt: 'MOEHREN LOSE, 0,86 kg', menge: '', einheit: 'Stück' });
	});

	test('kommt gar keine Liste, steht auch das da', async () => {
		const d = einkaufen();
		await lauf();
		vi.spyOn(console, 'error').mockImplementation(() => {});
		await db.update(bon).set({ posten: null as never }).where(eq(bon.dokumentId, d.id)).catch(() => db.execute(`update bon set posten = '"krumm"'`));
		expect(await ((await beleg_laden(ereignis(d.id))) as any).einkauf).toMatchObject({ fehler: 'Das ließ sich gerade nicht laden.', zeilen: [] });
		vi.restoreAllMocks();
	});

	test('die Auswahl der Lebensmittel, und ein Satz, wenn Styr weg ist', async () => {
		const r = await wissen({} as never);
		expect(((await r.json()) as any).lebensmittel).toContainEqual({ name: 'Milch', einheit: 'l' });
		w.styr.gestoert = true;
		const weg = await wissen({} as never);
		expect([weg.status, await weg.json()]).toEqual([503, { fehler: 'Styr antwortet gerade nicht.' }]);
	});
});

describe('Wenn etwas klemmt', () => {
	beforeEach(styr_an);

	test('Styr ist weg: Kvit bezahlt nichts, meldet trotzdem und holt es nach', async () => {
		w.styr.gestoert = true;
		const d = einkaufen();
		await lauf();
		expect([w.ki_anfragen, await gelesen(d.id)]).toMatchObject([1, { stand: 'wartet', versuche: 0 }]);
		expect(postfach.map((p) => p.text)).toEqual(['Einkauf. Bezahlt.']);
		expect((await beleg_laden(ereignis(d.id))) as any).toMatchObject({ artikel_satz: 'Styr antwortet gerade nicht. Kvit liest die Artikel, sobald es wieder geht.', artikel_lesen: false, einkauf: null });
		// Auch nach zehn Tagen noch. Was nie nach einem Bon aussah, wartet nicht.
		const brief = w.ablegen({ id: 7501, art: 'Brief', title: 'Brief', added: vorhin(5), content: 'Sehr geehrte Familie Muster, anbei das Protokoll der letzten Sitzung.' });
		await lauf();
		expect(await gelesen(brief.id)).toMatchObject({ stand: 'keiner' });
		await db.update(dokument).set({ hinzugefuegtAm: new Date(Date.now() - 10 * TAG) }).where(eq(dokument.id, d.id));
		w.styr.gestoert = false;
		await lauf();
		expect(await gelesen(d.id)).toMatchObject({ stand: 'gelesen', bereit: 2 });
		expect(postfach).toHaveLength(2);
	});

	test('Styr fällt nach dem Lesen aus: Der Beleg sagt es, und kommt es wieder, laden offene Seiten von selbst neu', async () => {
		const d = einkaufen();
		await lauf();
		w.styr.gestoert = true;
		expect(await bons.einkauf(d.id, anna)).toMatchObject({ laden: 'NordKauf', fehler: 'Styr antwortet gerade nicht.', zeilen: [], eingeraeumt: null });
		expect(await tippen('einraeumen', d.id)).toEqual({ status: 503, fehler: 'Styr antwortet gerade nicht.' });
		const stand = live_stand();
		await lauf();
		expect(live_stand()).toBe(stand);
		w.styr.gestoert = false;
		await lauf();
		expect(live_stand()).toBeGreaterThan(stand);
		expect(await gelesen(d.id)).toMatchObject({ eingeraeumtAm: null, bereit: 2 });
		expect(await staende(d.id)).toMatchObject({ Milch: 'bereit' });
	});

	test('merkt nur eine offene Seite, dass Styr weg ist, lädt sie trotzdem neu, sobald es wieder da ist', async () => {
		const d = einkaufen();
		await lauf();
		w.styr.gestoert = true;
		await bons.einkauf(d.id, anna);
		await vi.waitFor(async () => expect((await styr_stand())!.fehler).toBe('Styr antwortet gerade nicht.'));
		w.styr.gestoert = false;
		const stand = live_stand();
		await bons.bons_lesen();
		expect(live_stand()).toBeGreaterThan(stand);
	});

	test('„Artikel lesen“, während Paperless weg ist: Der Satz am Beleg schiebt es nicht auf Styr', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const d = w.ablegen({ id: 7903, art: 'Beleg', title: 'Quittung', added: vorhin(5), content: 'Quittung vom Hofladen, bar bezahlt, 10,80 EUR, vielen Dank', fund: { ...LEER, kurz: 'Hofladen', zahlweise: 'bezahlt', betrag: 10.8 } });
		await lauf();
		w.gestoert = true;
		await tippen('artikel', d.id);
		expect(await gelesen(d.id)).toMatchObject({ stand: 'wartet' });
		expect(await bons.noch_ungelesen(d.id)).toBe('Die Artikel ließen sich noch nicht lesen. Kvit versucht es weiter.');
		vi.restoreAllMocks();
	});

	test('der Schlüssel gilt nicht mehr: Das steht da, und nichts geht an die KI', async () => {
		w.styr.schluessel = 'styr_neu';
		const d = einkaufen();
		await lauf();
		expect(await gelesen(d.id)).toMatchObject({ stand: 'wartet' });
		expect((await beleg_laden(ereignis(d.id))) as any).toMatchObject({ artikel_satz: 'Styr kennt den Schlüssel nicht mehr. Bitte neu verbinden. Kvit liest die Artikel, sobald es wieder geht.' });
		expect(w.ki_anfragen).toBe(1);
		expect(await styr_stand()).toMatchObject({ fehler: 'Styr kennt den Schlüssel nicht mehr. Bitte neu verbinden.' });
	});

	test('die KI ist weg oder das Guthaben leer: Kvit wartet jedes Mal länger, höchstens einen Tag, zwei Wochen lang', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		for (const status of [500, 400]) {
			let bilder = 0;
			w.ki_stoerung = (f) => (f.bilder ? (bilder++, status) : undefined);
			const d = einkaufen();
			const beginn = Date.now();
			const nach = (min: number) => bons.bons_lesen(new Date(beginn + min * MINUTE));
			await lauf(new Date(beginn));
			expect(await gelesen(d.id)).toMatchObject({ stand: 'gescheitert', versuche: 1 });
			const je = bilder;
			await nach(0.5);
			expect(bilder).toBe(je);
			for (const [min, versuche] of [[1, 2], [2, 2], [3, 3]]) {
				await nach(min);
				expect(await gelesen(d.id), `nach ${min} min`).toMatchObject({ versuche });
			}
			// Weit hinten: nicht mehr nach Jahren, sondern einmal am Tag.
			await db.update(bon).set({ versuche: 20 }).where(eq(bon.dokumentId, d.id));
			await nach(3 + 23 * 60);
			expect(await gelesen(d.id)).toMatchObject({ versuche: 20 });
			await nach(3 + 24 * 60);
			expect(await gelesen(d.id)).toMatchObject({ versuche: 21 });
			expect(((await beleg_laden(ereignis(d.id))) as any)).toMatchObject({ artikel_satz: 'Die Artikel ließen sich noch nicht lesen. Kvit versucht es weiter.', artikel_lesen: true, einkauf: null });
			// Nach zwei Wochen ist Schluss, und dann verspricht Kvit es auch nicht mehr.
			await db.update(bon).set({ versuche: 24 }).where(eq(bon.dokumentId, d.id));
			await nach(15 * 24 * 60);
			expect(await gelesen(d.id)).toMatchObject({ versuche: 24 });
			expect(await bons.noch_ungelesen(d.id)).toBeNull();
			await db.update(bon).set({ versuche: 21, versuchtAm: new Date(beginn + (3 + 24 * 60) * MINUTE) }).where(eq(bon.dokumentId, d.id));
			w.ki_stoerung = undefined;
			await nach(3 + 2 * 24 * 60);
			expect(await gelesen(d.id)).toMatchObject({ stand: 'gelesen', bereit: 2 });
			expect(((await beleg_laden(ereignis(d.id))) as any)).toMatchObject({ artikel_satz: null, artikel_lesen: false });
		}
		vi.restoreAllMocks();
	});

	test('„Artikel lesen“ wartet nicht auf den nächsten Versuch', async () => {
		w.ki_stoerung = (f) => (f.bilder ? 500 : undefined);
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const d = einkaufen();
		await lauf();
		expect(await tippen('artikel', d.id)).toEqual({ status: 503, fehler: 'Das Lesen ging gerade nicht. Bitte später erneut versuchen.' });
		w.ki_stoerung = undefined;
		expect(await tippen('artikel', d.id)).toEqual({ status: 200 });
		expect(await gelesen(d.id)).toMatchObject({ stand: 'gelesen', bereit: 2 });
		vi.restoreAllMocks();
	});

	test('ist Paperless ganz weg, zählt das nicht als Versuch', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const d = einkaufen();
		await dok.aufnehmen();
		await dok.wartende_lesen();
		w.gestoert = true;
		await bons.bons_lesen();
		expect(await gelesen(d.id)).toBeUndefined();
		w.gestoert = false;
		await bons.bons_lesen();
		expect(await gelesen(d.id)).toMatchObject({ stand: 'gelesen', versuche: 0 });
		vi.restoreAllMocks();
	});

	test('eine kaputte Datei macht aus einem Brief keinen Kassenbon, an dem Kvit sich versucht', async () => {
		const kaputt = { datei: { art: 'application/pdf', inhalt: new TextEncoder().encode('kein PDF') } };
		const brief = w.ablegen({ id: 7401, art: 'Brief', title: 'Brief', added: vorhin(5), content: 'Sehr geehrte Familie Muster, anbei das Protokoll der letzten Sitzung.', ...kaputt });
		const rechnung = w.ablegen({
			id: 7402, art: 'Rechnung', title: 'Einkauf auf Rechnung', added: vorhin(5), content: `Rechnung RE-1\nEndbetrag 53,13 EUR\nBitte überweisen\nIBAN ${IBANS.feger}`, ...kaputt,
			fund: { ...LEER, kurz: 'Rechnung', zahlweise: 'ueberweisen', betrag: 53.13, waehrung: 'EUR', zahlung_wortlaut: 'überweisen', frist_tage: 9, iban: IBANS.feger, zweck: 'RE-1' }
		});
		await lauf();
		for (const d of [brief, rechnung]) {
			expect(await gelesen(d.id)).toMatchObject({ stand: 'keiner' });
			expect(((await beleg_laden(ereignis(d.id))) as any).artikel_satz).toBeNull();
		}
	});

	test('scheitert Styr nur an einem Bon, sind die anderen trotzdem dran, und dieser wartet jedes Mal länger', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		for (const status of [400, 500]) {
			const krank = einkaufen();
			w.styr.stoerung = (b, e) => (b !== 'wissen' && e.beleg === `kvit:${krank.id}` ? status : undefined);
			const beginn = Date.now();
			const nach = (min: number) => bons.bons_lesen(new Date(beginn + min * MINUTE));
			await lauf(new Date(beginn));
			expect(await gelesen(krank.id)).toMatchObject({ stand: 'gelesen', abgeglichenAm: null, versuche: 1 });
			const heil = einkaufen();
			await dok.aufnehmen();
			await dok.wartende_lesen();
			await nach(1);
			expect(await gelesen(heil.id)).toMatchObject({ stand: 'gelesen', bereit: 2 });
			expect(await gelesen(krank.id)).toMatchObject({ versuche: 2 });
			const [anfragen, stand] = [befehle('abgleichen').length, live_stand()];
			await nach(2);
			expect([befehle('abgleichen').length, live_stand()]).toEqual([anfragen, stand]);
			w.styr.stoerung = undefined;
			await nach(3);
			expect(await gelesen(krank.id)).toMatchObject({ bereit: 2, versuche: 0 });
		}
		vi.restoreAllMocks();
	});

	test('steht in Paperless ein Tag, der erst kommt, fragt Kvit Styr nach dem, an dem der Bon kam', async () => {
		const d = einkaufen({ tag: 'verwischt' });
		await dok.aufnehmen();
		await dok.wartende_lesen();
		await db.update(dokument).set({ datum: '2062-05-04' }).where(eq(dokument.id, d.id));
		await bons.bons_lesen();
		expect(befehle('abgleichen')[0].tag <= tag_schluessel(new Date())).toBe(true);
	});

	test('scheitert „Artikel lesen“, versucht es der nächste Lauf wirklich, auch wenn es nach keinem Bon aussieht', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const d = w.ablegen({ id: 7601, art: 'Beleg', title: 'Quittung', added: vorhin(5), content: 'Quittung vom Hofladen, bar bezahlt, 10,80 EUR, vielen Dank', fund: { ...LEER, kurz: 'Hofladen', zahlweise: 'bezahlt', betrag: 10.8 } });
		await lauf();
		expect(await gelesen(d.id)).toMatchObject({ stand: 'keiner' });
		Object.assign(d, { bon: kassenbon({ laden: 'Hofladen', zeilen: ZEILEN }).bon });
		w.ki_stoerung = (f) => (f.bilder ? 500 : undefined);
		expect(await tippen('artikel', d.id)).toMatchObject({ status: 503 });
		w.ki_stoerung = undefined;
		await bons.bons_lesen(new Date(Date.now() + 2 * MINUTE));
		expect(await gelesen(d.id)).toMatchObject({ stand: 'gelesen', laden: 'Hofladen' });
		vi.restoreAllMocks();
	});

	test('hakt der Dateiabruf nur kurz, gilt ein Foto nicht für immer als „kein Bon“', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const d = einkaufen({}, { id: 7201, title: 'Scan 7201', content: '' });
		await dok.aufnehmen();
		await dok.wartende_lesen();
		w.stoerung = (weg) => (weg.includes('/preview') ? 500 : undefined);
		await bons.bons_lesen();
		expect(await gelesen(d.id)).toMatchObject({ stand: 'unklar' });
		w.stoerung = undefined;
		await bons.bons_lesen(new Date(Date.now() + 2 * MINUTE));
		expect(await gelesen(d.id)).toMatchObject({ stand: 'gelesen' });
		vi.restoreAllMocks();
	});

	test('scheitert „Noch einmal lesen“, bleibt die Liste, und Kvit sagt es', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const d = einkaufen();
		await lauf();
		for (const status of [500, 400]) {
			w.ki_stoerung = (f) => (f.bilder ? status : undefined);
			expect(await tippen('lesen', d.id)).toEqual({ status: 502, fehler: 'Die Artikel ließen sich gerade nicht lesen. Es bleibt bei dem, was da steht.' });
			expect((await gelesen(d.id)).posten).toHaveLength(5);
		}
		// Auch wenn die KI plötzlich meint, das sei gar keiner.
		w.ki_stoerung = undefined;
		d.bon = undefined;
		await tippen('lesen', d.id);
		expect(await gelesen(d.id)).toMatchObject({ stand: 'gelesen', bereit: 2 });
		vi.restoreAllMocks();
	});

	test.each<[string, (d: ReturnType<typeof einkaufen>) => unknown]>([
		['die KI ausfällt', () => (w.ki_stoerung = (f) => (f.bilder ? 500 : undefined))],
		['Styr ausfällt', () => (w.styr.gestoert = true)],
		['die KI keinen Bon mehr erkennt', (d) => (d.bon = undefined)],
		['Styr nicht mehr verbunden ist', async () => (await db.execute('delete from zugang'), (await import('#lib/server/styr')).styr_vergessen())]
	])('„Noch einmal lesen“ kostet nicht den Betrag, den der Bon geliefert hat, wenn dabei %s', async (_, stoeren) => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const d = einkaufen({}, { content: '' });
		await lauf();
		expect(await von(d.id)).toMatchObject({ betrag: 10.8, zahlweise: 'bezahlt' });
		await stoeren(d);
		await tippen('lesen', d.id);
		expect(await von(d.id)).toMatchObject({ betrag: 10.8, zahlweise: 'bezahlt', stand: 'gelesen' });
		expect(d.custom_fields).toContainEqual(expect.objectContaining({ value: 'EUR10.80' }));
		vi.restoreAllMocks();
	});

	test('liest Kvit den Beleg von sich aus neu und findet keinen Betrag, kommt er mit dem nächsten Lauf wieder', async () => {
		const d = einkaufen({}, { content: '' });
		await lauf();
		await db.update(dokument).set({ betrag: null, zahlweise: 'unklar', stand: 'gelesen' }).where(eq(dokument.id, d.id));
		await lauf();
		expect(await von(d.id)).toMatchObject({ betrag: 10.8, zahlweise: 'bezahlt' });
		// Auch ohne Styr.
		await db.execute('delete from zugang');
		(await import('#lib/server/styr')).styr_vergessen();
		await db.update(dokument).set({ betrag: null, zahlweise: 'unklar', stand: 'gelesen' }).where(eq(dokument.id, d.id));
		// Die Ablage erfährt davon, aber nur, wenn es etwas zu ergänzen gab.
		const vorher = live_stand();
		await bons.bons_lesen();
		expect(live_stand()).toBe(vorher + 1);
		await bons.bons_lesen();
		expect(live_stand()).toBe(vorher + 1);
		await lauf();
		expect(await von(d.id)).toMatchObject({ betrag: 10.8, zahlweise: 'bezahlt' });
		// Was jemand geleert hat, bleibt leer.
		await db.update(dokument).set({ betrag: null }).where(eq(dokument.id, d.id));
		await lauf();
		expect(await von(d.id)).toMatchObject({ betrag: null });
	});

	test('solange Styr weg ist, laden offene Seiten nicht jede Minute neu', async () => {
		w.styr.gestoert = true;
		einkaufen();
		await lauf();
		const stand = live_stand();
		for (let i = 0; i < 3; i++) await bons.bons_lesen();
		expect(live_stand()).toBe(stand);
	});

	test('„Artikel lesen“, während Styr weg ist: Es wartet mit, auch an einem alten Beleg, und danach gibt es den Knopf wieder', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const d = w.ablegen({ id: 7901, art: 'Beleg', title: 'Quittung', added: vorhin(5), content: 'Quittung vom Hofladen, bar bezahlt, 10,80 EUR, vielen Dank', fund: { ...LEER, kurz: 'Hofladen', zahlweise: 'bezahlt', betrag: 10.8 } });
		await lauf();
		await db.update(dokument).set({ hinzugefuegtAm: new Date(Date.now() - 40 * TAG) }).where(eq(dokument.id, d.id));
		w.styr.gestoert = true;
		await tippen('artikel', d.id);
		expect(await gelesen(d.id)).toMatchObject({ stand: 'wartet', gefragt: true });
		expect(await bons.koennte_bon_sein(await von(d.id))).toBe(false);
		await db.update(bon).set({ versuchtAm: new Date(Date.now() - 15 * TAG) });
		expect([await bons.koennte_bon_sein(await von(d.id)), await bons.noch_ungelesen(d.id)]).toEqual([true, null]);
		await tippen('artikel', d.id);
		w.styr.gestoert = false;
		Object.assign(d, { bon: kassenbon({ laden: 'Hofladen', zeilen: ZEILEN }).bon });
		await bons.bons_lesen();
		expect(await gelesen(d.id)).toMatchObject({ stand: 'gelesen', laden: 'Hofladen' });
		vi.restoreAllMocks();
	});

	test('gibt Paperless die Datei eines Briefs nicht her, steht am Brief nichts von Artikeln', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const d = w.ablegen({ id: 7902, art: 'Brief', title: 'Brief', added: vorhin(5), content: 'Sehr geehrte Familie Muster, anbei das Protokoll der letzten Sitzung.' });
		w.stoerung = (weg) => (weg.includes('/preview') ? 500 : undefined);
		await lauf();
		expect(await gelesen(d.id)).toMatchObject({ stand: 'unklar', versuche: 1 });
		expect(await bons.noch_ungelesen(d.id)).toBeNull();
		w.stoerung = undefined;
		await bons.bons_lesen(new Date(Date.now() + 2 * MINUTE));
		expect(await gelesen(d.id)).toMatchObject({ stand: 'keiner' });
		vi.restoreAllMocks();
	});

	test('dauert das Lesen lange, ist nach anderthalb Minuten erst einmal das Melden dran', async () => {
		for (let i = 0; i < 3; i++) einkaufen();
		await dok.aufnehmen();
		await dok.wartende_lesen();
		vi.useFakeTimers({ toFake: ['Date'] });
		try {
			w.ki_stoerung = ({ bilder }) => void (bilder && vi.setSystemTime(Date.now() + 95_000));
			await bons.bons_lesen();
			expect(await db.$count(bon)).toBe(1);
		} finally {
			vi.useRealTimers();
		}
	});

	test('wartet vieles auf Styr, sieht Kvit sich Neues trotzdem an', async () => {
		w.styr.gestoert = true;
		for (let i = 0; i < 21; i++) einkaufen();
		await dok.aufnehmen();
		await dok.wartende_lesen();
		for (let i = 0; i < 2; i++) await bons.bons_lesen();
		const neu = einkaufen();
		await dok.aufnehmen();
		await dok.wartende_lesen();
		await bons.bons_lesen();
		expect(await gelesen(neu.id)).toMatchObject({ stand: 'wartet' });
	});

	test('Neues kommt vor dem dran, was schon einmal klemmte', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const reihe: string[] = [];
		w.ki_stoerung = (f) => (f.bilder ? (reihe.push(f.text.match(/Titel laut Archiv: (.*)/)![1]), reihe.length < 4 ? 500 : undefined) : undefined);
		const alt = einkaufen();
		await lauf();
		const neu = einkaufen();
		reihe.length = 4;
		await dok.aufnehmen();
		await dok.wartende_lesen();
		await bons.bons_lesen(new Date(Date.now() + 5 * MINUTE));
		expect(reihe.slice(4)).toEqual([neu.title, alt.title]);
		vi.restoreAllMocks();
	});

	test('scheitert Styr nur bei einem Bon, laden sich offene Seiten nicht gegenseitig neu', async () => {
		const [krank, heil] = [einkaufen(), einkaufen()];
		await lauf();
		w.styr.stoerung = (_, e) => (e.beleg === `kvit:${krank.id}` ? 500 : undefined);
		const stand = live_stand();
		for (let i = 0; i < 5; i++) for (const d of [krank, heil]) await bons.einkauf(d.id, anna);
		expect(live_stand()).toBe(stand);
	});

	test('klemmt einer, werden die anderen trotzdem gelesen', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const [kaputt, heil] = [einkaufen({}, { id: 7101, datei: { art: 'application/pdf', inhalt: new TextEncoder().encode('kein PDF') } }), einkaufen()];
		await lauf();
		expect(await gelesen(kaputt.id)).toMatchObject({ stand: 'gescheitert' });
		expect(await gelesen(heil.id)).toMatchObject({ stand: 'gelesen' });
		vi.restoreAllMocks();
	});

	test('nach dem Einräumen noch einmal gelesen, behalten die Zeilen ihre Nummern', async () => {
		const d = einkaufen();
		await lauf();
		await tippen('einraeumen', d.id);
		d.bon!.zeilen = [...ZEILEN].reverse();
		expect(await tippen('lesen', d.id)).toEqual({ status: 200 });
		expect((await gelesen(d.id)).posten.map((p) => p.text)).toEqual(['H-MILCH 1L', 'SPAGHETTI 500G', 'MOEHREN LOSE', 'BUTTER 250G', 'TULPEN BUNT']);
		// Fand das neue Lesen keinen Betrag, weiß ihn der Bon noch.
		Object.assign(d, { content: '' });
		await tippen('lesen', d.id);
		expect(await von(d.id)).toMatchObject({ betrag: 10.8, zahlweise: 'bezahlt', zweifel: [] });
		await tippen('ausraeumen', d.id);
		await tippen('lesen', d.id);
		expect((await gelesen(d.id)).posten[0].text).toBe('TULPEN BUNT');
	});

	test('„Artikel lesen“ gibt es, wo Kvit keinen Bon erkannt hat, und es sagt, wenn wirklich keiner da ist', async () => {
		const d = w.ablegen({ art: 'Beleg', title: 'Quittung', added: vorhin(5), content: 'Quittung über Parkgebühren am Hafen, bar bezahlt, 4,00 EUR', fund: { ...LEER, kurz: 'Parken', zahlweise: 'bezahlt', betrag: 4 } });
		await lauf();
		expect(((await beleg_laden(ereignis(d.id))) as any).artikel_lesen).toBe(true);
		expect(await tippen('artikel', d.id)).toEqual({ status: 422, fehler: 'Kvit findet darauf keine Artikel.' });
		Object.assign(d, { bon: kassenbon({ laden: 'Kiosk', zeilen: ZEILEN }).bon });
		expect(await tippen('artikel', d.id)).toEqual({ status: 200 });
		expect(await gelesen(d.id)).toMatchObject({ stand: 'gelesen', laden: 'Kiosk' });
	});

	test('zwei Läufe zugleich bezahlen einen Bon einmal', async () => {
		einkaufen();
		await dok.aufnehmen();
		await dok.wartende_lesen();
		const davor = w.ki_anfragen;
		await Promise.all([bons.bons_lesen(), bons.bons_lesen()]);
		expect(w.ki_anfragen).toBe(davor + 1);
	});
});
