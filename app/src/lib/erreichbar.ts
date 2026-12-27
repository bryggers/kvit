/**
 * Ist Kvit gerade da? Wer eine Seite neu lädt, obwohl der Server nicht
 * antwortet, ersetzt sie durch „Keine Verbindung“, und die IBAN, die man
 * vielleicht gerade braucht, ist weg. Deshalb fragt vorher, wer von sich aus
 * neu lädt. Ist das VPN aus, kommt gar keine Antwort, daher die Grenze.
 */
export const erreichbar = (ms = 5000): Promise<boolean> => fetch('/gesundheit', { cache: 'no-store', signal: AbortSignal.timeout(ms) }).then((r) => r.ok, () => false);
