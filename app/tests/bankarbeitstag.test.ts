/** Wann Banken überweisen, und dass die erste Erinnerung über Feiertage früh genug kommt. Mit gestellter Uhr. */
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { bankarbeitstag_davor, ist_bankarbeitstag, ostersonntag } from '#lib/server/bankarbeitstag';
import { db } from '#lib/server/db';
import { benutzer, dokument, pushAnmeldung, type Dokument } from '#lib/server/db/schema';
import { tage_dazu, tage_zwischen } from '#lib/server/lesen/text';
import { erinnern, erste_erinnerung, HOECHSTENS_VORHER_TAGE, mitteilung_erinnerung } from '#lib/server/melden';
import { postfach } from './hilfe';

const um = (zeit: string) => vi.setSystemTime(zeit);
beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'] }));
afterEach(() => void vi.useRealTimers());

describe('Bankarbeitstage', () => {
	test('Ostern, und was daran hängt', () => {
		expect([2024, 2026, 2027, 2028, 2030, 2038, 2100].map(ostersonntag)).toEqual(['2024-03-31', '2026-04-05', '2027-03-28', '2028-04-16', '2030-04-21', '2038-04-25', '2100-03-28']);
		expect(['2026-12-24', '2026-12-25', '2026-12-26', '2026-12-28', '2026-12-31', '2027-01-01', '2027-01-04', '2027-03-26', '2027-03-29', '2027-03-30', '2028-05-01', '2027-10-04'].filter((t) => !ist_bankarbeitstag(t))).toEqual(['2026-12-25', '2026-12-26', '2027-01-01', '2027-03-26', '2027-03-29', '2028-05-01']);
	});
	test('die erste Erinnerung kommt drei Tage vorher, über Feiertage am letzten Arbeitstag davor', () => {
		const wann = (f: string) => erste_erinnerung(f, 'ueberweisen');
		expect(['2027-01-02', '2027-01-03', '2027-01-04', '2027-01-05', '2026-12-28', '2027-03-30', '2028-12-27', '2027-02-08', '2027-02-10'].map(wann)).toEqual(['2026-12-30', '2026-12-31', '2026-12-31', '2027-01-02', '2026-12-24', '2027-03-25', '2028-12-22', '2027-02-05', '2027-02-07']);
		// Eine Antwort braucht keine Bank.
		expect(erste_erinnerung('2027-01-04', 'antworten')).toBe('2027-01-01');
	});
	test('dreißig Jahre lang bleibt danach ein Arbeitstag, und nie kommt sie früher, als Kvit nachsieht', () => {
		for (let f = '2026-01-01'; f < '2056-01-01'; f = tage_dazu(f, 1)) {
			const e = erste_erinnerung(f, 'ueberweisen');
			const vorher = tage_zwischen(e, f);
			if (vorher < 3 || vorher > HOECHSTENS_VORHER_TAGE || e > bankarbeitstag_davor(f)) expect.fail(`${f}: ${e}`);
		}
	});
});

describe('Was die erste Erinnerung sagt', () => {
	const beleg = (faellig: string | null, aufgabe = 'ueberweisen') => ({ id: 1, absender: 'Stadtwerke', betrag: 10, waehrung: 'EUR', titel: 'Rechnung', aufgabe, aufgabeText: null, faellig }) as Dokument;
	const satz = (faellig: string, heute: string, aufgabe?: string) => mitteilung_erinnerung(beleg(faellig, aufgabe), heute).text!;
	const zuerst = (faellig: string) => satz(faellig, erste_erinnerung(faellig, 'ueberweisen'));

	test('vor einem Feiertag nennt sie den Tag, bis zu dem es noch reicht', () => {
		// Neujahr 2027 ist ein Freitag.
		expect(['2027-01-01', '2027-01-02', '2027-01-03', '2027-01-04'].map(zuerst)).toEqual([
			'Bitte bis Donnerstag überweisen, danach ist Feiertag.',
			'Bitte bis morgen überweisen, danach ist Feiertag.',
			'Bitte heute noch überweisen, danach ist Feiertag.',
			'Bitte heute noch überweisen, danach ist Feiertag.'
		]);
		// Weihnachten, Ostern, und der 1. Mai an einem Montag.
		expect(['2026-12-28', '2027-03-30', '2028-05-02', '2028-12-27'].map(zuerst)).toEqual([
			'Bitte heute noch überweisen, danach ist Feiertag.',
			'Bitte heute noch überweisen, danach ist Feiertag.',
			'Bitte heute noch überweisen, danach ist Wochenende und Feiertag.',
			'Bitte heute noch überweisen, danach ist Wochenende und Feiertag.'
		]);
	});
	test('sonst zählt sie die Tage wie immer', () => {
		// Silvester selbst, gleich nach dem Feiertag, ein gewöhnliches Wochenende, Neujahr am Samstag (2028), und am 6. Januar überweisen die Banken.
		for (const f of ['2026-12-31', '2027-01-05', '2027-01-11', '2027-02-08', '2028-01-03', '2027-01-06', '2027-01-07']) expect(zuerst(f), f).toBe('Noch 3 Tage Zeit: überweisen.');
		// Eine Antwort braucht keine Bank.
		expect(satz('2027-01-03', '2026-12-31', 'antworten')).toBe('Noch 3 Tage Zeit: antworten.');
	});
	test('reicht es nicht mehr, verspricht sie nichts, und am letzten Tag bleibt es beim Alten', () => {
		expect(['2027-01-01', '2027-01-02', '2027-01-03', '2027-01-04', '2027-01-05'].map((heute) => satz('2027-01-04', heute))).toEqual([
			'Noch 3 Tage Zeit: überweisen.',
			'Noch 2 Tage Zeit: überweisen.',
			'Morgen ist die Frist: überweisen.',
			'Heute ist der letzte Tag: überweisen.',
			'Die Frist ist vorbei, noch offen: überweisen.'
		]);
		expect(satz('2027-01-01', '2026-12-31')).toBe('Morgen ist die Frist: überweisen.');
		expect(mitteilung_erinnerung(beleg(null), '2026-12-31').text).toBe('Seit 10 Tagen offen: überweisen.');
	});
	test('dreißig Jahre lang stimmt es', () => {
		const NAMEN = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
		const wochentag = (t: string) => new Date(`${t}T12:00:00Z`).getUTCDay();
		const gezaehlt = { feiertag: 0, tage: 0 };
		for (let f = '2026-01-01'; f < '2056-01-01'; f = tage_dazu(f, 1)) {
			for (let heute = erste_erinnerung(f, 'ueberweisen'); tage_zwischen(heute, f) > 1; heute = tage_dazu(heute, 1)) {
				const text = satz(f, heute);
				// Alle Tage von heute bis zur Frist, einzeln angesehen statt gerechnet wie dort.
				const tage = Array.from({ length: tage_zwischen(heute, f) + 1 }, (_, i) => tage_dazu(heute, i));
				const m = text.match(/^Bitte (heute noch|bis morgen|bis (\p{L}+tag|Mittwoch)) überweisen, danach ist (Wochenende und )?Feiertag\.$/u);
				if (!m) {
					gezaehlt.tage++;
					const letzter = tage.slice(0, -1).findLastIndex(ist_bankarbeitstag);
					const zu = letzter < 0 ? [] : tage.slice(letzter + 1).filter((t) => !ist_bankarbeitstag(t) && ![0, 6].includes(wochentag(t)));
					if (text !== `Noch ${tage.length - 1} Tage Zeit: überweisen.` || zu.length) expect.fail(`${f}, am ${heute}: ${text}`);
					continue;
				}
				gezaehlt.feiertag++;
				const bis = m[1] === 'heute noch' ? 0 : m[1] === 'bis morgen' ? 1 : tage.findIndex((t) => NAMEN[wochentag(t)] === m[2]);
				const danach = tage.slice(bis + 1);
				const stimmt =
					ist_bankarbeitstag(tage[bis]) && !danach.slice(0, -1).some(ist_bankarbeitstag) && danach.some((t) => !ist_bankarbeitstag(t) && ![0, 6].includes(wochentag(t))) && Boolean(m[3]) === (wochentag(danach[0]) === 6);
				if (!stimmt) expect.fail(`${f}, am ${heute}: ${text}`);
			}
		}
		// Je Jahr ein paar Tage im Dezember, um Neujahr, Ostern und den 1. Mai.
		expect(gezaehlt.feiertag).toBeGreaterThan(300);
		expect(gezaehlt.tage).toBeGreaterThan(20_000);
	});
});

describe('Erinnern über Silvester', () => {
	beforeEach(async () => {
		await db.delete(dokument);
		await db.delete(benutzer);
		postfach.length = 0;
	});
	test('jede Stufe einmal, am richtigen Tag, und nachts keine', async () => {
		um('2026-12-20T10:00:00+01:00');
		const [anna] = await db.insert(benutzer).values({ benutzername: 'anna', anzeigename: 'Anna Muster', neuAb: new Date(0) }).returning();
		await db.insert(pushAnmeldung).values({ benutzerId: anna.id, endpunkt: 'anna', p256dh: 'x', auth: 'x' });
		const da = { art: 'Rechnung', datum: '2026-12-18', hinzugefuegtAm: new Date(), gemeldetAm: new Date(), stand: 'gelesen', betrag: 10, zahlweise: 'ueberweisen', aufgabe: 'ueberweisen' };
		await db.insert(dokument).values([{ ...da, id: 1, titel: 'S', absender: 'Silvester', faellig: '2026-12-31' }, { ...da, id: 2, titel: 'M', absender: 'Montag', faellig: '2027-01-04' }]);
		const kam: string[] = [];
		for (let t = Date.parse('2026-12-27T00:05:00+01:00'); t < Date.parse('2027-01-06T00:00:00+01:00'); t += 3600_000) {
			um(new Date(t).toISOString());
			await erinnern();
			for (const p of postfach.splice(0)) kam.push(`${new Date(t).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', day: 'numeric', month: 'numeric', hour: 'numeric', minute: 'numeric' })} ${p.titel.split(':')[0]}: ${p.text}`);
		}
		expect(kam).toEqual([
			'28.12., 09:05 Silvester: Noch 3 Tage Zeit: überweisen.',
			'30.12., 09:05 Silvester: Morgen ist die Frist: überweisen.',
			'31.12., 09:05 Montag: Bitte heute noch überweisen, danach ist Feiertag.',
			'1.1., 09:05 Silvester: Die Frist ist vorbei, noch offen: überweisen.',
			'3.1., 09:05 Montag: Morgen ist die Frist: überweisen.',
			'5.1., 09:05 Montag: Die Frist ist vorbei, noch offen: überweisen.'
		]);
		expect((await db.select().from(dokument).where(eq(dokument.id, 2)))[0].erinnert).toBe(3);
	});
});
