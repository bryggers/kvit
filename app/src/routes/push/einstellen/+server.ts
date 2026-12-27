import { error, json } from '@sveltejs/kit';
import { and, eq } from 'drizzle-orm';
import type { RequestHandler } from './$types';
import { db } from '#lib/server/db';
import { benutzer, pushAnmeldung } from '#lib/server/db/schema';

/**
 * Zwei Einstellungen: die Nachtruhe dieses Geräts (über den Endpunkt, nur
 * die eigene Zeile) und was die Person überhaupt gemeldet bekommt.
 */
export const POST: RequestHandler = async ({ request, locals }) => {
	if (!locals.benutzer) error(401, 'Nicht angemeldet.');
	const e = ((await request.json().catch(() => null)) ?? {}) as { endpunkt?: string; umfang?: string; ruhe?: { von: number; bis: number } | null };

	if (e.umfang === 'alles' || e.umfang === 'offen') {
		if (e.umfang === locals.benutzer.umfang) return json({ erfolg: true });
		// Wer auf „Alles“ wechselt, soll nicht das ganze letzte Jahr als neu vorfinden.
		await db
			.update(benutzer)
			.set({ umfang: e.umfang, ...(e.umfang === 'alles' ? { neuAb: new Date() } : {}) })
			.where(eq(benutzer.id, locals.benutzer.id));
		return json({ erfolg: true });
	}

	const stunde = (x: unknown) => typeof x === 'number' && Number.isInteger(x) && x >= 0 && x <= 23;
	const setzen =
		e.ruhe === null
			? { ruheVon: null, ruheBis: null, ruheVerpasst: 0 }
			: e.ruhe && stunde(e.ruhe.von) && stunde(e.ruhe.bis)
				? { ruheVon: e.ruhe.von, ruheBis: e.ruhe.bis }
				: null;
	if (!setzen || !e.endpunkt) error(400, 'Nichts zu ändern.');
	const r = await db
		.update(pushAnmeldung)
		.set(setzen)
		.where(and(eq(pushAnmeldung.endpunkt, e.endpunkt), eq(pushAnmeldung.benutzerId, locals.benutzer.id)))
		.returning({ id: pushAnmeldung.id });
	if (r.length === 0) error(404, 'Dieses Gerät ist nicht angemeldet.');
	return json({ erfolg: true });
};
