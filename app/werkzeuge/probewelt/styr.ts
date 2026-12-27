/**
 * Ein nachgebautes Styr, so viel, wie Kvit davon sieht: Es sagt, was es kann, nimmt Kvit an und
 * räumt Kassenbons in einen kleinen Vorrat. Antworten und Fehlertexte sind die des echten, seine
 * Regeln nur angedeutet: Zu erkennen ist etwas am Namen, umgerechnet wird nur, was auf der Hand liegt.
 */
type Zeile = { nr: number; text: string; name: string | null; vorschlag: string | null; anzahl: number; gewicht: number | null; packung: { menge: number; einheit: string } | null };
type Bon = { beleg: string; laden: string | null; tag: string; uhrzeit: string | null; zeilen: Zeile[] };
type Posten = { nr: number; stand: string; sicher: boolean; lebensmittel: { id: string; name: string } | null; menge: number | null; einheit: string | null; ort: string | null; schon: number; auf_der_liste: boolean };
type Fach = { menge: number; einheit: string; ort: string };

export type Styr = {
	schluessel: string;
	version: string;
	/** Ältere Fassungen kennen keine Kassenbons. */
	kassenbons: boolean;
	vorrat: Record<string, Fach>;
	liste: string[];
	/** Kvit, sobald es sich gemeldet hat. */
	verbunden: { app: string; url: string; version: string } | null;
	/** Alles, was hereinkam, für die Tests. */
	anfragen: { weg: string; methode: string; schluessel: string | null; eingabe: Record<string, unknown> }[];
	gestoert: boolean;
	/** Einzelne Befehle stören: der Status statt einer Antwort. `verloren`: Es geschieht, aber die Antwort kommt nicht an. */
	stoerung?: (befehl: string, eingabe: Record<string, unknown>) => number | 'verloren' | undefined;
	gemerkt: Map<string, { lebensmittel: string | null; menge: { menge: number; einheit: string } | null }>;
	gebucht: Map<string, { name: string; menge: number; einheit: string }>;
};

const ORTE = [
	{ schluessel: 'hwr', name: 'Vorratsraum' },
	{ schluessel: 'kueche', name: 'Küche' },
	{ schluessel: 'tiefkuehler', name: 'Tiefkühler' }
];

export const styr_bauen = (): Styr => ({
	schluessel: 'styr_probewelt',
	version: '0.3.0',
	kassenbons: true,
	vorrat: {
		Milch: { menge: 1, einheit: 'l', ort: 'kueche' },
		Spaghetti: { menge: 250, einheit: 'g', ort: 'hwr' },
		Tomaten: { menge: 2, einheit: 'Dose', ort: 'hwr' },
		Eier: { menge: 6, einheit: 'Stück', ort: 'kueche' },
		Hackfleisch: { menge: 500, einheit: 'g', ort: 'tiefkuehler' },
		Möhren: { menge: 3, einheit: 'Stück', ort: 'kueche' }
	},
	liste: ['Butter', 'Spülmittel'],
	verbunden: null,
	anfragen: [],
	gestoert: false,
	gemerkt: new Map(),
	gebucht: new Map()
});

const FAKTOR: Record<string, [string, number]> = { g: ['g', 1], kg: ['g', 1000], ml: ['ml', 1], l: ['ml', 1000] };
/** 2 × 500 g in der Einheit des Vorrats, oder `null`, wenn das nicht zu sagen ist. */
function umrechnen(z: Zeile, einheit: string): number | null {
	const [von, wieviel] = z.gewicht !== null ? ['kg', z.gewicht] : z.packung ? [z.packung.einheit, z.packung.menge * z.anzahl] : [null, 0];
	const [a, b] = [von ? FAKTOR[von] : undefined, FAKTOR[einheit]];
	if (a && b && a[0] === b[0]) return Math.round((wieviel * a[1] * 1000) / b[1]) / 1000;
	if (von === einheit) return wieviel;
	return b || z.gewicht !== null ? null : z.anzahl;
}

function planen(s: Styr, b: Bon): Posten[] {
	return b.zeilen.map((z): Posten => {
		const g = s.gemerkt.get(z.text);
		const name = g ? g.lebensmittel : (z.vorschlag ?? z.name);
		const leer = { nr: z.nr, sicher: g !== undefined, schon: 0, auf_der_liste: name !== null && s.liste.includes(name) };
		const da = s.gebucht.get(`${b.beleg}:${z.nr}`);
		const lebensmittel = name ? { id: name, name } : null;
		if (da) return { ...leer, sicher: true, stand: 'gebucht', lebensmittel: { id: da.name, name: da.name }, menge: da.menge, einheit: da.einheit, ort: s.vorrat[da.name]?.ort ?? null };
		if (g && !g.lebensmittel) return { ...leer, auf_der_liste: s.liste.includes(z.vorschlag ?? z.name ?? ''), stand: 'ohne', lebensmittel: null, menge: null, einheit: null, ort: null };
		const fach = name ? s.vorrat[name] : undefined;
		if (!fach && !g) return { ...leer, stand: 'neu', lebensmittel: null, ...(z.packung ? { menge: z.packung.menge * z.anzahl, einheit: z.packung.einheit } : { menge: z.anzahl, einheit: 'Packung' }), ort: 'kueche' };
		const einheit = g?.menge?.einheit ?? fach!.einheit;
		const menge = g?.menge?.menge ?? umrechnen(z, einheit);
		return { ...leer, stand: menge === null ? 'menge_fehlt' : 'bereit', lebensmittel, menge, einheit, ort: fach?.ort ?? 'kueche' };
	});
}

const nein = (status: number, fehler: string) => ({ status, inhalt: { fehler } });
const ja = (inhalt: unknown) => ({ status: 200, inhalt });

/** Beantwortet `/api/v1/…`. */
export function styr_antwort(s: Styr, methode: string, weg: string, schluessel: string | null, eingabe: Record<string, unknown>): { status: number; inhalt: unknown } {
	s.anfragen.push({ weg, methode, schluessel, eingabe });
	const was = s.gestoert ? 503 : s.stoerung?.(weg.split('.').at(-1)!, eingabe);
	if (typeof was === 'number') return { status: was, inhalt: was < 500 ? { fehler: 'Das nimmt Styr nicht an.' } : {} };
	const antwort = beantworten(s, methode, weg, schluessel, eingabe);
	return was === 'verloren' ? { status: 504, inhalt: {} } : antwort;
}

function beantworten(s: Styr, methode: string, weg: string, schluessel: string | null, eingabe: Record<string, unknown>): { status: number; inhalt: unknown } {
	if (schluessel !== s.schluessel) return nein(401, 'Dieser Schlüssel gilt nicht (mehr).');
	if (weg === '/api/v1/info') return ja({ app: 'styr', version: s.version, funktionen: { web_push: true, ...(s.kassenbons ? { kassenbons: true } : {}) } });
	if (weg === '/api/v1/verbund' && methode === 'POST') {
		s.verbunden = eingabe as Styr['verbunden'];
		return ja({ app: 'styr', version: s.version });
	}
	if (weg === '/api/v1/verbund/kvit' && methode === 'DELETE') {
		s.verbunden = null;
		return ja({ getrennt: true });
	}
	const befehl = weg.match(/^\/api\/v1\/befehle\/kassenbon\.(\w+)$/)?.[1];
	const b = eingabe as unknown as Bon & { nr: number; lebensmittel: string | null; menge: string | null; nur_sichere?: boolean; liste?: boolean };
	const ergebnis = (inhalt: object) => ja({ befehl: `kassenbon.${befehl}`, ergebnis: inhalt });
	/** Zu jeder Zeile, was sie ist, und ob von diesem Bon schon etwas eingeräumt ist. */
	const stand = () => ({ posten: planen(s, b), eingeraeumt: [...s.gebucht.keys()].some((k) => k.startsWith(`${b.beleg}:`)) });
	const nimm = (beleg: string, nrs?: number[]) => {
		let n = 0;
		for (const [k, x] of s.gebucht) {
			if (!k.startsWith(`${beleg}:`) || (nrs && !nrs.includes(Number(k.split(':').at(-1))))) continue;
			s.vorrat[x.name].menge -= x.menge;
			s.gebucht.delete(k);
			n++;
		}
		return n;
	};
	const buche = (nur: (p: Posten) => boolean): number[] => {
		const zeilen: number[] = [];
		for (const p of planen(s, b)) {
			if (p.stand !== 'bereit' || !nur(p)) continue;
			const name = p.lebensmittel!.name;
			(s.vorrat[name] ??= { menge: 0, einheit: p.einheit!, ort: p.ort! }).menge += p.menge!;
			s.gebucht.set(`${b.beleg}:${p.nr}`, { name, menge: p.menge!, einheit: p.einheit! });
			const text = b.zeilen.find((z) => z.nr === p.nr)!.text;
			if (!s.gemerkt.has(text)) s.gemerkt.set(text, { lebensmittel: name, menge: null });
			if (b.liste !== false) s.liste = s.liste.filter((x) => x !== name);
			zeilen.push(p.nr);
		}
		return zeilen;
	};
	switch (befehl) {
		case 'wissen':
			return ergebnis({ lebensmittel: [...new Set([...Object.keys(s.vorrat), ...s.liste, 'Müsli'])].sort((x, y) => x.localeCompare(y, 'de')).map((name) => ({ name, einheit: s.vorrat[name]?.einheit ?? 'Stück' })), orte: ORTE });
		case 'abgleichen':
			return ergebnis(stand());
		case 'einraeumen': {
			const zeilen = buche((p) => p.sicher || !b.nur_sichere);
			return ergebnis({ gebucht: zeilen.length, zeilen, ...stand() });
		}
		case 'merken': {
			const z = b.zeilen.find((x) => x.nr === b.nr);
			if (!z) return nein(404, 'Diese Zeile gibt es auf dem Bon nicht.');
			const m = b.menge?.match(/^(\d+(?:[.,]\d+)?)\s+(\S.*)$/);
			if (b.lebensmittel !== null && !m) return nein(400, 'Bitte Menge und Einheit angeben, etwa „500 g“ oder „2 Packungen“.');
			const war_drin = nimm(b.beleg, [b.nr]) > 0;
			s.gemerkt.set(z.text, { lebensmittel: b.lebensmittel, menge: m ? { menge: Number(m[1].replace(',', '.')), einheit: m[2] } : null });
			if (war_drin) buche((p) => p.nr === b.nr);
			return ergebnis(stand());
		}
		case 'vergessen':
			s.gemerkt.delete(b.zeilen.find((x) => x.nr === b.nr)?.text ?? '');
			return ergebnis(stand());
		case 'zuruecknehmen':
			return ergebnis({ zurueckgenommen: nimm(b.beleg, eingabe.zeilen as number[] | undefined) });
	}
	return nein(404, 'Diesen Weg gibt es nicht.');
}
