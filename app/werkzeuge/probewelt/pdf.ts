/** Ein kleines PDF aus Textzeilen, gerade genug für Belege in der Probewelt. */
export type Zeile = { x: number; y: number; t: string; g?: number; fett?: boolean; rechts?: boolean };
export type Balken = { x: number; y: number; b: number; h: number; farbe: [number, number, number] };

/** Breite der Zeichen von Helvetica in Tausendsteln, für rechtsbündige Beträge. */
const BREIT: Record<string, number> = { ' ': 278, '.': 278, ',': 278, '€': 556, '-': 333, ':': 278 };
/** Beim Kassenbon ist jedes Zeichen gleich breit. */
const breite = (t: string, g: number, fest: boolean) => ([...t].reduce((s, z) => s + (fest ? 600 : (BREIT[z] ?? 556)), 0) * g) / 1000;

const maskiert = (t: string) =>
	Buffer.from([...t].map((z) => (z === '€' ? 0x80 : z === '„' ? 0x84 : z === '“' ? 0x93 : z.charCodeAt(0) & 0xff)))
		.toString('latin1')
		.replace(/([\\()])/g, '\\$1');

/** Maße in Punkt, von oben links gezählt. Ohne Angabe A4, für einen Kassenbon schmal und in Schreibmaschinenschrift. */
export function pdf(zeilen: Zeile[], balken: Balken[] = [], seite: { b: number; h: number; bon?: boolean } = { b: 595, h: 842 }): Uint8Array {
	const schrift = seite.bon ? 'Courier' : 'Helvetica';
	const inhalt = [
		...balken.map((b) => `${b.farbe.join(' ')} rg ${b.x} ${seite.h - b.y - b.h} ${b.b} ${b.h} re f`),
		'0.11 0.11 0.12 rg',
		...zeilen.map((z) => {
			const g = z.g ?? 10;
			return `BT /${z.fett ? 'F2' : 'F1'} ${g} Tf ${(z.rechts ? z.x - breite(z.t, g, !!seite.bon) : z.x).toFixed(1)} ${seite.h - z.y} Td (${maskiert(z.t)}) Tj ET`;
		})
	].join('\n');
	return aus_teilen([
		'<< /Type /Catalog /Pages 2 0 R >>',
		'<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
		'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + `${seite.b} ${seite.h}` + '] /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> /Contents 4 0 R >>',
		`<< /Length ${Buffer.byteLength(inhalt, 'latin1')} >>\nstream\n${inhalt}\nendstream`,
		`<< /Type /Font /Subtype /Type1 /BaseFont /${schrift} /Encoding /WinAnsiEncoding >>`,
		`<< /Type /Font /Subtype /Type1 /BaseFont /${schrift}-Bold /Encoding /WinAnsiEncoding >>`
	]);
}

/** Aus den Objekten der Reihe nach die Datei. Das erste ist der Katalog. */
export function aus_teilen(teile: string[]): Uint8Array {
	let aus = '%PDF-1.4\n';
	const ab: number[] = [];
	teile.forEach((t, i) => {
		ab.push(Buffer.byteLength(aus, 'latin1'));
		aus += `${i + 1} 0 obj\n${t}\nendobj\n`;
	});
	const xref = Buffer.byteLength(aus, 'latin1');
	aus += `xref\n0 ${teile.length + 1}\n0000000000 65535 f \n${ab.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${teile.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
	return Buffer.from(aus, 'latin1');
}
