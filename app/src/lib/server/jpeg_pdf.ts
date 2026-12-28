/**
 * Aus Fotos ein PDF, jedes eine Seite. Die Bilder gehen unverändert hinein,
 * JPEG kennt PDF von Haus aus. So bleibt ein mehrseitiger Brief, Blatt für
 * Blatt fotografiert, ein Dokument.
 */

export type Jpeg = { daten: Uint8Array; breite: number; hoehe: number; /** 1 = grau, 3 = Farbe, 4 = Druckfarben. */ farben: number };

/** Maße und Farben aus dem Kopf der Datei. `null`, wenn es kein JPEG ist oder mittendrin abbricht. */
export function jpeg_lesen(daten: Uint8Array): Jpeg | null {
	if (daten[0] !== 0xff || daten[1] !== 0xd8) return null;
	const zwei = (i: number) => (daten[i] << 8) | daten[i + 1];
	for (let i = 2; i + 9 < daten.length; ) {
		if (daten[i] !== 0xff) return null;
		const marke = daten[i + 1];
		// Füllbytes und Marken ohne Inhalt.
		if (marke === 0xff) {
			i++;
			continue;
		}
		if (marke === 0x01 || (marke >= 0xd0 && marke <= 0xd8)) {
			i += 2;
			continue;
		}
		// Der Rahmen: C0 bis CF, außer den Tabellen C4, C8 und CC.
		if (marke >= 0xc0 && marke <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marke)) {
			const [hoehe, breite, farben] = [zwei(i + 5), zwei(i + 7), daten[i + 9]];
			return hoehe && breite && [1, 3, 4].includes(farben) ? { daten, breite, hoehe, farben } : null;
		}
		i += 2 + zwei(i + 2);
	}
	return null;
}

/** So breit wie A4, in Punkt. Wie groß das Papier wirklich war, weiß ein Foto nicht. */
const A4 = 595;
const FARBRAUM: Record<number, string> = { 1: '/DeviceGray', 3: '/DeviceRGB', 4: '/DeviceCMYK' };

export function jpegs_als_pdf(bilder: Jpeg[]): Uint8Array {
	const text = new TextEncoder();
	const teile: Uint8Array[] = [];
	const ab: number[] = [];
	let laenge = 0;
	const dazu = (x: string | Uint8Array) => {
		const b = typeof x === 'string' ? text.encode(x) : x;
		teile.push(b);
		laenge += b.length;
	};
	const objekt = (...inhalt: (string | Uint8Array)[]) => {
		ab.push(laenge);
		dazu(`${ab.length} 0 obj\n`);
		for (const x of inhalt) dazu(x);
		dazu('\nendobj\n');
	};
	const zahl = (x: number) => String(Math.round(x * 100) / 100);

	dazu('%PDF-1.4\n%');
	dazu(new Uint8Array([0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
	objekt('<< /Type /Catalog /Pages 2 0 R >>');
	// Je Bild drei Objekte ab Nummer 3: Seite, Inhalt, Bild.
	objekt(`<< /Type /Pages /Count ${bilder.length} /Kids [${bilder.map((_, i) => `${3 + 3 * i} 0 R`).join(' ')}] >>`);
	bilder.forEach((b, i) => {
		const nr = 3 + 3 * i;
		// Quer fotografiert liegt das Blatt quer.
		const breit = b.breite > b.hoehe ? A4 * Math.SQRT2 : A4;
		const hoch = (breit * b.hoehe) / b.breite;
		const inhalt = `q ${zahl(breit)} 0 0 ${zahl(hoch)} 0 0 cm /B Do Q`;
		objekt(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${zahl(breit)} ${zahl(hoch)}] /Resources << /XObject << /B ${nr + 2} 0 R >> >> /Contents ${nr + 1} 0 R >>`);
		objekt(`<< /Length ${inhalt.length} >>\nstream\n${inhalt}\nendstream`);
		// Druckfarben schreibt fast jedes Programm umgekehrt hinein.
		const umkehren = b.farben === 4 ? ' /Decode [1 0 1 0 1 0 1 0]' : '';
		objekt(`<< /Type /XObject /Subtype /Image /Width ${b.breite} /Height ${b.hoehe} /ColorSpace ${FARBRAUM[b.farben]} /BitsPerComponent 8 /Filter /DCTDecode${umkehren} /Length ${b.daten.length} >>\nstream\n`, b.daten, '\nendstream');
	});
	const tabelle = laenge;
	dazu(`xref\n0 ${ab.length + 1}\n0000000000 65535 f \n${ab.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${ab.length + 1} /Root 1 0 R >>\nstartxref\n${tabelle}\n%%EOF\n`);
	const aus = new Uint8Array(laenge);
	let hier = 0;
	for (const t of teile) {
		aus.set(t, hier);
		hier += t.length;
	}
	return aus;
}
