/** Ersatz für `$app/env` beim Lesetest: direkt aus der Umgebung, und Paperless immer nur lesend. */
const e = process.env;
export const PAPERLESS_URL = e.PAPERLESS_URL!;
export const PAPERLESS_TOKEN = e.PAPERLESS_TOKEN!;
export const PAPERLESS_LINK: string | undefined = undefined;
export const PAPERLESS_NUR_LESEN = true;
export const ANTHROPIC_API_KEY = e.ANTHROPIC_API_KEY;
export const ANTHROPIC_BASE_URL: string | undefined = undefined;
export const KI_MODELL = e.KI_MODELL || 'claude-haiku-5-5';
export const KI_OHNE = (e.KI_OHNE ?? '').split(',').map((x) => x.trim()).filter(Boolean);
export const [FELD_BETRAG, FELD_FAELLIG, FELD_ERLEDIGT] = ['Betrag', 'Fällig am', 'Erledigt am'];
export const TZ = 'Europe/Berlin';
