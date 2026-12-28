/** Was jemand mitbekommt: `alles`, also jedes neue Dokument, oder `offen`, nur was eine Handlung braucht. */
import { and, eq, ne, sql } from 'drizzle-orm';
import { db } from './db';
import { benutzer } from './db/schema';

/**
 * Umschalten hakt nichts ab: Wer zurückschaltet, findet unter „Neu“ alles
 * wieder, was noch keinen Haken hat, auch was inzwischen kam. Nur wer zum
 * ersten Mal alles bekommt, fängt bei dem, was keine Aufgabe hat, mit diesem
 * Augenblick an. Sonst stünde da jeder Brief seit der ersten Anmeldung.
 */
export async function umfang_setzen(id: string, umfang: 'alles' | 'offen') {
	const ab = umfang === 'alles' ? sql.param(new Date(), benutzer.allesAb) : benutzer.neuAb;
	await db
		.update(benutzer)
		.set({ umfang, allesAb: sql`coalesce(${benutzer.allesAb}, ${ab})` })
		.where(and(eq(benutzer.id, id), ne(benutzer.umfang, umfang)));
}
