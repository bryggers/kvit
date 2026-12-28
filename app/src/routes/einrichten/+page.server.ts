import { fail, redirect } from '@sveltejs/kit';
import { erstmals } from '#lib/server/erster_start';
import { EingabeFehler } from '#lib/server/fehler';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ setHeaders }) => {
	setHeaders({ 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' });
};

export const actions: Actions = {
	default: async ({ request }) => {
		const daten = await request.formData();
		const feld = (name: string) => String(daten.get(name) ?? '').trim();
		try {
			await erstmals(feld('code'), feld('adresse'), feld('token'), feld('lesen') !== 'aus');
		} catch (e) {
			if (e instanceof EingabeFehler) return fail(e.status, { fehler: e.message });
			throw e;
		}
		redirect(303, '/anmelden');
	}
};
