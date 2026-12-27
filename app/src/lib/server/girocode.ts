/**
 * GiroCode (EPC069-12): eine Überweisung als QR-Code. Die Banking-App
 * füllt damit alles aus.
 */
import qrcode from 'qrcode-generator';

export type Ueberweisung = { empfaenger: string; iban: string; bic: string | null; betrag: number; zweck: string | null };

/** Mehr erlaubt der Standard nicht, sonst wird der Code größer als Fassung 13. Umlaute zählen doppelt. */
const HOECHSTENS_BYTES = 331;
const bytes = (s: string) => new TextEncoder().encode(s).length;

/** Der Inhalt, Zeile für Zeile wie im Standard. Fassung 002: Im Euroraum darf die BIC fehlen. */
export function girocode_text(u: Ueberweisung): string {
	// Ganze Zeichen: Ein halbes Emoji wäre keins, und die Banking-App läse Unsinn.
	const zeichen = (s: string, laenge: number) => [...s.replace(/\s+/g, ' ').trim()].slice(0, laenge);
	const zweck = zeichen(u.zweck ?? '', 140);
	const text = () => ['BCD', '002', '1', 'SCT', u.bic ?? '', zeichen(u.empfaenger, 70).join(''), u.iban.replace(/\s/g, ''), `EUR${u.betrag.toFixed(2)}`, '', '', zweck.join('')].join('\n');
	while (zweck.length && bytes(text()) > HOECHSTENS_BYTES) zweck.pop();
	return text();
}

/** Als Pfad in einem Raster von `n` × `n` Kästchen. `null`, wenn etwas fehlt, ohne das keine Banking-App ihn nimmt. */
export function girocode(u: Ueberweisung): { n: number; pfad: string } | null {
	if (!u.empfaenger.trim() || u.betrag < 0.01 || u.betrag > 999_999_999.99) return null;
	// Von Haus aus schreibt die Bibliothek nur ein Byte je Zeichen: Aus „Müller“ würde Unsinn.
	qrcode.stringToBytes = (s: string) => [...new TextEncoder().encode(s)];
	const q = qrcode(0, 'M');
	q.addData(girocode_text(u));
	q.make();
	const n = q.getModuleCount();
	let pfad = '';
	for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) pfad += `M${x} ${y}h1v1h-1z`;
	return { n, pfad };
}
