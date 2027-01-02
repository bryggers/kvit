/** Wann die Seite nachlädt (`lib/nachlader.ts`), mit einem nachgebauten Server, der seine Meldungen zählt, und gestellter Uhr. */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { nachlader, type Nachlader } from '#lib/nachlader';

/** Der Stand beim Server und der in den gezeigten Daten. */
let server: number;
let gezeigt: number;
/** Welcher Lauf zählt, beim Server und in den Daten. Nach einem Neustart ist es ein anderer. */
let lauf: string;
let gezeigt_von: string | undefined;
/** Dauer eines Nachladens. Gelesen wird auf halbem Weg. */
let dauer: number;
let laeuft: number;
let zugleich: number;
let geladen: number;
/** Scheitert gerade alles? */
let da: boolean;
let sehen: (() => void) | null;
/** Bis dahin soll nichts rücken. */
let nicht_vor: number;
let n: Nachlader;
const vor = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Jemand ändert etwas, und `/live` sagt es dieser Seite. */
const aenderung = (sagen = true) => {
	server++;
	if (sagen) n.gemeldet(server, lauf);
};

beforeEach(() => {
	vi.useFakeTimers();
	[server, gezeigt, dauer, laeuft, zugleich, geladen, da, sehen] = [100, 100, 300, 0, 0, 0, true, null];
	[lauf, gezeigt_von] = ['a', 'a'];
	nicht_vor = 0;
	n = nachlader({
		laden: async (abbruch) => {
			geladen++;
			zugleich = Math.max(zugleich, ++laeuft);
			const abgebrochen = new Promise<true>((ja) => abbruch.addEventListener('abort', () => ja(true)));
			const lesen = async () => {
				await pause(dauer / 2);
				const gelesen: [number, string] = [server, lauf];
				await pause(dauer / 2);
				return gelesen;
			};
			const gelesen = await Promise.race([lesen(), abgebrochen]);
			laeuft--;
			if (gelesen === true || !da) return false;
			[gezeigt, gezeigt_von] = gelesen;
			return true;
		},
		stand: () => gezeigt,
		lauf: () => gezeigt_von,
		sichtbar: () => (sehen === null ? Promise.resolve() : new Promise<void>((r) => (sehen = r))),
		nicht_vor: () => nicht_vor
	});
});
afterEach(() => vi.useRealTimers());

/** Ein eigener Auftrag: hinaus, der Server ändert etwas, Antwort, nachladen. */
const eigener = (antwort = 300) =>
	n.waehrend(
		(async () => {
			await pause(antwort);
			await n.jetzt();
		})()
	);

describe('Nach eigenem Abhaken', () => {
	test.each([
		['vor der Antwort', 290],
		['mit der Antwort', 300],
		['während des Nachladens', 400],
		['danach', 900]
	])('lädt es einmal, auch wenn die Meldung dazu %s kommt', async (_, wann) => {
		void eigener();
		setTimeout(() => server++, 280);
		setTimeout(() => n.gemeldet(server, lauf), wann);
		await vor(5000);
		expect([geladen, gezeigt]).toEqual([1, 101]);
	});

	test('geht nichts verloren, was jemand anderes im selben Moment tut', async () => {
		void eigener();
		setTimeout(aenderung, 280);
		// Bei 300 beginnt das Nachladen, bei 450 liest der Server, bei 500 hakt Ben etwas ab.
		setTimeout(aenderung, 500);
		await vor(5000);
		expect([geladen, gezeigt, zugleich]).toEqual([2, 102, 1]);
	});

	test('bekommt ein zweiter Auftrag sein eigenes Nachladen, wenn das laufende seinen vielleicht noch nicht kennt', async () => {
		const fertig: string[] = [];
		void eigener(100).then(() => fertig.push('a'));
		void eigener(200).then(() => fertig.push('b'));
		await vor(410);
		expect(fertig).toEqual(['a']);
		await vor(300);
		expect(fertig).toEqual(['a', 'b']);
		// SvelteKit verwürfe das erste, begänne das zweite mittendrin.
		expect([geladen, zugleich]).toEqual([2, 1]);
	});

	test('hängt der Auftrag, wartet eine Meldung höchstens gut sechs Sekunden auf ihn', async () => {
		void eigener(8000);
		await vor(100);
		aenderung();
		await vor(6000);
		expect(geladen).toBe(0);
		await vor(600);
		expect([geladen, gezeigt]).toEqual([1, 101]);
	});
});

describe('Hakt gerade jemand mehrere ab', () => {
	const jetzt = () => performance.now();
	test('beginnt keins, bis Ruhe ist, auch nicht eins, das schon wartete, und danach genügt eins für alle', async () => {
		void n.jetzt();
		await vor(100);
		void n.jetzt();
		aenderung();
		nicht_vor = jetzt() + 2000;
		await vor(1000);
		// Das erste war schon unterwegs. Es kommt noch jemand dazu, und es wird noch einmal getippt.
		let frisch = false;
		void n.frisch().then(() => (frisch = true));
		nicht_vor = jetzt() + 2000;
		await vor(1950);
		expect([geladen, frisch]).toEqual([1, false]);
		await vor(500);
		expect([geladen, frisch, gezeigt]).toEqual([2, true, 101]);
	});

	test('ein laufendes lässt sich anhalten und beginnt von vorn, sobald Ruhe ist', async () => {
		void n.jetzt();
		await vor(1000);
		// Es ist fertig: Da gibt es nichts anzuhalten.
		n.anhalten();
		await vor(5000);
		expect(geladen).toBe(1);
		[dauer, geladen] = [1000, 0];
		aenderung();
		await vor(1000);
		nicht_vor = jetzt() + 2000;
		n.anhalten();
		await vor(1900);
		expect([geladen, gezeigt]).toEqual([1, 100]);
		await vor(1300);
		expect([geladen, gezeigt, zugleich]).toEqual([2, 101, 1]);
	});

	test('nach einer halben Minute kommt trotzdem an, was andere geändert haben, und das hält auch niemand mehr an', async () => {
		nicht_vor = Infinity;
		aenderung();
		await vor(29_900);
		expect(geladen).toBe(0);
		await vor(300);
		n.anhalten();
		await vor(500);
		expect([geladen, gezeigt]).toEqual([1, 101]);
	});

	test.each(['anhalten', 'verpasst'] as const)('und kurz davor abgebrochen (%s), beginnt es trotzdem zur selben Frist', async (wie) => {
		nicht_vor = jetzt() + 29_000;
		dauer = 900;
		aenderung();
		await vor(29_300);
		expect(geladen).toBe(1);
		nicht_vor = Infinity;
		n[wie]();
		await vor(1800);
		expect([geladen, gezeigt]).toEqual([2, 101]);
	});

	test('jede Änderung hat ihre eigene halbe Minute: Was ein laufendes schon mitbrachte, nimmt der nächsten nichts weg', async () => {
		dauer = 600;
		void n.jetzt();
		await vor(50);
		aenderung();
		await vor(31_000);
		expect([geladen, gezeigt]).toEqual([1, 101]);
		nicht_vor = Infinity;
		aenderung();
		await vor(29_900);
		expect(geladen).toBe(1);
		await vor(300);
		expect(geladen).toBe(2);
	});

	test('auch nach einer langen Störung wartet der nächste Versuch auf Ruhe', async () => {
		da = false;
		aenderung();
		await vor(41_000);
		da = true;
		nicht_vor = jetzt() + 10_000;
		geladen = 0;
		await vor(9900);
		expect(geladen).toBe(0);
		await vor(500);
		expect([geladen, gezeigt]).toEqual([1, 101]);
	});

	test('wartet schon eins auf Ruhe, gilt für beide die frühere Frist', async () => {
		nicht_vor = Infinity;
		void n.waehrend(pause(5000));
		aenderung();
		await vor(4000);
		void n.jetzt();
		await vor(25_900);
		expect(geladen).toBe(0);
		await vor(300);
		expect(geladen).toBe(1);
	});
});

describe('Auf eine Meldung', () => {
	test('holt ein Nachladen, was kurz nacheinander gemeldet wird', async () => {
		for (let i = 0; i < 5; i++) {
			aenderung();
			await vor(20);
		}
		await vor(5000);
		expect([geladen, gezeigt]).toEqual([1, 105]);
	});

	test('lädt nichts, was die Seite schon kennt', async () => {
		gezeigt = server = 107;
		n.gemeldet(107, lauf);
		n.gemeldet(103, lauf);
		await vor(5000);
		expect(geladen).toBe(0);
	});

	test('kommt mitten im Nachladen eine weitere, lädt es danach noch einmal, nie zugleich', async () => {
		aenderung();
		await vor(150 + 200);
		aenderung();
		await vor(5000);
		expect([geladen, gezeigt, zugleich]).toEqual([2, 102, 1]);
	});

	test('ohne Verbindung versucht es Kvit alle paar Sekunden, nicht öfter, bis es gelingt', async () => {
		da = false;
		aenderung();
		await vor(28_000);
		expect([geladen, gezeigt]).toEqual([9, 100]);
		da = true;
		await vor(3500);
		expect([geladen, gezeigt]).toEqual([10, 101]);
		await vor(60_000);
		expect(geladen).toBe(10);
	});

	test('im Hintergrund wartet es, bis die App nach vorn kommt', async () => {
		sehen = () => {};
		aenderung();
		await vor(60_000);
		expect(geladen).toBe(0);
		expect(vi.getTimerCount()).toBe(0);
		sehen();
		await vor(1000);
		expect(geladen).toBe(1);
	});

	test('ändert sich bei jedem Nachladen wieder etwas, lädt es weiter, bis alles da ist', async () => {
		aenderung();
		// Der Server liest auf halbem Weg. Kurz danach kommt jedes Mal schon die nächste.
		for (let i = 0; i < 6; i++) setTimeout(aenderung, 150 + 200 + i * 300);
		await vor(10_000);
		expect([gezeigt, server, geladen, zugleich]).toEqual([107, 107, 7, 1]);
	});

	test('nennt der Server keine Nummer, lädt es bei jeder Meldung', async () => {
		n.gemeldet(undefined);
		await vor(1000);
		expect(geladen).toBe(1);
		server++;
		n.gemeldet(undefined);
		await vor(1000);
		expect([geladen, gezeigt]).toEqual([2, 101]);
		// Danach zählt eine Nummer wieder ganz normal.
		n.gemeldet(101, lauf);
		await vor(1000);
		expect(geladen).toBe(2);
	});

	test('zählt der Server nach einem Neustart von weiter unten, etwa weil seine Uhr davor falsch ging, verpasst die Seite trotzdem nichts', async () => {
		[server, lauf] = [7, 'b'];
		// Beim Verbinden. Von diesem Lauf kennt die Seite noch nichts, und 7 ist weniger als 100.
		n.gemeldet(7, 'b');
		await vor(1000);
		expect([geladen, gezeigt]).toEqual([1, 7]);
		aenderung();
		await vor(1000);
		expect([geladen, gezeigt]).toEqual([2, 8]);
		await vor(20_000);
		expect(geladen).toBe(2);
	});

	test('kommt die Nummer nie an, etwa weil die Sitzung vorbei ist, hört es nach drei Malen auf', async () => {
		n = nachlader({ laden: async () => ++geladen > 0, stand: () => 0, lauf: () => 'a', sichtbar: async () => {} });
		n.gemeldet(5, 'a');
		await vor(60_000);
		expect(geladen).toBe(3);
	});
});

describe('Nach einer Pause', () => {
	test('gibt es auf, was davor begann und vielleicht nie ankommt, und fragt sofort neu', async () => {
		dauer = 1e9;
		void n.jetzt();
		await vor(100);
		dauer = 300;
		aenderung(false);
		n.verpasst();
		await vor(10);
		expect([geladen, zugleich]).toEqual([2, 1]);
		await vor(300);
		expect(gezeigt).toBe(101);
	});

	test('ebenso, wenn eine Meldung es angestoßen hatte', async () => {
		dauer = 1e9;
		aenderung();
		await vor(500);
		expect(geladen).toBe(1);
		dauer = 300;
		n.verpasst();
		await vor(310);
		expect([geladen, gezeigt]).toEqual([2, 101]);
	});

	test('wartet es nicht den Rest der Ruhe nach einem Fehlschlag ab', async () => {
		da = false;
		aenderung();
		await vor(1000);
		expect(geladen).toBe(1);
		da = true;
		n.verpasst();
		await vor(310);
		expect([geladen, gezeigt]).toEqual([2, 101]);
	});

	test('lädt es auch bei gleicher Nummer, und zwar gleich', async () => {
		n.verpasst();
		n.gemeldet(server, lauf);
		await vor(10);
		expect(geladen).toBe(1);
		await vor(5000);
		expect(geladen).toBe(1);
	});
});

describe('Eine andere Seite kommt an', () => {
	test('mit Daten von vor der letzten Meldung: Sie holt sie gleich noch einmal', async () => {
		gezeigt = server = 101;
		n.gemeldet(101, lauf);
		// Unterwegs war sie schon, ehe Ben etwas abhakte.
		gezeigt = 100;
		n.gewechselt();
		await vor(310);
		expect([geladen, gezeigt]).toEqual([1, 101]);
		await vor(20_000);
		expect(geladen).toBe(1);
	});

	test('mit frischen Daten: Da gibt es nichts zu laden', async () => {
		n.gemeldet(100, lauf);
		n.gewechselt();
		await vor(20_000);
		expect(geladen).toBe(0);
	});

	test('nach einem Fehlschlag: Der Server ist wieder da, also nicht erst die Ruhe abwarten', async () => {
		da = false;
		aenderung();
		await vor(1000);
		expect(geladen).toBe(1);
		da = true;
		n.gewechselt();
		await vor(310);
		expect([geladen, gezeigt]).toEqual([2, 101]);
	});
});

describe('Wer auf Frisches wartet,', () => {
	const warten = () => {
		const x = { fertig: false };
		void n.frisch().then(() => (x.fertig = true));
		return x;
	};
	test('bekommt es mit dem Nachladen, das danach beginnt, nicht mit dem laufenden', async () => {
		void n.jetzt();
		await vor(100);
		const x = warten();
		await vor(210);
		expect(x.fertig).toBe(false);
		await vor(300);
		expect([x.fertig, geladen]).toEqual([true, 2]);
	});

	test('wartet über einen Fehlschlag hinweg, bis eins gelingt', async () => {
		da = false;
		const x = warten();
		await vor(10_000);
		expect([x.fertig, geladen > 1]).toEqual([false, true]);
		da = true;
		await vor(3500);
		expect(x.fertig).toBe(true);
	});

	test('ist mit einer anderen Seite auch zufrieden', async () => {
		dauer = 1e9;
		const x = warten();
		await vor(50);
		n.gewechselt();
		await vor(1);
		expect(x.fertig).toBe(true);
	});

	test('aber nicht, wenn ihre Daten älter sind als die eigene Änderung: Sonst stünde das eben Abgehakte wieder da', async () => {
		aenderung();
		const x = warten();
		await vor(50);
		n.gewechselt();
		await vor(1);
		expect(x.fertig).toBe(false);
		await vor(1000);
		expect([x.fertig, gezeigt]).toEqual([true, 101]);
	});

	test('hält danach keine fremde Meldung auf', async () => {
		da = false;
		void n.waehrend(n.frisch());
		await vor(350);
		da = true;
		// Der nächste Versuch kommt nach der Ruhe, ohne die Sekunde, die sonst ein laufender Auftrag bekommt.
		await vor(3000 + 310);
		expect(geladen).toBe(2);
	});
});
