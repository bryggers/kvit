/** Aus einem Dokument die Zeile für „Neu“, „Offen“ und „Erledigt“. */
import { frist_marke, status_marke, tag_kurz, tage_bis, type Geld, type Marke, type Zeile } from '#lib/dokument';
import type { Stueck } from '#lib/nachschub';
import { tag_name, tag_schluessel } from '#lib/zeit';
import { filter_aus, zeit_name } from '#lib/ablage';
import { gruppiert } from '#lib/seitenweise';
import { absender_von } from '#lib/woher';
import { absender_name, betrag_zeigen, gefunden, umgebung, zweite_zeile } from './ablage';
import { filter_lesen } from './arten';
import { bon_marken, einzuraeumen, type Bonmarke } from './bons';
import type { Dokument } from './db/schema';
import { andere_dran, erledigte, neue, offene, vorname, type Person } from './dokumente';
import { betrag_hier } from './register';

const kopf = (d: Dokument) => ({ id: d.id, name: d.absender ?? 'Ohne Absender', betrag: betrag_zeigen(d) });

const bon_marke = (b: Bonmarke): Marke | null => (b.doppelt ? { text: 'liegt schon vor', ton: '' } : b.eingeraeumt ? { text: 'eingeräumt', ton: '' } : einzuraeumen(b) ? { text: 'einräumen', ton: 'or' } : null);

/** Hat es die andere Person erledigt, steht ihr Name dabei. `b`: was an einem Kassenbon einzuräumen ist. */
export function zeile_neu(d: Dokument, von: string | null, p: Person, heute = tag_schluessel(new Date()), b?: Bonmarke): Zeile {
	// Ist noch zu überweisen, geht das vor.
	const m = d.doppeltVon ? { text: 'liegt schon vor', ton: '' as const } : ((b && (d.aufgabe === null || d.erledigtAm) ? bon_marke(b) : null) ?? status_marke(d, heute));
	const fremd = d.erledigtAm && von && d.erledigtVon !== p.id;
	return { ...kopf(d), name: d.absender ?? b?.laden ?? 'Ohne Absender', unter: d.kurz ?? zweite_zeile(d.titel, d.absender, d.art), marke: fremd && m ? { ...m, text: `${m.text} von ${vorname({ anzeigename: von })}` } : m };
}

export const was_zu_tun = (d: Pick<Dokument, 'aufgabe' | 'aufgabeText'>) => (d.aufgabe === 'ueberweisen' ? 'Überweisen' : (d.aufgabeText ?? 'Antworten'));

export function zeile_offen(d: Dokument, dran: string | null, heute = tag_schluessel(new Date())): Zeile {
	return { ...kopf(d), unter: dran ? `${dran} ist gerade dran` : was_zu_tun(d), marke: frist_marke(d.faellig, heute) };
}

export function zeile_erledigt(d: Dokument, von: string | null, heute = tag_schluessel(new Date())): Zeile {
	const wer = von ? ` von ${vorname({ anzeigename: von })}` : '';
	const was = d.erledigtAls === 'unnoetig' ? 'War nicht nötig' : d.aufgabe === 'ueberweisen' ? `Überwiesen${wer}` : `Erledigt${wer}`;
	return { ...kopf(d), unter: was, marke: { text: tag_kurz(tag_schluessel(d.erledigtAm!), heute), ton: '' } };
}

/** Ein Stück der Liste „Erledigt“, mit `vor` das nächste (`erledigte`). */
export async function erledigt_stueck(p: Person, wo?: { vor?: string; bis?: string | null }): Promise<Stueck<Zeile & { stelle: string }>> {
	const { zeilen, weiter } = await erledigte(p, wo);
	return { zeilen: zeilen.map(({ d, von, stelle }) => ({ ...zeile_erledigt(d, von), stelle })), weiter };
}

/** `geld`: Der Betrag zum Zusammenzählen, für die Zeile über der Liste. */
export type OffenZeile = Zeile & { aufgabe: string | null; geld: Geld | null };
export type Gruppe<Z extends Zeile = Zeile> = { name: string; zeilen: Z[] };

/** Offenes nach Frist: Überfällig, Diese Woche, Später. */
export async function offen_gruppen(liste: Dokument[], p: Person, heute = tag_schluessel(new Date())): Promise<Gruppe<OffenZeile>[]> {
	const zeilen = await Promise.all(
		liste.map(async (d) => ({ z: { ...zeile_offen(d, (await andere_dran(d, p))?.name ?? null, heute), aufgabe: d.aufgabe, geld: betrag_hier(d).geld }, t: d.faellig ? tage_bis(heute, d.faellig) : null }))
	);
	const gruppe = (name: string, passt: (t: number | null) => boolean) => ({ name, zeilen: zeilen.filter((x) => passt(x.t)).map((x) => x.z) });
	return [
		gruppe('Überfällig', (t) => t !== null && t < 0),
		gruppe('Diese Woche', (t) => t !== null && t >= 0 && t <= 7),
		gruppe('Später', (t) => t === null || t > 7)
	].filter((g) => g.zeilen.length);
}

/** „Neu“ samt dem, was an Kassenbons einzuräumen ist. */
export async function neue_mit_bon(p: Person) {
	const l = await neue(p);
	const bons = await bon_marken(l.map((x) => x.d.id));
	return l.map((x) => ({ ...x, b: bons.get(x.d.id) }));
}

/** Die Liste neben dem Beleg, auf breiten Schirmen: die, aus der man kam. */
export type Nachbarn = { titel: string; gruppen: Gruppe[] };
export async function nachbarn(von: string, id: number, p: Person): Promise<Nachbarn | null> {
	const [pfad, q] = [von.split('?')[0], new URLSearchParams(von.split('?')[1] ?? '')];
	if (pfad === '/offen') return { titel: 'Offen', gruppen: await offen_gruppen(await offene(p), p) };
	if (pfad === '/neu') {
		const jetzt = new Date();
		const gruppen: Gruppe[] = [];
		for (const { d, von: wer, b } of await neue_mit_bon(p)) {
			const name = tag_name(d.hinzugefuegtAm, jetzt);
			if (gruppen.at(-1)?.name !== name) gruppen.push({ name, zeilen: [] });
			gruppen.at(-1)!.zeilen.push(zeile_neu(d, wer, p, undefined, b));
		}
		return { titel: 'Neu', gruppen };
	}
	const filter = filter_aus(q, filter_lesen);
	if (pfad === '/suche') {
		const t = await gefunden(p, q.get('q') ?? '', filter, id);
		return { titel: 'Suche', gruppen: [{ name: 'Absender und Titel', zeilen: t.vorn }, { name: 'Im Text', zeilen: t.im_text }].filter((g) => g.zeilen.length) };
	}
	const wer = absender_von(pfad);
	if (pfad !== '/ablage' && wer === null) return null;
	const zeilen = await umgebung(p, filter, id, wer ?? undefined);
	return { titel: wer === null ? 'Ablage' : ((await absender_name(p, wer)) ?? 'Ablage'), gruppen: gruppiert(zeilen).map((g) => ({ name: zeit_name(g.gruppe), zeilen: g.zeilen })) };
}
