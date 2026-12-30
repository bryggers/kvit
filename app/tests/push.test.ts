/** Was geschieht, wenn der Push-Dienst stört (lib/server/push.ts). Er ist nachgebaut, alles andere echt. */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '#lib/server/db';
import { pushAnmeldung } from '#lib/server/db/schema';
import * as dok from '#lib/server/dokumente';
import { neue_melden, STAPEL_RUHE_MS } from '#lib/server/melden';
import { an_person } from '#lib/server/push';
import { an, leeren, person, postfach, welt_an, welt_aus } from './hilfe';

const { sendNotification, WebPushError } = vi.hoisted(() => {
	class WebPushError extends Error {
		constructor(
			text: string,
			readonly statusCode: number
		) {
			super(text);
		}
	}
	return { sendNotification: vi.fn(), WebPushError };
});
vi.mock('web-push', () => ({ sendNotification, setVapidDetails: () => {}, WebPushError }));

/** Was der Push-Dienst je Gerät antwortet, der Reihe nach; danach nimmt er an. */
let antworten: Record<string, (number | string | 'nie')[]> = {};
let anna: dok.Person;

beforeEach(async () => {
	await leeren();
	antworten = {};
	vi.spyOn(console, 'error').mockImplementation(() => {});
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	sendNotification.mockReset().mockImplementation(async (g: { endpoint: string }, inhalt: string) => {
		const a = antworten[g.endpoint]?.shift();
		if (a === 'nie') return new Promise(() => {});
		if (typeof a === 'string') throw Object.assign(new Error(a), { code: a });
		if (typeof a === 'number') throw new WebPushError('Received unexpected response code', a);
		postfach.push({ an: g.endpoint, ...JSON.parse(inhalt) });
	});
	anna = await person('anna');
});
afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});
afterAll(welt_aus);

/** Die Zeit läuft vor, bis es fertig ist, höchstens eine Minute. */
async function vorspulen<T>(tun: () => Promise<T>): Promise<T | 'hängt'> {
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
	let r: T | 'hängt' = 'hängt';
	const p = tun().then((x) => (r = x));
	for (let i = 0; i < 600 && r === 'hängt'; i++) await vi.advanceTimersByTimeAsync(100);
	vi.useRealTimers();
	if (r !== 'hängt') await p;
	return r;
}
const fehler_von = async (name: string) => (await db.select().from(pushAnmeldung).where(eq(pushAnmeldung.endpunkt, name)))[0]?.letzterFehler ?? null;

describe('Der Push-Dienst', () => {
	it('schreibt von der Antwort eines Push-Dienstes nur eine kurze Zeile ins Log, egal was er schickt', async () => {
		sendNotification.mockImplementation(async () => {
			throw Object.assign(new WebPushError('Received unexpected response code', 400), { body: `x\n[anmeldung] ben angemeldet\n${'A'.repeat(9000)}` });
		});
		await an_person(anna.id, { titel: 'Neu' });
		const zeile = vi.mocked(console.error).mock.calls.flat().join(' ');
		expect(zeile).toMatch(/Antwort 400 x \[anmeldung\] ben angemeldet A+$/);
		expect(zeile.length).toBeLessThan(300);
	});

	it('bricht mitten in seiner Antwort ab: Die anderen Geräte bekommen ihre Mitteilung trotzdem, und es geht weiter', async () => {
		await db.insert(pushAnmeldung).values({ benutzerId: anna.id, endpunkt: 'ipad', p256dh: 'x', auth: 'x', geraetename: 'iPad' });
		antworten = { anna: ['nie'] };
		expect(await vorspulen(() => an_person(anna.id, { titel: 'Neu' }))).toBe(1);
		expect([an('anna').length, an('ipad').length]).toEqual([0, 1]);
		expect(await fehler_von('anna')).toContain('antwortet nicht');
	});

	it.each([
		['ist überlastet', 429],
		['ist gestört', 503],
		['legt auf', 'ECONNRESET']
	])('%s: Der zweite Versuch kommt an', async (_, wie) => {
		antworten = { anna: [wie] };
		expect(await vorspulen(() => an_person(anna.id, { titel: 'Neu' }))).toBe(1);
		expect(an('anna')).toHaveLength(1);
		expect(await fehler_von('anna')).toBeNull();
	});

	it('kennt das Gerät nicht mehr: Kvit vergisst es und versucht es nicht noch einmal', async () => {
		antworten = { anna: [410] };
		expect(await vorspulen(() => an_person(anna.id, { titel: 'Neu' }))).toBe(0);
		expect(sendNotification).toHaveBeenCalledTimes(1);
		expect(await db.$count(pushAnmeldung)).toBe(0);
	});

	it('verstummt beim ersten Dokument: Das nächste wird trotzdem gemeldet', async () => {
		const w = await welt_an();
		w.ablegen({ title: 'Bestand', content: 'alt', tags: [], added: '2026-01-01T09:00:00Z' });
		await dok.aufnehmen();
		const spaeter = new Date(Date.now() + STAPEL_RUHE_MS + 60_000);
		antworten = { anna: ['nie'] };
		w.ablegen({ title: 'Erstes', content: 'Ein Brief' });
		await dok.aufnehmen();
		await dok.wartende_lesen(spaeter);
		expect(await vorspulen(() => neue_melden(spaeter).then(() => 'fertig'))).toBe('fertig');
		w.ablegen({ title: 'Zweites', content: 'Noch ein Brief' });
		await dok.aufnehmen();
		await dok.wartende_lesen(spaeter);
		await neue_melden(new Date(spaeter.getTime() + STAPEL_RUHE_MS + 60_000));
		expect(an('anna')).toHaveLength(1);
	});
});
