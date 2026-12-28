/**
 * EN 16931 in seinen beiden Schreibweisen. Nur ganze Pfade aus den richtigen
 * Namensräumen lesen. Ein Betrag aus einer Position, eine Kontonummer des
 * Käufers oder eine zweite Zahlungsanweisung dürfen nie einspringen.
 */
import { SaxesParser } from 'saxes';
import { glatt, iban_gueltig, tag_gueltig } from './text';

export type Zahlung = {
	betrag: number;
	waehrung: string;
	zahlweise: 'ueberweisen' | 'abbuchung' | 'unklar';
	iban: string | null;
	bic: string | null;
	empfaenger: string | null;
	zweck: string | null;
	faellig: string | null;
};

const raum = new Map([
	['urn:oasis:names:specification:ubl:schema:xsd:Invoice-2', 'ubl'],
	['urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2', 'cac'],
	['urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2', 'cbc'],
	['urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100', 'rsm'],
	['urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100', 'ram'],
	['urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100', 'udt']
]);

type Element = { name: string; text: string; attribute: Record<string, string>; kinder: Element[] };

function xml_lesen(xml: string): Element {
	const dokument: Element = { name: '', text: '', attribute: {}, kinder: [] };
	const stapel = [dokument];
	let zahl = 0;
	const parser = new SaxesParser({ xmlns: true });
	parser.on('doctype', () => { throw new Error('Keine DTD in Rechnungen.'); });
	parser.on('opentag', (t) => {
		if (++zahl > 60_000 || stapel.length > 64) throw new Error('XML zu umfangreich.');
		const attribute = Object.fromEntries(Object.values(t.attributes).filter((a) => !a.uri).map((a) => [a.local, a.value]));
		const e: Element = { name: `${raum.get(t.uri)}:${t.local}`, text: '', attribute, kinder: [] };
		stapel.at(-1)!.kinder.push(e);
		stapel.push(e);
	});
	const inhalt = (s: string) => { stapel.at(-1)!.text += s; };
	parser.on('text', inhalt);
	parser.on('cdata', inhalt);
	parser.on('closetag', () => { stapel.pop(); });
	parser.write(xml).close();
	return dokument;
}

function element(e: Element | undefined, pfad: string): Element | undefined {
	for (const name of pfad.split('/')) {
		const kinder: Element[] = e?.kinder.filter((x) => x.name === name) ?? [];
		if (kinder.length > 1) throw new Error('Mehrdeutige Rechnung.');
		e = kinder[0];
	}
	return e;
}

function wert(e: Element | undefined, pfad: string): string | null {
	const k = element(e, pfad);
	return k && !k.kinder.length ? glatt(k.text) || null : null;
}

function ubl(r: Element) {
	const zahlung = element(r, 'cac:PaymentMeans');
	const konto = element(zahlung, 'cac:PayeeFinancialAccount');
	const firma = element(r, 'cac:AccountingSupplierParty/cac:Party');
	return {
		art: wert(r, 'cbc:InvoiceTypeCode'),
		waehrung: wert(r, 'cbc:DocumentCurrencyCode'),
		summe: element(r, 'cac:LegalMonetaryTotal/cbc:PayableAmount'),
		code: wert(zahlung, 'cbc:PaymentMeansCode'),
		iban: wert(konto, 'cbc:ID'),
		bic: wert(konto, 'cac:FinancialInstitutionBranch/cbc:ID'),
		empfaenger: wert(konto, 'cbc:Name') ?? wert(r, 'cac:PayeeParty/cac:PartyName/cbc:Name') ?? wert(firma, 'cac:PartyLegalEntity/cbc:RegistrationName') ?? wert(firma, 'cac:PartyName/cbc:Name'),
		zweck: wert(zahlung, 'cbc:PaymentID') ?? wert(r, 'cbc:ID'),
		frist: wert(r, 'cbc:DueDate')
	};
}

function cii(r: Element) {
	const kopf = element(r, 'rsm:ExchangedDocument');
	const handel = element(r, 'rsm:SupplyChainTradeTransaction');
	const abrechnung = element(handel, 'ram:ApplicableHeaderTradeSettlement');
	const zahlung = element(abrechnung, 'ram:SpecifiedTradeSettlementPaymentMeans');
	const konto = element(zahlung, 'ram:PayeePartyCreditorFinancialAccount');
	const tag = element(abrechnung, 'ram:SpecifiedTradePaymentTerms/ram:DueDateDateTime/udt:DateTimeString');
	return {
		art: wert(kopf, 'ram:TypeCode'),
		waehrung: wert(abrechnung, 'ram:InvoiceCurrencyCode'),
		summe: element(abrechnung, 'ram:SpecifiedTradeSettlementHeaderMonetarySummation/ram:DuePayableAmount'),
		code: wert(zahlung, 'ram:TypeCode'),
		iban: wert(konto, 'ram:IBANID'),
		bic: wert(zahlung, 'ram:PayeeSpecifiedCreditorFinancialInstitution/ram:BICID'),
		empfaenger: wert(konto, 'ram:AccountName') ?? wert(abrechnung, 'ram:PayeeTradeParty/ram:Name') ?? wert(handel, 'ram:ApplicableHeaderTradeAgreement/ram:SellerTradeParty/ram:Name'),
		zweck: wert(abrechnung, 'ram:PaymentReference') ?? wert(kopf, 'ram:ID'),
		frist: tag?.attribute.format === '102' && !tag.kinder.length ? tag.text.trim().replace(/^(\d{4})(\d\d)(\d\d)$/, '$1-$2-$3') : null
	};
}

/** XRechnung als UBL oder CII, ZUGFeRD 2 / Factur-X als CII. Keine vollständige Normprüfung. */
export function erechnung(daten: Uint8Array): Zahlung | null {
	if (daten.length > 4 * 1024 * 1024) return null;
	try {
		const r = xml_lesen(new TextDecoder('utf-8', { fatal: true }).decode(daten)).kinder[0];
		const f = r.name === 'ubl:Invoice' ? ubl(r) : r.name === 'rsm:CrossIndustryInvoice' ? cii(r) : null;
		if (!f || f.art !== '380' || !f.summe || f.summe.kinder.length || !f.waehrung || !/^[A-Z]{3}$/.test(f.waehrung)) return null;
		const { currencyID } = f.summe.attribute;
		if (currencyID && currencyID !== f.waehrung) return null;
		const zahl = f.summe.text.trim();
		if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(zahl) || Number(zahl) <= 0) return null;
		const iban = f.iban?.replace(/\s/g, '').toUpperCase() ?? null;
		const ueberweisen = (f.code === '30' || (f.code === '58' && f.waehrung === 'EUR')) && iban && iban_gueltig(iban);
		const tag = f.frist?.match(/^(\d{4})-(\d\d)-(\d\d)$/);
		return {
			betrag: Number(zahl),
			waehrung: f.waehrung,
			zahlweise: ueberweisen ? 'ueberweisen' : f.code === '49' || f.code === '59' ? 'abbuchung' : 'unklar',
			iban: ueberweisen ? iban : null,
			bic: f.bic,
			empfaenger: f.empfaenger,
			zweck: f.zweck,
			faellig: tag ? tag_gueltig(+tag[1], +tag[2], +tag[3]) : null
		};
	} catch {
		// Parserfehler können Ausschnitte der Rechnung enthalten.
		return null;
	}
}
