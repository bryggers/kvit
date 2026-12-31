import { fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { adresse_von } from '#lib/server/absender';
import { anmeldung_konfig } from '#lib/server/anmeldung_konfig';
import { person_aufnehmen, sitzung_anlegen, sitzungs_cookie_setzen, weiter_lesen } from '#lib/server/auth';
import { wartezeit_text } from '#lib/server/bremse';
import { mit_paperless_anmelden } from '#lib/server/paperless_konto';

/** Mit OpenID Connect geht es gleich weiter zum Anbieter. Sonst stehen hier Name und Passwort aus Paperless. */
export const load: PageServerLoad = ({ url, locals }) => {
	const weiter = weiter_lesen(url.searchParams.get('weiter'));
	if (locals.benutzer) redirect(303, weiter);
	if (anmeldung_konfig().oidc) redirect(303, `/anmelden/oidc${weiter === '/' ? '' : `?weiter=${encodeURIComponent(weiter)}`}`);
	return { weiter };
};

const TEXT = {
	falsch: 'Benutzername oder Passwort stimmt nicht.',
	code: null,
	code_falsch: 'Dieser Code stimmt nicht oder ist abgelaufen.',
	einstellungen: 'Paperless gibt deine Kontoeinstellungen nicht frei. Prüfe unter „Benutzer & Gruppen“, ob dein Konto bei „UISettings“ und „Document“ jeweils „Anzeigen“ darf.',
	rechte: 'Dein Konto darf in Paperless keine Dokumente ansehen. Prüfe unter „Benutzer & Gruppen“ bei „Document“ das Recht „Anzeigen“.',
	zu_oft: 'Paperless lässt gerade keine weiteren Versuche zu. Bitte in einer Minute noch einmal.'
};

export const actions: Actions = {
	default: async ({ request, cookies, url, getClientAddress, platform }) => {
		if (!anmeldung_konfig().paperless) return fail(404, { name: '', code: false, fehler: 'Angemeldet wird hier über den Anbieter.' });
		const d = await request.formData();
		const text = (n: string) => String(d.get(n) ?? '');
		const name = text('benutzername').trim();
		/** Bleibt stehen, bis Name oder Passwort nicht mehr stimmen: Ein vertippter Code soll nicht von vorn beginnen lassen. */
		const mit_code = d.has('code');
		if (!name || !text('passwort')) return fail(400, { name, code: mit_code, fehler: 'Bitte Benutzername und Passwort eingeben.' });
		if (mit_code && !text('code').trim()) return fail(400, { name, code: true, fehler: 'Bitte den Code eingeben.' });

		const r = await mit_paperless_anmelden(name, text('passwort'), text('code'), adresse_von({ getClientAddress, platform })).catch((f) => {
			console.error('[anmeldung] Paperless konnte nicht gefragt werden:', (f as Error).message);
			return null;
		});
		if (!r) return fail(502, { name, code: mit_code, fehler: 'Paperless antwortet gerade nicht. Bitte gleich erneut versuchen.' });
		if (r.warten_ms > 0) return fail(429, { name, code: false, fehler: `Zu viele Fehlversuche. Bitte in ${wartezeit_text(r.warten_ms)} erneut versuchen.` });
		const wer = r.wert!;
		if ('fehlt' in wer) return fail(wer.fehlt === 'code' ? 401 : 400, { name, code: wer.fehlt === 'code' || wer.fehlt === 'code_falsch' || (mit_code && wer.fehlt === 'zu_oft'), fehler: TEXT[wer.fehlt] });

		const person = await person_aufnehmen(wer.konto);
		const { id } = await sitzung_anlegen(person.id);
		sitzungs_cookie_setzen(cookies, url, id);
		console.log(`[anmeldung] ${person.benutzername} angemeldet (Paperless).`);
		redirect(303, weiter_lesen(text('weiter')));
	}
};
