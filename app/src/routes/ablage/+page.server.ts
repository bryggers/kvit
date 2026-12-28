import { redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { filter_aus } from '#lib/ablage';
import { liste_laden } from '#lib/server/ablage';
import { filter_lesen } from '#lib/server/arten';
import { aus_dem_papierkorb, in_den_papierkorb, themen_setzen } from '#lib/server/bearbeiten';
import { EingabeFehler } from '#lib/server/fehler';
import { hinzufuegen } from '#lib/server/hinzufuegen';
import { live_stand } from '#lib/server/live';
import { ohne_paperless, versuchen } from '#lib/server/zugriff';

export const load: PageServerLoad = async ({ locals, url, depends }) => {
	// Bis 0.6 suchte die Ablage selbst. Wer noch so eine Adresse hat, landet in der Suche.
	if (url.searchParams.get('q')?.trim()) redirect(307, `/suche${url.search}`);
	depends('app:dokumente');
	const seite_stand = live_stand();
	const filter = filter_aus(url.searchParams, filter_lesen);
	return { seite_stand, ...(await ohne_paperless(() => liste_laden(locals.benutzer!, filter), filter)) };
};

/** Mehr auf einmal tippt niemand an. */
const HOECHSTENS = 200;
const nummern = (x: FormDataEntryValue | null) => [...new Set(String(x ?? '').split(',').filter((n) => /^\d{1,9}$/.test(n)).map(Number))].slice(0, HOECHSTENS);

/** Was sich mit einem oder mehreren Dokumenten tun lässt, von der Liste und vom Beleg aus, und wie neue dazukommen. */
export const actions: Actions = {
	papierkorb: async ({ request, locals }) => {
		const ids = nummern((await request.formData()).get('ids'));
		return versuchen(async () => {
			const getan = await in_den_papierkorb(ids, locals.benutzer!);
			if (!getan) throw new EingabeFehler('Dieses Dokument gibt es nicht mehr.', 404);
			return getan;
		});
	},
	hinzufuegen: async ({ request, locals }) => {
		const dateien = (await request.formData()).getAll('datei').filter((d): d is File => d instanceof File);
		return versuchen(async () => hinzufuegen(await Promise.all(dateien.map(async (d) => ({ name: d.name.slice(0, 120) || 'Dokument.pdf', daten: new Uint8Array(await d.arrayBuffer()) }))), locals.benutzer!));
	},
	zurueckholen: async ({ request, locals }) => ({ zahl: aus_dem_papierkorb(String((await request.formData()).get('auftrag')), locals.benutzer!) }),
	themen: async ({ request, locals }) => {
		const f = await request.formData();
		return versuchen(async () => ({ zahl: await themen_setzen(nummern(f.get('ids')), { dazu: nummern(f.get('dazu')), weg: nummern(f.get('weg')), neu: String(f.get('neu') ?? '').trim() || null }, locals.benutzer!) }));
	}
};
