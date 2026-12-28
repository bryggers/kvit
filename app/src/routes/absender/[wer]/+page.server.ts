import { error, redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { filter_aus, OHNE_FILTER } from '#lib/ablage';
import { absender_name, liste_laden } from '#lib/server/ablage';
import { filter_lesen } from '#lib/server/arten';
import { live_stand } from '#lib/server/live';
import { aus_paperless } from '#lib/server/zugriff';
import { von_lesen, wurzel } from '#lib/woher';

/** Alles von einem Absender, auch was über einen Zahlungsdienst an ihn ging. */
export const load: PageServerLoad = async ({ params, locals, url, depends }) => {
	depends('app:dokumente');
	const seite_stand = live_stand();
	const p = locals.benutzer!;
	const name = await aus_paperless(() => absender_name(p, params.wer));
	if (name === null) {
		// Eben kam das Letzte von ihm in den Papierkorb: Dann geht es zurück bis zum Bereich, dort steht „Rückgängig“ noch. Der Beleg dazwischen ist vielleicht selbst weg.
		if (url.searchParams.has('von')) redirect(303, wurzel(von_lesen(url.searchParams.get('von'))) ?? '/neu');
		// Auch, wenn es ihn gibt und nur diese Person nichts von ihm sehen darf.
		error(404, 'Von diesem Absender gibt es nichts.');
	}
	// Der Absender steht fest.
	const filter = { ...filter_aus(url.searchParams, filter_lesen), absender: OHNE_FILTER.absender };
	return { seite_stand, wer: params.wer, name, von: von_lesen(url.searchParams.get('von')), ...(await aus_paperless(() => liste_laden(p, filter, params.wer))) };
};
