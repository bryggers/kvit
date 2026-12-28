import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { themen_von } from '#lib/server/bearbeiten';
import { aus_paperless } from '#lib/server/zugriff';

/** Alle Themen, und wie viele der genannten Dokumente schon dazugehören. */
export const GET: RequestHandler = async ({ locals, url }) => {
	const ids = (url.searchParams.get('ids') ?? '').split(',').filter((n) => /^\d{1,9}$/.test(n)).map(Number).slice(0, 200);
	return json(await aus_paperless(() => themen_von(ids, locals.benutzer!)));
};
