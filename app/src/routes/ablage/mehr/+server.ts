import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { filter_aus } from '#lib/ablage';
import { liste_weiter } from '#lib/server/ablage';
import { filter_lesen } from '#lib/server/arten';
import { aus_paperless } from '#lib/server/zugriff';

/** Die nächsten fünfzig, wenn man unten ankommt. Mit `wer` aus der Liste eines Absenders. */
export const GET: RequestHandler = async ({ locals, url }) => {
	const seite = Math.max(1, Math.min(10_000, Math.trunc(Number(url.searchParams.get('seite'))) || 1));
	return json(await aus_paperless(() => liste_weiter(locals.benutzer!, filter_aus(url.searchParams, filter_lesen), seite, url.searchParams.get('wer') ?? undefined)));
};
