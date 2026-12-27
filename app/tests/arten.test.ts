/** Kvit in fremden Haushalten: andere Dokumenttypen, andere Zusatzfelder, eine andere Fassung von Paperless. */
import { afterAll, afterEach, beforeEach, describe, expect, test } from 'vitest';
import { ablage_knoepfe, ablage_seite } from '#lib/server/ablage';
import { arten_zu, filter_lesen, geht_an_ki, ist_rechnung, knoepfe, vertraulich } from '#lib/server/arten';
import * as dok from '#lib/server/dokumente';
import { lesen } from '#lib/server/lesen';
import { mitteilung_neu, neue_melden } from '#lib/server/melden';
import * as pl from '#lib/server/paperless';
import { load as ablage_laden } from '../src/routes/ablage/+page.server';
import { LEER, IBANS, type Welt } from '../werkzeuge/probewelt/welt';
import { an, fangen, gegenstelle, leeren, person, welt_an, welt_aus } from './hilfe';
import { probewelt_unter, umgebung_setzen } from './umgebung';

/** Typen mit Anzahl, wie Paperless sie nennt. */
const typen = (o: Record<string, number>) => {
	const l = Object.entries(o);
	return { arten: new Map(l.map(([n], i) => [i + 1, n])), arten_zahl: new Map(l.map(([, z], i) => [i + 1, z])) };
};
const namen = (o: Record<string, number>) => knoepfe(typen(o)).map((k) => k.name);

afterEach(() => umgebung_setzen());

describe('Knöpfe der Ablage', () => {
	test('gängige deutsche Typen ergeben die fünf Gruppen, und was sonst da ist, drängt sich nicht dazwischen', () => {
		expect(namen({ Angebot: 11, Anleitung: 80, Bauunterlage: 11, Beleg: 600, Bescheid: 14, Brief: 40, Formular: 43, Lohnabrechnung: 170, Rechnung: 700, Versicherungsunterlage: 8, Vertrag: 9, Zeugnis: 0 })).toEqual(['Rechnungen', 'Belege', 'Briefe', 'Verträge', 'Lohn']);
	});
	test('Mehrzahl, Englisch und Großschreibung sind dasselbe', () => {
		expect(namen({ INVOICES: 3, receipt: 2, Letter: 1, 'Contract ': 1, Payslip: 9 })).toEqual(['Rechnungen', 'Belege', 'Briefe', 'Verträge', 'Lohn']);
	});
	test('wo Platz ist, stehen die häufigsten eigenen Typen, leere nie', () => {
		expect(knoepfe(typen({ Kontoauszug: 30, Rechnung: 5, Zeugnis: 0, Medizin: 12, Auto: 12, Garantie: 1, Schule: 2 })).slice(0, 5)).toEqual([
			{ wert: 'rechnungen', name: 'Rechnungen' },
			{ wert: 'typ-1', name: 'Kontoauszug' },
			{ wert: 'typ-5', name: 'Auto' },
			{ wert: 'typ-4', name: 'Medizin' },
			{ wert: 'typ-7', name: 'Schule' }
		]);
		expect(namen({})).toEqual([]);
	});
	test('nur ganze Namen zählen: Eine Rechnungsadresse ist keine Rechnung', () => {
		expect(namen({ Rechnungsadresse: 4, 'Brief vom Amt': 3 })).toEqual(['Rechnungsadresse', 'Brief vom Amt']);
		expect([ist_rechnung('Rechnung'), ist_rechnung('Mahnung'), ist_rechnung('Rechnungsadresse'), ist_rechnung(null)]).toEqual([true, true, false, false]);
	});
	test('aus der Adresse kommt nur, was es geben kann', () => {
		expect(['rechnungen', 'typ-12', 'typ-', 'typ-x', 'constructor', '__proto__', 'typ-1,2', '', null].map(filter_lesen)).toEqual(['rechnungen', 'typ-12', null, null, null, null, null, null, null]);
		const s = typen({ Rechnung: 1, Invoice: 1, Auto: 1 });
		expect([arten_zu('rechnungen', s), arten_zu('typ-3', s), arten_zu('typ-9', s), arten_zu('lohn', s)]).toEqual([[1, 2], [3], [], []]);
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
		const laden = async (art: string) => (await fangen(() => ablage_laden({ locals: { benutzer: anna }, url: new URL(`https://kvit.test/ablage?art=${art}`), depends: () => {} } as never))).wert as { auswahl: unknown; filter: string | null; zahl: number };
		expect(await laden('')).toMatchObject({ auswahl: [{ wert: 'rechnungen', name: 'Rechnungen' }, { wert: 'typ-23', name: 'Kontoauszug' }], filter: null, zahl: 3 });
		expect(await laden('typ-23')).toMatchObject({ filter: 'typ-23', zahl: 2 });
		expect(await laden('rechnungen')).toMatchObject({ zahl: 1 });
		expect(await laden('belege')).toMatchObject({ zahl: 0 });
	});

	test('eine Gehaltsabrechnung geht nicht an die KI und steht nirgends mit Betrag', async () => {
		const g = w.ablegen({ absender: 'Muster AG', art: 'Gehaltsabrechnung', title: 'Muster AG: Dezember (2.100,00 €)', added: new Date(Date.now() - 300_000).toISOString(), content: 'Muster AG\nAuszahlung 2.100,00\nMit freundlichen Grüßen aus der Buchhaltung' });
		await alles();
		await neue_melden();
		expect(w.ki_anfragen).toBe(0);
		expect(an('anna').map((p) => p.titel)).toEqual(['Muster AG']);
		expect((await ablage_seite(anna, { seite: 1, suche: '', filter: null })).zeilen[0].betrag).toBeNull();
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
		expect((await ablage_seite(anna, { seite: 1, suche: '', filter: null })).zeilen[0].betrag).toBeNull();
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
			return (await ablage_seite(anna, { seite: 1, suche: '', filter: null })).zeilen.find((z) => z.id === d.id)!.unter;
		};
		expect(await zeile('Entgeltabrechnung Dezember 2.540,18 €')).toBe('Entgeltabrechnung Dezember');
		expect(await zeile('Muster AG: Auszahlung EUR 2540,18 für 12/2026')).toBe('Auszahlung für 12/2026');
		expect(await zeile("Lohn CHF 7'540.18")).toBe('Lohn');
		expect(await zeile('Abrechnung vom 31.12.26, Nr. 12.2026')).toBe('Abrechnung vom 31.12.26, Nr. 12.2026');
		expect(await zeile('2.540,18 €')).toBe('Gehaltsabrechnung');
		expect(await zeile('Kabel 12,40 € für Garage', 'Invoice')).toBe('Kabel 12,40 € für Garage');
	});

	test('einen eigenen Typ sieht als Knopf nur, wer etwas davon sieht', async () => {
		const bo = await person('bo');
		w.arten.push({ id: 31, name: 'Scheidung' });
		w.ablegen({ art: 'Scheidung', title: 'Schriftsatz', content: 'x', owner: 3 });
		w.ablegen({ art: 'Kontoauszug', title: 'Auszug', content: 'x' });
		await pl.stammdaten(true);
		expect((await ablage_knoepfe(anna)).map((k) => k.name).sort()).toEqual(['Kontoauszug', 'Scheidung']);
		expect((await ablage_knoepfe(bo)).map((k) => k.name)).toEqual(['Kontoauszug']);
	});

	test('ein zu altes Paperless sagt, was fehlt', async () => {
		const alt = await gegenstelle(() => ({ status: 406, json: { detail: 'Invalid version in "Accept" header.' } }));
		probewelt_unter(alt.url);
		await expect(pl.hoechste_id()).rejects.toThrow('Kvit braucht Paperless-ngx 3.1 oder neuer');
		await alt.zu();
		await welt_aus();
	});
});
