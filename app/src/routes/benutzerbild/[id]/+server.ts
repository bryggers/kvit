import type { RequestHandler } from './$types';
import { error } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { db } from '#lib/server/db';
import { benutzerBild } from '#lib/server/db/schema';
import { bild_koepfe } from '#lib/server/bildtyp';
import { ist_uuid } from '#lib/uuid';

/**
 * Das Benutzerbild aus Kvits eigener Datenbank: vom Anbieter abgeglichen
 * (lib/server/abgleich.ts).
 * Nur mit Sitzung erreichbar (hooks.server.ts). Die Adresse trägt den
 * Zeitpunkt (?v=…), deshalb darf der Browser lange cachen.
 */
export const GET: RequestHandler = async ({ params }) => {
	if (!ist_uuid(params.id)) error(404, 'Kein Bild.');
	const [b] = await db
		.select({ mime: benutzerBild.mime, daten: benutzerBild.daten })
		.from(benutzerBild)
		.where(eq(benutzerBild.benutzerId, params.id));
	if (!b) error(404, 'Kein Bild.');
	return new Response(Buffer.from(b.daten), {
		headers: { ...bild_koepfe(b.mime, b.daten.byteLength), 'cache-control': 'private, max-age=31536000, immutable' }
	});
};
