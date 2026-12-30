import type { PageServerLoad } from './$types';
import { ausgaben, type Ausgabenseite } from '#lib/server/ausgabenseite';
import { live_stand } from '#lib/server/live';
import { paperless_weg } from '#lib/server/metriken';
import { PaperlessFehler } from '#lib/server/paperless';

export const load: PageServerLoad = async ({ locals, url, depends }) => {
	depends('app:dokumente');
	const seite_stand = live_stand();
	const jahr = url.searchParams.get('jahr');
	const monat = url.searchParams.get('monat');
	try {
		return { seite_stand, fehler: null, seite: await ausgaben(locals.benutzer!, /^\d{4}$/.test(jahr ?? '') ? jahr : null, /^(0[1-9]|1[0-2])$/.test(monat ?? '') ? monat : null) };
	} catch (f) {
		if (!(f instanceof PaperlessFehler)) throw f;
		console.error('[ausgaben]', f.message);
		return { seite_stand, fehler: paperless_weg(), seite: null as Ausgabenseite | null };
	}
};
