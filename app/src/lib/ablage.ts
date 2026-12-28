/**
 * Wonach sich die Ablage eingrenzen lässt und wie das in der Adresse steht.
 * Server und Oberfläche rechnen damit gleich. Rein, getestet.
 */
import type { Geld } from './dokument';

export type Filter = {
	/** Nummer in Paperless, `0`: ohne Absender. */
	absender: number | null;
	/** Eine Gruppe („rechnungen“) oder ein einzelner Typ („typ-3“), `typ-0`: ohne Art (server/arten.ts). */
	art: string | null;
	/** Ein Jahr („2026“) oder ein Monat („2026-03“). */
	zeit: string | null;
	/** Nummer des Tags in Paperless. */
	thema: number | null;
};
export type Merkmal = keyof Filter;
export const MERKMALE: Merkmal[] = ['absender', 'art', 'zeit', 'thema'];
export const OHNE_FILTER: Filter = { absender: null, art: null, zeit: null, thema: null };
export const ist_offen = (f: Filter) => MERKMALE.every((m) => f[m] === null);

const nummer = (x: string | null) => (x !== null && /^\d{1,9}$/.test(x) ? Number(x) : null);
/** Aus der Adresse kommt nur, was es geben kann. `art` prüft der Server, er kennt die Gruppen. */
export const filter_aus = (p: URLSearchParams, art: (x: string | null) => string | null = (x) => x): Filter => ({
	absender: nummer(p.get('absender')),
	art: art(p.get('art')),
	zeit: /^\d{4}(-(0[1-9]|1[0-2]))?$/.test(p.get('zeit') ?? '') ? p.get('zeit') : null,
	thema: nummer(p.get('thema'))
});

export function adresse(pfad: string, f: Partial<Filter>, dazu: Record<string, string> = {}): string {
	const p = new URLSearchParams();
	for (const [k, v] of Object.entries(dazu)) if (v) p.set(k, v);
	for (const m of MERKMALE) if (f[m] !== null && f[m] !== undefined) p.set(m, String(f[m]));
	return `${pfad}${p.size ? `?${p}` : ''}`;
}

/** Ein Eintrag zum Auswählen: „Autohaus Becker“, 14 Dokumente. */
export type Wahl = { wert: string; name: string; zahl: number };
export type Auswahl = Record<Merkmal, Wahl[]>;
/** Was gerade gewählt ist, beim Namen. */
export type Gewaehlt = Partial<Record<Merkmal, string>>;

const monat_fmt = new Intl.DateTimeFormat('de-DE', { timeZone: 'UTC', month: 'long', year: 'numeric' });
/** „2026“ oder „März 2026“. */
export const zeit_name = (z: string) => (z.length === 4 ? z : monat_fmt.format(new Date(`${z}-15T12:00:00Z`)));

/** Ein Balken im Diagramm. `wert`: was ein Tipp darauf auswählt. */
export type Saeule = { wert: string; kurz: string; name: string; betrag: number; zahl: number };
/** Was auf Rechnungen und Belegen zusammenkommt. */
export type Summe = Geld & {
	/** Von wie vielen Papieren. */
	zahl: number;
	/** Wie viel davon zurückkam; ist schon abgezogen. */
	zurueck: number;
	/** In anderen Währungen, schon als Text. */
	dazu: string[];
	saeulen: Saeule[];
};

/** Groß und klein, Punkte über dem ä und ß zählen beim Suchen nicht. Wie in der Suche von Paperless. */
export const gefaltet = (s: string) => s.toLowerCase().replace(/ß/g, 'ss').replace(/ø/g, 'o').replace(/æ/g, 'ae').normalize('NFD').replace(/\p{M}/gu, '');

/** Die Buchstaben, unter denen eine lange Liste steht, und was dazugehört. */
export function nach_buchstaben(l: Wahl[]): { buchstabe: string; liste: Wahl[] }[] {
	const aus = new Map<string, Wahl[]>();
	for (const w of l) {
		const erster = gefaltet(w.name)[0] ?? '#';
		const b = /[a-z]/.test(erster) ? erster.toUpperCase() : '#';
		aus.set(b, [...(aus.get(b) ?? []), w]);
	}
	return [...aus].sort(([a], [b]) => Number(a === '#') - Number(b === '#') || a.localeCompare(b)).map(([buchstabe, liste]) => ({ buchstabe, liste }));
}

/** Wer tippt, sucht mitten im Namen, und jedes Wort muss vorkommen. Was damit anfängt, steht oben. */
export function eingegrenzt(l: Wahl[], suche: string): Wahl[] {
	const worte = gefaltet(suche).split(/\s+/).filter(Boolean);
	if (!worte.length) return l;
	const treffer = l.filter((w) => worte.every((t) => gefaltet(w.name).includes(t)));
	const vorn = (w: Wahl) => gefaltet(w.name).startsWith(worte[0]);
	return [...treffer.filter(vorn), ...treffer.filter((w) => !vorn(w))];
}
