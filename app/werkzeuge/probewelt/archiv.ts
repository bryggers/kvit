/**
 * Eine Ablage, wie sie in einem Haushalt über die Jahre zusammenkommt: rund
 * tausend Dokumente seit 1998, monatliche Rechnungen, Belege eines
 * Zahlungsdienstes, Rückzahlungen, Briefe, Zeugnisse, Lohn. Alles erfunden und
 * jedes Mal gleich, gerechnet vom heutigen Tag aus.
 */
import type { Dok, Welt } from './welt.ts';

/** Gewürfelt, aber bei jedem Start dasselbe. */
function wuerfel(saat: number) {
	let a = saat;
	return () => {
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

const euro = (x: number) => x.toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const iso = (d: Date) => d.toISOString().slice(0, 10);
const am = (j: number, m: number, t: number) => new Date(Date.UTC(j, m, Math.min(t, new Date(Date.UTC(j, m + 1, 0)).getUTCDate()), 12));
type Farbe = [number, number, number];

/** Was regelmäßig kommt. `ab` und `bis` sind Jahre, `preise` der Betrag ab einem Monat („2024-03“). */
type Reihe = { wer: string; art: string; titel: string; alle: number; tag: number; ab: string; bis?: string; preise: [string, number][]; themen?: string[]; farbe?: Farbe; besitzer?: number; schwankt?: number; dienst?: string };
const REIHEN: Reihe[] = [
	{ wer: 'NordNetz', art: 'Rechnung', titel: 'Rechnung Internet', alle: 1, tag: 4, ab: '2019-02', preise: [['2019-02', 34.95], ['2022-07', 39.95], ['2026-03', 43.85]], farbe: [0.04, 0.43, 0.74] },
	{ wer: 'Stadtwerke Musterdorf', art: 'Rechnung', titel: 'Abschlag Strom', alle: 1, tag: 15, ab: '2020-01', preise: [['2020-01', 74], ['2023-01', 112], ['2025-02', 98]], themen: ['Haus'], farbe: [0.85, 0.42, 0.05] },
	{ wer: 'Wolkenspeicher', art: 'Rechnung', titel: 'Monatsabo', alle: 1, tag: 25, ab: '2021-09', preise: [['2021-09', 2.99], ['2024-05', 5.99]], farbe: [0.29, 0.26, 0.69] },
	{ wer: 'Musikschule Musterdorf', art: 'Rechnung', titel: 'Unterricht Klavier', alle: 1, tag: 2, ab: '2023-09', preise: [['2023-09', 58], ['2025-09', 62]], themen: ['Mia'], farbe: [0.62, 0.13, 0.35] },
	{ wer: 'PayPal', art: 'Beleg', titel: 'Filmkiste', dienst: 'Filmkiste GmbH', alle: 1, tag: 10, ab: '2021-04', preise: [['2021-04', 9.99], ['2024-11', 12.99], ['2026-10', 13.99]], farbe: [0.04, 0.23, 0.51] },
	{ wer: 'PayPal', art: 'Beleg', titel: 'Klangwelle', dienst: 'Klangwelle AB', alle: 1, tag: 1, ab: '2020-06', preise: [['2020-06', 9.99], ['2025-08', 10.99]], farbe: [0.04, 0.23, 0.51] },
	{ wer: 'Muster AG', art: 'Lohnabrechnung', titel: 'Lohnabrechnung', alle: 1, tag: 28, ab: '2016-01', preise: [['2016-01', 2100], ['2024-01', 2540.18]], besitzer: 3, farbe: [0.78, 0.06, 0.18] },
	{ wer: 'Wasserverband Musterland', art: 'Rechnung', titel: 'Wasser und Abwasser', alle: 3, tag: 20, ab: '2020-03', preise: [['2020-03', 86.4], ['2024-03', 94.7]], themen: ['Haus'], farbe: [0.05, 0.52, 0.66] },
	{ wer: 'Gemeinde Musterdorf', art: 'Bescheid', titel: 'Bescheid über Grundabgaben', alle: 12, tag: 18, ab: '2019-01', preise: [['2019-01', 188.4], ['2025-01', 212.6]], themen: ['Haus'], farbe: [0.18, 0.18, 0.19] },
	{ wer: 'Tierversicherung Weser', art: 'Rechnung', titel: 'Jahresbeitrag', alle: 12, tag: 12, ab: '2020-11', preise: [['2020-11', 338.2], ['2023-11', 371.5], ['2025-11', 398]], themen: ['Katze'], farbe: [0.08, 0.22, 0.5] },
	{ wer: 'Nordlicht Versicherungen', art: 'Rechnung', titel: 'Haftpflicht Jahresbeitrag', alle: 12, tag: 3, ab: '2017-02', preise: [['2017-02', 74.9], ['2024-02', 86.4]], themen: ['Versicherung'], farbe: [0.13, 0.36, 0.27] },
	{ wer: 'Schornsteinfeger Lüders', art: 'Rechnung', titel: 'Überprüfung Kaminofen', alle: 12, tag: 21, ab: '2019-03', preise: [['2019-03', 31.8], ['2023-03', 38.2]], themen: ['Haus'], farbe: [0.18, 0.18, 0.19] },
	{ wer: 'TSV Musterdorf', art: 'Rechnung', titel: 'Vereinsbeitrag', alle: 12, tag: 6, ab: '2018-01', preise: [['2018-01', 120], ['2024-01', 144]], farbe: [0.18, 0.49, 0.31] },
	{ wer: 'Finanzamt Musterstadt', art: 'Bescheid', titel: 'Einkommensteuerbescheid', alle: 12, tag: 9, ab: '2014-06', preise: [], themen: ['Steuer'], farbe: [0.18, 0.18, 0.19] },
	{ wer: 'Krankenkasse Nordmeer', art: 'Brief', titel: 'Beitragsmitteilung', alle: 12, tag: 22, ab: '2012-12', preise: [], themen: ['Versicherung'], farbe: [0, 0.5, 0.55] },
	{ wer: 'Autohaus Becker', art: 'Rechnung', titel: 'Inspektion', alle: 12, tag: 14, ab: '2019-05', preise: [['2019-05', 312], ['2022-05', 389.2], ['2025-05', 431.7]], themen: ['Auto'], schwankt: 0.2, farbe: [0.35, 0.35, 0.38] }
];

/** Was hin und wieder kommt: Wer, Art, Titel, von bis Euro, wie oft im Jahr, ab und bis welches Jahr. */
type Lose = [wer: string, art: string, titel: string[], von: number, bis: number, oft: number, ab: number, bis_jahr: number, themen?: string[], farbe?: Farbe];
const LOSE: Lose[] = [
	['Schreibwaren Ahrens', 'Rechnung', ['Schulbedarf', 'Druckerpapier', 'Hefte und Stifte'], 8, 46, 3, 2019, 2026, [], [0.75, 0.35, 0.1]],
	['Buchhandlung am Markt', 'Rechnung', ['Schulbücher', 'Bestellung Bücher', 'Atlas'], 12, 88, 3, 2019, 2026, [], [0.42, 0.22, 0.12]],
	['Fahrrad Petersen', 'Rechnung', ['Reparatur Schaltung', 'Kinderfahrrad 20 Zoll', 'Neue Bremsen'], 29, 419, 1.4, 2019, 2026, ['Jonas'], [0.8, 0.1, 0.12]],
	['Möbelhaus Nordwind', 'Rechnung', ['Regal Eiche', 'Esstisch und Stühle', 'Lattenrost'], 79, 1290, 0.8, 2019, 2026, ['Haus'], [0.1, 0.1, 0.12]],
	['Gärtnerei Immengrün', 'Rechnung', ['Hecke und Rollrasen', 'Obstbäume', 'Rückschnitt'], 38, 640, 1.6, 2020, 2026, ['Haus'], [0.16, 0.5, 0.2]],
	['Tierärztin Petersen', 'Rechnung', ['Impfung Katze', 'Untersuchung Katze', 'Zahnbehandlung Katze'], 42, 318, 2.4, 2020, 2026, ['Katze'], [0.25, 0.55, 0.6]],
	['Zahnarztpraxis Sommer', 'Rechnung', ['Zahnreinigung', 'Behandlung', 'Kunststofffüllung'], 85, 260, 1.5, 2018, 2026, [], [0.1, 0.55, 0.75]],
	['Glanz & Gloria', 'Rechnung', ['Fensterreinigung'], 140, 180, 2, 2023, 2026, ['Haus'], [0.09, 0.64, 0.69]],
	['Elektro Janssen', 'Rechnung', ['Anschluss Wallbox', 'Lampen Terrasse', 'Prüfung Sicherungskasten'], 64, 980, 0.9, 2019, 2026, ['Haus'], [0.93, 0.68, 0.05]],
	['Optik Lindner', 'Rechnung', ['Brille', 'Gläser und Fassung'], 129, 520, 0.6, 2018, 2026, [], [0.2, 0.2, 0.45]],
	['Grundschule Musterdorf', 'Brief', ['Elternbrief', 'Einladung zum Elternabend', 'Klassenfahrt'], 0, 0, 4, 2022, 2026, ['Mia'], [0.2, 0.45, 0.75]],
	['Kita Regenbogen', 'Brief', ['Schließtage', 'Einladung zum Sommerfest', 'Essensgeld'], 0, 0, 4, 2021, 2026, ['Jonas'], [0.9, 0.5, 0.1]],
	['Architektin Brandt', 'Bauunterlage', ['Grundriss Erdgeschoss', 'Bauantrag', 'Statik', 'Ansichten'], 0, 0, 14, 2017, 2018, ['Hausbau'], [0.1, 0.1, 0.12]],
	['Baustoffe Hinrichs', 'Rechnung', ['Klinker', 'Estrich', 'Dämmung', 'Fliesen Bad'], 180, 4200, 11, 2018, 2018, ['Hausbau'], [0.65, 0.2, 0.1]],
	['Dachdeckerei Voß', 'Rechnung', ['Abschlagsrechnung Dach', 'Schlussrechnung Dach'], 3800, 9400, 2, 2018, 2018, ['Hausbau'], [0.5, 0.15, 0.1]],
	['Volksbank Musterland', 'Vertrag', ['Darlehensvertrag', 'Kontoeröffnung', 'Zinsvereinbarung'], 0, 0, 0.5, 2008, 2024, [], [0, 0.25, 0.55]],
	['Nordlicht Versicherungen', 'Versicherungsunterlage', ['Versicherungsschein Hausrat', 'Nachtrag Wohngebäude', 'Bedingungen Haftpflicht'], 0, 0, 0.8, 2010, 2026, ['Versicherung'], [0.13, 0.36, 0.27]],
	['Waschpark Technik', 'Anleitung', ['Bedienungsanleitung Waschmaschine', 'Bedienungsanleitung Trockner'], 0, 0, 0.4, 2019, 2025, ['Haus'], [0.3, 0.3, 0.35]],
	['Gymnasium Musterstadt', 'Zeugnis', ['Halbjahreszeugnis', 'Zeugnis'], 0, 0, 1.4, 1998, 2007, ['Zeugnis'], [0.18, 0.18, 0.19]],
	['Universität Musterstadt', 'Brief', ['Immatrikulation', 'Studienbescheinigung'], 0, 0, 1.5, 2007, 2012, ['Zeugnis'], [0.1, 0.25, 0.5]]
];

/** Käufe über den Zahlungsdienst. Bei jedem dritten schickt der Laden die Rechnung selbst noch einmal. */
const LAEDEN = ['Regenjacke24', 'Gartentraum GmbH', 'Kabelkiste', 'Spielzeugland GmbH', 'Teehaus Friesen', 'Leselicht', 'Werkzeug Brandes', 'Bahnfahrt', 'Pizzeria Napoli', 'Sportecke', 'Fotodruck Nord', 'Ersatzteil-Depot'];
/** Wovon es nur ein, zwei Papiere gibt. */
const EINZELNE: [string, string, string, string[]][] = [
	['Amtsgericht Musterstadt', 'Brief', 'Grundbuchauszug', ['Hausbau']], ['Notariat Krull', 'Vertrag', 'Kaufvertrag Grundstück', ['Hausbau']], ['Standesamt Musterdorf', 'Brief', 'Eheurkunde', []],
	['Klinikum Musterstadt', 'Brief', 'Entlassungsbericht', []], ['Kreisvolkshochschule', 'Brief', 'Teilnahme Spanisch', ['Zeugnis']], ['Fahrschule Vollgas', 'Brief', 'Ausbildungsnachweis', []],
	['Reisebüro Fernweh', 'Rechnung', 'Ferienwohnung Dänemark', []], ['Hebamme Clasen', 'Brief', 'Betreuungsvertrag', ['Mia']], ['Umzüge Sander', 'Rechnung', 'Umzug', ['Hausbau']], ['Küchenstudio Holm', 'Angebot', 'Angebot Küche', ['Hausbau']],
	['Kaminbau Tietjen', 'Angebot', 'Angebot Kaminofen', ['Hausbau']], ['Solar Nordwest', 'Angebot', 'Angebot Photovoltaik', ['Haus']], ['Solar Nordwest', 'Rechnung', 'Photovoltaikanlage', ['Haus']], ['Handwerkskammer', 'Brief', 'Meisterbrief', ['Zeugnis']],
	['Zulassungsstelle Musterland', 'Bescheid', 'Zulassung', ['Auto']], ['Reifen Kröger', 'Rechnung', 'Winterreifen', ['Auto']], ['Orthopädie am Park', 'Rechnung', 'Einlagen', []], ['Schwimmbad Musterdorf', 'Beleg', 'Seepferdchen', ['Mia']]
];

export function archiv(w: Welt) {
	const z = wuerfel(20261227);
	const heute = new Date();
	const THEMEN = ['Haus', 'Hausbau', 'Auto', 'Katze', 'Mia', 'Jonas', 'Steuer', 'Versicherung', 'Zeugnis', 'Rechnung'];
	for (const name of THEMEN) w.themen.push({ id: w.themen.length + 10, name });
	for (const name of ['Bauunterlage', 'Zeugnis', 'Anleitung']) w.arten.push({ id: w.arten.length + 1, name });
	w.felder.push({ id: w.felder.length + 1, name: 'Betrag', data_type: 'monetary' });
	const feld = w.felder.at(-1)!.id;
	const thema = (n: string) => w.themen.find((t) => t.name === n)!.id;
	const alle: (Partial<Dok> & { title: string; content: string; absender: string; art: string })[] = [];

	type Papier = { wer: string; art: string; titel: string; tag: Date; betrag?: number | null; themen?: string[]; farbe?: Farbe; besitzer?: number; text?: string; ohne_art?: boolean; seiten?: number };
	const legen = ({ wer, art, titel, tag, betrag = null, themen = [], farbe, besitzer, text, seiten }: Papier) => {
		if (tag > heute) return;
		const datum = iso(tag);
		const nr = `${datum.slice(2, 4)}${String(Math.floor(z() * 9000) + 1000)}`;
		const geld = betrag === null || art === 'Lohnabrechnung' ? '' : ` (${euro(betrag)} €)`;
		const zeilen = text ?? (betrag === null ? 'Sehr geehrte Familie Muster,\nanbei erhalten Sie die Unterlagen.\nMit freundlichen Grüßen' : `${titel} ${euro(betrag / 1.19)} EUR\nzzgl. 19 % MwSt. ${euro(betrag - betrag / 1.19)} EUR\nGesamtbetrag ${euro(betrag)} EUR`);
		alle.push({
			absender: wer, art, title: `${wer}: ${titel}${geld}`, created: datum, added: `${datum}T09:00:00Z`, modified: `${datum}T09:00:00Z`, page_count: seiten ?? 1, owner: besitzer ?? null,
			tags: [...themen.map(thema), ...(art === 'Rechnung' ? [thema('Rechnung')] : [])],
			custom_fields: betrag === null || art === 'Lohnabrechnung' ? [] : [{ field: feld, value: `EUR${betrag.toFixed(2)}` }],
			content: `${wer}\n${art === 'Rechnung' ? `Rechnung ${nr}` : titel}\n${zeilen}`,
			...(farbe ? { farbe } : {})
		});
	};

	for (const r of REIHEN) {
		const [aj, am_] = r.ab.split('-').map(Number);
		for (let n = 0; ; n += r.alle) {
			const tag = am(aj, am_ - 1 + n, r.tag);
			if (tag > heute || (r.bis && iso(tag).slice(0, 7) > r.bis)) break;
			const preis = r.preise.findLast(([ab]) => ab <= iso(tag).slice(0, 7))?.[1] ?? null;
			const betrag = preis === null ? null : Math.round(preis * (r.schwankt ? 1 + (z() - 0.5) * r.schwankt : 1) * 100) / 100;
			const monat = new Intl.DateTimeFormat('de-DE', { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(tag);
			legen({
				wer: r.wer, art: r.art, titel: r.dienst ? r.dienst : r.alle === 1 ? `${r.titel} ${monat}` : `${r.titel} ${tag.getUTCFullYear()}`, tag, betrag, themen: r.themen, farbe: r.farbe, besitzer: r.besitzer,
				...(r.dienst ? { text: `Sie haben ${euro(betrag!)} EUR an ${r.dienst} gezahlt\nGesamtbetrag ${euro(betrag!)} EUR` } : r.art === 'Lohnabrechnung' ? { text: `Entgeltabrechnung ${monat}\nAuszahlung ${euro(betrag!)}` } : {})
			});
		}
	}
	for (const [wer, art, titel, von, bis, oft, ab, bis_jahr, themen = [], farbe] of LOSE) {
		for (let j = ab; j <= bis_jahr; j++) {
			for (let n = Math.floor(oft) + (z() < oft % 1 ? 1 : 0); n > 0; n--) {
				const betrag = bis ? Math.round((von + (bis - von) * z() ** 2) * 100) / 100 : null;
				legen({ wer, art, titel: titel[Math.floor(z() * titel.length)], tag: am(j, Math.floor(z() * 12), 1 + Math.floor(z() * 28)), betrag, themen, farbe, seiten: art === 'Vertrag' || art === 'Anleitung' ? 4 + Math.floor(z() * 20) : 1 + Math.floor(z() * 2) });
			}
		}
	}
	for (let j = 2019; j <= heute.getUTCFullYear(); j++) {
		for (let n = 0; n < 34; n++) {
			const laden = LAEDEN[Math.floor(z() * LAEDEN.length)];
			const betrag = Math.round((6 + 150 * z() ** 3) * 100) / 100;
			const tag = am(j, Math.floor(z() * 12), 1 + Math.floor(z() * 28));
			legen({ wer: 'PayPal', art: 'Beleg', titel: laden, tag, betrag, farbe: [0.04, 0.23, 0.51], text: `Sie haben ${euro(betrag)} EUR an ${laden} gezahlt\nGesamtbetrag ${euro(betrag)} EUR` });
			if (n % 3 === 0) legen({ wer: laden, art: 'Rechnung', titel: `Bestellung ${1000 + Math.floor(z() * 9000)}`, tag: new Date(tag.getTime() + Math.floor(z() * 3) * 864e5), betrag, farbe: [z() * 0.6, z() * 0.6, z() * 0.6] });
			if (n % 9 === 0) legen({ wer: 'PayPal', art: 'Beleg', titel: `Rückzahlung von ${laden}`, tag: new Date(tag.getTime() + 12 * 864e5), betrag, farbe: [0.04, 0.23, 0.51], text: `${laden} hat Ihnen ${euro(betrag)} EUR zurückgezahlt` });
		}
	}
	EINZELNE.forEach(([wer, art, titel, themen], i) => {
		const betrag = art === 'Rechnung' || art === 'Angebot' ? Math.round((60 + 900 * z()) * 100) / 100 : null;
		legen({ wer, art, titel, tag: am(2009 + ((i * 7) % 17), (i * 5) % 12, 3 + i), betrag, themen, seiten: art === 'Vertrag' ? 12 : 1 });
	});

	alle.sort((a, b) => a.created!.localeCompare(b.created!));
	for (const d of alle) w.ablegen({ original_file_name: 'scan.pdf', quelle: 'folder_consume', ...d });
	// Ohne Art und ohne Absender gibt es in jeder Ablage welche.
	// Ohne Typ liegen in Wirklichkeit Briefe und Zettel da, nichts mit einem Betrag.
	w.dokumente.filter((d) => d.owner === null && !d.custom_fields.length).forEach((d, i) => i % 7 === 3 && (d.document_type = null));
	w.dokumente.forEach((d, i) => i % 211 === 9 && d.owner === null && (d.correspondent = null));
}
