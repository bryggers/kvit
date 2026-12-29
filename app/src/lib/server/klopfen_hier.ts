/** Was beim Anklopfen (klopfen.ts) an Kvit anders ist als in den anderen Apps. */
import type { Partner } from '#lib/klopfen';
import { db } from './db';
import { benutzer } from './db/schema';
import { darf_einrichten } from './einrichten';
import { EingabeFehler } from './fehler';
import type { Einlass, Welche } from './klopfen';
import { klopfschluessel_anlegen, klopfschluessel_verwerfen } from './klopfschluessel';
import { melden } from './live';
import { kurze_frage } from './push';
import { eigene_adressen, styr_eintauschen, styr_trennen, styr_zugang } from './styr';

export const hier = {
	app: 'kvit',
	partner: ['styr'],
	Fehler: EingabeFehler,
	adressen: eigene_adressen,
	/** Welches Styr es ist, merkt sich Kvit nicht. */
	async verbindung(_app: Partner) {
		const z = await styr_zugang();
		return z && { ...z, instanzId: null };
	},
	/** Er taugt nur zum Verbinden (klopfschluessel.ts). */
	schluessel: async (app: Partner, von: string) => klopfschluessel_anlegen(app, von),
	verwerfen: async (id: string) => klopfschluessel_verwerfen(id),
	einlassen: (_app: Partner, z: Einlass, von: string) => styr_eintauschen(z, von),
	/** Nur diese Verbindung, nicht, was inzwischen vielleicht dasteht. */
	trennen: (_app: Partner, welche: Welche) => styr_trennen(welche),
	/** Offene Seiten sehen nach. */
	melden: () => melden(),
	/** Nur an die, die es auch erlauben können. Zuerst der Person, die drüben getippt hat: Sie sitzt davor. Heißt hier niemand so, oder hat sie keine Mitteilungen an, allen. */
	async bescheid(_app: Partner, was: { titel: string; text: string; marke: string }, wer: string | null) {
		const m = { ...was, pfad: '/neu' };
		const duerfen: string[] = [];
		for (const b of await db.select().from(benutzer)) {
			if (!(await darf_einrichten(b))) continue;
			if (b.benutzername.toLowerCase() === wer?.toLowerCase() && (await kurze_frage(b.id, m, { trotz_ruhe: true }))) return;
			duerfen.push(b.id);
		}
		await Promise.all(duerfen.map((id) => kurze_frage(id, m)));
	},
	danach: (_app: Partner) => undefined
} as const;
