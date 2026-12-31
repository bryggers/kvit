import type { LayoutServerLoad } from './$types';
import { eq } from 'drizzle-orm';
import { KI_NUR_BONS } from '$app/env/private';
import { bild_adresse } from '#lib/server/benutzerbild';
import { db } from '#lib/server/db';
import { benutzerBild } from '#lib/server/db/schema';
import { gueltige, zahlen } from '#lib/server/dokumente';
import { darf_einrichten } from '#lib/server/einrichten';
import { gaeste, type Gast } from '#lib/server/klopfen';
import { bonquelle, empfaenger } from '#lib/server/lesen/ki_konfig';
import { nur_lesen } from '#lib/server/lesemodus';
import { live_nummer } from '#lib/server/live';
import { styr_zugang } from '#lib/server/styr';

export const load: LayoutServerLoad = async ({ locals, depends, cookies }) => {
	depends('app:dokumente');
	const live = live_nummer();
	// Seitenleiste ab 1100 px offen oder eingeklappt (+layout.svelte), vom Gerät gemerkt.
	const seitenleiste: 'auf' | 'zu' = cookies.get('kvit_seitenleiste') === 'zu' ? 'zu' : 'auf';
	const b = locals.benutzer;
	if (!b) return { nur_lesen: true, ki: null, bonquelle: 'Aus', benutzer: null, zahlen: { neu: 0, offen: 0, dringend: 0 }, gilt: [] as number[], klopft: [] as Gast[], styr_da: false, ...live, seitenleiste };
	const [[bild], z, gilt, klopft, styr] = await Promise.all([
		db.select({ geholtAm: benutzerBild.geholtAm }).from(benutzerBild).where(eq(benutzerBild.benutzerId, b.id)),
		zahlen(b),
		gueltige(b),
		gaeste(),
		styr_zugang()
	]);
	return {
		nur_lesen: nur_lesen(),
		ki: empfaenger(),
		bonquelle: bonquelle(),
		ki_nur_bons: KI_NUR_BONS,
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
		/** Styr steht vor der Tür (lib/server/klopfen.ts). Fragen lassen sich nur die, die Verbindungen ändern dürfen. */
		klopft: klopft.length && (await darf_einrichten(b)) ? klopft : [],
		/** Ist Styr verbunden? Offene Einstellungen merken daran, dass sich das geändert hat, auch wenn es auf einem anderen Gerät geschah. */
		styr_da: styr !== null,
		/** Bis zu welcher Live-Meldung diese Daten reichen, und welcher Lauf des Servers zählt (lib/nachlader.ts). */
		...live,
		seitenleiste
	};
};
