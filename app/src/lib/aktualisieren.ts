/** Was „Ziehen zum Aktualisieren“ (components/Aktualisieren.svelte) in Kvit tut, und wo. */
import { refreshAll } from '$app/navigation';
import { keine_verbindung } from './netz';
import { still } from './still';

/** Die drei Bereiche der Tab-Leiste, ihre Unterseiten und die Einstellungen. */
const BEREICHE = ['/neu', '/offen', '/ablage', '/einstellungen', '/dokument/'];

export const erlaubt = (weg: string) => BEREICHE.some((b) => weg.startsWith(b));

/** Ohne Verbindung bleibt stehen, was da ist: Neu laden ersetzte es durch „Keine Verbindung“, samt der IBAN. */
export const laden = async (): Promise<unknown> => (await still(() => refreshAll())) || keine_verbindung();
