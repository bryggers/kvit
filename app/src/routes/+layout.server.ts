import type { LayoutServerLoad } from './$types';
import { eq } from 'drizzle-orm';
import { bild_adresse } from '#lib/server/benutzerbild';
import { db } from '#lib/server/db';
import { benutzerBild } from '#lib/server/db/schema';
import { gueltige, zahlen } from '#lib/server/dokumente';
import { live_nummer } from '#lib/server/live';

export const load: LayoutServerLoad = async ({ locals, depends, cookies }) => {
	depends('app:dokumente');
	const live = live_nummer();
	// Seitenleiste ab 1100 px offen oder eingeklappt (+layout.svelte), vom Gerät gemerkt.
	const seitenleiste: 'auf' | 'zu' = cookies.get('kvit_seitenleiste') === 'zu' ? 'zu' : 'auf';
	const b = locals.benutzer;
	if (!b) return { benutzer: null, zahlen: { neu: 0, offen: 0, dringend: 0 }, gilt: [] as number[], ...live, seitenleiste };
	const [[bild], z, gilt] = await Promise.all([
		db.select({ geholtAm: benutzerBild.geholtAm }).from(benutzerBild).where(eq(benutzerBild.benutzerId, b.id)),
		zahlen(b),
		gueltige(b)
	]);
	return {
		benutzer: {
			bild: bild_adresse(b.id, bild?.geholtAm),
			id: b.id,
			anzeigename: b.anzeigename,
			benutzername: b.benutzername,
			umfang: b.umfang as 'alles' | 'offen'
		},
		zahlen: z,
		/** Dokumente, deren Mitteilungen auf dem Gerät noch gelten (lib/mitteilungen.ts). */
		gilt,
		/** Bis zu welcher Live-Meldung diese Daten reichen, und welcher Lauf des Servers zählt (lib/nachlader.ts). */
		...live,
		seitenleiste
	};
};
