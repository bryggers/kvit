import { fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { bitte_ansehen } from '#lib/dokument';
import { einzuraeumen } from '#lib/server/bons';
import { gesehen_setzen } from '#lib/server/dokumente';
import { live_nummer, live_stand } from '#lib/server/live';
import { paperless_stand } from '#lib/server/metriken';
import { geraete_zahl, push_bereit } from '#lib/server/push';
import { neue_mit_bon, zeile_neu } from '#lib/server/zeilen';
import { tag_schluessel } from '#lib/zeit';

export const load: PageServerLoad = async ({ locals, depends }) => {
	depends('app:dokumente');
	const seite_stand = live_stand();
	const p = locals.benutzer!;
	const stand = paperless_stand();
	const liste = await neue_mit_bon(p);
	return {
		seite_stand,
		dokumente: liste.map(({ d, von, b }) => ({ ...zeile_neu(d, von, p, undefined, b), tag: tag_schluessel(d.hinzugefuegtAm), zu_tun: (!d.erledigtAm && (d.aufgabe !== null || (!d.doppeltVon && bitte_ansehen(d)))) || einzuraeumen(b) })),
		stoerung: stand.fehler ? (stand.am?.toISOString() ?? '') : null,
		/** Paperless ist da, nimmt aber den Token nicht mehr. Warten hilft dann nicht. */
		abgewiesen: stand.abgewiesen,
		ohne_geraet: push_bereit() && (await geraete_zahl()) === 0,
		jetzt: new Date().toISOString()
	};
};

/** „12,13,14“ aus dem Formular. */
const ids_lesen = (f: FormData) =>
	String(f.get('ids') ?? '')
		.split(',')
		.map(Number)
		.filter((n) => Number.isInteger(n) && n > 0)
		.slice(0, 500);

/** Zu `live_nummer()` siehe routes/offen. */
export const actions: Actions = {
	gesehen: async ({ request, locals }) => {
		const ids = ids_lesen(await request.formData());
		if (ids.length === 0) return fail(400, { fehler: 'Nichts ausgewählt.' });
		const am = new Date();
		const neu = await gesehen_setzen(ids, true, locals.benutzer!, am);
		return { ids: neu.join(','), vorgang: am.toISOString(), ...live_nummer() };
	},
	/** Mit `vorgang` nur, was dieser Haken gesetzt hat: Wer es inzwischen auf einem anderen Gerät überwiesen hat, hat es auch gesehen. */
	ungesehen: async ({ request, locals }) => {
		const f = await request.formData();
		const am = new Date(String(f.get('vorgang')));
		await gesehen_setzen(ids_lesen(f), false, locals.benutzer!, Number.isNaN(am.getTime()) ? undefined : am);
		return live_nummer();
	}
};
