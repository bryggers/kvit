/** Kvit in fremden Haushalten: andere Dokumenttypen, andere Zusatzfelder, eine andere Fassung von Paperless. */
import { afterAll, afterEach, beforeEach, describe, expect, test } from 'vitest';
import { OHNE_FILTER } from '#lib/ablage';
import { liste_laden } from '#lib/server/ablage';
import { arten_zu, filter_lesen, geht_an_ki, ist_rechnung, vertraulich } from '#lib/server/arten';
import * as dok from '#lib/server/dokumente';
import { lesen } from '#lib/server/lesen';
import { mitteilung_neu, neue_melden } from '#lib/server/melden';
import * as pl from '#lib/server/paperless';
import { load as ablage_laden } from '../src/routes/ablage/+page.server';
import { LEER, IBANS, type Welt } from '../werkzeuge/probewelt/welt';
import { an, fangen, gegenstelle, leeren, person, welt_an, welt_aus, register_neu } from './hilfe';
import { probewelt_unter, umgebung_setzen } from './umgebung';

const alle_zeilen = async (p: dok.Person) => (register_neu(), (await liste_laden(p, OHNE_FILTER)).zeilen);
/** Typen, wie Paperless sie nennt. */
const typen = (...namen: string[]) => ({ arten: new Map(namen.map((n, i) => [i + 1, n])) });

afterEach(() => umgebung_setzen());

describe('Welcher Typ was ist', () => {
	test('Mehrzahl, Englisch und Großschreibung sind dasselbe', () => {
		const s = typen('INVOICES', 'receipt', 'Letter', 'Contract ', 'Payslip', 'Zeugnis');
		expect(['rechnungen', 'belege', 'briefe', 'vertraege', 'lohn'].map((g) => arten_zu(g, s))).toEqual([[1], [2], [3], [4], [5]]);
	});
	test('nur ganze Namen zählen: Eine Rechnungsadresse ist keine Rechnung', () => {
		expect([ist_rechnung('Rechnung'), ist_rechnung('Mahnung'), ist_rechnung('Rechnungsadresse'), ist_rechnung(null)]).toEqual([true, true, false, false]);
	});
	test('aus der Adresse kommt nur, was es geben kann', () => {
		expect(['rechnungen', 'typ-12', 'typ-', 'typ-x', 'constructor', '__proto__', 'typ-1,2', '', null].map(filter_lesen)).toEqual(['rechnungen', 'typ-12', null, null, null, null, null, null, null]);
		const s = typen('Rechnung', 'Invoice', 'Auto');
		expect([arten_zu('rechnungen', s), arten_zu('typ-3', s), arten_zu('typ-9', s), arten_zu('lohn', s)]).toEqual([[1, 2], [3], [9], []]);
	});
});

describe('Vertraulich', () => {
	const urteil = (art: string | null) => [geht_an_ki(art), vertraulich(art)];
	test('ohne Angabe bleibt alles im Haus, was nach Lohn heißt', () => {
		const lohn = ['Lohnabrechnung', 'Gehaltsabrechnung', 'Entgeltabrechnungen', 'PAYSLIP', 'Lohn & Gehalt', 'Lohn/Gehalt', 'Salärabrechnung', 'Lohn- und Gehaltsabrechnungen', 'Bezügemitteilung', 'Lohnsteuerbescheinigung', 'Verdienstnachweis'];
		const weitere = ['Lohnunterlagen', 'Gehaltsunterlagen', 'Lohnbeleg', 'Lohnkonto', 'Lohn 2026', 'Löhne', 'Gehälter', 'Dienstbezüge', 'Besoldung', 'Pay slip', 'Paystub', 'Pay-Stubs', 'Salary slip', 'Salaries', 'Wages', 'Payroll'];
		for (const art of [...lohn, ...weitere]) expect(urteil(art), art).toEqual([false, true]);
		for (const art of ['Rechnung', 'Einkommensteuerbescheid', 'Entgeltaufstellung', 'Belohnung', 'Inhaltsverzeichnis', 'Vertrag', 'Sewage bill', null]) expect(urteil(art), String(art)).toEqual([true, false]);
	});
	test('KI_OHNE nennt weitere Typen und gibt den Lohn dabei nicht frei', () => {
		umgebung_setzen({ KI_OHNE: ['Arztbrief', 'kontoauszug'] });
		expect([urteil('Arztbrief'), urteil('Kontoauszug'), urteil('Lohnabrechnung'), urteil('Rechnung')]).toEqual([[false, true], [false, true], [false, true], [true, false]]);
	});
	test('nur ein ausdrückliches „keine“ gibt ihn frei, mit Betrag steht er trotzdem nirgends', () => {
		umgebung_setzen({ KI_OHNE: ['keine'] });
		expect([urteil('Payslip'), urteil('Arztbrief')]).toEqual([[true, true], [true, false]]);
	});
});

describe('in einem fremden Paperless', () => {
	let w: Welt;
	let anna: dok.Person;
	beforeEach(async () => {
		await leeren();
		w = await welt_an();
		w.arten = ['Invoice', 'Gehaltsabrechnung', 'Kontoauszug'].map((name, i) => ({ id: i + 21, name }));
		anna = await person('anna');
		await dok.aufnehmen();
	});
	afterAll(welt_aus);

	const rechnung = (mehr = {}) =>
		w.ablegen({
			absender: 'Elektro Kern', art: 'Invoice', title: 'Elektro Kern', added: new Date(Date.now() - 300_000).toISOString(),
			content: `Elektro Kern\nInvoice RE-77\nEndbetrag 53,13 EUR\nBitte überweisen\nIBAN ${IBANS.feger}`,
			fund: { ...LEER, kurz: 'Steckdosen', zahlweise: 'ueberweisen', betrag: 53.13, waehrung: 'EUR', zahlung_wortlaut: 'Bitte überweisen', frist_tage: 9, iban: IBANS.feger, zweck: 'RE-77' },
			...mehr
		});
	const alles = async () => {
		await dok.aufnehmen();
		await dok.wartende_lesen();
	};
	const felder = (id: number) => Object.fromEntries(w.dokumente.find((d) => d.id === id)!.custom_fields.map((f) => [w.felder.find((x) => x.id === f.field)!.name, f.value]));

	test('die Ablage zeigt und filtert dessen eigene Typen', async () => {
		rechnung();
		w.ablegen({ absender: 'Sparkasse', art: 'Kontoauszug', title: 'Auszug 12', content: 'Kontoauszug' });
		w.ablegen({ absender: 'Sparkasse', art: 'Kontoauszug', title: 'Auszug 11', content: 'Kontoauszug' });
		await pl.stammdaten(true);
		const laden = async (art: string) => (await fangen(() => ablage_laden({ locals: { benutzer: anna }, url: new URL(`https://kvit.test/ablage?art=${art}`), depends: () => {} } as never))).wert as { auswahl: { art: unknown }; filter: { art: string | null }; gewaehlt: object; zahl: number };
		expect(await laden('')).toMatchObject({ auswahl: { art: [{ wert: 'typ-23', name: 'Kontoauszug', zahl: 2 }, { wert: 'typ-21', name: 'Invoice', zahl: 1 }] }, filter: { art: null }, zahl: 3 });
		expect(await laden('typ-23')).toMatchObject({ filter: { art: 'typ-23' }, gewaehlt: { art: 'Kontoauszug' }, zahl: 2 });
		expect(await laden('rechnungen')).toMatchObject({ zahl: 1 });
		expect(await laden('belege')).toMatchObject({ zahl: 0 });
	});

	test('eine Gehaltsabrechnung geht nicht an die KI und steht nirgends mit Betrag', async () => {
		const g = w.ablegen({ absender: 'Muster AG', art: 'Gehaltsabrechnung', title: 'Muster AG: Dezember (2.100,00 €)', added: new Date(Date.now() - 300_000).toISOString(), content: 'Muster AG\nAuszahlung 2.100,00\nMit freundlichen Grüßen aus der Buchhaltung' });
		await alles();
		await neue_melden();
		expect(w.ki_anfragen).toBe(0);
		expect(an('anna').map((p) => p.titel)).toEqual(['Muster AG']);
		expect((await alle_zeilen(anna))[0].betrag).toBeNull();
		expect(mitteilung_neu({ ...(await dok.eines(g.id, anna))!, betrag: 2100 }).titel).toBe('Muster AG');
	});

	test('Zusatzfelder heißen, wie die Umgebung sagt, und „aus“ lässt eins weg', async () => {
		umgebung_setzen({ FELD_BETRAG: 'Rechnungsbetrag', FELD_FAELLIG: 'Zahlbar bis', FELD_ERLEDIGT: null });
		w.felder.push({ id: 5, name: 'Rechnungsbetrag', data_type: 'monetary' });
		await pl.stammdaten(true);
		const d = rechnung();
		await alles();
		await dok.erledigen(d.id, 'getan', anna);
		expect(Object.keys(felder(d.id)).sort()).toEqual(['Rechnungsbetrag', 'Zahlbar bis']);
		expect(felder(d.id).Rechnungsbetrag).toBe('EUR53.13');
		expect(w.felder.map((f) => f.name)).toEqual(['Rechnungsbetrag', 'Zahlbar bis']);
	});

	test('ein Feld mit demselben Namen, aber anderer Art fasst Kvit nicht an', async () => {
		w.felder.push({ id: 5, name: 'Betrag', data_type: 'string' });
		await pl.stammdaten(true);
		const d = rechnung();
		await alles();
		expect(Object.keys(felder(d.id))).toEqual(['Fällig am']);
		expect(w.felder.filter((f) => f.name === 'Betrag')).toHaveLength(1);
		// Und liest auch nichts daraus, was dort jemand für etwas anderes einträgt.
		d.custom_fields.push({ field: 5, value: 'EUR9.99' });
		expect((await alle_zeilen(anna))[0].betrag?.replace(/\s/g, ' ')).toBe('53,13 €');
	});

	test('ohne KI heißt eine Rechnung „bitte ansehen“, auch wenn sie Invoice heißt', async () => {
		const g = await lesen({ ...rechnung(), content: 'zu kurz' } as never);
		expect(g).toMatchObject({ kurz: 'Invoice', zahlweise: 'unklar', gelesenMit: 'regel:ohne-text' });
	});

	test('ein Typ, dessen Namen Kvit nicht lesen darf, gilt als vertraulich', async () => {
		const g = w.ablegen({ absender: 'Muster AG', title: 'Muster AG', document_type: 77, added: new Date(Date.now() - 300_000).toISOString(), content: `Muster AG\nRechnung\nEndbetrag 2.540,18 EUR\nBitte überweisen\nIBAN ${IBANS.feger}` });
		await alles();
		await neue_melden();
		expect(w.ki_anfragen).toBe(0);
		expect((await dok.eines(g.id, anna))!.art).toBe('Unbekannter Typ');
		expect(mitteilung_neu({ ...(await dok.eines(g.id, anna))!, betrag: 2540.18 }).titel).toBe('Muster AG');
	});

	test('steht der Lohn im Titel, fällt die Summe weg, ein Datum nicht', async () => {
		const zeile = async (title: string, art = 'Gehaltsabrechnung') => {
			const d = w.ablegen({ absender: 'Muster AG', art, title, content: 'x' });
			await pl.stammdaten(true);
			return (await alle_zeilen(anna)).find((z) => z.id === d.id)!.unter;
		};
		expect(await zeile('Entgeltabrechnung Dezember 2.540,18 €')).toBe('Entgeltabrechnung Dezember');
		expect(await zeile('Muster AG: Auszahlung EUR 2540,18 für 12/2026')).toBe('Auszahlung für 12/2026');
		expect(await zeile("Lohn CHF 7'540.18")).toBe('Lohn');
		expect(await zeile('Abrechnung vom 31.12.26, Nr. 12.2026')).toBe('Abrechnung vom 31.12.26, Nr. 12.2026');
		expect(await zeile('2.540,18 €')).toBe('Gehaltsabrechnung');
		expect(await zeile('Kabel 12,40 € für Garage', 'Invoice')).toBe('Kabel 12,40 € für Garage');
	});

	test('einen eigenen Typ nennt die Auswahl nur, wer etwas davon sieht, und die Adresse verrät ihn auch nicht', async () => {
		const ben = await person('ben');
		w.arten.push({ id: 31, name: 'Scheidung' });
		w.ablegen({ art: 'Scheidung', absender: 'Kanzlei Roth', title: 'Schriftsatz', content: 'x', owner: 3 });
		w.ablegen({ art: 'Kontoauszug', title: 'Auszug', content: 'x' });
		await pl.stammdaten(true);
		register_neu();
		const namen = async (p: dok.Person) => (await liste_laden(p, OHNE_FILTER)).auswahl.art.map((k) => k.name).sort();
		expect([await namen(anna), await namen(ben)]).toEqual([['Kontoauszug', 'Scheidung'], ['Kontoauszug']]);
		expect(await liste_laden(ben, { ...OHNE_FILTER, art: 'typ-31', absender: 1 })).toMatchObject({ zahl: 0, gewaehlt: { art: 'Nichts davon', absender: 'Nichts davon' } });
	});

	test('ein zu altes Paperless sagt, was fehlt', async () => {
		const alt = await gegenstelle(() => ({ status: 406, json: { detail: 'Invalid version in "Accept" header.' } }));
		probewelt_unter(alt.url);
		await expect(pl.hoechste_id()).rejects.toThrow('Kvit braucht Paperless-ngx 3.1 oder neuer');
		await alt.zu();
		await welt_aus();
	});
});
