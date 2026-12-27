import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { probe, push_bereit } from '#lib/server/push';

/** Wer auf „Probe“ tippt, will wissen, ob sie angekommen ist. Deshalb wird hier gewartet. */
export const POST: RequestHandler = async ({ locals }) => {
	if (!locals.benutzer) error(401, 'Nicht angemeldet.');
	if (!push_bereit()) error(503, 'Mitteilungen sind auf dem Server nicht eingerichtet.');
	return json({ zugestellt: await probe(locals.benutzer.id) });
};
