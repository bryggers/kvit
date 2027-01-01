import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { ha_freigabe, ha_uebersicht } from '#lib/server/homeassistant';

const headers = { 'cache-control': 'no-store' };
const abgelehnt = () => json({ fehler: 'Prüfe den Schlüssel für Home Assistant in Kvit.' }, { status: 401, headers });

export const GET: RequestHandler = async ({ request }) => {
	const schluessel = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
	if (!schluessel) return abgelehnt();
	const f = await ha_freigabe(schluessel);
	if (!f) return abgelehnt();
	const stand = await ha_uebersicht(f.betraege);
	if (!stand) return json({ fehler: 'Kvit hat keinen aktuellen Stand von Paperless.' }, { status: 503, headers });

	// Während das Register lädt, kann jemand die Freigabe zurücknehmen.
	const jetzt = await ha_freigabe(schluessel);
	if (!jetzt) return abgelehnt();
	if (!jetzt.betraege) delete stand.betraege;
	return json({ app: 'kvit', instanz_id: jetzt.instanz_id, ...stand }, { headers });
};
