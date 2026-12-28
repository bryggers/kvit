/** POST /api/v1/verbund – In Styr hat jemand „Erlauben“ getippt, und es bringt den Schlüssel für Kvit. Nur mit dem vom Anklopfen, und damit nur einmal. */
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { VERSION } from '#lib/fassung';
import { als_antwort, EingabeFehler } from '#lib/server/fehler';
import { mit_klopfschluessel } from '#lib/server/klopfen';
import { ist_schluessel, styr_uebernehmen } from '#lib/server/styr';

export const POST: RequestHandler = async ({ request, locals }) => {
	const { id, von } = locals.klopft!;
	try {
		const d = (await request.json().catch(() => null)) as Record<string, unknown> | null;
		if (d?.app !== 'styr') throw new EingabeFehler('Kvit verbindet sich nur mit „styr“.');
		const schluessel = d.schluessel;
		if (!ist_schluessel(schluessel)) throw new EingabeFehler('„schluessel“ ist nötig.');
		await mit_klopfschluessel('styr', id, schluessel, (url) => styr_uebernehmen({ url, schluessel }, von));
		return json({ app: 'kvit', version: VERSION, gegenseitig: true });
	} catch (f) {
		return als_antwort(f);
	}
};
