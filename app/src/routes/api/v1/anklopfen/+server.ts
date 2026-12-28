/**
 * GET /api/v1/anklopfen – wohnt hier Kvit, und machte es auf, wenn es von `?von` klopft? Mehr erfährt niemand.
 * POST /api/v1/anklopfen – Styr von nebenan möchte sich verbinden.
 * DELETE /api/v1/anklopfen – daraus wird nichts: Styr klopft nicht mehr, oder dort macht niemand auf.
 *
 * Ohne Schlüssel und ohne Anmeldung (hooks.server.ts, lib/server/klopfen.ts).
 */
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { ist_zahl } from '#lib/nachbar';
import { als_antwort, EingabeFehler } from '#lib/server/fehler';
import { abgesagt, es_klopft, ist_nachbar, ist_partner } from '#lib/server/klopfen';
import { adresse_glatt } from '#lib/styr';

const text = (w: unknown, laenge = 300) => (typeof w === 'string' ? w.trim().slice(0, laenge) : '');

async function lesen(request: Request) {
	const d = (await request.json().catch(() => null)) as Record<string, unknown> | null;
	const schluessel = text(d?.schluessel);
	if (!d || !ist_partner(d.app) || !schluessel) throw new EingabeFehler('Gebraucht werden „app“ (styr) und „schluessel“.');
	return { d, app: d.app, schluessel };
}

export const GET: RequestHandler = ({ url }) => json({ app: 'kvit', nachbar: ist_nachbar(adresse_glatt(text(url.searchParams.get('von')))) });

export const POST: RequestHandler = async ({ request }) => {
	try {
		const { d, app, schluessel } = await lesen(request);
		const url = adresse_glatt(text(d.url));
		if (!url || !ist_zahl(d.zahl)) throw new EingabeFehler('Gebraucht werden „url“ und eine zweistellige „zahl“.');
		const { bis } = await es_klopft({ app, url, schluessel, zahl: d.zahl, wer: text(d.wer, 80) || null });
		return json({ app: 'kvit', bis: new Date(bis).toISOString() });
	} catch (f) {
		return als_antwort(f);
	}
};

export const DELETE: RequestHandler = async ({ request }) => {
	try {
		const { d, app, schluessel } = await lesen(request);
		return json({ app: 'kvit', erledigt: await abgesagt(app, schluessel, d.gescheitert === true) });
	} catch (f) {
		return als_antwort(f);
	}
};
