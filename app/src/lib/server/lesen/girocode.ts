/** EPC069-12. Nur eine SEPA-Überweisung mit festem Eurobetrag zählt. */
import jsQR from 'jsqr';
import type { Zahlung } from './erechnung';
import { iban_gueltig } from './text';

const zeichensaetze = ['', 'utf-8', 'iso-8859-1', 'iso-8859-2', 'iso-8859-4', 'iso-8859-5', 'iso-8859-7', 'iso-8859-10', 'iso-8859-15'];

export function girocode_lesen(daten: Uint8Array): Zahlung | null {
	if (daten.length > 331) return null;
	const anfang = String.fromCharCode(...daten).match(/^BCD\r?\n00[12]\r?\n([1-8])\r?\nSCT\r?\n/);
	if (!anfang) return null;
	let zeilen: string[];
	try {
		zeilen = new TextDecoder(zeichensaetze[+anfang[1]], { fatal: true }).decode(daten).split(/\r?\n/);
	} catch {
		return null;
	}
	if (zeilen.at(-1) === '') zeilen.pop();
	if (zeilen.length > 12 || zeilen.some((z) => /[\p{Cc}\p{Cf}]/u.test(z))) return null;
	const [, version, , , bic, empfaenger, iban, betrag, art, referenz, zweck, hinweis] = zeilen;
	if (!empfaenger?.trim() || empfaenger.length > 70 || !iban || !iban_gueltig(iban)) return null;
	if ((version === '001' || bic) && !/^[A-Z]{6}[A-Z0-9]{2}(?:[A-Z0-9]{3})?$/.test(bic)) return null;
	if (!/^EUR\d{1,9}(?:\.\d{1,2})?$/.test(betrag) || Number(betrag.slice(3)) <= 0) return null;
	if (art === 'DONA') return null; // Eine Spende ist freiwillig.
	if ((art && !/^[A-Z]{4}$/.test(art)) || (referenz && zweck) || referenz?.length > 35 || zweck?.length > 140 || hinweis?.length > 70) return null;
	return {
		zahlweise: 'ueberweisen', betrag: Number(betrag.slice(3)), waehrung: 'EUR', empfaenger: empfaenger.trim(),
		iban: iban.replace(/\s/g, '').toUpperCase(), bic: bic || null, zweck: referenz || zweck || null, faellig: null
	};
}

/** Ein zweiter QR-Code kann ein Link sein oder eine andere Überweisung.
 * Den erkannten Code abdecken und in demselben Bild weitersuchen. */
export function girocodes(bild: { data: Uint8ClampedArray; width: number; height: number }): Zahlung[] {
	const { data, width, height } = bild;
	const gefunden: Zahlung[] = [];
	for (let i = 0; i < 4; i++) {
		const qr = jsQR(data, width, height, { inversionAttempts: 'dontInvert' });
		if (!qr) break;
		const zahlung = girocode_lesen(Uint8Array.from(qr.binaryData));
		if (zahlung) gefunden.push(zahlung);
		const l = qr.location;
		const ecken = [l.topLeftCorner, l.topRightCorner, l.bottomLeftCorner, l.bottomRightCorner];
		const links = Math.max(0, Math.floor(Math.min(...ecken.map((p) => p.x))));
		const rechts = Math.min(width, Math.ceil(Math.max(...ecken.map((p) => p.x))));
		const oben = Math.max(0, Math.floor(Math.min(...ecken.map((p) => p.y))));
		const unten = Math.min(height, Math.ceil(Math.max(...ecken.map((p) => p.y))));
		for (let y = oben; y < unten; y++) data.fill(255, 4 * (y * width + links), 4 * (y * width + rechts));
	}
	return gefunden;
}
