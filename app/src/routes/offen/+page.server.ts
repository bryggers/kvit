import { fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { bitte_ansehen, zusammen } from '#lib/dokument';
import { abgehakt_von, eines, erledigen, neue, offene, wieder_oeffnen, type Erledigt } from '#lib/server/dokumente';
import { live_nummer, live_stand } from '#lib/server/live';
import { bald_melden, wieder_offen_melden } from '#lib/server/melden';
import { erledigt_stueck, offen_gruppen } from '#lib/server/zeilen';
import { zugriff } from '#lib/server/zugriff';

export const load: PageServerLoad = async ({ locals, depends, url }) => {
	depends('app:dokumente');
	const seite_stand = live_stand();
	const p = locals.benutzer!;
	if (url.searchParams.get('ansicht') === 'erledigt') {
		const { zeilen, weiter } = await erledigt_stueck(p);
		return { seite_stand, ansicht: 'erledigt' as const, erledigt: zeilen, weiter, gruppen: [], unklar: 0, summe: null, ohne_betrag: 0, antworten: 0 };
	}
	const gruppen = await offen_gruppen(await offene(p), p);
	// Die Seite zählt inzwischen selbst zusammen. Bis 0.2.0 las sie es hier, und beim Update sind solche noch offen.
	// Ohne Aufgabe heißt nicht, dass nichts zu tun ist: Manches konnte Kvit nicht lesen.
	const unklar = gruppen.length ? 0 : (await neue(p)).filter(({ d }) => !d.erledigtAm && bitte_ansehen(d)).length;
	return { seite_stand, ansicht: 'offen' as const, erledigt: [], weiter: null, gruppen, unklar, ...zusammen(gruppen.flatMap((g) => g.zeilen)) };
};

/** Jede Antwort nennt mit `live_nummer()`, ab wann Daten sie kennen: Sonst hielte die Liste eine von davor für frisch (lib/abhaken.ts). */
export const actions: Actions = {
	erledigen: async ({ request, locals }) => {
		const f = await request.formData();
		const als: Erledigt = f.get('als') === 'unnoetig' ? 'unnoetig' : 'getan';
		const d = await erledigen(await zugriff(String(f.get('id')), locals.benutzer!), als, locals.benutzer!);
		if (!d) return fail(409, { fehler: 'Das ist schon erledigt.' });
		bald_melden();
		return { vorgang: d.erledigtAm!.toISOString(), ...live_nummer() };
	},
	/**
	 * „Rückgängig“, „Doch noch offen“ und „Muss ich noch überweisen“. Die ersten
	 * beiden nennen den Haken, den sie meinen (`vorgang`), und nehmen keinen
	 * anderen weg: Bis man tippt, kann jemand ihn zurückgenommen und selbst
	 * überwiesen haben.
	 */
	oeffnen: async ({ request, locals }) => {
		const p = locals.benutzer!;
		const f = await request.formData();
		const id = await zugriff(String(f.get('id')), p);
		const vorgang = f.get('vorgang');
		const vorher = await eines(id, p);
		if (!vorher) return fail(404, { fehler: 'Das Dokument gibt es nicht mehr.' });
		const haken = vorher.erledigtAm;
		// Schon offen: Der erste Versuch kam an, nur seine Antwort nicht.
		if (!haken && vorgang !== null) return live_nummer();
		// Das schickt nur eine Seite aus einer Fassung vor 0.2.1.
		if (haken && vorgang === null) return fail(409, { fehler: 'Kvit ist inzwischen neu. Bitte einmal neu laden.' });
		const d = !haken || haken.toISOString() === vorgang ? await wieder_oeffnen(id, p, haken) : null;
		if (!d) {
			const wer = await abgehakt_von((await eines(id, p)) ?? vorher);
			return fail(409, { fehler: wer && wer.id !== p.id ? `Das hat inzwischen ${wer.name} abgehakt.` : 'Das ist inzwischen neu abgehakt.' });
		}
		// Nur wer schon „erledigt“ gehört hat, muss vom Gegenteil hören.
		if (haken && vorher.erledigtGemeldet) void wieder_offen_melden(d, p).catch((f) => console.error('[offen] nicht gemeldet:', (f as Error).message));
		return live_nummer();
	}
};
