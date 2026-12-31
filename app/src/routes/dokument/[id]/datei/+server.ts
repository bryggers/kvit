import type { RequestHandler } from './$types';
import { original_antwort, vorschau } from '#lib/server/paperless';
import { aus_paperless, zugriff } from '#lib/server/zugriff';

/** Die Datei zum Teilen, etwa an eine Banking-App oder per Mail. */
export const GET: RequestHandler = async ({ params, locals, url }) => {
	const id = await zugriff(params.id, locals.benutzer!);
	const { daten, art } = await aus_paperless(async () => {
		if (url.searchParams.get('original') !== '1') return vorschau(id);
		const r = await original_antwort(id);
		return { daten: r.body, art: r.headers.get('content-type')?.split(';')[0] ?? 'application/octet-stream' };
	});
	// Nie als Seite anzeigen, was von Fremden kommt: nur PDF und Bilder im Browser, alles andere als Download.
	const sicher = art === 'application/pdf' || /^image\/(?:png|jpeg|webp|gif)$/.test(art);
	return new Response(daten as BodyInit, {
		headers: {
			'content-type': sicher ? art : 'application/octet-stream',
			'content-disposition': `${sicher ? 'inline' : 'attachment'}; filename="dokument-${id}${art === 'application/pdf' ? '.pdf' : ''}"`,
			'x-content-type-options': 'nosniff',
			'cache-control': 'private, no-store'
		}
	});
};
