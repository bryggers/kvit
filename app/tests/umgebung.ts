/**
 * Ersatz für `$app/env/private` und `$app/env/public` in den Tests
 * (vitest.config.ts). Paperless und die Claude-API sind die Probewelt;
 * ihre Adresse setzt `welt_an()` in tests/hilfe.ts.
 */
export const DATABASE_URL = 'pglite://speicher';
export const DB_VERBINDUNGEN = 1;
export const SCHEIN_BENUTZER: string | undefined = undefined;
export const TZ = 'Europe/Berlin';
export let OIDC_ISSUER: string | undefined = 'https://sso.test/realms/kvit';
export let OIDC_CLIENT_ID: string | undefined = 'kvit-test';
export function oidc_setzen(issuer?: string, client?: string, secret?: string, gruppen: string[] = []) {
	[OIDC_ISSUER, OIDC_CLIENT_ID, OIDC_CLIENT_SECRET, OIDC_GRUPPEN] = [issuer, client, secret, gruppen];
}
export let OIDC_CLIENT_SECRET: string | undefined = 'nicht-geheim';
export const OIDC_NAME = 'SSO';
export const OIDC_SCOPES: string[] | undefined = undefined;
export let OIDC_GRUPPEN: string[] = ['haushalt'];
export const VAPID_PUBLIC_KEY: string | undefined = 'test';
export const VAPID_PRIVATE_KEY: string | undefined = 'test';
export const VAPID_SUBJECT: string | undefined = 'mailto:test@example.org';
export let PAPERLESS_URL = 'http://127.0.0.1:1';
export let PAPERLESS_TOKEN = 'test';
export let PAPERLESS_LINK: string | undefined = 'https://paper.example.org';
export const PAPERLESS_NUR_LESEN = false;
export const ANTHROPIC_API_KEY: string | undefined = 'test';
export let ANTHROPIC_BASE_URL: string | undefined = undefined;
/** Jede Testdatei startet ihre eigene Probewelt auf einem freien Port. */
export function probewelt_unter(url: string) {
	PAPERLESS_URL = ANTHROPIC_BASE_URL = url;
}
export let KI_ANBIETER: string | undefined;
export let KI_SCHLUESSEL: string | undefined;
export let KI_ADRESSE: string | undefined;
export let KI_MODELL: string | undefined;
export function ki_setzen(anbieter?: string, adresse?: string, modell?: string, schluessel?: string) {
	[KI_ANBIETER, KI_ADRESSE, KI_MODELL, KI_SCHLUESSEL] = [anbieter, adresse, modell, schluessel];
}
export let BONERKENNUNG = 'auto';
export let KI_NUR_BONS = false;
export let KI_OHNE: string[] = [];
export let [FELD_BETRAG, FELD_FAELLIG, FELD_ERLEDIGT]: (string | undefined)[] = ['Betrag', 'Fällig am', 'Erledigt am'];
export let EIGENE_ADRESSE: string | undefined = undefined;
export const METRIK_URL: string | undefined = undefined;
export let METRIK_SCHLUESSEL: string | undefined = undefined;
/** Einzelne Werte anders als oben. Ohne Angabe gilt wieder, was oben steht. */
export function umgebung_setzen(o: { BONERKENNUNG?: string; KI_NUR_BONS?: boolean; KI_OHNE?: string[]; FELD_BETRAG?: string | null; FELD_FAELLIG?: string | null; FELD_ERLEDIGT?: string | null; METRIK_SCHLUESSEL?: string; PAPERLESS_TOKEN?: string; PAPERLESS_LINK?: string; EIGENE_ADRESSE?: string } = {}) {
	const feld = (wert: string | null | undefined, sonst: string) => (wert === undefined ? sonst : (wert ?? undefined));
	BONERKENNUNG = o.BONERKENNUNG ?? 'auto';
	KI_NUR_BONS = o.KI_NUR_BONS ?? false;
	KI_OHNE = o.KI_OHNE ?? [];
	METRIK_SCHLUESSEL = o.METRIK_SCHLUESSEL;
	EIGENE_ADRESSE = o.EIGENE_ADRESSE;
	PAPERLESS_TOKEN = o.PAPERLESS_TOKEN ?? 'test';
	PAPERLESS_LINK = o.PAPERLESS_LINK ?? 'https://paper.example.org';
	[FELD_BETRAG, FELD_FAELLIG, FELD_ERLEDIGT] = [feld(o.FELD_BETRAG, 'Betrag'), feld(o.FELD_FAELLIG, 'Fällig am'), feld(o.FELD_ERLEDIGT, 'Erledigt am')];
}
