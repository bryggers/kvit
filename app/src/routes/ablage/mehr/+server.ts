import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { ablage_seite } from '#lib/server/ablage';
import { filter_lesen } from '#lib/server/arten';
import { aus_paperless } from '#lib/server/zugriff';

/** Die nächsten fünfzig, wenn man unten ankommt. */
export const GET: RequestHandler = async ({ locals, url }) => {
	const o = {
		seite: Math.max(1, Math.min(500, Math.trunc(Number(url.searchParams.get('seite'))) || 1)),
		suche: (url.searchParams.get('q') ?? '').trim().slice(0, 100),
		filter: filter_lesen(url.searchParams.get('art'))
	};
	return json(await aus_paperless(() => ablage_seite(locals.benutzer!, o)));
};
