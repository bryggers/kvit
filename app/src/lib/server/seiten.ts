/**
 * Seiten eines Dokuments als Bild, und wo auf ihnen etwas steht.
 *
 * Paperless hebt zu jedem Scan eine durchsuchbare PDF-Fassung auf. Daraus
 * zeichnet Kvit die Seiten (pdf.js) und sucht die Textstellen, die es
 * gelesen hat, um sie gelb zu markieren. Findet es eine nicht, fehlt eben
 * die Markierung, mehr nicht.
 */
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { createCanvas, loadImage, type Canvas } from '@napi-rs/canvas';
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import { gefaltet } from '#lib/ablage';
import type { Stelle } from '#lib/dokument';
import { bildtyp } from './bildtyp';
import { miniatur, vorschau, type Datei } from './paperless';
import type { Bild } from './lesen/bon';
import type { Gelesen } from './lesen/typen';

/** So viele Seiten sieht Kvit höchstens durch. */
const SUCHSEITEN = 6;

/* ------------------------------------------------------------------ */
/* Öffnen                                                              */
/* ------------------------------------------------------------------ */

type Offen = { art: 'pdf'; pdf: PDFDocumentProxy } | { art: 'bild'; daten: Uint8Array; typ: string };

/** Textdateien und anderes, wovon Paperless keine PDF-Fassung hat: Seine Miniatur zeigt wenigstens, wie es anfängt. */
async function als_miniatur(id: number): Promise<Datei | null> {
	const m = await miniatur(id);
	return bildtyp(m.art) ? m : null;
}

/** Ein kleiner Zwischenspeicher: der älteste Eintrag geht zuerst. Was scheitert, bleibt nicht hängen. */
class Speicher<K, T> {
	#inhalt = new Map<K, Promise<T>>();
	constructor(
		private grenze: number,
		private weg: (x: Promise<T>) => void = () => {}
	) {}
	holen(k: K, neu: () => Promise<T>): Promise<T> {
		let x = this.#inhalt.get(k);
		if (x) this.#inhalt.delete(k);
		else {
			const frisch = (x = neu());
			frisch.catch(() => this.#inhalt.get(k) === frisch && this.#inhalt.delete(k));
		}
		this.#inhalt.set(k, x);
		for (const [alt, wert] of this.#inhalt) {
			if (this.#inhalt.size <= this.grenze) break;
			this.#inhalt.delete(alt);
			this.weg(wert);
		}
		return x;
	}
}

/**
 * Wie viele gerade an einer Datei arbeiten. Weggeräumt wird sie erst, wenn
 * es niemand mehr tut: Aus einer geschlossenen zeichnet pdf.js nichts mehr,
 * und wer sie gerade ansieht, bekäme statt der Seite einen Fehler.
 */
const arbeit = new WeakMap<Promise<Offen>, { zahl: number; weg: boolean }>();
const zaehler = (x: Promise<Offen>) => {
	let a = arbeit.get(x);
	if (!a) arbeit.set(x, (a = { zahl: 0, weg: false }));
	return a;
};
const schliessen = (x: Promise<Offen>) => void x.then((o) => (o.art === 'pdf' ? o.pdf.loadingTask.destroy() : undefined)).catch(() => undefined);

const offene = new Speicher<number, Offen>(6, (x) => {
	const a = zaehler(x);
	a.weg = true;
	if (a.zahl === 0) schliessen(x);
});
const bilder = new Speicher<string, Buffer>(60);

async function pdf_lesen(daten: Uint8Array): Promise<PDFDocumentProxy> {
	const { getDocument, VerbosityLevel } = await import('pdfjs-dist/legacy/build/pdf.mjs');
	const paket = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));
	return getDocument({
		data: daten,
		standardFontDataUrl: `${paket}/standard_fonts/`,
		cMapUrl: `${paket}/cmaps/`,
		wasmUrl: `${paket}/wasm/`,
		iccUrl: `${paket}/iccs/`,
		verbosity: VerbosityLevel.ERRORS,
		// Dokumente kommen auch per Mail von Fremden: keine Formulare mit eigenem Verhalten.
		enableXfa: false,
		// Ein PDF von 1 kB kann ein Bild mit 30 000 × 30 000 Punkten nennen, und beim Zeichnen wären das zehn Gigabyte. Ein A3-Blatt mit 600 dpi hat 70 Millionen, ein Foto vom Handy 50.
		maxImageSize: 75_000_000
	}).promise;
}

async function datei_oeffnen({ daten, art }: Datei): Promise<Offen> {
	if (art === 'application/pdf') return { art: 'pdf', pdf: await pdf_lesen(daten) };
	return { art: 'bild', daten, typ: art };
}
const oeffnen = async (id: number): Promise<Offen> => datei_oeffnen(await vorschau(id));

/** Mit der geöffneten Datei arbeiten; so lange bleibt sie offen. */
async function mit_datei<T>(id: number, tun: (o: Offen) => Promise<T>): Promise<T> {
	const x = offene.holen(id, () => oeffnen(id));
	const a = zaehler(x);
	a.zahl++;
	try {
		return await tun(await x);
	} finally {
		if (--a.zahl === 0 && a.weg) schliessen(x);
	}
}

/** Ein Vertrag mit allen Anlagen passt hinein. Die Bilder kommen erst beim Rollen, hier geht es nur um die Maße. */
export const HOECHSTENS_SEITEN = 500;

/** Höhe durch Breite je Seite. */
export const seiten_masse = (id: number): Promise<number[]> =>
	mit_datei(id, async (o) => {
		if (o.art !== 'pdf') return [];
		const aus: number[] = [];
		for (let i = 1; i <= Math.min(o.pdf.numPages, HOECHSTENS_SEITEN); i++) {
			const v = (await o.pdf.getPage(i)).getViewport({ scale: 1 });
			aus.push(v.height / v.width);
		}
		return aus;
	});

/** Höhe durch Breite der ersten Seite, und wie breit sie auf Papier ist. Ein Foto hat keine Millimeter. */
export type Seitenform = { verhaeltnis: number; breite_mm: number | null };
/** `null`: weder PDF noch Bild. */
export const seite_form = (id: number): Promise<Seitenform | null> =>
	mit_datei(id, async (o) => {
		if (o.art === 'pdf') {
			const v = (await o.pdf.getPage(1)).getViewport({ scale: 1 });
			return { verhaeltnis: v.height / v.width, breite_mm: (v.width / 72) * 25.4 };
		}
		if (!bildtyp(o.typ)) return null;
		const { width, height } = await loadImage(Buffer.from(o.daten));
		return { verhaeltnis: height / width, breite_mm: null };
	});

/* ------------------------------------------------------------------ */
/* Zeichnen                                                            */
/* ------------------------------------------------------------------ */

/** Länger darf eine Seite nicht brauchen, sonst kommt die nächste dran. */
const ZEICHNEN_MS = 30_000;

/** Eine Seite nach der anderen: Zehn A4-Blätter zugleich wären schnell hundert Megabyte. */
let reihe: Promise<unknown> = Promise.resolve();
function nacheinander<T>(tun: () => Promise<T>): Promise<T> {
	const p = reihe.then(() => {
		let uhr: NodeJS.Timeout;
		const zeit = new Promise<never>((_, nein) => (uhr = setTimeout(() => nein(new Error('Die Seite ließ sich nicht zeichnen.')), ZEICHNEN_MS)));
		return Promise.race([tun(), zeit]).finally(() => clearTimeout(uhr));
	});
	reihe = p.catch(() => undefined);
	return p;
}

/** Ein Kassenbon ist schmal und lang: WebP endet bei 16 383 Punkten, und der Speicher auch irgendwann. */
const HOECHSTENS_HOCH = 16_000;
const HOECHSTENS_PUNKTE = 24_000_000;
export const massstab = (b: number, h: number, breite: number) => Math.min(breite / b, HOECHSTENS_HOCH / h, Math.sqrt(HOECHSTENS_PUNKTE / (b * h)));

async function zeichnen(s: PDFPageProxy, breite: number): Promise<Canvas> {
	const v = s.getViewport({ scale: 1 });
	const ansicht = s.getViewport({ scale: massstab(v.width, v.height, breite) });
	const leinwand = createCanvas(Math.max(1, Math.round(ansicht.width)), Math.max(1, Math.round(ansicht.height)));
	await s.render({ canvas: leinwand as never, canvasContext: leinwand.getContext('2d') as never, viewport: ansicht, background: '#ffffff' }).promise;
	s.cleanup();
	return leinwand;
}

/** Das Original bleibt nur für das Lesen der Anlagen und der GiroCodes offen. */
export async function mit_original_pdf<T>(daten: Uint8Array, tun: (pdf: PDFDocumentProxy) => Promise<T>): Promise<T> {
	const pdf = await pdf_lesen(daten);
	try {
		return await tun(pdf);
	} finally {
		await pdf.loadingTask.destroy();
	}
}

/** Auch bei ungewöhnlich langen Seiten bleibt das Bild für die QR-Suche klein. */
export const fuer_qr = (pdf: PDFDocumentProxy, nummer: number) => nacheinander(async () => {
	const seite = await pdf.getPage(nummer);
	const v = seite.getViewport({ scale: 1 });
	const bild = await zeichnen(seite, Math.min(1400, 2000 * v.width / v.height));
	return bild.getContext('2d').getImageData(0, 0, bild.width, bild.height);
});

export const seite_als_bild = (id: number, seite: number, breite: number): Promise<{ daten: Uint8Array; art: string } | null> =>
	mit_datei(id, async (o) => {
		if (o.art === 'bild') return seite !== 1 ? null : bildtyp(o.typ) ? { daten: o.daten, art: o.typ } : als_miniatur(id);
		if (!Number.isInteger(seite) || seite < 1 || seite > o.pdf.numPages) return null;
		const daten = await bilder.holen(`${id}/${seite}/${breite}`, () =>
			nacheinander(async () => {
				return (await zeichnen(await o.pdf.getPage(seite), breite)).encode('webp', 82);
			})
		);
		return { daten, art: 'image/webp' };
	});

/* ------------------------------------------------------------------ */
/* Streifen für die KI                                                 */
/* ------------------------------------------------------------------ */

/**
 * So groß sieht die Claude-API ein Bild ungekürzt: höchstens 2576 Punkte lang und 4784 Kacheln zu 28 × 28. Einen Bon
 * von einem halben Meter verkleinerte sie auf unleserlich, deshalb kommt er in Streifen.
 */
const KACHEL = 28;
const KACHELN = 4784;
const KANTE = 2576;
/** Zwei Zeilen Thermodruck, damit keine zerschnitten auf beiden steht. */
const UEBERLAPP = 90;
/** Mehr als zwei Meter Bon hat niemand. */
const HOECHSTENS_STREIFEN = 10;
/** Beide Seiten von zwei Blättern. Hat ein Dokument mehr, ist es kein Bon (bons.ts). */
export const HOECHSTENS_BONSEITEN = 4;

/** Rund 12 Punkte je Millimeter, wie ein guter Scan. Ein Foto oder A4-Blatt, auf dem der Bon nur ein Teil ist, bekommt mehr. */
export const streifen_breite = (punkt: number) => Math.round(Math.min(2400, Math.max(1000, (punkt / 72) * 25.4 * 12.5)));

export function streifen_teilen(b: number, h: number): { y: number; h: number }[] {
	const hoch = Math.min(KANTE, Math.floor(KACHELN / Math.ceil(b / KACHEL)) * KACHEL);
	if (h <= hoch) return [{ y: 0, h }];
	const n = Math.ceil((h - UEBERLAPP) / (hoch - UEBERLAPP));
	const schritt = (h - UEBERLAPP) / n;
	return Array.from({ length: n }, (_, i) => ({ y: Math.round(i * schritt), h: Math.min(hoch, Math.ceil(schritt + UEBERLAPP), h - Math.round(i * schritt)) }));
}

async function schneiden(ganz: Canvas): Promise<Bild[]> {
	const aus: Bild[] = [];
	for (const { y, h } of streifen_teilen(ganz.width, ganz.height)) {
		const teil = createCanvas(ganz.width, h);
		teil.getContext('2d').drawImage(ganz, 0, y, ganz.width, h, 0, 0, ganz.width, h);
		aus.push({ daten: await teil.encode('webp', 85), art: 'image/webp' });
	}
	return aus;
}

async function streifen_von(o: Offen): Promise<Bild[]> {
	if (o.art === 'bild') {
		if (!bildtyp(o.typ)) return [];
		return nacheinander(async () => {
			const bild = await loadImage(Buffer.from(o.daten));
			const s = Math.min(1, massstab(bild.width, bild.height, 2400));
			const leinwand = createCanvas(Math.round(bild.width * s), Math.round(bild.height * s));
			leinwand.getContext('2d').drawImage(bild, 0, 0, leinwand.width, leinwand.height);
			return (await schneiden(leinwand)).slice(0, HOECHSTENS_STREIFEN);
		});
	}
	const aus: Bild[] = [];
	for (let i = 1; i <= Math.min(o.pdf.numPages, HOECHSTENS_BONSEITEN) && aus.length < HOECHSTENS_STREIFEN; i++) {
		aus.push(...(await nacheinander(async () => {
			const s = await o.pdf.getPage(i);
			return schneiden(await zeichnen(s, streifen_breite(s.getViewport({ scale: 1 }).width)));
		})));
	}
	return aus.slice(0, HOECHSTENS_STREIFEN);
}

/** Ein Dokument, wie die KI es am besten sieht: von oben nach unten in Streifen. */
export const streifen = (id: number): Promise<Bild[]> => mit_datei(id, streifen_von);
/** Dasselbe für eine Datei, die nicht in Paperless liegt (werkzeuge/lesen-pruefen/bons.ts). */
export const streifen_aus = async (d: Datei): Promise<Bild[]> => streifen_von(await datei_oeffnen(d));

/* ------------------------------------------------------------------ */
/* Textstellen finden                                                  */
/* ------------------------------------------------------------------ */

export type Lauf = { text: string; x: number; y: number; b: number; h: number };

/** Leerraum setzen Texterkennung und PDF verschieden, deshalb zählt er beim Suchen nicht. */
const eng = (s: string, klein: (s: string) => string) => klein(s.replace(/\s+/g, ''));

type Zeichen = { lauf: number; stelle: number };

/**
 * Sucht `gesucht` in den Textläufen einer Seite. Gibt je Fund die
 * Rechtecke zurück, eines je Zeile. `davor` sind die Zeichen vor dem Fund.
 * `klein` sagt, welche Buchstaben als gleich gelten.
 */
export function suchen(laeufe: Lauf[], gesucht: string, klein: (s: string) => string = (s) => s.toLowerCase()): { davor: string; rechtecke: Omit<Lauf, 'text'>[] }[] {
	const nadel = eng(gesucht, klein);
	if (nadel.length < 3) return [];
	let heu = '';
	const woher: Zeichen[] = [];
	laeufe.forEach((l, i) => {
		[...l.text].forEach((z, j) => {
			if (/\s/.test(z)) return;
			for (const k of klein(z)) {
				heu += k;
				woher.push({ lauf: i, stelle: j });
			}
		});
	});
	const aus: { davor: string; rechtecke: Omit<Lauf, 'text'>[] }[] = [];
	for (let ab = heu.indexOf(nadel); ab >= 0; ab = heu.indexOf(nadel, ab + nadel.length)) {
		const je_lauf = new Map<number, [number, number]>();
		for (const { lauf, stelle } of woher.slice(ab, ab + nadel.length)) {
			const s = je_lauf.get(lauf);
			je_lauf.set(lauf, s ? [Math.min(s[0], stelle), Math.max(s[1], stelle)] : [stelle, stelle]);
		}
		const zeilen: Omit<Lauf, 'text'>[] = [];
		for (const [i, [von, bis]] of je_lauf) {
			const l = laeufe[i];
			const n = [...l.text].length || 1;
			const r = { x: l.x + (l.b * von) / n, y: l.y, b: (l.b * (bis - von + 1)) / n, h: l.h };
			const vorige = zeilen.at(-1);
			// Gleiche Höhe und dicht daneben: Das ist dieselbe Zeile.
			if (vorige && Math.abs(vorige.y - r.y) < r.h * 0.5 && r.x - (vorige.x + vorige.b) < 0.08 && r.x >= vorige.x) {
				vorige.b = r.x + r.b - vorige.x;
				vorige.h = Math.max(vorige.h, r.h);
			} else zeilen.push(r);
		}
		aus.push({ davor: heu.slice(Math.max(0, ab - 70), ab), rechtecke: zeilen });
	}
	return aus;
}

/** Vor dem Endbetrag steht fast immer eins davon. */
const VOR_ENDBETRAG = /(?:gesamt|gesamtbetrag|summe|endbetrag|rechnungsbetrag|zahlbetrag|zuzahlen|brutto|offenerbetrag|total|paid)(?:eur|euro|inkl\.?mwst\.?|[^a-z]){0,40}$/;

async function laeufe_lesen(pdf: PDFDocumentProxy, seite: number): Promise<Lauf[]> {
	const s = await pdf.getPage(seite);
	const v = s.getViewport({ scale: 1 });
	const [a, b, c, d, e, f] = v.transform as number[];
	const inhalt = await s.getTextContent();
	const aus: Lauf[] = [];
	for (const i of inhalt.items) {
		if (!('str' in i) || !i.str.trim()) continue;
		const [, , m2, m3, m4, m5] = i.transform as number[];
		const hoehe = Math.hypot(m2, m3) || i.height;
		const x = a * m4 + c * m5 + e;
		const grund = b * m4 + d * m5 + f;
		aus.push({ text: i.str, x: x / v.width, y: (grund - hoehe * 0.86) / v.height, b: i.width / v.width, h: (hoehe * 1.1) / v.height });
	}
	return aus;
}

const rund = (x: number) => Math.round(x * 10_000) / 10_000;

export async function stellen_finden(id: number, markieren: Gelesen['markieren']): Promise<Stelle[]> {
	if (markieren.length === 0) return [];
	const seiten = await mit_datei(id, async (o) => {
		const l: Lauf[][] = [];
		if (o.art === 'pdf') for (let i = 1; i <= Math.min(o.pdf.numPages, SUCHSEITEN); i++) l.push(await laeufe_lesen(o.pdf, i));
		return l;
	});
	const aus: Stelle[] = [];
	for (const { was, texte } of markieren) {
		let funde: { davor: string; rechtecke: Omit<Lauf, 'text'>[]; seite: number }[] = [];
		for (const text of texte) {
			funde = seiten.flatMap((l, i) => suchen(l, text).map((x) => ({ ...x, seite: i + 1 })));
			if (funde.length) break;
		}
		if (funde.length === 0) continue;
		// Derselbe Betrag steht oft mehrmals da; gemeint ist der hinter „Gesamt“.
		const treffer = was === 'betrag' ? (funde.find((x) => VOR_ENDBETRAG.test(x.davor)) ?? funde.at(-1)!) : funde[0];
		for (const r of treffer.rechtecke) aus.push({ was, seite: treffer.seite, x: rund(r.x), y: rund(r.y), b: rund(r.b), h: rund(r.h) });
	}
	// Steht die Frist im selben Satz wie die Zahlungsweise, genügt ein Strich mit dem Marker.
	const in_ = (a: Stelle, b: Stelle) => a.seite === b.seite && Math.abs(a.y - b.y) < b.h / 2 && a.x >= b.x - 0.004 && a.x + a.b <= b.x + b.b + 0.004;
	return aus.filter((a, i) => !aus.some((b, j) => i !== j && in_(a, b) && (!in_(b, a) || j < i)));
}

/** Länger wartet niemand auf gelbe Stellen, wenn er einen Treffer antippt. In einem dicken Vertrag bleibt es dann bei denen auf den ersten Seiten. */
const SUCHEN_MS = 1200;
/** Mehr auf einmal wäre nur noch bunt. */
const HOECHSTENS_STELLEN = 60;

/** Wo auf dem Papier steht, was jemand gesucht hat (server/suche.ts › suchworte). */
export async function gesuchte_stellen(id: number, worte: string[]): Promise<Stelle[]> {
	if (!worte.length) return [];
	const bis = Date.now() + SUCHEN_MS;
	return mit_datei(id, async (o) => {
		const aus: Stelle[] = [];
		if (o.art !== 'pdf') return aus;
		for (let i = 1; i <= Math.min(o.pdf.numPages, HOECHSTENS_SEITEN) && aus.length < HOECHSTENS_STELLEN && Date.now() < bis; i++) {
			const laeufe = await laeufe_lesen(o.pdf, i);
			for (const w of worte) for (const f of suchen(laeufe, w, gefaltet)) for (const r of f.rechtecke) aus.push({ was: 'suche', seite: i, x: rund(r.x), y: rund(r.y), b: rund(r.b), h: rund(r.h) });
		}
		return aus;
	});
}
