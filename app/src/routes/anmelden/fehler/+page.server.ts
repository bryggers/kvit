import type { PageServerLoad } from './$types';
import { anmeldung_konfig } from '#lib/server/anmeldung_konfig';
import { FEHLERGRUENDE, fehler_text, type FehlerGrund } from '#lib/server/anmeldefehler';

/** Was bei der Anmeldung schiefging, mit dem, was zu tun ist. Die Einzelheiten stehen im Log. */
export const load: PageServerLoad = ({ url }) => {
	const roh = url.searchParams.get('grund') as FehlerGrund | null;
	const grund: FehlerGrund = roh && FEHLERGRUENDE.includes(roh) ? roh : 'unbekannt';
	const { oidc } = anmeldung_konfig();
	return fehler_text(grund, {
		issuer: oidc?.issuer ?? null,
		name: oidc?.name ?? 'Der Anbieter',
		rueckruf: new URL('/anmelden/rueckruf', url.origin).href
	});
};
