import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { anmeldung_konfig } from '#lib/server/anmeldung_konfig';

/** Wer (wieder) angemeldet ist, hat hier nichts verloren. */
export const load: PageServerLoad = ({ locals, url }) => {
	if (locals.benutzer) redirect(303, '/');
	return { anbieter: anmeldung_konfig().oidc?.name ?? null, ueberall: url.searchParams.get('ueberall') === '1' };
};
