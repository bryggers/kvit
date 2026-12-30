/**
 * Vom Fund zum Ergebnis. Hier entscheidet sich, ob etwas unter „Offen“
 * landet, deshalb wird nichts geraten: Was nicht im Dokument steht oder
 * nicht aufgeht, führt zu „bitte ansehen“, nicht zu einer Vermutung.
 */
import type { Zahlweise } from '#lib/dokument';
import type { Zahlung } from './erechnung';
import { betraege_finden, betrag_steht_da, davor, ibans_finden, iban_gueltig, jahr_richten, kennung, tag_gueltig, tag_steht_da, tage_dazu, tage_zwischen } from './text';
import type { Gelesen, Rohfund } from './typen';

/**
 * Wer alte Post einscannt, hat sie längst bezahlt. Ist ein Beleg beim
 * Ablegen älter als so viele Tage, kommt er nicht von selbst unter „Offen“,
 * außer er nennt eine Frist, die noch kommt.
 */
export const ALT_NACH_TAGEN = 45;
/** Gilt nicht mehr, sobald jemand den Beleg doch unter „Offen“ stellt. */
export const ZU_ALT = 'Der Beleg ist schon älter, deshalb steht er nicht unter „Offen“.';

/** Sätze, die eine Überweisung ausschließen, auch wenn der Fund etwas anderes sagt. Ein Punkt im Datum beendet keinen Satz. */
const ABBUCHUNG = /(?:ziehen|buchen|wird|werden|erfolgt)(?:[^.]|\.(?=\d)){0,90}(?:per|mittels|im|durch)?\s?(?:SEPA-)?Lastschrift[^.]{0,60}(?:ein|ab|abgebucht|eingezogen|zum Mandat|von (?:ihrem|deinem) Konto)|per SEPA-Lastschrift wird der (?:Rechnungs)?betrag/i;
const BEZAHLT = /bereits bezahlt|bereits beglichen|dankend erhalten|betrag erhalten|zahlung \((?:paypal|ebay|klarna|kreditkarte)[^)]{0,80}\)|nicht überweisen|amount paid|wurde(?:n)? mit (?:paypal|kreditkarte|klarna) bezahlt/i;
/** „Sollten Sie bereits bezahlt haben, betrachten Sie dieses Schreiben als gegenstandslos“ steht in fast jeder Mahnung. Bezahlt ist damit nichts. */
const FALLS_BEZAHLT = /(?:\b(?:sollten?|falls|sofern|wenn|haben sie)\b[^.!?]{0,120}\b|\bbei )(?:bereits|schon) (?:be|ge)(?:zahlt|glichen)/gi;

/** Das Dokument bittet selbst darum, dass jemand zahlt. */
const BITTET = /überweis|zahlungsziel|zahlbar (?:bis|innerhalb|innert|sofort|ohne|nach)|bitte (?:zahlen|begleichen)|(?:zu )?zahlen (?:sie )?bis/i;
/** Woran es im Text zu sehen wäre, dass es von selbst abgeht oder schon bezahlt ist. Weit gefasst: Hier geht es nur darum, ob überhaupt etwas dafür spricht. */
const SPRICHT_DAFUER: Partial<Record<Zahlweise, RegExp>> = {
	abbuchung: /lastschrift|mandat|ab(?:ge)?buch|buchen(?:[^.]|\.(?=\d)){0,80}konto\b[^.]{0,20} ab\b|einzug|einzieh|eingezogen|ziehen(?:[^.]|\.(?=\d)){0,80} ein\b|belast|dauerauftrag|direct debit|charged|betalingsservice/i,
	bezahlt: /bezahlt|beglichen|erhalten|erfolgt|verrechnet|ausgeglichen|vorkasse|sofortüberweisung|quittung|paypal|klarna|karte|girocard|maestro|visa|mastercard|apple pay|google pay|guthaben|\bbar\b|gegeben|paid|betalt/i
};

/**
 * Der Zweck darf zusammengesetzt sein („Kd-Nr 20817 Beleg-Nr 26-304“),
 * aber jede Nummer darin muss dastehen, und es muss eine geben. Eine
 * Postleitzahl ist keine.
 */
export function zweck_pruefen(roh: string | null | undefined, text: string): string | null {
	const zweck = roh?.replace(/\s+/g, ' ').trim();
	if (!zweck || /^(?:D|DE)?[\s-]?\d{5}$/.test(zweck)) return null;
	const nummern = zweck.split(/[\s,;:]+/).map(kennung).filter((x) => /\d{3}/.test(x));
	const eng = kennung(text);
	return nummern.length && nummern.every((x) => eng.includes(x)) ? zweck.slice(0, 140) : null;
}

/** Davor steht, dass es das Konto des Kunden ist, nicht das der Firma. */
const EIGENES_KONTO = /\bihr(?:e|em|er|es)?\s+(?:konto|bankverbindung|iban|bankkonto)|erstattung|gutschrift|mandat|lastschrift|abgebucht/i;

type Beleg = { tag: string; heute: string; gelesenMit: string };

/** Als Belegdatum nimmt Paperless manchmal ein altes aus dem Text, etwa das des Vertrags. Dann zählt auch der Eingang. */
const danach = (o: Beleg, tag: string, hoechstens = 400) => [o.tag, o.heute].some((ab) => {
	const tage = tage_zwischen(ab, tag);
	return tage >= -3 && tage <= hoechstens;
});

/** XML und GiroCode belegen ihre Felder selbst, auch bei leerer Texterkennung.
 * Ein Widerspruch im sichtbaren Text sperrt die Überweisung. */
export function zahlung_pruefen(z: Zahlung, text: string, o: Beleg): Gelesen {
	const zweifel: string[] = [];
	const iban = z.iban;
	const konten = ibans_finden(text);
	const betraege = betraege_finden(text);
	const konto_passt = !konten.length || (iban && konten.includes(iban) && !EIGENES_KONTO.test(davor(text, iban)));
	// Eine gleich hohe Einzelposition genügt nicht, wenn ein anderer Zahlbetrag dasteht.
	const offen = betraege.flatMap((b) => {
		const davor = text.slice(Math.max(0, b.ab - 48), b.ab);
		const m = /(?:zahlbetrag|offener betrag|zu zahlen|amount due)\s*:?\s*(EUR|Euro|€|[A-Z]{3})?\s*$/i.exec(davor);
		if (!m) return [];
		const danach = /^\s*(€|Euro\b|[A-Z]{3}\b)/.exec(text.slice(b.bis));
		const waehrung = m[1] ?? danach?.[1];
		return [{ wert: b.wert, waehrung: waehrung?.toUpperCase().replace(/^(?:€|EURO)$/, 'EUR') }];
	});
	const betrag_passt = offen.length
		? offen.every((b) => b.wert === z.betrag && (!b.waehrung || b.waehrung === z.waehrung))
		: !betraege.length || betrag_steht_da(text, z.betrag);
	const andere_zahlweise = /(?:zahlungs(?:art|weise|methode)|zahlart)\s*:?\s*(?:per |mit )?(?:(?:SEPA[- ])?Lastschrift|PayPal|Kreditkarte|Barzahlung)\b/i.test(text);
	let zahlweise = z.zahlweise;
	if (zahlweise === 'ueberweisen' && (!iban || !iban_gueltig(iban) || !konto_passt || !betrag_passt || andere_zahlweise)) {
		zahlweise = 'unklar';
		zweifel.push('Die Zahlungsdaten passen nicht zum Dokument.');
	}
	// Über einen GiroCode lässt sich ein anderer kleben.
	if (zahlweise === 'ueberweisen' && !konten.length) zweifel.push(`Die IBAN stammt aus ${o.gelesenMit.endsWith('girocode') ? 'dem GiroCode' : 'der E-Rechnung'}, im Text steht keine. Bitte vergleichen.`);
	const faellig = z.faellig && danach(o, z.faellig) ? z.faellig : null;
	const zweck = z.zweck && z.zweck.length <= 140 ? z.zweck : null;
	const fund: Rohfund = { ...z, kurz: 'Rechnung', zahlweise, wortlaut: { frist: faellig?.split('-').reverse().join('.') } };
	return abschliessen(fund, text, o, { betrag: betrag_passt ? z.betrag : null, iban, zweck, faellig, zweifel, bic: z.bic });
}

/** @param o.heute Der Tag, an dem der Beleg zu Kvit kam. */
export function pruefen(fund: Rohfund, text: string, o: Beleg): Gelesen {
	const zweifel: string[] = [];
	const zahlweise = fund.zahlweise;

	// Betrag: muss dastehen.
	let betrag = fund.betrag ?? null;
	if (betrag !== null && !(Number.isFinite(betrag) && betrag_steht_da(text, betrag))) {
		zweifel.push('Der gelesene Betrag steht so nicht im Dokument.');
		betrag = null;
	}
	if (betrag !== null) betrag = Math.abs(betrag);

	// IBAN: muss stimmen und dastehen. Genau eine gültige im Text genügt auch, wenn es nicht die des Kunden ist.
	const da = ibans_finden(text);
	const genannt = fund.iban?.replace(/\s/g, '').toUpperCase() || null;
	let iban = genannt && iban_gueltig(genannt) && da.includes(genannt) ? genannt : null;
	if (!iban && zahlweise === 'ueberweisen' && da.length === 1 && !EIGENES_KONTO.test(davor(text, da[0]))) iban = da[0];

	const zweck = zweck_pruefen(fund.zweck, text);

	// Frist: ein Tag, der dasteht, oder eine Zahl von Tagen ab dem Belegdatum.
	let faellig: string | null = null;
	if (fund.faellig) {
		const [j, m, t] = fund.faellig.split('-').map(Number);
		const gelesen = tag_gueltig(j, m, t);
		// Nur für einen Tag bald nach dem Beleg: „war bis 1. Dezember zu zahlen“ meint nicht den nächsten.
		const tag = gelesen && jahr_richten(text, gelesen, (x) => danach(o, x, 60));
		if (tag && tag_steht_da(text, tag) && danach(o, tag)) faellig = tag;
		else zweifel.push('Die gelesene Frist passt nicht zum Dokument.');
	} else if (fund.frist_tage !== null && fund.frist_tage !== undefined && fund.frist_tage >= 0 && fund.frist_tage <= 120) {
		// „Zahlbar sofort“ zählt ab dem Tag, an dem der Beleg hier ankam. Mit der Post ist er Tage unterwegs.
		faellig = fund.frist_tage === 0 && o.heute > o.tag ? o.heute : tage_dazu(o.tag, fund.frist_tage);
	}

	const bic = fund.bic?.replace(/\s/g, '').toUpperCase() ?? '';
	return abschliessen(fund, text, o, { betrag, iban, zweck, faellig, zweifel, bic: kennung(text).includes(bic) ? bic : null });
}

type Geprueft = Pick<Gelesen, 'betrag' | 'iban' | 'zweck' | 'faellig' | 'zweifel' | 'bic'>;

/** Für alle Wege gelten dieselben Regeln für bezahlte und alte Belege. */
function abschliessen(fund: Rohfund, text: string, o: Beleg, geprueft: Geprueft): Gelesen {
	const { betrag, iban, zweck, zweifel, bic } = geprueft;
	let { faellig } = geprueft;
	let zahlweise: Zahlweise = fund.zahlweise;
	// Widerspricht der Text, gewinnt keiner von beiden: Ein Mensch sieht nach.
	if (zahlweise === 'ueberweisen' && ABBUCHUNG.test(text) && !/überweisen sie|überweisung/i.test(fund.wortlaut.zahlung ?? '')) {
		zweifel.push('Im Dokument ist auch von einer Lastschrift die Rede.');
		zahlweise = 'unklar';
	}
	if (zahlweise === 'ueberweisen' && BEZAHLT.test(text.replace(FALLS_BEZAHLT, ''))) {
		zweifel.push('Im Dokument steht auch, dass schon bezahlt ist.');
		zahlweise = 'unklar';
	}
	// Umgekehrt genauso: Was Kvit für erledigt hält, sieht unter „Offen“ niemand mehr. Kleine Modelle behaupten es, ohne dass ein Wort davon dasteht.
	if (BITTET.test(text) && SPRICHT_DAFUER[zahlweise]?.test(text) === false) {
		zweifel.push(zahlweise === 'abbuchung' ? 'Von einer Abbuchung steht nichts im Dokument.' : 'Dass schon bezahlt ist, steht nicht im Dokument.');
		zahlweise = 'unklar';
	}
	if (zahlweise === 'ueberweisen' && betrag === null) zahlweise = 'unklar';

	let aufgabe: Gelesen['aufgabe'] = null;
	let aufgabeText: string | null = null;
	const sofort = !fund.faellig && fund.frist_tage === 0;
	const kommt_noch = faellig !== null && !sofort && faellig >= o.heute;
	const alt = tage_zwischen(o.tag, o.heute) > ALT_NACH_TAGEN && !kommt_noch;
	if (zahlweise === 'ueberweisen') {
		if (alt) zweifel.push(ZU_ALT);
		else aufgabe = 'ueberweisen';
		if (!iban) zweifel.push('Eine gültige IBAN war nicht zu lesen.');
	} else if (fund.antwort) {
		// Antworten nur mit einer Frist, die noch nicht lange vorbei ist. Sonst wäre jeder Werbebrief eine Aufgabe.
		if (faellig && tage_zwischen(o.heute, faellig) >= -7) {
			aufgabe = 'antworten';
			// Beim Ausflug mit Kostenbeitrag ist das Anmelden dran, nicht die offene Frage nach der Zahlung.
			if (zahlweise === 'unklar') zahlweise = 'keine';
			aufgabeText = fund.antwort.trim().replace(/\.$/, '').slice(0, 80);
		}
	}
	if (!aufgabe) faellig = zahlweise === 'ueberweisen' ? faellig : null;

	const markieren: Gelesen['markieren'] = [];
	const merken = (was: Gelesen['markieren'][number]['was'], ...texte: (string | null | undefined)[]) => {
		const da = texte.map((s) => s?.trim()).filter((s): s is string => !!s);
		if (da.length) markieren.push({ was, texte: da });
	};
	// Mal steht „53,13 EUR“ da, mal „EUR 53,13“, mal in einer Spalte nur die Zahl.
	if (betrag !== null) merken('betrag', fund.wortlaut.betrag, betrag.toLocaleString('de-DE', { minimumFractionDigits: 2 }), betrag.toFixed(2).replace('.', ','), betrag.toLocaleString('en-US', { minimumFractionDigits: 2 }));
	merken('zahlung', fund.wortlaut.zahlung);
	if (faellig) merken('frist', fund.wortlaut.frist);
	if (aufgabe === 'ueberweisen') {
		merken('zweck', zweck, ...(zweck?.split(/[\s,;]+/).filter((x) => /\d{4}/.test(x)) ?? []));
		merken('iban', iban);
	}

	return {
		kurz: fund.kurz.trim().replace(/\.$/, '').slice(0, 60) || 'Dokument',
		betrag,
		waehrung: /^[A-Z]{3}$/.test(fund.waehrung ?? '') ? fund.waehrung! : 'EUR',
		zahlweise,
		aufgabe,
		aufgabeText,
		faellig,
		empfaenger: zahlweise === 'ueberweisen' ? fund.empfaenger?.trim().slice(0, 70) || null : null,
		iban: zahlweise === 'ueberweisen' ? iban : null,
		bic: zahlweise === 'ueberweisen' && bic && /^[A-Z]{6}[A-Z0-9]{2}(?:[A-Z0-9]{3})?$/.test(bic) ? bic : null,
		zweck: zahlweise === 'ueberweisen' ? zweck : null,
		zweifel,
		markieren,
		gelesenMit: o.gelesenMit
	};
}
