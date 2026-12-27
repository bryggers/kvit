// Bilder der laufenden App in WebKit: node werkzeuge/bilder.mjs [Zielordner] [Adresse]
// Sucht sich die Belege über die Oberfläche, läuft also gegen die Probewelt wie gegen einen echten Bestand.
// Playwright gehört nicht zu Kvit: PLAYWRIGHT nennt die package.json eines Projekts, das es hat.
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
const { webkit } = createRequire(process.env.PLAYWRIGHT ?? import.meta.url)('playwright');
const [ziel = '.lokal/bilder', url = 'http://127.0.0.1:5182'] = process.argv.slice(2);
mkdirSync(ziel, { recursive: true });
const b = await webkit.launch();
const fehler = [];
const iphone = { viewport: { width: 393, height: 852 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const ipad = { viewport: { width: 1180, height: 820 }, deviceScaleFactor: 2, hasTouch: true };

async function reihe(name, optionen, schritte) {
	const k = await b.newContext({ ...optionen, locale: 'de-DE', timezoneId: 'Europe/Berlin' });
	// Gegen eine gebaute Fassung: Sitzung aus der Umgebung statt Schein-Anmeldung.
	if (process.env.KVIT_SITZUNG) await k.addCookies([{ name: 'kvit_sitzung', value: process.env.KVIT_SITZUNG, url }]);
	const s = await k.newPage();
	s.on('pageerror', (e) => fehler.push(`${name}: ${e.message}`));
	s.on('console', (m) => m.type() === 'error' && fehler.push(`${name}: ${m.text()}`));
	const hin = async (p) => {
		await s.goto(url + p, { waitUntil: 'load' });
		await s.waitForFunction(() => [...document.images].filter((i) => i.offsetParent && i.getBoundingClientRect().top < innerHeight).every((i) => i.complete));
		await s.waitForTimeout(250);
	};
	const bild = async (n) => {
		await s.screenshot({ path: `${ziel}/${n}-${name}.png` });
		const quer = await s.evaluate(() => document.documentElement.scrollWidth - innerWidth);
		if (quer > 0) fehler.push(`${name}/${n}: ${quer} px zu breit`);
	};
	/** Adresse der ersten Zeile, die einen Text enthält. */
	const zeile = (t) => s.locator('a.wohin', { hasText: t }).first().getAttribute('href');
	await schritte({ s, hin, bild, zeile });
	await k.close();
}
const alle = async ({ s, hin, bild, zeile }) => {
	await hin('/neu');
	await bild('1-neu');
	const [ruhig] = [await zeile(/Abbuchung/)];
	await hin('/offen');
	await bild('2-offen');
	const zahlen = await s.locator('a.wohin').nth(1).getAttribute('href');
	await hin(zahlen);
	await bild('3-ueberweisen');
	const code = s.getByRole('button', { name: 'GiroCode' });
	if (await code.count()) {
		await code.click();
		await s.waitForTimeout(600);
		await bild('4-girocode');
	}
	await hin(ruhig);
	await bild('5-beleg');
	await hin('/ablage');
	await bild('6-ablage');
	await hin('/einstellungen');
	await bild('7-einstellungen');
};
await Promise.all([reihe('hell', { ...iphone, colorScheme: 'light' }, alle), reihe('dunkel', { ...iphone, colorScheme: 'dark' }, alle), reihe('ipad', { ...ipad, colorScheme: 'light' }, alle)]);
await b.close();
console.log(fehler.length ? [...new Set(fehler)].join('\n') : 'keine Fehler');
