/**
 * Wie man hineinkommt: über OpenID Connect, sobald OIDC_ISSUER und
 * OIDC_CLIENT_ID gesetzt sind, sonst mit dem Konto aus Paperless
 * (paperless_konto.ts). Nie beides zugleich: Wer beim Anbieter Gruppen und
 * zweiten Faktor verlangt, soll nicht durch die Hintertür umgangen werden.
 *
 * Hier steht, was nur zusammen geht; die einzelnen Werte prüft schon
 * env.ts. Ein Fehler bricht den Start ab (hooks.server.ts › init).
 */
import { OIDC_CLIENT_ID, OIDC_CLIENT_SECRET, OIDC_GRUPPEN, OIDC_ISSUER, OIDC_NAME, OIDC_SCOPES } from '$app/env/private';

export type OidcKonfig = {
	issuer: string;
	client_id: string;
	/** Leer = öffentlicher Client, nur PKCE. */
	client_secret?: string;
	/** Beschriftung des Knopfs. */
	name: string;
	/** Fest vorgegeben; sonst wählt auth.ts nach der Discovery. */
	scopes?: string[];
	/** Nur wer in einer davon ist, kommt hinein. Leer = alle, die der Anbieter durchlässt. */
	gruppen: string[];
};

export type AnmeldeKonfig = { oidc: OidcKonfig | null; /** Mit Name und Passwort aus Paperless. */ paperless: boolean };

let aktuell: AnmeldeKonfig | undefined;
const beim_wechsel: Array<() => void> = [];

export function anmeldung_konfig(): AnmeldeKonfig {
	if (aktuell) return aktuell;
	const fehlt = [!OIDC_ISSUER && 'OIDC_ISSUER', !OIDC_CLIENT_ID && 'OIDC_CLIENT_ID'].filter((x) => !!x);
	// Steht irgendetwas davon da, war OpenID Connect gemeint. Ein Tippfehler soll nicht unbemerkt den anderen Weg öffnen.
	if (fehlt.length && (OIDC_ISSUER || OIDC_CLIENT_ID || OIDC_CLIENT_SECRET || OIDC_GRUPPEN.length)) {
		throw new Error(`${fehlt.join(' und ')} fehlt. Für OpenID Connect beide setzen, oder alle OIDC_… leer lassen: Dann meldet man sich mit dem Konto aus Paperless an.`);
	}
	if (!OIDC_ISSUER || !OIDC_CLIENT_ID) return (aktuell = { oidc: null, paperless: true });
	return (aktuell = {
		paperless: false,
		oidc: {
			issuer: OIDC_ISSUER,
			client_id: OIDC_CLIENT_ID,
			client_secret: OIDC_CLIENT_SECRET || undefined,
			name: OIDC_NAME || 'SSO',
			scopes: OIDC_SCOPES?.length ? OIDC_SCOPES : undefined,
			gruppen: OIDC_GRUPPEN
		}
	});
}

/** Für Tests: eine andere Konfiguration setzen. Zwischenspeicher (Discovery) gehen mit. */
export function konfig_setzen(k: AnmeldeKonfig | undefined) {
	aktuell = k;
	for (const f of beim_wechsel) f();
}

/** Für Module, die etwas aus der Konfiguration zwischenspeichern. */
export function bei_konfig_wechsel(f: () => void) {
	beim_wechsel.push(f);
}
