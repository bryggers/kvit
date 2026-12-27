/**
 * Lesetest für Kassenbons, ohne Paperless und ohne Datenbank: liest jedes Foto
 * und jedes PDF in einem Ordner und schreibt daneben, was herauskam.
 *
 *   BONS=/pruefung/bons npx vitest run --config werkzeuge/lesen-pruefen/bons.config.ts
 *
 * BEKANNT ist eine Datei mit einem Namen je Zeile, wie sie aus Styr kämen. Es
 * gehen echte Anfragen an die Claude-API, je Bon deutlich unter einem Cent.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { test } from 'vitest';
import { bon_lesen } from '#lib/server/lesen/bon';
import { verbrauch } from '#lib/server/lesen/ki';
import { streifen_aus } from '#lib/server/seiten';

const ART: Record<string, string> = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.pdf': 'application/pdf' };

test('bons lesen', async () => {
	const ordner = process.env.BONS ?? 'bons';
	const bekannt = process.env.BEKANNT && existsSync(process.env.BEKANNT) ? readFileSync(process.env.BEKANNT, 'utf8').split('\n').map((x) => x.trim()).filter(Boolean) : [];
	const reihe = readdirSync(ordner).filter((n) => ART[extname(n).toLowerCase()] && (!process.env.NUR || process.env.NUR.split(',').some((x) => n.startsWith(x))));
	const zeilen: string[] = [];
	await Promise.all(
		Array.from({ length: Number(process.env.ZUGLEICH ?? 4) }, async () => {
			for (let n = reihe.shift(); n !== undefined; n = reihe.shift()) {
				const start = Date.now();
				const kopf = (s: string) => `${n}: ${s}, ${((Date.now() - start) / 1000).toFixed(1)} s`;
				try {
					const bilder = await streifen_aus({ daten: new Uint8Array(readFileSync(join(ordner, n))), art: ART[extname(n).toLowerCase()] });
					const b = await bon_lesen(bilder, 'Beleg', bekannt);
					writeFileSync(join(ordner, `${n}.json`), JSON.stringify(b, null, 1));
					zeilen.push(
						b
							? [kopf(`${b.laden}, ${b.tag} ${b.uhrzeit}, Summe ${b.summe}, ${b.stimmt ? 'geht auf' : 'GEHT NICHT AUF'}, ${b.posten.length} Posten, ${bilder.length} Streifen`), ...b.posten.map((p) => `   ${p.ware ? ' ' : '–'} ${p.anzahl}× ${p.text} | ${p.name}${p.vorschlag ? ` → ${p.vorschlag}` : ''}${p.gewicht ? ` | ${p.gewicht} kg` : ''}${p.packung ? ` | ${p.packung.menge} ${p.packung.einheit}` : ''} | ${p.preis.toFixed(2)}`)].join('\n')
							: kopf('kein Kassenbon')
					);
				} catch (f) {
					zeilen.push(kopf(`FEHLER ${(f as Error).message}`));
				}
			}
		})
	);
	console.log(`${zeilen.join('\n')}\n${verbrauch.anfragen} Anfragen, ${verbrauch.hinein} Tokens hinein, ${verbrauch.heraus} heraus`);
});
