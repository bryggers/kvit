/**
 * Was zuletzt gesucht wurde, je Gerät. Es steht nur im Browser: Auf dem Handy
 * der anderen Person geht es niemanden etwas an. Ohne Speicher, etwa in einem
 * privaten Fenster, gibt es eben keine Vorschläge.
 */
const SPEICHER = 'kvit-gesucht';
const HOECHSTENS = 8;

export function gesucht_lesen(): string[] {
	try {
		const l = JSON.parse(localStorage.getItem(SPEICHER) ?? '[]') as unknown;
		return Array.isArray(l) ? l.filter((x): x is string => typeof x === 'string').slice(0, HOECHSTENS) : [];
	} catch {
		return [];
	}
}
const schreiben = (l: string[]) => {
	try {
		localStorage.setItem(SPEICHER, JSON.stringify(l));
	} catch {
		/* ohne Speicher */
	}
};

/** Die neueste vorn, jede einmal. „schorn“ verschwindet, sobald „schornsteinfeger“ gesucht war: Es war nur der Weg dahin. */
export function eintragen(l: string[], q: string): string[] {
	const neu = q.trim();
	if (neu.length < 2) return l;
	const klein = neu.toLowerCase();
	return [neu, ...l.filter((x) => !klein.startsWith(x.toLowerCase()))].slice(0, HOECHSTENS);
}
export function gesucht_merken(q: string): string[] {
	const l = eintragen(gesucht_lesen(), q);
	schreiben(l);
	return l;
}
export function gesucht_vergessen(): string[] {
	schreiben([]);
	return [];
}
