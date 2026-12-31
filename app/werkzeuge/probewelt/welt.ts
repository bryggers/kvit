/**
 * Ein nachgebautes Paperless-ngx für Entwicklung und Tests, mit erfundenen
 * Belegen, dazu eine Attrappe der Claude-API (POST /v1/messages). Sie
 * kann nur, was Kvit benutzt. Namen, Beträge und IBANs sind ausgedacht.
 */
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { pdf, type Balken, type Zeile } from './pdf.ts';
import { styr_antwort, styr_bauen, type Styr } from './styr.ts';

export type Fund = Record<string, string | number | null>;
type BonZeile = { text: string; preis: number; art: 'ware' | 'anderes' | 'pfand' | 'rabatt' | 'storno'; anzahl: number; gewicht_kg: number | null; packung: string | null; name: string; bekannt: string | null };
export type BonFund = { kassenbon: boolean; laden: string | null; tag: string | null; uhrzeit: string | null; summe: number | null; waehrung: string | null; zeilen: BonZeile[] };
export type Dok = {
	id: number;
	title: string;
	correspondent: number | null;
	document_type: number | null;
	created: string;
	added: string;
	modified: string;
	tags: number[];
	owner: number | null;
	original_file_name: string;
	page_count: number;
	custom_fields: { field: number; value: unknown }[];
	content: string;
	/** Woher: Auslöser der Aufgabe in Paperless. */
	quelle: string;
	/** Was die Attrappe der KI dazu antwortet. */
	fund?: Fund;
	/** Und was sie auf dem Bild liest, wenn es ein Kassenbon ist. */
	bon?: BonFund;
	/** Was auf dem Papier steht, auch wenn die Texterkennung nichts davon fand. */
	gedruckt?: string;
	farbe: [number, number, number];
	/** Statt des gezeichneten PDFs, etwa eine Textdatei. */
	datei?: { art: string; inhalt: Uint8Array };
};

/** Der Tag in Berlin, `n` Tage weiter. In UTC wäre es dort kurz nach Mitternacht noch gestern. */
const tag = (n: number) => new Date(Date.parse(new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(new Date())) + n * 86_400_000).toISOString().slice(0, 10);
const deutsch = (iso: string) => iso.split('-').reverse().join('.');
export const LEER: Fund = { kurz: 'Dokument', zahlweise: 'keine', betrag: null, betrag_wortlaut: null, waehrung: null, zahlung_wortlaut: null, faellig: null, frist_tage: null, frist_wortlaut: null, empfaenger: null, iban: null, bic: null, zweck: null, antwort: null };

/** Gültige Prüfziffern, erfundene Konten bei einer Bank, die es nicht gibt. */
function iban(konto: string): string {
	const bban = `00000000${konto.padStart(10, '0')}`;
	const rest = BigInt(`${bban}131400`) % 97n;
	return `DE${String(98n - rest).padStart(2, '0')}${bban}`;
}
export const IBANS = { feger: iban('4711001'), glanz: iban('4711002'), tier: iban('4711003'), apotheke: iban('4711004') };
const schoen = (s: string) => s.replace(/(.{4})(?=.)/g, '$1 ');

export type Konto = {
	id: number;
	username: string;
	first_name?: string;
	last_name?: string;
	is_active?: boolean;
	is_superuser?: boolean;
	/** Rechte ohne Namen der App davor, wie Paperless sie am Konto führt. Ohne Angabe die üblichen. */
	user_permissions?: string[];
	/** Damit meldet man sich an, wenn OpenID Connect nicht eingerichtet ist. */
	passwort?: string;
	/** Zweiter Faktor: Diesen einen Code lässt die Probewelt gelten. */
	code?: string;
};

export type Welt = {
	dokumente: Dok[];
	absender: { id: number; name: string }[];
	arten: { id: number; name: string }[];
	felder: { id: number; name: string; data_type: string }[];
	/** Bei der ersten Einrichtung gibt es noch kein Posteingangs-Tag. */
	ohne_eingang?: boolean;
	/** Tags, ohne den für den Posteingang. */
	themen: { id: number; name: string }[];
	/** Gelöscht, aber noch zurückzuholen. */
	papierkorb: Dok[];
	/** Was jemand hochgeladen hat, je Aufgabe. `dokument` erst, wenn Paperless fertig ist. */
	hochgeladen: { aufgabe: string; name: string; bytes: number; dokument?: number; fehler?: string; /** Was Paperless sonst dazu sagt, etwa ein Duplikat. */ ergebnis?: Record<string, unknown> }[];
	/** So lange braucht Paperless zum Einlesen. */
	einlesen_ms: number;
	konten: Konto[];
	/** Der Token des Kontos „kvit“. Ohne Angabe gilt jeder. */
	token?: string;
	/** Was dieses Konto darf. Ohne Angabe ist es ein Superuser. */
	rechte?: string[];
	ki_laeuft: Set<number>;
	liest_ein: boolean;
	/** Was Paperless erst hinter seiner Warteschlange tut (`bulk_edit`). Ohne Angabe tut es das sofort. */
	schlange?: (() => void)[];
	/** Alles, was Kvit geändert hat, für die Tests. */
	aenderungen: string[];
	ki_anfragen: number;
	/** Womit die KI statt einer Antwort abwinkt: der Status dazu. */
	ki_stoerung?: (frage: { bilder: number; text: string }) => number | undefined;
	/** Steht unter derselben Adresse, wie auch die KI. */
	styr: Styr;
	gestoert: boolean;
	/** Einzelne Wege stören: der Status, mit dem Paperless darauf antwortet. */
	stoerung?: (weg: string, methode: string) => number | undefined;
	/** Läuft, wenn die Antwort feststeht und noch nicht angekommen ist, um Wettläufe nachzustellen. */
	unterwegs?: (weg: string, methode: string) => Promise<void> | void;
	ablegen(d: Partial<Dok> & { title: string; content: string; absender?: string; art?: string }): Dok;
};

const EINGANG = 2;

export function welt_bauen(): Welt {
	const w: Welt = {
		dokumente: [],
		absender: [],
		arten: ['Rechnung', 'Beleg', 'Brief', 'Bescheid', 'Lohnabrechnung', 'Angebot', 'Vertrag', 'Formular', 'Versicherungsunterlage'].map((name, i) => ({ id: i + 1, name })),
		felder: [],
		themen: [],
		papierkorb: [],
		hochgeladen: [],
		einlesen_ms: 0,
		konten: [
			{ id: 3, username: 'anna', first_name: 'Anna', last_name: 'Muster', passwort: 'probewelt' },
			{ id: 4, username: 'bo', first_name: 'Bo', last_name: 'Muster', passwort: 'probewelt' }
		],
		ki_laeuft: new Set(),
		liest_ein: false,
		aenderungen: [],
		ki_anfragen: 0,
		styr: styr_bauen(),
		gestoert: false,
		ablegen({ absender, art, ...d }) {
			let a = absender ? w.absender.find((x) => x.name === absender) : undefined;
			if (absender && !a) w.absender.push((a = { id: w.absender.length + 1, name: absender }));
			const jetzt = new Date().toISOString();
			const neu: Dok = {
				id: Math.max(0, ...w.dokumente.map((x) => x.id)) + 1,
				correspondent: a?.id ?? null,
				document_type: w.arten.find((x) => x.name === art)?.id ?? null,
				created: tag(0),
				added: jetzt,
				modified: jetzt,
				tags: w.ohne_eingang ? [] : [EINGANG],
				owner: null,
				original_file_name: 'beleg.pdf',
				page_count: 1,
				custom_fields: [],
				quelle: 'email_consume',
				farbe: [0.29, 0.26, 0.69],
				...d
			};
			w.dokumente.push(neu);
			return neu;
		}
	};
	return w;
}

/** Der Bestand zum Ausprobieren: ein paar Jahre Ablage. */
export function bestand(w: Welt) {
	const reihe: [string, string, string, number][] = [
		['NordNetz', 'Rechnung', 'Rechnung', 43.85],
		['PayPal', 'Beleg', 'Zahlung an Schreibwaren Ahrens', 12.4],
		['Stadtwerke Musterdorf', 'Rechnung', 'Abschlag Strom', 98],
		['Gemeinde Musterdorf', 'Bescheid', 'Bescheid über Grundabgaben', 212.6],
		['Autohaus Becker', 'Rechnung', 'Inspektion', 389.2]
	];
	for (let i = 90; i > 0; i--) {
		const [absender, art, titel, betrag] = reihe[i % reihe.length];
		const wert = `${(betrag + (i % 7)).toFixed(2).replace('.', ',')} €`;
		w.ablegen({ absender, art, title: `${absender}: ${titel} (${wert})`, created: tag(-9 * i - 12), added: `${tag(-9 * i - 11)}T09:00:00Z`, tags: [], content: `${absender}\n${titel}\nGesamtbetrag ${wert}\nVielen Dank für Ihren Auftrag.` });
	}
	// Der Betrag steht nur im Zusatzfeld, in fremder Währung im Titel, oder es gibt keinen.
	w.felder.push({ id: 1, name: 'Betrag', data_type: 'monetary' });
	w.ablegen({ absender: 'Wolkenspeicher', art: 'Rechnung', title: `Wolkenspeicher Rechnung Monatsabo ${deutsch(tag(-2))}`, created: tag(-2), added: `${tag(-1)}T09:00:00Z`, tags: [], custom_fields: [{ field: 1, value: 'EUR5.99' }], content: 'Wolkenspeicher\nRechnung\nMonatsabo 5,99 €\nGesamtbetrag 5,99 €' });
	w.ablegen({ absender: 'Bildarchiv Online', art: 'Rechnung', title: 'Bildarchiv Online: Jahresabo (57,83 $)', created: tag(-4), added: `${tag(-3)}T09:00:00Z`, tags: [], content: 'Bildarchiv Online\nInvoice\nAnnual plan $57.83\nTotal $57.83' });
	w.ablegen({ absender: 'Grundschule Musterdorf', art: 'Brief', title: 'Elternbrief Dezember', created: tag(-5), added: `${tag(-4)}T09:00:00Z`, tags: [], content: 'Grundschule Musterdorf\nLiebe Eltern,\nwir wünschen schöne Ferien.' });
	w.ablegen({ absender: 'Schornsteinfeger Lüders', art: 'Rechnung', title: 'Schornsteinfeger Lüders: Rechnung (38,20 €)', created: tag(-280), added: `${tag(-279)}T09:00:00Z`, tags: [], content: `Schornsteinfeger Lüders\nRechnung\nEndbetrag 38,20 €\nIBAN ${schoen(IBANS.feger)}` });
	w.ablegen({ absender: 'Glanz & Gloria', art: 'Rechnung', title: 'Glanz & Gloria: Rechnung (180,00 €)', created: tag(-200), added: `${tag(-199)}T09:00:00Z`, tags: [], content: `Glanz & Gloria\nEndbetrag 180,00 €\nIBAN ${schoen(IBANS.tier)}` });
}

/** Was heute und gestern dazukommt. Nach dem ersten Lauf von Kvit ablegen, sonst gilt es als alt. */
export function neues(w: Welt) {
	const vor = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
	w.ablegen({
		absender: 'Muster AG', art: 'Lohnabrechnung', title: 'Lohnabrechnung', created: tag(-2), added: vor(26), owner: 3, farbe: [0.78, 0.06, 0.18],
		content: 'Muster AG\nEntgeltabrechnung\nBruttolohn 3.900,00\nNettolohn 2.540,18\nAuszahlung 2.540,18'
	});
	const ausflug = tag(23);
	w.ablegen({
		absender: 'TSV Musterdorf', art: 'Brief', title: 'Einladung zum Ausflug', created: tag(-1), added: vor(25), quelle: 'folder_consume', farbe: [0.18, 0.49, 0.31],
		content: `TSV Musterdorf\nEinladung zum Ausflug\nLiebe Mitglieder,\nwir fahren zusammen in den Zoo.\nWer mitkommt, meldet sich bis zum ${deutsch(ausflug)} an.\nMit sportlichen Grüßen`,
		fund: { ...LEER, kurz: 'Einladung zum Ausflug', faellig: ausflug, frist_wortlaut: `bis zum ${deutsch(ausflug)} an`, antwort: 'Zum Ausflug anmelden' }
	});
	const frist = tag(10);
	w.ablegen({
		absender: 'Tierversicherung Weser', art: 'Versicherungsunterlage', title: 'Beitragsrechnung', created: tag(-3), added: vor(24.5), quelle: 'folder_consume', farbe: [0.08, 0.22, 0.5],
		content: `Tierversicherung Weser\nBeitragsrechnung 88-1204\nBeitrag für ein Jahr\nBitte überweisen Sie den Betrag auf unser Konto.\nGesamtbetrag 412,80 EUR bis zum ${deutsch(frist)}\nVerwendungszweck 88-1204\nIBAN ${schoen(IBANS.tier)}\nMöchten Sie am bequemen Lastschriftverfahren teilnehmen?`,
		fund: { ...LEER, kurz: 'Beitragsrechnung', zahlweise: 'ueberweisen', betrag: 412.8, betrag_wortlaut: '412,80 EUR', waehrung: 'EUR', zahlung_wortlaut: 'Bitte überweisen Sie den Betrag auf unser Konto.', faellig: frist, frist_wortlaut: `bis zum ${deutsch(frist)}`, empfaenger: 'Tierversicherung Weser', iban: IBANS.tier, zweck: '88-1204' }
	});
	w.ablegen({
		absender: 'Glanz & Gloria', art: 'Rechnung', title: 'Fensterreinigung', created: tag(-17), added: vor(24), quelle: 'folder_consume', farbe: [0.09, 0.64, 0.69],
		content: `Glanz & Gloria\nRechnung 0726-318\nFenster und Rahmen reinigen\nRechnungsbetrag 157,80 EUR\nBitte begleichen Sie den Betrag innerhalb 14 Tagen.\nIBAN ${schoen(IBANS.glanz)}`,
		fund: { ...LEER, kurz: 'Fensterreinigung', zahlweise: 'ueberweisen', betrag: 157.8, betrag_wortlaut: '157,80 EUR', waehrung: 'EUR', zahlung_wortlaut: 'Bitte begleichen Sie den Betrag innerhalb 14 Tagen.', frist_tage: 14, frist_wortlaut: 'innerhalb 14 Tagen', empfaenger: 'Glanz & Gloria', iban: IBANS.glanz, zweck: '0726-318' }
	});
	w.ablegen({
		absender: 'PayPal', art: 'Beleg', title: 'Beleg für Ihre Zahlung an Schreibwaren Ahrens', created: tag(0), added: vor(3), farbe: [0.04, 0.23, 0.51],
		content: 'PayPal\nSie haben 6,99 € EUR an Schreibwaren Ahrens gezahlt\nGesamtbetrag 6,99 € EUR'
	});
	w.ablegen({
		absender: 'NordNetz', art: 'Rechnung', title: 'NordNetz Rechnung R2026-5531', created: tag(0), added: vor(2), farbe: [0.04, 0.43, 0.74],
		content: 'NordNetz\nRechnung R2026-5531\nInternet 36,85 EUR\nUmsatzsteuer (Gesamt) 7,00 EUR\nRechnungsbetrag 43,85 EUR\nUnsere Forderung in Höhe von 43,85 EUR ziehen wir per SEPA-Lastschrift ein.'
	});
	w.ablegen({
		absender: 'Autohaus Becker', art: 'Angebot', title: 'Kostenvoranschlag Bremsen', created: tag(-1), added: vor(1), farbe: [0.35, 0.35, 0.38],
		content: 'Autohaus Becker\nKostenvoranschlag\nBremsen vorn erneuern\nVoraussichtlich 512,40 EUR\nGültig vier Wochen.',
		fund: { ...LEER, kurz: 'Kostenvoranschlag Bremsen', betrag: 512.4, betrag_wortlaut: '512,40 EUR', waehrung: 'EUR' }
	});
	w.ablegen({
		art: 'Beleg', title: 'Einkauf NordKauf', created: tag(0), added: vor(0.5), quelle: 'folder_consume',
		...kassenbon({
			laden: 'NordKauf',
			zeilen: [
				posten('H-MILCH 3,5% 1L', 2.3, 'Milch', { anzahl: 2, packung: '1 l' }),
				posten('NK SPAGHETTI 500G', 1.98, 'Spaghetti', { anzahl: 2, packung: '500 g' }),
				posten('NK TOMATEN GEHACKT', 2.37, 'Tomaten', { anzahl: 3 }),
				posten('EIER BODENHALT. 10ER', 2.49, 'Eier', { packung: '10 Stück' }),
				posten('RINDERHACK', 5.11, 'Hackfleisch', { gewicht_kg: 0.512 }),
				posten('MOEHREN LOSE', 1.29, 'Möhren', { gewicht_kg: 0.86 }),
				posten('BUTTER MILD 250G', 1.99, 'Butter', { packung: '250 g' }),
				posten('KNUSPERMUESLI NUSS', 3.49, 'Müsli', { packung: '750 g' }),
				posten('SPUELMITTEL ZITRONE', 1.19, 'Spülmittel'),
				posten('TULPEN BUNT', 2.99, 'Blumen', { art: 'anderes' }),
				posten('PAPIERTRAGETASCHE', 0.25, 'Tragetasche', { art: 'anderes' }),
				posten('APFELSCHORLE 6X1,5L', 4.14, 'Apfelschorle', { packung: '6 x 1,5 l' }),
				posten('PFAND', 1.5, 'Pfand', { art: 'pfand', anzahl: 6 }),
				posten('COUPON MUESLI', -0.5, 'Rabatt', { art: 'rabatt' })
			]
		})
	});
	w.ablegen({
		absender: 'Schornsteinfeger Lüders', art: 'Rechnung', title: 'Rechnung Feuerstätte', created: tag(-6), added: vor(0.1), farbe: [0.18, 0.18, 0.19],
		content: `Schornsteinfeger Lüders\nRechnung RE-2026-1187\nÜberprüfung Kaminofen 44,65 EUR\nzzgl. 19 % MwSt. 8,48 EUR\nRechnungsendbetrag 53,13 EUR\nZahlbar sofort nach Erhalt ohne Abzug.\nVerwendungszweck: RE-2026-1187\nIBAN ${schoen(IBANS.feger)}`,
		fund: { ...LEER, kurz: 'Rechnung', zahlweise: 'ueberweisen', betrag: 53.13, betrag_wortlaut: '53,13 EUR', waehrung: 'EUR', zahlung_wortlaut: 'Zahlbar sofort nach Erhalt ohne Abzug.', faellig: null, frist_tage: 6, frist_wortlaut: 'Zahlbar sofort nach Erhalt', empfaenger: 'Schornsteinfeger Lüders', iban: IBANS.feger, zweck: 'RE-2026-1187' }
	});
}

const komma = (x: number, stellen = 2) => x.toFixed(stellen).replace('.', ',');
/** Eine Zeile für `kassenbon()`: gedruckter Name, Preis, was es ist. */
export const posten = (text: string, preis: number, name: string, mehr: Partial<BonZeile> = {}): BonZeile => ({ text, preis, name, art: 'ware', anzahl: 1, gewicht_kg: null, packung: null, bekannt: name, ...mehr });

/** Ein erfundener Kassenbon: wie er gedruckt ist, und was die KI darauf liest. */
export function kassenbon(o: { laden: string; tag?: string; uhrzeit?: string; waehrung?: string; zeilen: BonZeile[]; summe?: number }): Pick<Dok, 'content' | 'gedruckt' | 'bon' | 'fund'> {
	const [wann, uhr] = [o.tag ?? tag(0), o.uhrzeit ?? '17:43'];
	const summe = o.summe ?? Math.round(o.zeilen.reduce((s, z) => s + z.preis, 0) * 100) / 100;
	const steuer = (z: BonZeile) => (z.art === 'ware' ? 'B' : 'A');
	const zeilen = o.zeilen.flatMap((z) => [
		`${z.text}|${komma(z.preis)} ${steuer(z)}`,
		...(z.gewicht_kg ? [`   ${komma(z.gewicht_kg, 3)} kg x ${komma(z.preis / z.gewicht_kg)} EUR/kg|`] : z.anzahl > 1 ? [`   ${z.anzahl} x ${komma(z.preis / z.anzahl)}|`] : [])
	]);
	const content = [o.laden, 'Deichstraße 4, 12345 Musterdorf', '', '|EUR', ...zeilen, '', `SUMME EUR|${komma(summe)}`, `Girocard|${komma(summe)}`, '', `Bon-Nr. 4711   Kasse 3`, `${deutsch(wann)}   ${uhr} Uhr`, '', 'Es bediente Sie: Frau Probst', 'Vielen Dank für Ihren Einkauf!'].join('\n');
	return {
		content,
		gedruckt: content,
		bon: { kassenbon: true, laden: o.laden, tag: wann, uhrzeit: uhr, summe, waehrung: o.waehrung ?? 'EUR', zeilen: o.zeilen },
		fund: { ...LEER, kurz: 'Einkauf', zahlweise: 'bezahlt', betrag: summe, betrag_wortlaut: komma(summe), waehrung: 'EUR', zahlung_wortlaut: 'Girocard' }
	};
}

/** Schmal und so lang, wie er sein muss. */
function bon_blatt(d: Dok): Uint8Array {
	const [kopf, ...rest] = (d.gedruckt ?? d.content).split('\n');
	const zeilen: Zeile[] = [{ x: 113 - kopf.length * 4.8, y: 34, t: kopf, g: 16, fett: true }];
	let y = 54;
	for (const t of rest) {
		const [links, rechts] = t.split('|');
		const mitte = rechts === undefined && !t.startsWith(' ');
		const [fett, g] = [t.startsWith('SUMME'), t.startsWith('SUMME') ? 11 : 7.6];
		zeilen.push({ x: mitte ? 113 - links.length * 2.28 : 12, y, t: links, g, fett });
		if (rechts) zeilen.push({ x: 215, y, t: rechts, g, fett, rechts: true });
		y += fett ? 15 : 10.5;
	}
	return pdf(zeilen, [], { b: 227, h: Math.round(y + 16), bon: true });
}

/** Der Text als Seite: Absender groß, Beträge am rechten Rand. */
export function blatt(d: Dok): Uint8Array {
	if (d.bon) return bon_blatt(d);
	const [kopf, ...rest] = d.content.split('\n');
	const zeilen: Zeile[] = [
		{ x: 92, y: 62, t: kopf, g: 17, fett: true },
		{ x: 56, y: 150, t: 'Familie Muster' },
		{ x: 56, y: 165, t: 'Musterweg 12' },
		{ x: 56, y: 180, t: '12345 Musterdorf' },
		{ x: 540, y: 150, t: `Datum ${deutsch(d.created)}`, rechts: true }
	];
	// Jeder Absender hat seinen Briefkopf: ein Zeichen links, ein Band oben oder ein Zeichen rechts.
	const kopfart = kopf.length % 3;
	const balken: Balken[] = kopfart === 1 ? [{ x: 0, y: 0, b: 595, h: 14, farbe: d.farbe }, { x: 56, y: 42, b: 26, h: 26, farbe: d.farbe }] : kopfart === 2 ? [{ x: 56, y: 42, b: 26, h: 26, farbe: d.farbe }, { x: 56, y: 92, b: 484, h: 1.5, farbe: d.farbe }] : [{ x: 56, y: 42, b: 26, h: 26, farbe: d.farbe }];
	let y = 260;
	for (const t of rest) {
		const iban_zeile = t.startsWith('IBAN');
		const m = iban_zeile ? null : t.match(/^(.*?)\s(\d[\d.]*,\d{2}(?: (?:EUR|€))?(?: EUR)?)$/);
		const fett = /betrag|^Rechnung |auszahlung/i.test(t);
		if (iban_zeile) zeilen.push({ x: 56, y: 780, t, g: 9 });
		else if (m) zeilen.push({ x: 56, y, t: m[1], fett, g: 11 }, { x: 540, y, t: m[2], fett, g: 11, rechts: true });
		else zeilen.push({ x: 56, y, t, fett: fett && t.length < 40, g: 11 });
		y += /betrag/i.test(t) ? 34 : 24;
	}
	return pdf(zeilen, balken);
}

/* ------------------------------------------------------------------ */

const lesen = async (r: IncomingMessage) => {
	const teile: Buffer[] = [];
	for await (const t of r) teile.push(t as Buffer);
	return Buffer.concat(teile).toString('utf8');
};

/** Mit einer Funktion lässt sich die Welt im laufenden Betrieb austauschen (Tests). `adresse` öffnet sie für Container, sonst hört sie nur auf diesem Rechner. */
export function welt_starten(welt: Welt | (() => Welt), port = 0, adresse = '127.0.0.1'): Promise<{ server: Server; url: string }> {
	const server = createServer((q, s) => {
		const w = typeof welt === 'function' ? welt() : welt;
		const gestoert = w.stoerung?.(q.url!, q.method!);
		void (gestoert ? Promise.resolve({ status: gestoert, art: undefined, inhalt: { detail: 'gestört' } }) : antworten(w, q)).then(
			async ({ status = 200, art = 'application/json', inhalt }) => {
				const fertig = art === 'application/json' ? JSON.stringify(inhalt) : (inhalt as Uint8Array);
				await w.unterwegs?.(q.url!, q.method!);
				s.writeHead(status, { 'content-type': art });
				s.end(fertig);
			},
			(f) => {
				console.error('[probewelt]', f);
				s.writeHead(500).end();
			}
		);
	});
	return new Promise((r) => server.listen(port, adresse, () => r({ server, url: `http://127.0.0.1:${(server.address() as { port: number }).port}` })));
}

/** Was ein gewöhnliches Konto in Paperless darf, so weit es Kvit etwas angeht. */
const RECHTE = ['view_uisettings', 'view_document'];
const konto_mit = (w: Welt, name: string, passwort: string) => w.konten.find((k) => k.username === name && k.passwort !== undefined && k.passwort === passwort && k.is_active !== false);

async function antworten(w: Welt, q: IncomingMessage): Promise<{ status?: number; art?: string; inhalt: unknown }> {
	const url = new URL(q.url!, 'http://x');
	const p = url.searchParams;
	const pfad = url.pathname;
	const nicht_da = { status: 404, inhalt: { detail: 'Not found.' } };

	if (pfad === '/v1/messages') {
		w.ki_anfragen++;
		const frage = JSON.parse(await lesen(q)) as { model: string; messages: { content: string | { type: string; text?: string }[] }[] };
		const { content } = frage.messages[0];
		const text = typeof content === 'string' ? content : (content.find((c) => c.type === 'text')?.text ?? '');
		const status = w.ki_stoerung?.({ bilder: typeof content === 'string' ? 0 : content.length - 1, text });
		if (status) return { status, inhalt: { type: 'error', error: { type: 'api_error', message: 'gestört' } } };
		const titel = text.match(/Titel laut Archiv: (.*)/)?.[1];
		const d = w.dokumente.findLast((d) => d.title === titel);
		// Bilder schickt Kvit nur, wenn es Kassenbons liest.
		const fund = typeof content === 'string' ? (d?.fund ?? LEER) : (d?.bon ?? { kassenbon: false, laden: null, tag: null, uhrzeit: null, summe: null, waehrung: null, zeilen: [] });
		return { inhalt: { id: 'msg_probe', type: 'message', role: 'assistant', model: frage.model, content: [{ type: 'text', text: JSON.stringify(fund) }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 900, output_tokens: 160 } } };
	}
	if (pfad.startsWith('/api/v1/')) {
		const roh = await lesen(q);
		return styr_antwort(w.styr, q.method!, pfad, q.headers.authorization?.replace(/^Bearer /, '') ?? null, roh ? JSON.parse(roh) : {});
	}
	if (w.gestoert) return { status: 503, inhalt: { detail: 'gestört' } };
	if (pfad === '/api/token/') {
		const a = JSON.parse(await lesen(q)) as { username: string; password: string; code?: string };
		const k = konto_mit(w, a.username, a.password);
		const falsch = !k ? 'Unable to log in with provided credentials.' : !k.code || a.code === k.code ? null : a.code ? 'Invalid MFA code' : 'MFA code is required';
		return falsch ? { status: 400, inhalt: { non_field_errors: [falsch] } } : { inhalt: { token: `konto-${k!.id}` } };
	}
	const [weise, wert = ''] = (q.headers.authorization ?? '').split(' ');
	let wer: Konto | undefined;
	if (weise === 'Basic') {
		const [name, ...rest] = Buffer.from(wert, 'base64').toString('utf8').split(':');
		wer = konto_mit(w, name, rest.join(':'));
		if (!wer || wer.code) return { status: 401, inhalt: { detail: wer ? 'MFA required' : 'Invalid username/password.' } };
	} else if (weise !== 'Token') return { status: 401, inhalt: { detail: 'Token fehlt' } };
	else wer = w.konten.find((k) => wert === `konto-${k.id}`);
	if (weise === 'Token' && !wer && w.token !== undefined && wert !== w.token) return { status: 401, inhalt: { detail: 'Invalid token.' } };
	/** Was anderen gehört, sieht nur ein Superuser. */
	// Auch Kvits eigenes Konto (`wer` fehlt) sieht ohne Superuser nur, was niemandem gehört.
	const zu_sehen = (wer ? !wer.is_superuser : w.rechte) ? w.dokumente.filter((d) => d.owner === null || d.owner === (wer?.id ?? 1)) : w.dokumente;
	if (pfad === '/api/ui_settings/') {
		if (!wer) return { inhalt: { user: { id: 1, username: 'kvit', is_superuser: !w.rechte }, permissions: w.rechte ?? RECHTE } };
		const { id, username, first_name, last_name, is_superuser = false, user_permissions = RECHTE } = wer;
		if (!user_permissions.includes('view_uisettings')) return { status: 403, inhalt: { detail: 'You do not have permission to perform this action.' } };
		return { inhalt: { user: { id, username, is_superuser, ...(first_name ? { first_name } : {}), ...(last_name ? { last_name } : {}) }, permissions: user_permissions } };
	}

	const seiten = <T>(liste: T[]) => {
		const [nr, je] = [Number(p.get('page') ?? 1), Number(p.get('page_size') ?? 25)];
		return { inhalt: { count: liste.length, next: nr * je < liste.length ? 'mehr' : null, previous: null, results: liste.slice((nr - 1) * je, nr * je) } };
	};
	if (pfad === '/api/correspondents/') {
		if (q.method === 'POST') {
			const n = { id: w.absender.length + 1, name: (JSON.parse(await lesen(q)) as { name: string }).name };
			w.absender.push(n);
			w.aenderungen.push(`absender neu ${n.name}`);
			return { status: 201, inhalt: n };
		}
		return seiten(w.absender);
	}
	if (pfad === '/api/document_types/') return seiten(w.arten.map((a) => ({ ...a, document_count: w.dokumente.filter((d) => d.document_type === a.id).length })));
	if (pfad === '/api/users/') return seiten(w.konten.map(({ passwort: _p, code: _c, ...k }) => ({ is_active: true, is_superuser: false, user_permissions: RECHTE, inherited_permissions: [], ...k })));
	if (pfad === '/api/tags/') {
		if (q.method === 'POST') {
			const n = { id: Math.max(9, ...w.themen.map((t) => t.id)) + 1, name: (JSON.parse(await lesen(q)) as { name: string }).name };
			w.themen.push(n);
			w.aenderungen.push(`thema neu ${n.name}`);
			return { status: 201, inhalt: n };
		}
		const eingang = w.ohne_eingang ? [] : [{ id: EINGANG, name: 'Inbox', is_inbox_tag: true }];
		return seiten([...eingang, ...w.themen.map((t) => ({ ...t, is_inbox_tag: false }))]);
	}
	if (pfad === '/api/trash/' && q.method === 'POST') {
		const b = JSON.parse(await lesen(q)) as { documents: number[]; action: string };
		if (b.documents.some((id) => !w.papierkorb.some((d) => d.id === id))) return { status: 400, inhalt: { documents: ['Some documents do not exist.'] } };
		for (const d of w.papierkorb.filter((x) => b.documents.includes(x.id))) w.dokumente.push(d);
		w.papierkorb = w.papierkorb.filter((x) => !b.documents.includes(x.id));
		w.aenderungen.push(`${b.action} ${b.documents.join()}`);
		return { inhalt: { result: 'OK', doc_ids: b.documents } };
	}
	if (pfad === '/api/documents/post_document/' && q.method === 'POST') return hochladen(w, q);
	if (pfad === '/api/custom_fields/') {
		if (q.method === 'POST') {
			const n = { id: w.felder.length + 1, ...(JSON.parse(await lesen(q)) as { name: string; data_type: string }) };
			w.felder.push(n);
			w.aenderungen.push(`feld neu ${n.name}`);
			return { status: 201, inhalt: n };
		}
		return seiten(w.felder);
	}
	if (pfad === '/api/tasks/') {
		const [typ, status] = [p.get('task_type'), p.get('status')];
		const [aufgabe] = [p.get('task_id')];
		if (aufgabe) {
			const h = w.hochgeladen.find((x) => x.aufgabe === aufgabe);
			return seiten(h ? [{ task_id: h.aufgabe, task_type: 'consume_file', trigger_source: 'api_upload', status: h.fehler || h.ergebnis?.duplicate_of ? 'failure' : h.dokument || h.ergebnis ? 'success' : 'started', related_document_ids: h.dokument ? [h.dokument] : [], result_data: h.ergebnis ?? (h.dokument ? { document_id: h.dokument } : null) }] : []);
		}
		if (typ === 'apply_ai_suggestions') return seiten(status === 'pending' ? [...w.ki_laeuft].map((id) => ({ task_type: typ, trigger_source: 'manual', status, input_data: { document_id: id } })) : []);
		if (status !== 'success') return seiten(w.liest_ein && status === 'started' ? [{ task_type: typ, trigger_source: 'folder_consume', status }] : []);
		return seiten(w.dokumente.map((d) => ({ task_type: typ, trigger_source: d.quelle, status, result_data: { document_id: d.id } })));
	}
	if (pfad === '/api/documents/bulk_edit/') {
		const b = JSON.parse(await lesen(q)) as { documents: number[]; method: string; parameters: { tag?: number; add_custom_fields?: Record<string, unknown>; remove_custom_fields?: number[]; add_tags?: number[]; remove_tags?: number[]; document_type?: number; correspondent?: number } };
		const tun = () => {
			for (const id of b.documents) {
				const d = w.dokumente.find((x) => x.id === id);
				if (!d) continue;
				if (b.method === 'remove_tag') d.tags = d.tags.filter((t) => t !== b.parameters.tag);
				if (b.method === 'add_tag') d.tags = [...new Set([...d.tags, b.parameters.tag!])];
				if (b.method === 'modify_tags') d.tags = [...new Set([...d.tags, ...(b.parameters.add_tags ?? [])])].filter((t) => !b.parameters.remove_tags?.includes(t));
				if (b.method === 'set_document_type') d.document_type = b.parameters.document_type ?? null;
				if (b.method === 'set_correspondent') d.correspondent = b.parameters.correspondent ?? null;
				if (b.method === 'modify_custom_fields') {
					for (const [f, value] of Object.entries(b.parameters.add_custom_fields ?? {})) d.custom_fields = [...d.custom_fields.filter((x) => x.field !== Number(f)), { field: Number(f), value }];
					d.custom_fields = d.custom_fields.filter((x) => !b.parameters.remove_custom_fields?.includes(x.field));
				}
				w.aenderungen.push(`${b.method} ${id} ${JSON.stringify(b.parameters)}`);
			}
		};
		if (w.schlange) w.schlange.push(tun);
		else tun();
		return { inhalt: { result: 'OK' } };
	}
	const m = pfad.match(/^\/api\/documents\/(\d+)\/(preview\/|download\/|thumb\/)?$/);
	if (m) {
		const d = zu_sehen.find((x) => x.id === Number(m[1]));
		if (!d) return nicht_da;
		if (m[2] === 'preview/' || (m[2] === 'download/' && p.get('original') === 'true')) return d.datei ?? { art: 'application/pdf', inhalt: blatt(d) };
		if (m[2] === 'thumb/') return { art: 'image/webp', inhalt: await miniatur(d) };
		if (q.method === 'PATCH') {
			const a = JSON.parse(await lesen(q)) as Partial<Dok>;
			Object.assign(d, a);
			d.modified = new Date().toISOString();
			w.aenderungen.push(`patch ${d.id} ${JSON.stringify(a)}`);
		}
		if (q.method === 'DELETE') {
			w.dokumente = w.dokumente.filter((x) => x !== d);
			w.papierkorb.push(d);
			w.aenderungen.push(`papierkorb ${d.id}`);
			return { status: 200, inhalt: {} };
		}
		return { inhalt: d };
	}
	if (pfad === '/api/documents/') {
		const zahlen = (n: string) => p.get(n)?.split(',').map(Number);
		let l = [...zu_sehen];
		const [ids, arten, fremde, von] = [zahlen('id__in'), zahlen('document_type__id__in'), zahlen('owner__id__none'), p.get('correspondent__id')];
		if (ids) l = l.filter((d) => ids.includes(d.id));
		if (arten) l = l.filter((d) => arten.includes(d.document_type ?? 0));
		if (fremde) l = l.filter((d) => !fremde.includes(d.owner ?? 0));
		if (von) l = l.filter((d) => d.correspondent === Number(von));
		if (p.get('is_in_inbox') === 'true') l = l.filter((d) => !w.ohne_eingang && d.tags.includes(EINGANG));
		const suche = p.get('query')?.toLowerCase();
		if (suche) l = l.filter((d) => `${d.title} ${d.content}`.toLowerCase().includes(suche));
		const text = p.get('text');
		if (text) l = l.filter((d) => gefaltet(text).split(/\s+/).every((t) => gefaltet(`${d.title} ${d.content}`).includes(t)));
		const ordnung = p.get('ordering');
		if (ordnung === 'id') l.sort((a, b) => a.id - b.id);
		else {
			const nach = ordnung === '-added' ? 'added' : ordnung === '-modified' ? 'modified' : 'created';
			l.sort((a, b) => b[nach].localeCompare(a[nach]) || b.id - a.id);
		}
		const aus = seiten(l);
		// Fassung 9 der Schnittstelle nennt alle Nummern dazu.
		if (/version=9/.test(q.headers.accept ?? '')) Object.assign(aus.inhalt, { all: l.map((d) => d.id) });
		return aus;
	}
	return nicht_da;
}

/** Wie die einfache Suche von Paperless: klein geschrieben und ohne Punkte über dem ä. */
const gefaltet = (s: string) => s.toLowerCase().replace(/ß/g, 'ss').normalize('NFD').replace(/\p{M}/gu, '');

/** Nimmt eine Datei an wie Paperless: Sie gehört danach dem Konto, das sie schickt. */
async function hochladen(w: Welt, q: IncomingMessage) {
	const teile: Buffer[] = [];
	for await (const t of q) teile.push(t as Buffer);
	const form = await new Response(Buffer.concat(teile), { headers: { 'content-type': q.headers['content-type']! } }).formData();
	const datei = form.get('document') as File;
	const h: Welt['hochgeladen'][number] = { aufgabe: crypto.randomUUID(), name: datei.name, bytes: datei.size };
	w.hochgeladen.push(h);
	w.aenderungen.push(`hochgeladen ${datei.name}`);
	const inhalt = new Uint8Array(await datei.arrayBuffer());
	setTimeout(() => {
		const d = w.ablegen({ title: datei.name.replace(/\.[^.]+$/, ''), content: 'Hochgeladen', original_file_name: datei.name, quelle: 'api_upload', owner: 1, datei: { art: 'application/pdf', inhalt } });
		h.dokument = d.id;
	}, w.einlesen_ms);
	return { inhalt: h.aufgabe };
}

const bilder = new Map<number, Buffer>();
async function miniatur(d: Dok): Promise<Buffer> {
	const da = bilder.get(d.id);
	if (da) return da;
	const [{ getDocument }, { createCanvas }, { createRequire }, { dirname }] = await Promise.all([import('pdfjs-dist/legacy/build/pdf.mjs'), import('@napi-rs/canvas'), import('node:module'), import('node:path')]);
	const paket = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));
	const s = await (await getDocument({ data: new Uint8Array(blatt(d)), standardFontDataUrl: `${paket}/standard_fonts/`, verbosity: 0 }).promise).getPage(1);
	const v = s.getViewport({ scale: 0.6 });
	const c = createCanvas(Math.round(v.width), Math.round(v.height));
	await s.render({ canvas: c as never, canvasContext: c.getContext('2d') as never, viewport: v, background: '#ffffff' }).promise;
	const b = await c.encode('webp', 80);
	bilder.set(d.id, b);
	return b;
}
