/** Eingetippte Adressen von Paperless, für das Blatt und den Server. */

function lesen(roh: string): URL | null {
	const t = roh.trim();
	if (!t || /\s/.test(t)) return null;
	try {
		const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `https://${t}`);
		return (u.protocol === 'https:' || u.protocol === 'http:') && u.hostname && !u.username && !u.password ? u : null;
	} catch {
		return null;
	}
}

/**
 * Wo Paperless sein könnte: wie eingetippt, und dann Stück für Stück ohne den
 * Pfad. Wer die Adresse aus dem Browser kopiert, bringt „/dashboard“ mit, und
 * manche Paperless wohnen wirklich unter einem Pfad. Leer: Das ist keine Adresse.
 */
export function adressen_lesen(roh: string): string[] {
	const u = lesen(roh);
	if (!u) return [];
	const pfad = u.pathname.split('/').filter(Boolean);
	return [...pfad, ''].map((_, i) => [u.origin, ...pfad.slice(0, pfad.length - i)].join('/'));
}

/** Dieselbe Adresse, nur anders geschrieben („Paper.Example.org/“)? */
export const selbe_adresse = (a: string, b: string): boolean => adressen_lesen(a).length > 0 && adressen_lesen(a)[0] === adressen_lesen(b)[0];

/** Für Links im Browser. Prüfen kann Kvit sie nicht, also fällt gleich weg, was aus der Adresszeile mitkommt. */
export const link_lesen = (roh: string): string | null => adressen_lesen(roh)[0]?.replace(/\/dashboard$/, '') ?? null;
