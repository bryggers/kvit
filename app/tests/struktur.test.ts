/** Alle Dateien entstehen hier aus erfundenen Daten. Weder PDF- noch QR-Leser werden ersetzt. */
import { deflateSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { aufnehmen, eines, wartende_lesen } from '#lib/server/dokumente';
import { girocode, girocode_text } from '#lib/server/girocode';
import { lesen } from '#lib/server/lesen';
import { erechnung } from '#lib/server/lesen/erechnung';
import { girocode_lesen } from '#lib/server/lesen/girocode';
import { zahlung_pruefen } from '#lib/server/lesen/pruefen';
import { aus_teilen, pdf, type Balken } from '../werkzeuge/probewelt/pdf';
import { IBANS, type Welt } from '../werkzeuge/probewelt/welt';
import { person, welt_an, welt_aus } from './hilfe';
import { ki_setzen } from './umgebung';

const zahlung = { empfaenger: 'Glanz & Gloria', iban: IBANS.glanz, bic: 'TESTDEFF', zweck: 'RE-2026-318', betrag: 157.8 };
const heute = '2026-12-17';
const erwartet = { ...zahlung, aufgabe: 'ueberweisen', faellig: '2027-01-02', waehrung: 'EUR' };
const bytes = (s: string) => new TextEncoder().encode(s);

// Andere Vorsilben als üblich, ein abweichender Bruttobetrag und ein zweites Konto beim Käufer.
const ubl = `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"
 xmlns:a="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"
 xmlns:b="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
 <b:CustomizationID>urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0</b:CustomizationID>
 <b:ID>RE-2026-318</b:ID><b:IssueDate>2026-12-17</b:IssueDate><b:DueDate>2027-01-02</b:DueDate>
 <b:InvoiceTypeCode>380</b:InvoiceTypeCode><b:DocumentCurrencyCode>EUR</b:DocumentCurrencyCode>
 <a:AccountingSupplierParty><a:Party><a:PartyLegalEntity><b:RegistrationName>Glanz &amp; Gloria</b:RegistrationName></a:PartyLegalEntity></a:Party></a:AccountingSupplierParty>
 <a:PaymentMeans><b:PaymentMeansCode>58</b:PaymentMeansCode>
  <a:PayerFinancialAccount><b:ID>${IBANS.tier}</b:ID></a:PayerFinancialAccount>
  <a:PayeeFinancialAccount><b:ID>${IBANS.glanz}</b:ID>
   <a:FinancialInstitutionBranch><b:ID>TESTDEFF</b:ID></a:FinancialInstitutionBranch>
  </a:PayeeFinancialAccount>
 </a:PaymentMeans>
 <a:LegalMonetaryTotal>
  <b:TaxInclusiveAmount currencyID="EUR">257.80</b:TaxInclusiveAmount>
  <b:PrepaidAmount currencyID="EUR">100.00</b:PrepaidAmount>
  <b:PayableAmount currencyID="EUR">157.80</b:PayableAmount>
 </a:LegalMonetaryTotal>
</Invoice>`;

const cii = `<rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100"
 xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100"
 xmlns:udt="urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100">
 <rsm:ExchangedDocument><ram:ID>318</ram:ID><ram:TypeCode>380</ram:TypeCode></rsm:ExchangedDocument>
 <rsm:SupplyChainTradeTransaction>
  <ram:ApplicableHeaderTradeAgreement><ram:SellerTradeParty><ram:Name>Glanz &amp; Gloria</ram:Name></ram:SellerTradeParty></ram:ApplicableHeaderTradeAgreement>
  <ram:ApplicableHeaderTradeSettlement>
   <ram:PaymentReference>RE-2026-318</ram:PaymentReference><ram:InvoiceCurrencyCode>EUR</ram:InvoiceCurrencyCode>
   <ram:SpecifiedTradeSettlementPaymentMeans><ram:TypeCode>30</ram:TypeCode>
    <ram:PayeePartyCreditorFinancialAccount><ram:IBANID>${IBANS.glanz}</ram:IBANID></ram:PayeePartyCreditorFinancialAccount>
    <ram:PayeeSpecifiedCreditorFinancialInstitution><ram:BICID>TESTDEFF</ram:BICID></ram:PayeeSpecifiedCreditorFinancialInstitution>
   </ram:SpecifiedTradeSettlementPaymentMeans>
   <ram:SpecifiedTradePaymentTerms><ram:DueDateDateTime><udt:DateTimeString format="102">20270102</udt:DateTimeString></ram:DueDateDateTime></ram:SpecifiedTradePaymentTerms>
   <ram:SpecifiedTradeSettlementHeaderMonetarySummation><ram:DuePayableAmount>157.80</ram:DuePayableAmount></ram:SpecifiedTradeSettlementHeaderMonetarySummation>
  </ram:ApplicableHeaderTradeSettlement>
 </rsm:SupplyChainTradeTransaction>
</rsm:CrossIndustryInvoice>`;

/** Komprimierter Anhang im Namensbaum mit Verweis aus /AF, wie bei Factur-X. */
function zugferd(xml: string) {
	const daten = deflateSync(bytes(xml));
	return aus_teilen([
		'<< /Type /Catalog /Pages 2 0 R /Names << /EmbeddedFiles << /Names [(factur-x.xml) 4 0 R] >> >> /AF [4 0 R] >>',
		'<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
		'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << >> >>',
		'<< /Type /Filespec /F (factur-x.xml) /UF (factur-x.xml) /AFRelationship /Alternative /EF << /F 5 0 R >> >>',
		`<< /Type /EmbeddedFile /Subtype /text#2Fxml /Length ${daten.length} /Filter /FlateDecode >>\nstream\n${daten.toString('latin1')}\nendstream`
	]);
}

/** Schwarze Kästchen als Vektorgrafik, ohne den Text des Codes im PDF. */
function kaestchen(x: number, iban: string): Balken[] {
	const { pfad } = girocode({ ...zahlung, iban })!;
	return [...pfad.matchAll(/M(\d+) (\d+)/g)].map(([, i, j]) => ({ x: x + Number(i) * 3, y: 534 + Number(j) * 3, b: 3, h: 3, farbe: [0, 0, 0] }));
}

describe('Zahlungsdaten ohne KI', () => {
	let w: Welt;
	beforeAll(async () => {
		ki_setzen('aus');
		w = await welt_an();
	});
	afterAll(async () => {
		ki_setzen();
		await welt_aus();
	});

	const ablegen = (inhalt: Uint8Array, content = '', xml = false) => w.ablegen({
		title: 'Rechnung', art: 'Rechnung', created: heute, content, added: '2026-12-18T10:00:00Z',
		original_file_name: xml ? 'rechnung.xml' : 'rechnung.pdf',
		datei: { art: xml ? 'application/xml' : 'application/pdf', inhalt }
	});

	test('XRechnung als UBL-Original wird bis zur Aufgabe und zu den Feldern in Paperless übernommen', async () => {
		const anna = await person('anna');
		await aufnehmen();
		const d = ablegen(bytes(ubl), '', true);
		await aufnehmen();
		await wartende_lesen(new Date('2026-12-19T10:00:00Z'));
		expect(await eines(d.id, anna)).toMatchObject({ ...erwartet, gelesenMit: 'regel:erechnung' });
		expect(d.custom_fields.map((feld) => feld.value)).toEqual(expect.arrayContaining(['EUR157.80', '2027-01-02']));
		expect(w.ki_anfragen).toBe(0);
	});

	test('CII als XML und als Anlage eines PDFs trotz leerer Texterkennung', async () => {
		expect(await lesen(ablegen(bytes(cii), '', true), heute)).toMatchObject(erwartet);
		expect(await lesen(ablegen(zugferd(cii)), heute)).toMatchObject({ ...erwartet, gelesenMit: 'regel:erechnung' });
		expect((await lesen(ablegen(zugferd(cii), 'Zahlbar bis 17.01.2027'), heute)).aufgabe).toBeNull();
		expect(w.ki_anfragen).toBe(0);
	});

	test('GiroCode aus dem Seitenbild, Frist nur aus dem Text', async () => {
		const bild = pdf([{ x: 70, y: 80, t: 'Rechnung' }], kaestchen(350, IBANS.glanz));
		const d = ablegen(bild, 'Zahlbar bis 02.01.2027');
		expect(await lesen(d, heute)).toMatchObject({ ...erwartet, gelesenMit: 'regel:girocode' });
		expect(await lesen({ ...d, content: '' }, heute)).toMatchObject({ ...erwartet, faellig: null });
		expect(w.ki_anfragen).toBe(0);
	});

	test('auch ohne Typ oder Texterkennung zählt ein im PDF gedrucktes Zahlungsziel', async () => {
		const bild = pdf([{ x: 70, y: 80, t: 'Rechnung. Zahlungsziel: 02.01.2027' }], kaestchen(350, IBANS.glanz));
		const d = { ...ablegen(bild), title: 'Post', document_type: null };
		expect(await lesen(d, heute)).toMatchObject(erwartet);
		expect((await lesen({ ...d, content: 'Bitte spenden Sie.' }, heute)).aufgabe).toBeNull();
	});

	test('abweichende Frist im sichtbaren Text einer XRechnung sperrt die Überweisung', async () => {
		const d = ablegen(bytes(ubl), 'Zahlbar bis 17.01.2027', true);
		expect((await lesen(d, heute)).aufgabe).toBeNull();
	});

	test('zwei verschiedene Zahlungsziele sperren die Überweisung auch bei passender XML-Frist', async () => {
		const text = 'Zahlbar bis 02.01.2027. Fällig am 17.01.2027.';
		for (const d of [ablegen(bytes(ubl), text, true), ablegen(zugferd(cii), text), ablegen(pdf([], kaestchen(350, IBANS.glanz)), text)]) {
			expect.soft((await lesen(d, heute)).aufgabe, d.original_file_name).toBeNull();
		}
		const doppelt = 'Zahlbar bis 02.01.2027. Fällig am 02.01.2027.';
		expect(await lesen(ablegen(bytes(ubl), doppelt, true), heute)).toMatchObject(erwartet);
	});

	test('derselbe Zahlbetrag in einer anderen Währung ist kein Nachweis', async () => {
		for (const text of ['Zahlbetrag 157,80 EUR', 'Zu zahlen: € 157,80']) {
			expect((await lesen(ablegen(bytes(ubl), text, true), heute)).aufgabe, text).toBe('ueberweisen');
		}
		for (const text of ['Zahlbetrag 157,80 CHF', 'Zu zahlen: CHF 157,80']) {
			const d = ablegen(bytes(ubl), text, true);
			expect((await lesen(d, heute)).aufgabe, text).toBeNull();
		}
	});

	test('ein GiroCode für eine Spende ist auch neben einer Abrechnung keine Rechnung', async () => {
		const bild = pdf([], kaestchen(350, IBANS.glanz));
		const d = { ...ablegen(bild, 'Jahresabrechnung. Bitte spenden Sie.'), title: 'Post', document_type: null };
		expect((await lesen(d, heute)).aufgabe).toBeNull();
	});

	test('bei zwei verschiedenen Zahlungscodes entsteht keine Überweisung', async () => {
		const bild = pdf([], [...kaestchen(40, IBANS.glanz), ...kaestchen(350, IBANS.tier)]);
		expect((await lesen(ablegen(bild), heute)).aufgabe).toBeNull();
	});

	test('Lastschrift, unbrauchbares Konto, falsche Währung, bereits gezahlt oder andere Daten im Text', () => {
		const o = { heute, tag: heute, gelesenMit: 'regel:erechnung' };
		const pruefen = (xml: string, text = '') => zahlung_pruefen(erechnung(bytes(xml))!, text, o);
		expect(pruefen(ubl.replace('>58<', '>59<'))).toMatchObject({ zahlweise: 'abbuchung', iban: null, aufgabe: null });
		expect(pruefen(ubl.replace(IBANS.glanz, 'DE00' + IBANS.glanz.slice(4)))).toMatchObject({ zahlweise: 'unklar', iban: null, aufgabe: null });
		for (const text of ['Bereits bezahlt', 'Wir ziehen per SEPA-Lastschrift ein.', 'IBAN ' + IBANS.feger, 'Ihre IBAN ' + IBANS.glanz, 'Zahlungsart: SEPA-Lastschrift', 'Posten 157,80 EUR Zahlbetrag 120,46 EUR'])
			expect(pruefen(ubl, text)).toMatchObject({ aufgabe: null, iban: null });
		expect(pruefen(ubl.replace('2027-01-02', '2027-02-31')).faellig).toBeNull();
		expect(zahlung_pruefen(erechnung(bytes(ubl))!, '', { ...o, heute: '2027-04-04' }).aufgabe).toBeNull();
	});

	test('kein Raten bei mehrdeutigen, fremden oder ungültigen XML-Daten', () => {
		for (const xml of [
			ubl.replace('157.80', '0.00'), ubl.replace('157.80', '-157.80'), ubl.replace('>380<', '>381<'),
			ubl.replace('currencyID="EUR">157', 'currencyID="USD">157'), ubl.replace('Invoice-2', 'Fremd-2'),
			ubl.replace('</a:PaymentMeans>', '</a:PaymentMeans><a:PaymentMeans/>'), ubl.replace('<Invoice ', '<!DOCTYPE Invoice><Invoice '),
			ubl.slice(0, -5)
		]) expect(erechnung(bytes(xml))).toBeNull();
	});

	test('EPC-Fassung 001, Umlaute und unbrauchbare Codes', () => {
		const s = girocode_text({ ...zahlung, empfaenger: 'Lüders' });
		expect(girocode_lesen(bytes(s.replace('002', '001').replaceAll('\n', '\r\n')))).toMatchObject({ ...zahlung, empfaenger: 'Lüders', faellig: null });
		for (const code of ['https://example.org', s.replace('SCT', 'XYZ'), s.replace('\n\n\n', '\nDONA\n\n'), s.replace('EUR', 'USD'), s.replace('157.80', '0'), s.replace(IBANS.glanz, IBANS.glanz.slice(1))])
			expect(girocode_lesen(bytes(code))).toBeNull();
	});
});
