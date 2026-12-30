import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { zahlen } from '#lib/server/dokumente';

/** Die App öffnet mit dem Neuen, bei „Nur Offenes“ mit dem, was zu tun ist. Ist nur etwas anzusehen, steht das auch dort unter „Neu“. */
export const load: PageServerLoad = async ({ locals }) => {
	const b = locals.benutzer;
	if (b?.umfang !== 'offen') redirect(307, '/neu');
	const { offen, neu } = await zahlen(b);
	redirect(307, offen === 0 && neu > 0 ? '/neu' : '/offen');
};
