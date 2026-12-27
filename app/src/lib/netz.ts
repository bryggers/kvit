/**
 * Scheitert ein Formular am Netz statt am Server, bleibt die Seite
 * stehen, und unten steht, was nicht geklappt hat. Ohne das ersetzte
 * SvelteKit die Seite durch die Fehlerseite, und das Getippte wäre weg.
 */
import { hinweis_zeigen } from './hinweis.svelte';

export const NICHT_ERREICHT = 'Keine Verbindung zu Kvit.';

/** Mit `was` („das Konto“) sagt der Hinweis, was offen blieb. */
export function keine_verbindung(was?: string, zustand = 'ist unverändert') {
	hinweis_zeigen({ text: was ? `Keine Verbindung – ${was} ${zustand}.` : 'Keine Verbindung zu Kvit.' });
}

/**
 * Lag es an der Verbindung? `TypeError` wirft `fetch` selbst, `TimeoutError`,
 * wenn die Frist ablief, `netz` setzt `hooks.client.ts` für `use:enhance`.
 */
export const am_netz = (fehler: unknown) =>
	(typeof navigator !== 'undefined' && navigator.onLine === false) ||
	fehler instanceof TypeError ||
	(fehler as { name?: string } | null)?.name === 'TimeoutError' ||
	(typeof fehler === 'object' && fehler !== null && (fehler as App.Error).netz === true);
