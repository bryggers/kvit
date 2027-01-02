/** Die ganze Kette an der Probewelt: ablegen, lesen, melden, abhaken. */
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '#lib/server/db';
import { benutzer, dokument, pushAnmeldung } from '#lib/server/db/schema';
import { OHNE_FILTER } from '#lib/ablage';
import { gefunden, liste_laden } from '#lib/server/ablage';
import * as dok from '#lib/server/dokumente';
import { tag_schluessel } from '#lib/zeit';
import { BEDENKZEIT_MS, erinnern, erledigte_melden, neue_melden, STAPEL_RUHE_MS, wieder_offen_melden } from '#lib/server/melden';
import { stammdaten } from '#lib/server/paperless';
import { nachtruhe_pruefen } from '#lib/server/push';
import { seite_als_bild, seiten_masse } from '#lib/server/seiten';
import { umfang_setzen } from '#lib/server/umfang';
import { load as startseite } from '../src/routes/+page.server';
import { aus_teilen } from '../werkzeuge/probewelt/pdf';
import { LEER, IBANS, neues, type Welt } from '../werkzeuge/probewelt/welt';
import { an, leeren, person, postfach, welt_an, welt_aus, register_neu } from './hilfe';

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

const vorhin = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const tag = (n: number) => tag_schluessel(new Date(Date.now() + n * 86_400_000));
const alles = async (jetzt = new Date()) => {
	await dok.aufnehmen();
	await dok.nachziehen();
	await dok.wartende_lesen(jetzt);
	await neue_melden(jetzt);
};
const rechnung = (mehr = {}) =>
	w.ablegen({
		absender: 'Schornsteinfeger Lüders', art: 'Rechnung', title: 'Rechnung', added: vorhin(5),
		content: `Schornsteinfeger Lüders\nRechnung RE-118\nEndbetrag 53,13 EUR\nBitte bis ${tag(9).split('-').reverse().join('.')} überweisen\nIBAN ${IBANS.feger}`,
		fund: { ...LEER, kurz: 'Rechnung', zahlweise: 'ueberweisen', betrag: 53.13, betrag_wortlaut: '53,13 EUR', waehrung: 'EUR', faellig: tag(9), zahlung_wortlaut: 'überweisen', empfaenger: 'Lüders', iban: IBANS.feger, zweck: 'RE-118' },
		...mehr
	});
const von = async (id: number) => (await db.select().from(dokument).where(eq(dokument.id, id)))[0];
/** Mittags, damit Erinnerungen nicht an der Uhrzeit hängen. */
const mittags = (tage = 0) => {
	const d = new Date(Date.now() + tage * 86_400_000);
	d.setHours(12, 0, 0, 0);
	return d;
};

describe('Neues', () => {
	test('der erste Lauf meldet den alten Bestand nicht', async () => {
		await alles();
		expect(postfach).toEqual([]);
	});

	test('eine Mitteilung je Dokument, mit Betrag und was zu tun ist', async () => {
		const d = rechnung();
		w.ablegen({ absender: 'NordNetz', art: 'Rechnung', title: 'NordNetz', created: '2026-11-30', added: vorhin(4), content: 'Unsere Forderung in Höhe von 43,85 EUR ziehen wir per SEPA-Lastschrift ein.' });
		await alles();
		expect(postfach.map((p) => [p.titel.replace(/\s/g, ' '), p.text])).toEqual([
			['Schornsteinfeger Lüders: 53,13 €', expect.stringMatching(/^Rechnung\. Bitte bis \d+\. \S+ überweisen\.$/)],
			['NordNetz: 43,85 €', 'Rechnung November. Wird abgebucht.']
		]);
		expect(postfach[0]).toMatchObject({ marke: `dokument-${d.id}`, pfad: `/dokument/${d.id}`, zahl: 2 });
		await alles();
		expect(postfach).toHaveLength(2);
	});

	test('wartet auf die KI von Paperless, aber nicht ewig', async () => {
		const d = rechnung({ added: vorhin(5) });
		w.ki_laeuft.add(d.id);
		await alles();
		expect(postfach).toEqual([]);
		await alles(new Date(Date.now() + dok.HOECHSTENS_WARTEN_MS));
		expect(postfach).toHaveLength(1);
	});

	test('Lohn ohne Betrag, ohne KI und nur an den Besitzer', async () => {
		await person('ben');
		w.ablegen({ absender: 'Muster AG', art: 'Lohnabrechnung', title: 'Lohn', added: vorhin(5), owner: 3, content: 'Entgeltabrechnung Auszahlung 2.540,18 EUR und noch etwas Text dazu' });
		await alles();
		expect(postfach.map((p) => [p.an, p.titel, p.text])).toEqual([['anna', 'Muster AG', 'Lohnabrechnung.']]);
		expect(w.ki_anfragen).toBe(0);
	});

	test('ein Stapel aus dem Scanner ergibt eine Mitteilung, wenn er durch ist', async () => {
		for (let i = 0; i < 7; i++) w.ablegen({ title: `Scan ${i}`, art: 'Brief', content: 'Ein Brief mit genug Text, damit er nicht als leeres Blatt gilt.', quelle: 'folder_consume', added: vorhin(1) });
		w.liest_ein = true;
		await alles();
		await neue_melden(new Date(Date.now() + STAPEL_RUHE_MS));
		expect(postfach).toEqual([]);
		w.liest_ein = false;
		await neue_melden(new Date(Date.now() + STAPEL_RUHE_MS));
		expect(postfach.map((p) => [p.titel, p.text])).toEqual([['7 neue Dokumente', 'Nichts davon musst du erledigen.']]);
	});

	test('kann Kvit einen Stapel nicht lesen, gibt es keine Entwarnung', async () => {
		for (let i = 0; i < 7; i++) w.ablegen({ title: `Scan ${i}`, art: 'Brief', content: i < 3 ? '' : 'Ein Brief mit genug Text, damit er nicht als leeres Blatt gilt.', quelle: 'folder_consume', added: vorhin(1) });
		await alles();
		await neue_melden(new Date(Date.now() + STAPEL_RUHE_MS));
		expect(postfach.map((p) => [p.titel, p.text, p.pfad])).toEqual([['7 neue Dokumente', 'Bei 3 ist etwas zu tun.', '/neu']]);
	});

	test('wer nur Offenes bekommt, erfährt auch, was Kvit nicht lesen konnte, und findet es unter „Neu“', async () => {
		const ben = await person('ben', 'offen');
		for (let i = 0; i < 7; i++) w.ablegen({ title: `Scan ${i}`, art: 'Brief', content: i < 3 ? '' : 'Ein Brief mit genug Text, damit er nicht als leeres Blatt gilt.', quelle: 'folder_consume', added: vorhin(1) });
		await alles();
		await neue_melden(new Date(Date.now() + STAPEL_RUHE_MS));
		expect(an('ben').map((p) => p.text)).toEqual(Array(3).fill(expect.stringMatching(/ansehen/)));
		expect((await dok.neue(ben)).map((x) => x.d.titel).sort()).toEqual(['Scan 0', 'Scan 1', 'Scan 2']);
		expect(await dok.gueltige(ben)).toHaveLength(3);
		// Auch die App öffnet dort, solange nichts offen ist.
		await expect(startseite({ locals: { benutzer: ben } } as never)).rejects.toMatchObject({ location: '/neu' });
		// Sieht es sich jemand an, ist es für beide getan. Und Umschalten nimmt nichts weg.
		await dok.gesehen_setzen([(await dok.neue(ben))[0].d.id], true, anna);
		expect(await dok.neue(ben)).toHaveLength(2);
		await umfang_setzen(ben.id, 'alles');
		const [danach] = await db.select().from(benutzer).where(eq(benutzer.id, ben.id));
		expect(await dok.neue(danach)).toHaveLength(2);
	});

	test('Paperless weg: Nichts geht verloren, der nächste Lauf holt es nach', async () => {
		w.gestoert = true;
		rechnung();
		await expect(alles()).rejects.toThrow('503');
		w.gestoert = false;
		await alles();
		expect(postfach).toHaveLength(1);
	});

	test('dieselbe Rechnung als Brief wird nicht noch einmal zur Aufgabe', async () => {
		const erste = rechnung();
		await alles();
		const zweite = rechnung({ quelle: 'folder_consume', added: vorhin(5) });
		await alles();
		await neue_melden(new Date(Date.now() + STAPEL_RUHE_MS));
		expect(await von(zweite.id)).toMatchObject({ aufgabe: null, doppeltVon: erste.id });
		expect(postfach.at(-1)!.text).toBe('Rechnung. Liegt schon vor.');
	});

	test('IBAN: gleich, anders, zum ersten Mal', async () => {
		const erste = rechnung();
		await alles();
		expect((await von(erste.id)).ibanVergleich).toBe('erste');
		const gleich = rechnung({ content: `Endbetrag 41,00 EUR RE-119 IBAN ${IBANS.feger}`, fund: { ...LEER, zahlweise: 'ueberweisen', betrag: 41, zweck: 'RE-119' } });
		const anders = rechnung({ content: `Endbetrag 43,00 EUR RE-120 IBAN ${IBANS.glanz}`, fund: { ...LEER, zahlweise: 'ueberweisen', betrag: 43, zweck: 'RE-120' } });
		// Die Attrappe findet den Fund über den Titel.
		[gleich.title, anders.title] = ['Rechnung 119', 'Rechnung 120'];
		await alles();
		expect((await von(gleich.id)).ibanVergleich).toBe('gleich');
		expect((await von(anders.id)).ibanVergleich).toBe('anders');
	});

	test('IBAN: Was nur jemand anderem gehört, zählt mit, aber wann es kam, bleibt ungenannt', async () => {
		const vom_feger = (owner: number | null, nr: number) => {
			const d = rechnung({ owner, content: `Endbetrag 41,00 EUR RE-${nr} IBAN ${IBANS.feger}`, fund: { ...LEER, zahlweise: 'ueberweisen', betrag: 41, zweck: `RE-${nr}` } });
			d.title = `Rechnung ${nr}`;
			return d;
		};
		const [annas, bens] = [vom_feger(3, 201), vom_feger(4, 202)];
		await alles();
		for (const d of [annas, bens]) expect(await von(d.id), d.title).toMatchObject({ ibanVergleich: 'gleich', ibanZuletzt: null });
		const [noch_einer, fuer_alle] = [vom_feger(4, 203), vom_feger(null, 204)];
		await alles();
		expect((await von(noch_einer.id)).ibanZuletzt).not.toBeNull();
		expect(await von(fuer_alle.id)).toMatchObject({ ibanVergleich: 'gleich', ibanZuletzt: null });
	});

	test('die Zusatzfelder in Paperless', async () => {
		const d = rechnung();
		await alles();
		expect(w.felder.map((f) => [f.name, f.data_type])).toEqual([['Betrag', 'monetary'], ['Fällig am', 'date']]);
		expect(d.custom_fields.map((f) => f.value)).toEqual(['EUR53.13', tag(9)]);
	});

	test('die Bilder der Seite und die gelben Stellen', async () => {
		const d = rechnung();
		await alles();
		const z = await von(d.id);
		expect(z.stellen.map((s) => s.was)).toEqual(expect.arrayContaining(['betrag', 'iban', 'zweck']));
		expect(z.stellen.every((s) => s.x >= 0 && s.x + s.b <= 1 && s.y >= 0 && s.y + s.h <= 1)).toBe(true);
		expect((await seiten_masse(d.id))[0]).toBeCloseTo(842 / 595, 2);
		const bild = await seite_als_bild(d.id, 1, 600);
		expect(bild?.art).toBe('image/webp');
		expect(bild!.daten.byteLength).toBeGreaterThan(2000);
		expect(await seite_als_bild(d.id, 9, 600)).toBeNull();
	});

	test('ein Vertrag mit 40 Seiten hört nicht nach 30 auf', async () => {
		const leere = Array.from({ length: 40 }, () => '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] >>');
		const inhalt = aus_teilen(['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Kids [${leere.map((_, i) => `${i + 3} 0 R`).join(' ')}] /Count ${leere.length} >>`, ...leere]);
		const d = w.ablegen({ id: 7002, title: 'Mietvertrag mit Anlagen', content: 'Mietvertrag', datei: { art: 'application/pdf', inhalt } });
		expect(await seiten_masse(d.id)).toHaveLength(40);
		expect((await seite_als_bild(d.id, 40, 300))?.art).toBe('image/webp');
	});

	test('eine Textdatei hat keine Seiten, aber ein Bild, sonst fragte die offene Seite für immer danach', async () => {
		const d = w.ablegen({ id: 7001, title: 'Notiz', content: 'Nur ein Text, wie ihn manche ablegen.', datei: { art: 'text/plain', inhalt: Buffer.from('Nur ein Text') } });
		expect(await seiten_masse(d.id)).toEqual([]);
		expect((await seite_als_bild(d.id, 1, 600))?.art).toBe('image/webp');
		expect(await seite_als_bild(d.id, 2, 600)).toBeNull();
	});
});

describe('Ablage', () => {
	test('Belege von vor Kvit: Betrag aus dem Zusatzfeld, sonst aus dem Titel, Lohn nie', async () => {
		w.felder.push({ id: 7, name: 'Betrag', data_type: 'monetary' });
		const alt = (title: string, art: string, value?: string) => w.ablegen({ absender: 'Wolke', art, title, content: 'alt', tags: [], custom_fields: value ? [{ field: 7, value }] : [] }).id;
		const ids = {
			feld: alt('Wolke Rechnung 21.12.2026', 'Rechnung', 'EUR5.99'),
			vorrang: alt('Wolke: Speicher (5,00 €)', 'Rechnung', 'USD5.00'),
			dollar: alt('Wolke: Jahresabo (57,83 $)', 'Rechnung'),
			nichts: alt('Wolke: Rechnung 4711', 'Rechnung'),
			lohn: alt('Lohn (2.540,18 €)', 'Lohnabrechnung', 'EUR2540.18')
		};
		await stammdaten(true);
		const { zeilen } = await liste_laden(anna, OHNE_FILTER);
		const betrag = (id: number) => zeilen.find((z) => z.id === id)!.betrag?.replace(/\s/g, ' ') ?? null;
		expect(Object.fromEntries(Object.entries(ids).map(([k, id]) => [k, betrag(id)]))).toEqual({ feld: '5,99 €', vorrang: '5,00 $', dollar: '57,83 $', nichts: null, lohn: null });
	});

	test('Gefundenes von früher nennt sein Jahr, unter der Überschrift des Monats steht es schon', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime('2027-01-01T09:00:00+01:00');
		for (const created of ['2026-12-30', '2025-12-30']) w.ablegen({ absender: 'Stadtwerke', art: 'Rechnung', title: `Abschlag ${created}`, created, content: 'Abschlag', tags: [] });
		register_neu();
		const kurz = (l: { name: string; marke: { text: string } | null; gruppe?: string }[]) => l.filter((z) => z.name === 'Stadtwerke').map((z) => `${z.gruppe ?? ''} ${z.marke!.text}`.trim()).sort();
		expect(kurz((await gefunden(anna, 'Abschlag', OHNE_FILTER)).vorn)).toEqual(['30. Dez.', '30. Dez. 2025']);
		expect(kurz((await liste_laden(anna, OHNE_FILTER)).zeilen)).toEqual(['2025 30. Dez.', '2026 30. Dez.']);
		vi.useRealTimers();
	});

	test('ein Absender, den es erst seit eben gibt, steht gleich mit Namen da, und ein namenloser fragt nicht jedes Mal neu', async () => {
		const zeile = async (id: number) => (register_neu(), await liste_laden(anna, OHNE_FILTER)).zeilen.find((z) => z.id === id)!;
		const d = w.ablegen({ absender: 'Wolke', art: 'Rechnung', title: 'Alter Beleg', content: 'alt', tags: [] });
		await stammdaten(true);
		d.correspondent = 77;
		w.absender.push({ id: 77, name: 'Seilbahn' } as (typeof w.absender)[number]);
		expect((await zeile(d.id)).name).toBe('Seilbahn');

		d.correspondent = 78;
		expect((await zeile(d.id)).name).toBe('Ohne Absender');
		const einmal = await stammdaten();
		expect((await zeile(d.id)).name).toBe('Ohne Absender');
		expect(await stammdaten()).toBe(einmal);
	});
});

describe('Zu zweit', () => {
	let ben: dok.Person;
	beforeEach(async () => {
		ben = await person('ben', 'offen');
	});

	test('Offenes geht an beide, reine Belege nur an den, der alles will', async () => {
		rechnung();
		w.ablegen({ absender: 'PayPal', art: 'Beleg', title: 'PayPal', added: vorhin(4), content: 'Sie haben 6,99 € EUR an Schreibwaren Ahrens gezahlt' });
		await alles();
		expect(an('anna')).toHaveLength(2);
		expect(an('ben')).toHaveLength(1);
	});

	test('hakt einer ab, erfährt es der andere, mit derselben Marke', async () => {
		const d = rechnung();
		await alles();
		await dok.erledigen(d.id, 'getan', ben);
		await erledigte_melden(new Date(Date.now() + BEDENKZEIT_MS - 1000));
		expect(postfach).toHaveLength(2);
		await erledigte_melden(new Date(Date.now() + BEDENKZEIT_MS));
		await erledigte_melden(new Date(Date.now() + BEDENKZEIT_MS));
		expect(postfach.slice(2).map((p) => [p.an, p.text, p.marke])).toEqual([['anna', 'Ben hat überwiesen.', `dokument-${d.id}`]]);
	});

	test('wer es rechtzeitig zurücknimmt, meldet nichts; später schon', async () => {
		const d = rechnung();
		await alles();
		await dok.erledigen(d.id, 'getan', anna);
		await dok.wieder_oeffnen(d.id, anna);
		await erledigte_melden(new Date(Date.now() + BEDENKZEIT_MS));
		expect(postfach).toHaveLength(2);
		await dok.erledigen(d.id, 'unnoetig', anna);
		await erledigte_melden(new Date(Date.now() + BEDENKZEIT_MS));
		expect(postfach.at(-1)).toMatchObject({ an: 'ben', text: 'Anna sagt: muss nicht überwiesen werden.' });
		const offen = await dok.wieder_oeffnen(d.id, anna);
		await wieder_offen_melden(offen!, anna);
		expect(postfach.at(-1)).toMatchObject({ an: 'ben', text: 'Anna sagt: doch noch offen.' });
	});

	test('„doch noch offen“ hört nur, wen es angeht: nie man selbst, nie Fremde', async () => {
		const d = rechnung();
		await alles();
		await dok.erledigen(d.id, 'getan', anna);
		postfach.length = 0;
		await wieder_offen_melden((await dok.wieder_oeffnen(d.id, anna))!, anna);
		expect(postfach.map((p) => p.an)).toEqual(['ben']);
		postfach.length = 0;
		const privat = rechnung({ owner: 3, title: 'Privat', content: 'RE-900 Endbetrag 12,00 EUR' });
		await alles();
		postfach.length = 0;
		await wieder_offen_melden(await von(privat.id), anna);
		expect(postfach).toEqual([]);
	});

	test('Abhaken gilt für jede Person einzeln, der Posteingang für die, die alles bekommt', async () => {
		const d = rechnung();
		await alles();
		await dok.gesehen_setzen([d.id], true, ben);
		expect([(await dok.zahlen(ben)).neu, (await dok.zahlen(anna)).neu]).toEqual([0, 1]);
		expect(d.tags).toEqual([2]);
		await dok.gesehen_setzen([d.id], true, anna);
		expect((await dok.zahlen(anna)).neu).toBe(0);
		expect(d.tags).toEqual([]);
		await dok.gesehen_setzen([d.id], false, anna);
		expect(d.tags).toEqual([2]);
	});

	test('was der andere erledigt hat, bleibt unter „Neu“ stehen, mit seinem Namen', async () => {
		const d = rechnung();
		await alles();
		await dok.erledigen(d.id, 'getan', ben);
		const [z] = await dok.neue(anna);
		expect(z).toMatchObject({ von: 'Ben Muster', d: { id: d.id } });
		expect((await dok.zahlen(anna)).offen).toBe(0);
	});

	test('in Paperless aus dem Posteingang genommen heißt: für alle gesehen', async () => {
		const d = rechnung();
		await alles();
		d.tags = [];
		await dok.nachziehen();
		expect([(await dok.zahlen(ben)).neu, (await dok.zahlen(anna)).neu]).toEqual([0, 0]);
		expect((await dok.zahlen(anna)).offen).toBe(1);
	});

	test('wer gerade überweist, ist für die andere Person sichtbar', async () => {
		const d = rechnung();
		await alles();
		await dok.dran(d.id, anna);
		const z = await von(d.id);
		expect(await dok.andere_dran(z, ben)).toMatchObject({ name: 'Anna' });
		expect(await dok.andere_dran(z, anna)).toBeNull();
		expect(await dok.andere_dran(z, ben, Date.now() + dok.DRAN_MS + 1000)).toBeNull();
	});

	test('öffnen beide denselben GiroCode, sieht jede Person die andere, auch wer als Zweites kam', async () => {
		const d = rechnung();
		await alles();
		await dok.dran(d.id, ben);
		await dok.dran(d.id, anna);
		const wer = async () => {
			const z = await von(d.id);
			return [(await dok.andere_dran(z, anna))?.name, (await dok.andere_dran(z, ben))?.name];
		};
		expect(await wer()).toEqual(['Ben', 'Anna']);
		// Eine Stunde nach dem letzten Blick ist niemand mehr dran.
		expect(await dok.andere_dran(await von(d.id), anna, Date.now() + dok.DRAN_MS + 1000)).toBeNull();
		// Bezahlt und wieder offen: Von vorhin gilt nichts mehr.
		await dok.erledigen(d.id, 'getan', ben);
		await dok.wieder_oeffnen(d.id, ben);
		expect(await wer()).toEqual([undefined, undefined]);
		await dok.dran(d.id, anna);
		expect(await wer()).toEqual([undefined, 'Anna']);
	});

	test('fremde Dokumente bleiben fremd', async () => {
		const d = rechnung({ owner: 3 });
		await alles();
		expect(an('ben')).toEqual([]);
		expect(await dok.eines(d.id, ben)).toBeNull();
		expect(await dok.erledigen(d.id, 'getan', ben)).toBeNull();
		expect(await dok.offene(ben)).toEqual([]);
	});
});

describe('Erinnern und aufräumen', () => {
	// Wochen ohne Bankfeiertag: Über Neujahr oder Ostern kommt die erste Erinnerung früher (tests/bankarbeitstag.test.ts).
	beforeAll(() => void (vi.useFakeTimers({ toFake: ['Date'] }), vi.setSystemTime('2027-11-02T10:00:00+01:00')));
	afterAll(() => void vi.useRealTimers());

	test('drei Tage vorher, am Tag davor und wenn sie vorbei ist, je einmal', async () => {
		await person('ben', 'offen');
		const d = rechnung();
		await alles();
		postfach.length = 0;
		// Fällig ist sie in neun Tagen.
		for (const t of [1, 5, 6, 6, 7, 8, 8, 9, 10, 11, 14]) await erinnern(mittags(t));
		const texte = ['Noch 3 Tage Zeit: überweisen.', 'Morgen ist die Frist: überweisen.', 'Die Frist ist vorbei, noch offen: überweisen.'];
		expect(an('anna').map((p) => p.text)).toEqual(texte);
		expect(an('ben').map((p) => p.text)).toEqual(texte);
		expect(new Set(postfach.map((p) => p.marke))).toEqual(new Set([`dokument-${d.id}`]));
	});

	test('ist es erledigt, erinnert niemand mehr; eine neue Frist zählt neu', async () => {
		const d = rechnung();
		await alles();
		await erinnern(mittags(6));
		postfach.length = 0;
		await dok.berichtigen(d.id, { faellig: tag(20) }, anna);
		await erinnern(mittags(8));
		expect(postfach).toEqual([]);
		await erinnern(mittags(19));
		expect(postfach.map((p) => p.text)).toEqual(['Morgen ist die Frist: überweisen.']);
		await dok.erledigen(d.id, 'getan', anna);
		await erinnern(mittags(25));
		expect(postfach).toHaveLength(1);
	});

	test('auch wer Kvit am letzten Tag erst wieder erreicht, bekommt noch Bescheid', async () => {
		rechnung();
		await alles();
		postfach.length = 0;
		await erinnern(mittags(9));
		expect(postfach.map((p) => p.text)).toEqual(['Heute ist der letzte Tag: überweisen.']);
	});

	test('kam sie erst heute, erinnert heute niemand noch einmal', async () => {
		const d = rechnung();
		d.fund = { ...d.fund!, faellig: null, frist_tage: 1, zahlung_wortlaut: 'überweisen' };
		await alles();
		expect(postfach).toHaveLength(1);
		await erinnern(mittags());
		expect(postfach).toHaveLength(1);
		await erinnern(mittags(3));
		expect(postfach.at(-1)!.text).toBe('Die Frist ist vorbei, noch offen: überweisen.');
	});

	test('ohne Frist nach zehn Tagen', async () => {
		const d = rechnung();
		d.fund!.faellig = null;
		await alles();
		postfach.length = 0;
		await erinnern(mittags(9));
		expect(postfach).toEqual([]);
		await erinnern(mittags(11));
		await erinnern(mittags(12));
		expect(postfach.map((p) => p.text)).toEqual(['Seit 10 Tagen offen: überweisen.']);
	});

	test('nachts nicht erinnern', async () => {
		rechnung();
		await alles();
		postfach.length = 0;
		const nacht = mittags(8);
		nacht.setHours(3);
		await erinnern(nacht);
		expect(postfach).toEqual([]);
	});

	test('Mitteilungen sagen, welche noch gelten', async () => {
		const a = rechnung();
		await alles();
		await dok.erledigen(a.id, 'getan', anna);
		const b = w.ablegen({ absender: 'PayPal', art: 'Beleg', title: 'PayPal', added: vorhin(4), content: 'Sie haben 6,99 € EUR an Schreibwaren Ahrens gezahlt' });
		await alles();
		expect(postfach.at(-1)).toMatchObject({ gilt: [b.id], zahl: 1 });
	});

	test('Nachtruhe: morgens eine Zusammenfassung', async () => {
		const h = new Date().getHours();
		await db.update(pushAnmeldung).set({ ruheVon: h, ruheBis: (h + 1) % 24 });
		rechnung();
		await alles();
		expect(postfach).toEqual([]);
		await nachtruhe_pruefen(new Date(Date.now() + 2 * 3600_000));
		expect(postfach.map((p) => p.titel)).toEqual(['Während der Nachtruhe']);
	});

	test('ein alter Beleg lässt sich doch noch unter „Offen“ stellen', async () => {
		const d = rechnung({ created: '2026-01-05' });
		d.fund!.faellig = null;
		await alles();
		expect(await von(d.id)).toMatchObject({ aufgabe: null, zweifel: [expect.stringContaining('älter')] });
		await dok.wieder_oeffnen(d.id, anna);
		expect(await von(d.id)).toMatchObject({ aufgabe: 'ueberweisen', zweifel: [] });
	});

	test('in Paperless gelöscht: weg', async () => {
		const d = rechnung();
		await alles();
		w.dokumente = w.dokumente.filter((x) => x.id !== d.id);
		await dok.nachziehen();
		expect(await dok.offene(anna)).toEqual([]);
	});

	test('berichtigen kommt in Paperless an', async () => {
		const d = rechnung();
		await alles();
		await dok.berichtigen(d.id, { absender: 'Neuer Feger', art: 'Beleg', datum: '2026-12-01', betrag: 40, faellig: tag(3) }, anna);
		expect(w.absender.at(-1)!.name).toBe('Neuer Feger');
		expect(d).toMatchObject({ created: '2026-12-01', document_type: 2, correspondent: w.absender.length });
		expect(d.custom_fields.map((f) => f.value)).toEqual(expect.arrayContaining(['EUR40.00', tag(3)]));
		expect(await von(d.id)).toMatchObject({ absender: 'Neuer Feger', betrag: 40, faellig: tag(3) });
	});

	test('nachgesehene Neuigkeiten für „Neu“ aus der Probewelt', async () => {
		neues(w);
		await alles();
		await neue_melden(new Date(Date.now() + STAPEL_RUHE_MS));
		expect(await dok.zahlen(anna)).toMatchObject({ neu: 9, offen: 4 });
	});
});
