/**
 * Fotos und PDFs, die in die Ablage sollen. Ein Foto wird vorher so klein, wie
 * es die Texterkennung noch gut lesen kann: Ein iPhone macht zwölf Megapixel,
 * unterwegs dauerte das sonst Minuten.
 */
export type Blatt = { nr: number; name: string; daten: Blob; art: 'foto' | 'pdf'; bild: string | null };

/** Ein A4-Blatt mit 250 Punkten je Zoll. */
const KANTE = 2900;
const GUETE = 0.86;
/** Mehr nimmt der Server nicht an (start.sh, BODY_SIZE_LIMIT). */
export const HOECHSTENS_BYTES = 60_000_000;

class Hinzufuegen {
	offen = $state(false);
	blaetter = $state.raw<Blatt[]>([]);
	/** Wie viele Fotos gerade noch verkleinert werden. */
	laedt = $state(0);
	/** Unterwegs zum Server. So lange kommt nichts dazu, sonst ginge es still verloren. */
	sendet = $state(false);
	fehler = $state<string | null>(null);
	#nr = 0;
	/** Zählt jedes Leeren: Was davor noch verkleinert wurde, gehört nicht mehr dazu. */
	#mal = 0;
	/** Eine Auswahl nach der anderen. */
	#reihe = Promise.resolve();

	/** Liegt noch etwas da, geht es damit weiter. */
	beginnen(dateien: Iterable<File> = []) {
		this.offen = true;
		void this.dazu(dateien);
	}
	async dazu(dateien: Iterable<File>) {
		const l = [...dateien];
		if (!l.length) return;
		if (this.sendet) return void (this.fehler = 'Erst geht noch das Vorige hinaus.');
		this.fehler = null;
		const mal = this.#mal;
		this.laedt += l.length;
		// Auch was dazukommt, während noch Fotos verkleinert werden, steht dahinter: Sonst käme Seite 3 vor Seite 1.
		return (this.#reihe = this.#reihe.then(() => this.#einlesen(l, mal)));
	}
	async #einlesen(l: File[], mal: number) {
		for (const d of l) {
			if (this.#mal !== mal) return;
			const b = await einlesen(d).catch(() => null);
			if (this.#mal !== mal) return b?.bild ? URL.revokeObjectURL(b.bild) : undefined;
			this.laedt = Math.max(0, this.laedt - 1);
			if (b) this.blaetter = [...this.blaetter, { ...b, nr: ++this.#nr }];
			// HEIC vom iPhone liest am Rechner nur Safari.
			else this.fehler = /^image\/|\.hei[cf]$/i.test(d.type || d.name) ? `„${d.name}“ kann dieser Browser nicht öffnen.` : `„${d.name}“ kann Kvit nicht ablegen: nur PDFs und Fotos.`;
		}
	}
	weg(nr: number) {
		if (this.sendet) return;
		const b = this.blaetter.find((x) => x.nr === nr);
		if (b?.bild) URL.revokeObjectURL(b.bild);
		this.blaetter = this.blaetter.filter((x) => x.nr !== nr);
	}
	leeren() {
		for (const b of this.blaetter) if (b.bild) URL.revokeObjectURL(b.bild);
		this.#mal++;
		[this.blaetter, this.laedt, this.fehler] = [[], 0, null];
	}
	get bytes() {
		return this.blaetter.reduce((s, b) => s + b.daten.size, 0);
	}
	/** Alle Fotos zusammen sind ein Dokument, jedes PDF ist eins für sich. */
	get dokumente() {
		return this.blaetter.filter((b) => b.art === 'pdf').length + (this.blaetter.some((b) => b.art === 'foto') ? 1 : 0);
	}
}
export const hinzufuegen = new Hinzufuegen();

async function einlesen(d: File): Promise<Omit<Blatt, 'nr'>> {
	if (d.type === 'application/pdf' || /\.pdf$/i.test(d.name)) return { name: d.name, daten: d, art: 'pdf', bild: null };
	// Dreht das Foto so, wie es gehalten wurde. Und aus HEIC wird dabei JPEG, wo der Browser es lesen kann.
	const bild = await createImageBitmap(d, { imageOrientation: 'from-image' });
	const s = Math.min(1, KANTE / Math.max(bild.width, bild.height));
	const leinwand = document.createElement('canvas');
	[leinwand.width, leinwand.height] = [Math.round(bild.width * s), Math.round(bild.height * s)];
	const stift = leinwand.getContext('2d')!;
	// Durchsichtiges würde sonst schwarz.
	stift.fillStyle = '#fff';
	stift.fillRect(0, 0, leinwand.width, leinwand.height);
	stift.drawImage(bild, 0, 0, leinwand.width, leinwand.height);
	bild.close();
	const daten = await new Promise<Blob>((ja, nein) => leinwand.toBlob((b) => (b ? ja(b) : nein(new Error('leer'))), 'image/jpeg', GUETE));
	return { name: d.name, daten, art: 'foto', bild: URL.createObjectURL(daten) };
}
