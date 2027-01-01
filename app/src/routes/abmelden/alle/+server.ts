import type { RequestHandler } from './$types';
import { eq } from 'drizzle-orm';
import { benutzer_sitzungen_beenden, SITZUNGS_COOKIE } from '#lib/server/auth';
import { db } from '#lib/server/db';
import { pushAnmeldung } from '#lib/server/db/schema';

/** Beendet alle Kvit-Sitzungen und Mitteilungen der angemeldeten Person. */
export const POST: RequestHandler = async ({ cookies, locals }) => {
	const person = locals.benutzer;
	if (!person) return new Response(null, { status: 401 });

	await db.delete(pushAnmeldung).where(eq(pushAnmeldung.benutzerId, person.id));
	await benutzer_sitzungen_beenden(person.id);
	cookies.delete(SITZUNGS_COOKIE, { path: '/' });
	return new Response(null, { status: 204 });
};
