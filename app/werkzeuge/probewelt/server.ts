/**
 * Die Probewelt zum Ausprobieren: `npm run probewelt`.
 * Neues kommt, sobald Kvit den alten Bestand kennt (nach etwa 15 s).
 * WELT_ADRESSE=0.0.0.0 öffnet sie für ein Kvit im Container.
 */
import { bestand, neues, welt_bauen, welt_starten } from './welt.ts';

const w = welt_bauen();
bestand(w);
// Anna darf in Kvit die Verbindung ändern, Bo nicht.
w.konten[0].is_superuser = true;
w.token = 'probewelt';
const { url } = await welt_starten(w, Number(process.env.WELT_PORT ?? 59110), process.env.WELT_ADRESSE);
console.log(`Probewelt unter ${url}: ${w.dokumente.length} Dokumente. Neues in 15 Sekunden.`);
console.log(`Styr dazu: Adresse ${url}, Schlüssel ${w.styr.schluessel}.`);
setTimeout(() => {
	neues(w);
	console.log('Neun neue Dokumente abgelegt, eins davon ein Kassenbon.');
}, Number(process.env.NEUES_NACH_MS ?? 15_000));
