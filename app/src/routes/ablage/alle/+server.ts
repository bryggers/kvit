import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { filter_aus } from '#lib/ablage';
import { liste_ganz } from '#lib/server/ablage';
import { filter_lesen } from '#lib/server/arten';
import { aus_paperless } from '#lib/server/zugriff';

/** Alles, was gerade eingegrenzt ist, zum Auswählen. Sind es zu viele, kommt nur die Zahl. */
export const GET: RequestHandler = async ({ locals, url }) =>
	json(await aus_paperless(() => liste_ganz(locals.benutzer!, filter_aus(url.searchParams, filter_lesen), url.searchParams.get('wer') ?? undefined)));
