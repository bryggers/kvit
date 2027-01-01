import { error, fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { darf_einrichten } from '#lib/server/einrichten';
import { EingabeFehler } from '#lib/server/fehler';
import { serveradresse } from '#lib/server/ha_kopplung';
import { integration } from '#lib/server/ha_integration';
import { ha_einstellung, ha_rechte } from '#lib/server/homeassistant';

export const load: PageServerLoad = async ({ url, locals, setHeaders }) => {
	if (!locals.benutzer) error(401, 'Melde dich zuerst an.');
	setHeaders({ 'cache-control': 'private, no-store', 'referrer-policy': 'no-referrer' });
	if (!(await darf_einrichten(locals.benutzer))) return { zustand: 'gesperrt' } as const;
	if (await ha_einstellung()) return { zustand: 'verbunden' } as const;
	const code = url.searchParams.get('code');
	return { zustand: 'offen', adresse: serveradresse(url), anfrage: code ? integration.ansehen(code) : null, mitCode: code !== null } as const;
};

export const actions: Actions = {
	default: async ({ request, locals }) => {
		const von = locals.benutzer;
		if (!von) return fail(401, { fehler: 'Melde dich zuerst an.' });
		const form = await request.formData();
		const wahl = form.get('wahl');
		const id = String(form.get('id'));
		const zahl = String(form.get('zahl'));
		if (wahl !== 'ja' && wahl !== 'nein') return fail(400, { fehler: 'Bitte wähle Erlauben oder Ablehnen.' });
		try {
			await ha_rechte(von, wahl === 'ja');
		} catch (e) {
			if (e instanceof EingabeFehler) return fail(e.status, { fehler: e.message });
			throw e;
		}
		if (wahl === 'ja' && await ha_einstellung()) return fail(409, { fehler: 'Es gibt schon eine Freigabe für Home Assistant.' });
		if (!integration.entscheiden(id, zahl, wahl === 'ja' ? von.id : null, form.get('betraege') === 'on')) {
			return fail(410, { fehler: 'Diese Anfrage gilt nicht mehr. Beginne in Home Assistant noch einmal.' });
		}
		return { erlaubt: wahl === 'ja' };
	}
};
