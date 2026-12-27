/**
 * Lesetest an einem echten Bestand, nur lesend. Jedes Dokument wird so
 * gelesen, als wäre es drei Tage nach seinem Datum abgelegt worden.
 *
 *   AB=2025-01-01 ZIEL=/pruefung/ergebnis.json \
 *   npx vitest run --config werkzeuge/lesen-pruefen/vitest.config.ts
 *
 * NUR=12,13 liest nur diese. WER=anna nimmt dazu, was in Paperless Anna
 * gehört; sonst bleibt alles draußen, was jemandem gehört. Steht im Titel
 * ein Betrag, wird verglichen.
 */
import { writeFileSync } from 'node:fs';
import { test } from 'vitest';
import { betrag_im_titel } from '#lib/dokument';
import { lesen } from '#lib/server/lesen';
import { verbrauch } from '#lib/server/lesen/ki';
import { tage_dazu } from '#lib/server/lesen/text';
import * as pl from '#lib/server/paperless';

test('lesen', async () => {
	const ab = process.env.AB ?? '2025-01-01';
	const nur = process.env.NUR?.split(',').map(Number);
	const ids: number[] = nur ?? [];
	if (!nur) {
		for (let seite = 1; seite < 100; seite++) {
			const s = await pl.ablage({ seite, meins: (konto) => konto === process.env.WER });
			ids.push(...s.dokumente.filter((d) => d.created >= ab).map((d) => d.id));
			if (!s.weiter || s.dokumente.every((d) => d.created < ab)) break;
		}
	}
	const aus: unknown[] = [];
	const reihe = [...ids];
	const start = Date.now();
	await Promise.all(
		Array.from({ length: Number(process.env.ZUGLEICH ?? 6) }, async () => {
			for (let id = reihe.shift(); id !== undefined; id = reihe.shift()) {
				const d = (await pl.eines(id))!;
				const { absender, art } = await pl.namen(d);
				try {
					const g = await lesen(d, tage_dazu(d.created, 3));
					aus.push({ id, tag: d.created, absender, art, titel: d.title, im_titel: betrag_im_titel(d.title)?.betrag ?? null, ...g });
				} catch (f) {
					aus.push({ id, tag: d.created, absender, art, titel: d.title, fehler: (f as Error).message });
				}
			}
		})
	);
	writeFileSync(process.env.ZIEL ?? 'ergebnis.json', JSON.stringify(aus));
	console.log(`${aus.length} Dokumente in ${Math.round((Date.now() - start) / 1000)} s, ${verbrauch.anfragen} mit KI, ${verbrauch.hinein} Tokens hinein, ${verbrauch.heraus} heraus`);
});
