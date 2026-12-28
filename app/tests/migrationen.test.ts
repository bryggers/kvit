/** Was eine Migration an den Daten ändert, an einem Bestand von davor. */
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { expect, test } from 'vitest';

/** Eine Datenbank, wie sie vor der Migration mit dieser Nummer aussah. */
async function davor(nummer: number) {
	const pg = new PGlite();
	const ordner = await mkdtemp(join(tmpdir(), 'kvit-migration-'));
	await cp('./drizzle', ordner, { recursive: true });
	const liste = join(ordner, 'meta/_journal.json');
	const journal = JSON.parse(await readFile(liste, 'utf8')) as { entries: { idx: number }[] };
	await writeFile(liste, JSON.stringify({ ...journal, entries: journal.entries.filter((e) => e.idx < nummer) }));
	await migrate(drizzle(pg), { migrationsFolder: ordner });
	await rm(ordner, { recursive: true });
	return { pg, danach: () => migrate(drizzle(pg), { migrationsFolder: './drizzle' }) };
}

const [EPOCHE, ERSTER, ZWEITER, GEWECHSELT] = ['1970-01-01T00:00:00Z', '2026-10-01T08:00:00Z', '2026-10-01T09:00:00Z', '2026-12-01T20:00:00Z'];

test.each([
	['die erste Person hat hin- und hergeschaltet', ['alles', GEWECHSELT, ERSTER], [EPOCHE, null]],
	['… und steht gerade auf „nur, wenn etwas zu tun ist“', ['offen', GEWECHSELT, ERSTER], [EPOCHE, EPOCHE]],
	['die erste Person hat nie umgeschaltet', ['alles', EPOCHE, ERSTER], [EPOCHE, null]],
	['… oder nur in die eine Richtung', ['offen', EPOCHE, ERSTER], [EPOCHE, EPOCHE]],
	['die zweite Person hat nie umgeschaltet', ['offen', ZWEITER, ZWEITER], [ZWEITER, null]],
	['die zweite Person bekommt inzwischen alles', ['alles', GEWECHSELT, ZWEITER], [GEWECHSELT, null]],
	['… und gerade wieder nur Offenes', ['offen', GEWECHSELT, ZWEITER], [GEWECHSELT, GEWECHSELT]]
])('0005, „Neu“ nach dem Update: %s', async (_, [umfang, neu_ab, angelegt_am], soll) => {
	const { pg, danach } = await davor(5);
	const dazu = (name: string, ...werte: string[]) => pg.query('insert into benutzer (benutzername, anzeigename, umfang, neu_ab, angelegt_am) values ($1, $1, $2, $3, $4)', [name, ...werte]);
	await dazu('gemeint', umfang, neu_ab, angelegt_am);
	if (angelegt_am !== ERSTER) await dazu('erste', 'alles', EPOCHE, ERSTER);
	await danach();
	const { rows } = await pg.query<{ neu_ab: Date; alles_ab: Date | null }>("select neu_ab, alles_ab from benutzer where benutzername = 'gemeint'");
	expect([rows[0].neu_ab, rows[0].alles_ab]).toEqual(soll.map((x) => x && new Date(x)));
});
