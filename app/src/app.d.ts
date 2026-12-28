import type { Benutzer } from '#lib/server/db/schema';

declare global {
	namespace App {
		interface Locals {
			benutzer?: Benutzer;
			/** Hash der Sitzung, mit der jemand hereinkam. Fehlt bei der Schein-Anmeldung. */
			sitzung?: string;
			/** Styr weist sich mit dem Schlüssel vom Anklopfen aus (hooks.server.ts). */
			klopft?: import('#lib/server/klopfschluessel').Klopfschluessel;
		}
		interface Error {
			message: string;
			/** Die Anfrage kam nicht durch (hooks.client.ts). */
			netz?: boolean;
		}
		interface PageState {
			/** Einstellungsblatt offen (flaches Routing, EinstellungenBlatt.svelte). */
			einstellungen?: boolean;
		}
	}
	interface Window {
		/** Holt einen Tipp nach, der kam, bevor die App übernommen hatte (app.html). */
		nachholen?: () => Promise<void>;
	}
}

export {};
