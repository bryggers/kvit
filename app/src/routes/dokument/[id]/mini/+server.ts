import type { RequestHandler } from './$types';
import { bild_koepfe } from '#lib/server/bildtyp';
import { miniatur } from '#lib/server/paperless';
import { aus_paperless, zugriff } from '#lib/server/zugriff';

/** Das Blatt in klein, wie Paperless es zeigt. */
export const GET: RequestHandler = async ({ params, locals }) => {
	const id = await zugriff(params.id, locals.benutzer!);
	const { daten, art } = await aus_paperless(() => miniatur(id));
	return new Response(daten as BodyInit, { headers: { ...bild_koepfe(art, daten.byteLength), 'cache-control': 'private, max-age=604800', vary: 'Cookie' } });
};
