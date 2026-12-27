import type { RequestHandler } from './$types';
import { sitzung_da } from '#lib/server/auth';
import { ereignisstrom, live_nummer, strom_von_sitzung } from '#lib/server/live';

/** Ereigniskanal für offene Seiten: Sie laden neu, sobald ein Dokument kommt oder jemand etwas abhakt. */
export const GET: RequestHandler = ({ request, locals }) => {
	const s = locals.sitzung;
	// Die Schein-Anmeldung in `npm run dev` hat keine Sitzung.
	const zugang = s ? { wem: strom_von_sitzung(s), gilt: () => sitzung_da(s) } : { wem: null, gilt: async () => true };
	return ereignisstrom(request.signal, zugang, () => ({ name: 'aenderung', daten: live_nummer() }));
};
