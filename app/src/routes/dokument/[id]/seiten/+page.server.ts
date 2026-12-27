import type { PageServerLoad } from './$types';
import { eines } from '#lib/server/dokumente';
import { seiten_masse } from '#lib/server/seiten';
import { zugriff } from '#lib/server/zugriff';

export const load: PageServerLoad = async ({ params, locals, url }) => {
	const p = locals.benutzer!;
	const id = await zugriff(params.id, p);
	const d = await eines(id, p);
	const roh = url.searchParams.get('von') ?? '/neu';
	const masse = await seiten_masse(id).catch(() => []);
	return { id, von: ['/neu', '/offen', '/ablage'].find((x) => roh.startsWith(x)) ?? '/neu', seiten: masse.length ? masse : [1.414], stellen: d?.stellen ?? [] };
};
