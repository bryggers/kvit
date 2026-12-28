/**
 * DELETE /api/v1/verbund/styr – in Styr hat jemand getrennt. Mit dem Schlüssel vom Anklopfen endet, was über ihn kam. Ohne ist es nur ein Wink:
 * Kvit fragt dann in Styr nach, ob sein Schlüssel noch gilt (lib/server/styr.ts), und die Antwort sagt nicht, ob es verbunden war.
 */
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getrennt_mit_klopfschluessel } from '#lib/server/klopfen';
import { styr_nachsehen } from '#lib/server/styr';

export const DELETE: RequestHandler = async ({ locals }) => {
	if (locals.klopft) await getrennt_mit_klopfschluessel('styr', locals.klopft.id);
	else void styr_nachsehen().catch((f) => console.warn('[styr] nicht nachgesehen:', (f as Error).message));
	return json({ app: 'kvit' });
};
