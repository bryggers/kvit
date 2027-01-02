/**
 * Die Probewelt zum Ausprobieren: `npm run probewelt`.
 * Neues kommt, sobald Kvit den alten Bestand kennt (nach etwa 15 s).
 * WELT_ADRESSE=0.0.0.0 öffnet sie für ein Kvit im Container.
 */
import { archiv } from './archiv.ts';
import { bestand, neues, welt_bauen, welt_starten } from './welt.ts';

const w = welt_bauen();
// ARCHIV=klein: nur die knapp hundert, mit denen auch die Tests rechnen.
if (process.env.ARCHIV === 'klein') bestand(w);
else archiv(w);
w.einlesen_ms = Number(process.env.EINLESEN_MS ?? 6000);
// Anna darf in Kvit die Verbindung ändern, Ben nicht.
w.konten[0].is_superuser = true;
w.token = 'probewelt';
const { url } = await welt_starten(w, Number(process.env.WELT_PORT ?? 59110), process.env.WELT_ADRESSE);
const warten_ms = Number(process.env.NEUES_NACH_MS ?? 15_000);
console.log(`Probewelt unter ${url}: ${w.dokumente.length} Dokumente. Neues in ${Math.round(warten_ms / 1000)} Sekunden.`);
console.log(`Styr dazu: Adresse ${url}, Schlüssel ${w.styr.schluessel}.`);
let da = false;
const jetzt = () => {
	if (da) return;
	da = true;
	neues(w);
	console.log('Neun neue Dokumente abgelegt, eins davon ein Kassenbon.');
};
setTimeout(jetzt, warten_ms);
// Oder auf Zuruf: kill -USR2 <pid>
process.on('SIGUSR2', jetzt);
