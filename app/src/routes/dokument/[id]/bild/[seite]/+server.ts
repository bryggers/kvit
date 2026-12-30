import { error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { seite_als_bild } from '#lib/server/seiten';
import { aus_paperless, zugriff } from '#lib/server/zugriff';

/** Eine Seite in 1500 px Breite: scharf genug für den Ausschnitt am iPhone. */
const BREITE = 1500;

export const GET: RequestHandler = async ({ params, locals }) => {
	const id = await zugriff(params.id, locals.benutzer!);
	const bild = await aus_paperless(() => seite_als_bild(id, Number(params.seite), BREITE));
	if (!bild) error(404, 'Diese Seite gibt es nicht.');
	// `vary`: Meldet sich danach jemand anders in diesem Browser an, fragt er wieder nach, statt den fremden Beleg aus dem Speicher zu holen.
	return new Response(bild.daten as BodyInit, { headers: { 'content-type': bild.art, 'cache-control': 'private, max-age=604800', vary: 'Cookie', 'x-content-type-options': 'nosniff' } });
};
