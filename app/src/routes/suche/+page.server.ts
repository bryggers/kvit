import type { PageServerLoad } from './$types';
import { filter_aus } from '#lib/ablage';
import { gefunden, type Gefunden } from '#lib/server/ablage';
import { filter_lesen } from '#lib/server/arten';
import { live_stand } from '#lib/server/live';
import { paperless_weg } from '#lib/server/metriken';
import { PaperlessFehler } from '#lib/server/paperless';

export const load: PageServerLoad = async ({ locals, url, depends }) => {
	depends('app:dokumente');
	const seite_stand = live_stand();
	const suche = (url.searchParams.get('q') ?? '').trim().slice(0, 200);
	const filter = filter_aus(url.searchParams, filter_lesen);
	const leer = { seite_stand, suche, filter, weg: paperless_weg(), fehler: null as string | null, treffer: null as Gefunden | null };
	if (!suche) return leer;
	try {
		return { ...leer, treffer: await gefunden(locals.benutzer!, suche, filter) };
	} catch (f) {
		if (!(f instanceof PaperlessFehler)) throw f;
		console.error('[suche]', f.message);
		return { ...leer, fehler: paperless_weg() };
	}
};
