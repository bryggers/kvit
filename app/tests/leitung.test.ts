/**
 * Die Leitung zum Server (`lib/leitung.ts`), mit nachgebauter `EventSource`,
 * nachgebautem `fetch` und gestellter Uhr. Kein Netz, kein Browser.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { leitung } from '#lib/leitung';

class Quelle {
	static readonly CONNECTING = 0;
	static readonly OPEN = 1;
	static readonly CLOSED = 2;
	static alle: Quelle[] = [];
	static offen = () => Quelle.alle.filter((q) => q.readyState !== 2);
	readyState = 0;
	onopen: (() => void) | null = null;
	onerror: (() => void) | null = null;
	#hoerer: Record<string, (e: { data: string }) => void> = {};
	constructor(readonly adresse: string) {
		Quelle.alle.push(this);
	}
	addEventListener(name: string, tun: (e: { data: string }) => void) {
		this.#hoerer[name] = tun;
	}
	close() {
		this.readyState = 2;
	}
	/* Was der Server oder das Netz tut: */
	auf() {
		if (this.readyState === 2) return;
		this.readyState = 1;
		this.onopen?.();
	}
	sagt(name: 'puls' | 'aenderung' | 'stand', stand?: number) {
		if (this.readyState === 1) this.#hoerer[name]?.({ data: JSON.stringify(stand === undefined ? {} : { stand, lauf: 'a' }) });
	}
	/** Der Browser versucht es selbst wieder. */
	wackelt() {
		this.readyState = 0;
		this.onerror?.();
	}
	/** Nach einer 502 gibt der Browser auf. */
	gibt_auf() {
		this.readyState = 2;
		this.onerror?.();
	}
}
const letzte = () => Quelle.alle.at(-1)!;

let gemeldet: ReturnType<typeof vi.fn<(nummer?: number, lauf?: string) => void>>;
let verpasst: ReturnType<typeof vi.fn<() => void>>;
let band: boolean;
let zu: () => void;
/** Jede Nachfrage wartet, bis der Test sie beantwortet. */
let fragen: { antworten: (status: number) => Promise<void>; angehalten: () => boolean }[];
let sichtbar: 'visible' | 'hidden';
const dokument = new EventTarget();
const fenster = new EventTarget();
const sicht = (wie: typeof sichtbar) => {
	sichtbar = wie;
	dokument.dispatchEvent(new Event('visibilitychange'));
};
const vor = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
	vi.useFakeTimers({ now: new Date('2026-12-23T12:00:00Z') });
	Quelle.alle = [];
	fragen = [];
	sichtbar = 'visible';
	vi.stubGlobal('EventSource', Quelle);
	Object.defineProperty(dokument, 'visibilityState', { get: () => sichtbar, configurable: true });
	vi.stubGlobal('document', dokument);
	vi.stubGlobal('window', fenster);
	vi.stubGlobal('fetch', (_: string, { signal }: { signal: AbortSignal }) => {
		return new Promise<{ status: number }>((ja, nein) => {
			signal.addEventListener('abort', () => nein(new Error('abgebrochen')));
			fragen.push({ antworten: async (status) => (status ? ja({ status }) : nein(new TypeError('Kein Netz')), void (await vor(0))), angehalten: () => signal.aborted });
		});
	});
	gemeldet = vi.fn<(nummer?: number, lauf?: string) => void>();
	verpasst = vi.fn<() => void>();
	band = false;
	zu = leitung({ gemeldet, verpasst, steht: (ja) => (band = !ja) });
});
afterEach(() => {
	zu();
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe('Verbinden', () => {
	test('gibt die Nummer jeder Änderung weiter, ein Lebenszeichen sagt nichts Neues', () => {
		letzte().auf();
		letzte().sagt('puls');
		expect(gemeldet).not.toHaveBeenCalled();
		letzte().sagt('aenderung', 12);
		expect(gemeldet.mock.calls).toEqual([[12, 'a']]);
		expect(verpasst).not.toHaveBeenCalled();
	});

	test('eine Änderung ohne Nummer, von einem Server vor 0.2.1, gibt sie auch weiter', () => {
		letzte().auf();
		letzte().sagt('aenderung');
		expect(gemeldet.mock.calls).toEqual([[undefined, undefined]]);
	});

	test('sagt der Server beim Verbinden, wie weit er ist, erfährt es die Seite: Was seit ihren Daten geschah, hat ihr sonst niemand gesagt', async () => {
		await vor(2500);
		letzte().auf();
		letzte().sagt('stand', 7);
		expect(gemeldet.mock.calls).toEqual([[7, 'a']]);
		expect(verpasst).not.toHaveBeenCalled();
	});

	test('ein Wackler, den der Browser selbst heilt, fragt wieder nach dem Stand', async () => {
		letzte().auf();
		letzte().wackelt();
		await vor(3000);
		letzte().auf();
		letzte().sagt('stand', 8);
		expect(gemeldet.mock.calls).toEqual([[8, 'a']]);
		expect(Quelle.alle).toHaveLength(1);
		expect(band).toBe(false);
	});

	test('gibt der Browser auf, fragt sie nach, bis der Server wieder da ist, und lädt erst dann', async () => {
		letzte().auf();
		letzte().gibt_auf();
		for (const status of [502, 0, 503]) {
			await vor(3000);
			await fragen.at(-1)!.antworten(status);
		}
		expect([fragen.length, Quelle.alle.length, gemeldet.mock.calls.length + verpasst.mock.calls.length]).toEqual([3, 1, 0]);
		await vor(3000);
		await fragen.at(-1)!.antworten(200);
		expect(Quelle.alle).toHaveLength(2);
		letzte().auf();
		letzte().sagt('stand', 9);
		expect(gemeldet.mock.calls).toEqual([[9, 'a']]);
	});

	test('ist die Sitzung vorbei, lädt sie einmal neu (das führt zur Anmeldung) und fragt nicht im Kreis', async () => {
		letzte().auf();
		letzte().gibt_auf();
		await vor(3000);
		await fragen[0].antworten(401);
		expect(verpasst).toHaveBeenCalledTimes(1);
		await vor(30_000);
		expect([fragen.length, verpasst.mock.calls.length]).toEqual([1, 1]);
	});
});

describe('Nie zwei zugleich', () => {
	test('kommt die App nach vorn, während noch eine Nachfrage läuft, bleibt es bei der neuen Leitung', async () => {
		letzte().auf();
		letzte().gibt_auf();
		await vor(3000);
		expect(fragen).toHaveLength(1);
		sicht('hidden');
		await vor(6000);
		sicht('visible');
		const heil = letzte();
		heil.auf();
		expect(verpasst).toHaveBeenCalledTimes(1);
		expect(fragen[0].angehalten()).toBe(true);
		// Die alte Nachfrage darf die heile Leitung nicht mehr ersetzen: Was dabei geschähe, hörte niemand.
		await vor(20_000);
		expect(fragen).toHaveLength(1);
		expect(Quelle.offen()).toEqual([heil]);
	});

	test('drei Netzwechsel während einer 502 hinterlassen nicht drei Ketten von Nachfragen', async () => {
		letzte().auf();
		letzte().gibt_auf();
		await vor(3000);
		for (let i = 0; i < 3; i++) {
			fenster.dispatchEvent(new Event('online'));
			letzte().gibt_auf();
			await vor(1000);
		}
		const vorher = fragen.length;
		// Eine Kette fragt alle drei Sekunden einmal.
		for (let i = 0; i < 4; i++) {
			await vor(3000);
			for (const f of fragen) if (!f.angehalten()) await f.antworten(502);
		}
		expect(fragen.length - vorher).toBeLessThanOrEqual(4);
		expect(Quelle.offen()).toHaveLength(0);
	});

	test('nach dem Aufräumen verbindet nichts mehr, auch keine laufende Nachfrage', async () => {
		letzte().auf();
		letzte().gibt_auf();
		await vor(3000);
		zu();
		await fragen[0].antworten(200);
		fenster.dispatchEvent(new Event('online'));
		sicht('hidden');
		await vor(120_000);
		sicht('visible');
		expect(Quelle.alle).toHaveLength(1);
		expect(Quelle.offen()).toHaveLength(0);
	});
});

describe('Still geworden', () => {
	test('bleibt das Lebenszeichen aus, verbindet sie sich neu; im Hintergrund nicht', async () => {
		letzte().auf();
		for (let i = 0; i < 4; i++) {
			await vor(25_000);
			letzte().sagt('puls');
		}
		expect(Quelle.alle).toHaveLength(1);
		sicht('hidden');
		await vor(300_000);
		expect(Quelle.alle).toHaveLength(1);
		sicht('visible');
		expect(Quelle.alle).toHaveLength(2);
		letzte().auf();
		await vor(75_000);
		expect(Quelle.alle).toHaveLength(3);
		expect(Quelle.offen()).toHaveLength(1);
	});

	test('hängt die Verbindung, ohne einen Fehler zu melden, steht das nach fünf Sekunden da', async () => {
		letzte().auf();
		sicht('hidden');
		await vor(60_000);
		// VPN aus: Es kommt weder ein Fehler noch eine Antwort.
		sicht('visible');
		await vor(4000);
		expect(band).toBe(false);
		await vor(2000);
		expect(band).toBe(true);
		letzte().auf();
		expect(band).toBe(false);
	});

	test('kommt die App nach vorn, beginnt die Wartezeit fürs Band von vorn', async () => {
		letzte().auf();
		letzte().wackelt();
		await vor(6000);
		expect(band).toBe(true);
		sicht('hidden');
		await vor(10_000);
		sicht('visible');
		expect(band).toBe(false);
		await vor(1000);
		letzte().auf();
		await vor(10_000);
		expect(band).toBe(false);
	});
});

describe('Im Hintergrund', () => {
	test('ruht nach kurzer Schonzeit alles: keine Leitung, keine Uhr, keine Nachfrage, auch wenn das Netz wechselt', async () => {
		letzte().auf();
		sicht('hidden');
		await vor(2900);
		expect(Quelle.offen()).toHaveLength(1);
		await vor(200);
		expect([Quelle.offen().length, vi.getTimerCount()]).toEqual([0, 0]);
		fenster.dispatchEvent(new Event('online'));
		await vor(600_000);
		expect([Quelle.alle.length, fragen.length, vi.getTimerCount()]).toEqual([1, 0, 0]);
	});

	test('hört auch das Nachfragen auf, wenn der Server gerade weg ist', async () => {
		letzte().auf();
		letzte().gibt_auf();
		sicht('hidden');
		await vor(60_000);
		expect(fragen.length).toBeLessThanOrEqual(1);
		expect(vi.getTimerCount()).toBe(0);
	});

	test('beim Aufwachen verbindet sie sich neu und lädt alles einmal, aber erst, wenn sie steht', async () => {
		letzte().auf();
		sicht('hidden');
		await vor(20_000);
		sicht('visible');
		expect(Quelle.offen()).toHaveLength(1);
		expect(verpasst).not.toHaveBeenCalled();
		letzte().auf();
		letzte().sagt('stand', 3);
		expect(verpasst).toHaveBeenCalledTimes(1);
	});

	test('liefert iOS nach dem Einfrieren erst nach, was noch in der Leitung lag, lädt sie nach dem Verbinden trotzdem noch einmal', () => {
		letzte().auf();
		sicht('hidden');
		vi.setSystemTime(new Date('2026-12-24T06:30:00Z'));
		// Vor dem Wecken kommt noch das Lebenszeichen von gestern an, und der Tag hat gewechselt. Das Netz ist vielleicht noch gar nicht da.
		letzte().sagt('puls');
		expect(verpasst).toHaveBeenCalledTimes(1);
		sicht('visible');
		letzte().auf();
		expect(verpasst).toHaveBeenCalledTimes(2);
	});

	test('nur kurz weggesehen: dieselbe Leitung, und nichts lädt', async () => {
		letzte().auf();
		sicht('hidden');
		await vor(1500);
		sicht('visible');
		await vor(5000);
		expect([Quelle.alle.length, verpasst.mock.calls.length]).toEqual([1, 0]);
	});

	test('kurz weggesehen, und sie ist inzwischen zu: sofort eine neue, nicht erst nach der Pause', async () => {
		letzte().auf();
		sicht('hidden');
		await vor(500);
		letzte().gibt_auf();
		sicht('visible');
		expect(Quelle.offen()).toHaveLength(1);
		letzte().auf();
		expect(verpasst).toHaveBeenCalledTimes(1);
	});

	test('hält iOS die App an, ehe die Schonzeit um ist, zählt die Uhr und nicht der Zeitgeber', () => {
		letzte().auf();
		sicht('hidden');
		// Angehalten: Die Zeit vergeht, kein Zeitgeber läuft.
		vi.setSystemTime(Date.now() + 15_000);
		sicht('visible');
		expect(Quelle.alle).toHaveLength(2);
		letzte().auf();
		expect(verpasst).toHaveBeenCalledTimes(1);
	});
});

describe('Der Tag wechselt', () => {
	test('nach Mitternacht lädt sie neu, auch wenn sonst nichts geschah: Aus „morgen“ ist „heute“ geworden', async () => {
		vi.setSystemTime(new Date('2026-12-23T22:59:00Z')); // 23:59 in Berlin
		letzte().auf();
		letzte().sagt('puls');
		expect(verpasst).not.toHaveBeenCalled();
		vi.setSystemTime(new Date('2026-12-23T23:00:10Z'));
		letzte().sagt('puls');
		letzte().sagt('puls');
		expect(verpasst).toHaveBeenCalledTimes(1);
	});
});
