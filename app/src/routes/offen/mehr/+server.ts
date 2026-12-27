import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { ist_stelle } from '#lib/server/dokumente';
import { erledigt_stueck } from '#lib/server/zeilen';

/** Wie es unten in „Erledigt“ weitergeht. Mit `bis` alles bis zu dieser Stelle, leer: bis zum Ende. */
export const GET: RequestHandler = async ({ locals, url }) => {
	const [vor, bis] = ['vor', 'bis'].map((n) => url.searchParams.get(n));
	if (!ist_stelle(vor) || (bis && !ist_stelle(bis))) error(400, 'So geht die Liste nicht weiter.');
	return json(await erledigt_stueck(locals.benutzer!, { vor, bis: bis === null ? undefined : bis || null }));
};
