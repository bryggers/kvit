import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { styr_wissen } from '#lib/server/bons';
import { EingabeFehler } from '#lib/server/fehler';

/** Lebensmittel und Lagerorte aus Styr, für das Blatt „Zuordnen“ am Kassenbon. */
export const GET: RequestHandler = async () => {
	try {
		return json(await styr_wissen(), { headers: { 'cache-control': 'no-store' } });
	} catch (f) {
		if (f instanceof EingabeFehler) return json({ fehler: f.message }, { status: f.status });
		throw f;
	}
};
