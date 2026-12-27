/** „Erledigt“ nach Jahren: Es kommt stückweise, und trotzdem fehlt nichts, auch nicht, was im selben Augenblick abgehakt wurde. */
import { afterAll, beforeEach, describe, expect, test } from 'vitest';
import { sql } from 'drizzle-orm';
import { db } from '#lib/server/db';
import { dokument } from '#lib/server/db/schema';
import { erledigte, ist_stelle, type Person } from '#lib/server/dokumente';
import { erledigt_stueck } from '#lib/server/zeilen';
import { GET } from '../src/routes/offen/mehr/+server';
import { fangen, leeren, person, welt_an, welt_aus } from './hilfe';

let anna: Person;
let ben: Person;
beforeEach(async () => {
	await leeren();
	await welt_an();
	[anna, ben] = [await person('anna'), await person('ben')];
});
afterAll(welt_aus);

/** `zahl` Abgehakte, immer drei im selben Augenblick, einer davon nur Mikrosekunden später. Jeder zehnte gehört Anna allein. */
async function abgehakt(zahl: number) {
	const um = (i: number) => new Date(Date.parse('2026-12-20T12:00:00Z') - Math.floor(i / 3) * 3600_000);
	await db.insert(dokument).values(
		Array.from({ length: zahl }, (_, i) => ({ id: 1000 + i, titel: `Rechnung ${i}`, absender: 'Stadtwerke Musterstadt', art: 'Rechnung', datum: '2026-01-01', hinzugefuegtAm: um(i), stand: 'gelesen', eingang: false, aufgabe: 'ueberweisen', betrag: 10 + i, besitzer: i % 10 === 9 ? 'anna' : null, erledigtAm: um(i), erledigtVon: ben.id, erledigtAls: 'getan' }))
	);
	await db.execute(sql`update dokument set erledigt_am = erledigt_am + interval '3 microseconds' where id % 3 = 0`);
}
async function alle(p: Person) {
	const stuecke = [await erledigt_stueck(p)];
	while (stuecke.at(-1)!.weiter) stuecke.push(await erledigt_stueck(p, { vor: stuecke.at(-1)!.weiter! }));
	return stuecke;
}

describe('Erledigt, stückweise', () => {
	test('zusammen ist es alles, das Jüngste zuerst, jedes einmal, und jede Person sieht nur ihres', async () => {
		await abgehakt(200);
		const [a, b] = [await alle(anna), await alle(ben)];
		expect(a.map((s) => s.zeilen.length)).toEqual([60, 60, 60, 20]);
		expect(b.map((s) => s.zeilen.length)).toEqual([60, 60, 60]);
		for (const s of [a, b]) {
			const stellen = s.flatMap((x) => x.zeilen.map((z) => z.stelle));
			expect(stellen).toEqual([...new Set(stellen)].sort().reverse());
		}
	});
	test('holt noch einmal genau so weit, wie es schon da war', async () => {
		await abgehakt(200);
		const [erstes, zweites, drittes, viertes] = await alle(anna);
		expect(await erledigt_stueck(anna, { vor: erstes.weiter!, bis: drittes.weiter })).toEqual({ zeilen: [...zweites.zeilen, ...drittes.zeilen], weiter: drittes.weiter });
		expect((await erledigt_stueck(anna, { vor: erstes.weiter!, bis: null })).zeilen).toEqual([zweites, drittes, viertes].flatMap((s) => s.zeilen));
	});
	test('unterwegs geht es nur mit einer gültigen Stelle weiter', async () => {
		await abgehakt(130);
		const holen = (o: Record<string, string>) => fangen(() => GET({ url: new URL(`https://kvit.example.org/offen/mehr?${new URLSearchParams(o)}`), locals: { benutzer: ben } } as never) as Promise<Response>);
		const vor = (await erledigt_stueck(ben)).weiter!;
		expect(ist_stelle(vor)).toBe(true);
		expect(await (await holen({ vor })).wert!.json()).toEqual(await erledigt_stueck(ben, { vor }));
		expect(await (await holen({ vor, bis: '' })).wert!.json()).toEqual(await erledigt_stueck(ben, { vor, bis: null }));
		for (const falsch of [{}, { vor: '2026-12-01' }, { vor, bis: '1' }]) expect((await holen(falsch as Record<string, string>)).wurf?.status, JSON.stringify(falsch)).toBe(400);
	});
	test('ohne Erledigtes ist sie leer und zu Ende', async () => {
		expect(await erledigte(anna)).toEqual({ zeilen: [], weiter: null });
	});
});
