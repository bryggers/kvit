/**
 * Rund ums Anklopfen, für die Oberfläche (lib/server/klopfen.ts):
 * `?app=styr` – wie steht es um das eigene Klopfen? (components/Anklopfen.svelte)
 * ohne – antwortet Styr nebenan, und ist es schon verbunden? (Einstellungen). Dabei fällt auch auf, wenn dort inzwischen jemand getrennt hat.
 */
import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { darf_einrichten } from '#lib/server/einrichten';
import { gefunden, ist_partner, lage } from '#lib/server/klopfen';
import { styr_nachsehen, styr_zugang } from '#lib/server/styr';

export const GET: RequestHandler = async ({ url, locals }) => {
	if (!(await darf_einrichten(locals.benutzer!))) error(403, 'Das kann nur, wer in Paperless Superuser ist.');
	const app = url.searchParams.get('app');
	const antwort = async () => {
		if (ist_partner(app)) return lage(app);
		await styr_nachsehen();
		return { gefunden: await gefunden(), verbunden: (await styr_zugang()) !== null };
	};
	return json(await antwort(), { headers: { 'cache-control': 'no-store' } });
};
