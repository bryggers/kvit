/**
 * Vom Fund zum Ergebnis. Hier entscheidet sich, ob etwas unter „Offen“
 * landet, deshalb wird nichts geraten: Was nicht im Dokument steht oder
 * nicht aufgeht, führt zu „bitte ansehen“, nicht zu einer Vermutung.
 */
import type { Zahlweise } from '#lib/dokument';
import { betrag_steht_da, davor, ibans_finden, iban_gueltig, jahr_richten, kennung, tag_gueltig, tag_steht_da, tage_dazu, tage_zwischen } from './text';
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
const BEZAHLT = /bereits bezahlt|bereits beglichen|dankend erhalten|betrag erhalten|zahlung \((?:paypal|ebay|klarna|kreditkarte)[^)]*\)|nicht überweisen|amount paid|wurde(?:n)? mit (?:paypal|kreditkarte|klarna) bezahlt/i;
/** „Sollten Sie bereits bezahlt haben, betrachten Sie dieses Schreiben als gegenstandslos“ steht in fast jeder Mahnung. Bezahlt ist damit nichts. */
const FALLS_BEZAHLT = /(?:\b(?:sollten?|falls|sofern|wenn|haben sie)\b[^.!?]{0,120}\b|\bbei )(?:bereits|schon) (?:be|ge)(?:zahlt|glichen)/gi;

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

/** @param o.heute Der Tag, an dem der Beleg zu Kvit kam. */
export function pruefen(fund: Rohfund, text: string, o: { tag: string; heute: string; gelesenMit: string }): Gelesen {
	const zweifel: string[] = [];
	let zahlweise: Zahlweise = fund.zahlweise;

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
		// Als Belegdatum nimmt Paperless manchmal ein altes aus dem Text, etwa das des Vertrags. Dann zählt, wann der Beleg kam.
		const danach = (tag: string, hoechstens = 400) => [o.tag, o.heute].some((ab) => tage_zwischen(ab, tag) >= -3 && tage_zwischen(ab, tag) <= hoechstens);
		const gelesen = tag_gueltig(j, m, t);
		// Nur für einen Tag bald nach dem Beleg: „war bis 1. Dezember zu zahlen“ meint nicht den nächsten.
		const tag = gelesen && jahr_richten(text, gelesen, (x) => danach(x, 60));
		if (tag && tag_steht_da(text, tag) && danach(tag)) faellig = tag;
		else zweifel.push('Die gelesene Frist passt nicht zum Dokument.');
	} else if (fund.frist_tage !== null && fund.frist_tage !== undefined && fund.frist_tage >= 0 && fund.frist_tage <= 120) {
		// „Zahlbar sofort“ zählt ab dem Tag, an dem der Beleg hier ankam. Mit der Post ist er Tage unterwegs.
		faellig = fund.frist_tage === 0 && o.heute > o.tag ? o.heute : tage_dazu(o.tag, fund.frist_tage);
	}

	// Widerspricht der Text, gewinnt keiner von beiden: Ein Mensch sieht nach.
	if (zahlweise === 'ueberweisen' && ABBUCHUNG.test(text) && !/überweisen sie|überweisung/i.test(fund.wortlaut.zahlung ?? '')) {
		zweifel.push('Im Dokument ist auch von einer Lastschrift die Rede.');
		zahlweise = 'unklar';
	}
	if (zahlweise === 'ueberweisen' && BEZAHLT.test(text.replace(FALLS_BEZAHLT, ''))) {
		zweifel.push('Im Dokument steht auch, dass schon bezahlt ist.');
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

	// Eine BIC braucht die Überweisung im Inland nicht. Eine falsche weist die Bank ab.
	const bic = fund.bic?.replace(/\s/g, '').toUpperCase() ?? '';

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
		bic: zahlweise === 'ueberweisen' && /^[A-Z]{6}[A-Z0-9]{2}(?:[A-Z0-9]{3})?$/.test(bic) && kennung(text).includes(bic) ? bic : null,
		zweck: zahlweise === 'ueberweisen' ? zweck : null,
		zweifel,
		markieren,
		gelesenMit: o.gelesenMit
	};
}
