import type { PageServerLoad } from './$types';
import { ablage_knoepfe, ablage_seite, type Ablagezeile } from '#lib/server/ablage';
import { filter_lesen, type Knopf } from '#lib/server/arten';
import { live_stand } from '#lib/server/live';
import { PaperlessFehler } from '#lib/server/paperless';

export const load: PageServerLoad = async ({ locals, url, depends }) => {
	depends('app:dokumente');
	const seite_stand = live_stand();
	const suche = (url.searchParams.get('q') ?? '').trim().slice(0, 100);
	const filter = filter_lesen(url.searchParams.get('art'));
	const auswahl = await ablage_knoepfe(locals.benutzer!).catch(() => [] as Knopf[]);
	try {
		return { seite_stand, suche, filter, auswahl, fehler: null, ...(await ablage_seite(locals.benutzer!, { seite: 1, suche, filter })) };
	} catch (f) {
		if (!(f instanceof PaperlessFehler)) throw f;
		console.error('[ablage]', f.message);
		// 400 kommt von einer Suche, die Paperless nicht versteht, etwa eine offene Klammer.
		return { seite_stand, suche, filter, auswahl, zahl: 0, weiter: false, zeilen: [] as Ablagezeile[], fehler: f.status === 400 ? 'Diese Suche versteht Paperless nicht.' : 'Paperless antwortet gerade nicht.' };
	}
};
