import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';

/** Die App öffnet mit dem Neuen, bei „Nur Offenes“ mit dem, was zu tun ist. */
export const load: PageServerLoad = ({ locals }) => {
	redirect(307, locals.benutzer?.umfang === 'offen' ? '/offen' : '/neu');
};
