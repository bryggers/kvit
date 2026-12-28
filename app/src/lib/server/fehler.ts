import { json } from '@sveltejs/kit';

/** Was eine Person oder ein Programm falsch eingegeben hat, mit fertigem Text. */
export class EingabeFehler extends Error {
	constructor(
		text: string,
		readonly status: 400 | 403 | 404 | 409 | 413 | 422 | 429 | 503 = 400
	) {
		super(text);
		this.name = 'EingabeFehler';
	}
}

/** Für die Wege unter `/api/v1/`: derselbe Satz als JSON. */
export function als_antwort(f: unknown): Response {
	if (f instanceof EingabeFehler) return json({ fehler: f.message }, { status: f.status });
	throw f;
}
