import { ist_rechnung } from '../arten';
import { original, type PlDokument } from '../paperless';
import { fuer_qr, mit_original_pdf } from '../seiten';
import { erechnung, type Zahlung } from './erechnung';
import { girocodes } from './girocode';
import { glatt, tage_finden } from './text';

type Fund = { zahlung: Zahlung; text: string; quelle: 'girocode' | 'erechnung' };

/** Der GiroCode hat kein Feld für die Frist. Nur einen ausdrücklich genannten Tag ergänzen. */
function fristen(text: string): string[] {
	const funde = text.matchAll(/\b(?:zahlbar bis(?: zum)?|fällig (?:am|bis)|zahlungsziel|due date)\s*:?\s*(\d{1,2}\.\s?\d{1,2}\.\s?\d{4}|\d{4}-\d{2}-\d{2})(?!\d)/gi);
	const tage = new Set([...funde].flatMap((f) => tage_finden(f[1])));
	return [...tage];
}

const im_text = (text: string) => /(?<!\p{L})(?:rechnung|eingangsrechnung|schlussrechnung|teilrechnung|invoice)(?!\p{L})/iu.test(text);

async function aus_pdf(daten: Uint8Array, rechnung: boolean, text: string): Promise<Fund | null> {
	return mit_original_pdf(daten, async (pdf) => {
		const anlagen = await pdf.getAttachments();
		const xml = [...(anlagen ?? [])].filter(([, a]) => /\.xml$/i.test(a.filename));
		// Keine Wahl zwischen mehreren Rechnungen. Eine unlesbare oder schon
		// ausgeglichene E-Rechnung darf ein QR-Code nicht wieder öffnen.
		if (xml.length > 1) return null;
		let anlage: Zahlung | null = null;
		if (xml.length) {
			const [id, a] = xml[0];
			const inhalt = a.content ?? (await pdf.getAttachmentContent(id));
			anlage = inhalt ? erechnung(inhalt) : null;
			if (!anlage) return null;
			if (anlage.zahlweise !== 'ueberweisen') return { zahlung: anlage, text, quelle: 'erechnung' };
		}
		const seiten = new Set([1, Math.min(2, pdf.numPages), pdf.numPages]);
		// Paperless hat manchmal keinen Text, obwohl die Schrift im PDF lesbar ist.
		if (!text) {
			const teile: string[] = [];
			for (const n of seiten) {
				const seite = await pdf.getPage(n);
				const inhalt = await seite.getTextContent();
				for (const t of inhalt.items) if ('str' in t) teile.push(t.str);
			}
			text = glatt(teile.join(' '));
		}
		// Auch Spendenbriefe tragen GiroCodes. Allein daraus entsteht keine Aufgabe.
		if (!anlage && ((!rechnung && !im_text(text)) || /\b(?:bitte spenden|spendenaufruf|freiwillige spende|please donate)\b/i.test(text))) return null;
		const codes: Zahlung[] = [];
		for (const n of seiten) codes.push(...girocodes(await fuer_qr(pdf, n)));
		const z = anlage ?? codes[0];
		if (!z || codes.some((c) => c.iban !== z.iban || c.betrag !== z.betrag || c.waehrung !== z.waehrung || (c.zweck && z.zweck && c.zweck !== z.zweck))) return null;
		const tage = fristen(text);
		if (tage.length > 1 || (anlage?.faellig && tage.length && tage[0] !== anlage.faellig)) return null;
		return anlage ? { zahlung: anlage, text, quelle: 'erechnung' } : { zahlung: { ...z, faellig: tage[0] ?? null }, text, quelle: 'girocode' };
	});
}

/** Nur wenn keine KI eingerichtet ist. Das Original aus Paperless kann ein
 * eigenständiges XML sein, auch wenn Paperless bereits ein PDF erzeugt hat. */
export async function strukturiert(d: PlDokument, art: string | null, text: string): Promise<Fund | null> {
	if (d.original_file_name && /\.[a-z0-9]+$/i.test(d.original_file_name) && !/\.(?:xml|pdf)$/i.test(d.original_file_name)) return null;
	const daten = await original(d.id);
	if (!daten) return null;
	if (Buffer.from(daten.buffer, daten.byteOffset, Math.min(daten.length, 1024)).includes('%PDF-')) {
		const rechnung = ist_rechnung(art) || im_text(d.title);
		// Ein geschütztes oder defektes PDF bleibt beim bisherigen „bitte ansehen“.
		return aus_pdf(daten, rechnung, text).catch(() => null);
	}
	const zahlung = erechnung(daten);
	const tage = fristen(text);
	if (tage.length > 1 || (zahlung?.faellig && tage.length && tage[0] !== zahlung.faellig)) return null;
	return zahlung ? { zahlung, text, quelle: 'erechnung' } : null;
}
