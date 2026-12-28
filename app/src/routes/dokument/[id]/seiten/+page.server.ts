import type { PageServerLoad } from './$types';
import { eines } from '#lib/server/dokumente';
import { seiten_masse } from '#lib/server/seiten';
import { stellen_zur_suche } from '#lib/server/suche';
import { zugriff } from '#lib/server/zugriff';
import { von_lesen } from '#lib/woher';

export const load: PageServerLoad = async ({ params, locals, url }) => {
	const p = locals.benutzer!;
	const id = await zugriff(params.id, p);
	const d = await eines(id, p);
	const von = von_lesen(url.searchParams.get('von'));
	const [masse, gesucht] = await Promise.all([seiten_masse(id).catch(() => []), stellen_zur_suche(id, von)]);
	return { id, von, seiten: masse.length ? masse : [1.414], stellen: gesucht.length ? gesucht : (d?.stellen ?? []) };
};
