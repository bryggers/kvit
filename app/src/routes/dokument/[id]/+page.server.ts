import { error, fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { geld, status_marke, status_satz, tag_mit_jahr, tag_mit_monat, titel_kuerzen } from '#lib/dokument';
import { verwandtes } from '#lib/server/ablage';
import { berichtigen } from '#lib/server/bearbeiten';
import { ausraeumen, bon_marken, bon_neu_lesen, eingeraeumt_satz, einkauf, einraeumen, koennte_bon_sein, noch_ungelesen, vergessen, zuordnen } from '#lib/server/bons';
import { abgehakt_von, andere_dran, dran, eines, gesehen_setzen, ist_gesehen, neu_lesen } from '#lib/server/dokumente';
import { EingabeFehler } from '#lib/server/fehler';
import { girocode } from '#lib/server/girocode';
import { betrag_eingabe, iban_schoen, tag_gueltig } from '#lib/server/lesen/text';
import { live_stand } from '#lib/server/live';
import * as pl from '#lib/server/paperless';
import { betrag_hier, eintrag_von, sichtbare } from '#lib/server/register';
import { seiten_masse } from '#lib/server/seiten';
import { stellen_zur_suche } from '#lib/server/suche';
import { nachbarn } from '#lib/server/zeilen';
import { aus_paperless, versuchen, zugriff } from '#lib/server/zugriff';
import { OHNE_LISTE } from '#lib/styr';
import { von_lesen } from '#lib/woher';
import { tag_schluessel, zeitpunkt } from '#lib/zeit';

export const load: PageServerLoad = async ({ params, locals, depends, url }) => {
	depends('app:dokumente');
	const seite_stand = live_stand();
	const p = locals.benutzer!;
	const id = await zugriff(params.id, p);
	const von = von_lesen(url.searchParams.get('von'));
	// Was Kvit selbst führt, steht auch da, wenn Paperless gerade nicht antwortet: Die IBAN braucht man vielleicht genau jetzt.
	const [d, stamm, liste, dazu, gesucht] = await Promise.all([
		eines(id, p),
		pl.stammdaten().catch(() => null),
		nachbarn(von, id, p).catch(() => null),
		verwandtes(p, id).catch(() => ({ absender: null, themen: [] })),
		stellen_zur_suche(id, von)
	]);
	// Denselben Namen kann es in Paperless je Besitzer noch einmal geben.
	const namen = (m: Map<number, string> | null | undefined) => [...new Set(m?.values())].sort((a, b) => a.localeCompare(b, 'de'));
	// Absender schlägt es nur vor, wenn diese Person etwas von ihnen sieht: Schon der Name kann verraten, was jemand für sich ablegt.
	const bekannt = await sichtbare(p).then(({ liste }) => new Set(liste.map((e) => e.absender)), () => new Set<number | null>());
	const wahl = { absender: namen(stamm && new Map([...stamm.absender].filter(([nr]) => bekannt.has(nr)))), arten: namen(stamm?.arten) };
	// Die Maße der Seiten braucht der Ausschnitt; sie kommen nach, wenn die Seite schon steht.
	const seiten = seiten_masse(id).catch(() => [] as number[]);
	const gemeinsam = { id, von, wahl, seiten, liste, dazu, link: await pl.link(id) };

	if (!d) {
		// Von vor Kvit: Es zeigt, was im Register steht. Danach muss niemand Paperless fragen, die Seite bleibt also auch stehen, wenn es gerade nicht antwortet.
		const x = await aus_paperless(() => eintrag_von(id, p));
		if (!x) error(404, 'Dieses Dokument gibt es nicht mehr.');
		const { e, absender, art } = x;
		return {
			...gemeinsam,
			seite_stand,
			titel: e.titel,
			name: absender ?? 'Ohne Absender',
			unter: titel_kuerzen(e.titel, absender),
			marke: null,
			angaben: { titel: e.titel, absender, art, datum: e.datum, datum_text: tag_mit_jahr(e.datum), betrag: e.geld?.betrag ?? null, betrag_text: e.geld && geld(e.geld.betrag, e.geld.waehrung), ohne_betrag: e.vertraulich === true, faellig: null, faellig_text: null },
			stellen: gesucht,
			zweifel: [],
			fuehrt: false,
			gesehen: true,
			offen: null,
			erledigt: null,
			ueberweisung: null,
			doppelt: null,
			einkauf: null,
			eingeraeumt: null,
			bereit: 0,
			artikel_lesen: false,
			artikel_satz: null
		};
	}

	const wer = await abgehakt_von(d);
	const offen = d.aufgabe !== null && !d.erledigtAm;
	const zahlen = d.zahlweise === 'ueberweisen' && d.betrag !== null;
	const doppelt = d.doppeltVon ? await eines(d.doppeltVon, p) : null;
	const heute = tag_schluessel(new Date());
	const bon = (await bon_marken([id])).get(id);
	const { geld: betrag, nennen } = betrag_hier(d);
	return {
		...gemeinsam,
		seite_stand,
		titel: d.titel,
		name: d.absender ?? bon?.laden ?? 'Ohne Absender',
		unter: d.kurz ?? titel_kuerzen(d.titel, d.absender),
		marke: d.erledigtAm || d.doppeltVon ? null : offen && d.faellig ? null : status_marke(d, heute),
		satz: d.erledigtAm || d.doppeltVon ? null : status_satz(d, heute),
		angaben: {
			titel: d.titel,
			absender: d.absender,
			art: d.art,
			datum: d.datum,
			datum_text: tag_mit_jahr(d.datum),
			betrag: betrag?.betrag ?? null,
			betrag_text: betrag && geld(betrag.betrag, betrag.waehrung),
			ohne_betrag: !nennen,
			faellig: d.faellig,
			faellig_text: d.faellig ? tag_mit_jahr(d.faellig) : null
		},
		stellen: gesucht.length ? gesucht : d.stellen,
		zweifel: d.zweifel,
		/** Kvit führt es selbst: Dann lässt es sich abhaken, neu lesen und unter „Offen“ stellen. */
		fuehrt: true,
		gesehen: await ist_gesehen(id, p),
		offen: offen ? { aufgabe: d.aufgabe as 'ueberweisen' | 'antworten', text: d.aufgabeText, faellig: d.faellig, dran: await andere_dran(d, p) } : null,
		erledigt: d.erledigtAm
			? {
					text: `${wer ? (wer.id === p.id ? 'Du hast' : `${wer.name} hat`) : 'Jemand hat'} ${d.erledigtAls === 'unnoetig' ? 'das als unnötig markiert' : d.aufgabe === 'ueberweisen' ? 'überwiesen' : 'das erledigt'}: ${zeitpunkt(d.erledigtAm)}`,
					/** So heißt der Haken, falls ihn jemand zurücknimmt (routes/offen). */
					vorgang: d.erledigtAm.toISOString()
				}
			: null,
		ueberweisung: zahlen
			? {
					empfaenger: d.empfaenger ?? d.absender,
					iban: d.iban,
					iban_text: d.iban ? iban_schoen(d.iban) : null,
					betrag_text: geld(d.betrag!, d.waehrung),
					betrag_kopie: d.betrag!.toFixed(2).replace('.', ','),
					zweck: d.zweck,
					vergleich: d.ibanVergleich as 'gleich' | 'anders' | 'erste' | null,
					zuletzt: d.ibanZuletzt ? tag_mit_monat(d.ibanZuletzt, heute) : null,
					code: offen && d.iban && d.waehrung === 'EUR' ? girocode({ empfaenger: d.empfaenger ?? d.absender ?? '', iban: d.iban, bic: d.bic, betrag: d.betrag!, zweck: d.zweck }) : null
				}
			: null,
		doppelt: doppelt ? { id: doppelt.id, am: tag_mit_monat(tag_schluessel(doppelt.hinzugefuegtAm), heute), bezahlt: doppelt.erledigtAm !== null } : null,
		/** Was auf einem Kassenbon steht und was Styr dazu sagt. Kommt nach: Auf Styr wartet die Seite nicht. */
		einkauf: bon?.verbunden ? einkauf(id, p).catch((f) => (console.error(`[bon] ${id}:`, (f as Error).message), OHNE_LISTE)) : null,
		/** Was Kvit vom letzten Mal weiß. Damit steht „Einräumen“ oder wer es war gleich da und schiebt nicht erst alles nach unten. */
		eingeraeumt: await eingeraeumt_satz(id, p),
		bereit: bon && !bon.doppelt ? bon.bereit : 0,
		artikel_lesen: await koennte_bon_sein(d),
		/** Warum an einem Bon noch keine Artikel stehen. */
		artikel_satz: await noch_ungelesen(id)
	};
};

/** Eine Aktion an einem Kassenbon. Was nicht ging, steht als Satz da. */
async function am_bon<T extends object>(tun: () => Promise<T>) {
	try {
		return await tun();
	} catch (f) {
		if (f instanceof EingabeFehler) return fail(f.status, { fehler: f.message });
		throw f;
	}
}

export const actions: Actions = {
	gesehen: async ({ params, locals }) => {
		await gesehen_setzen([await zugriff(params.id, locals.benutzer!)], true, locals.benutzer!);
		return {};
	},
	ungesehen: async ({ params, locals }) => {
		await gesehen_setzen([await zugriff(params.id, locals.benutzer!)], false, locals.benutzer!);
		return {};
	},
	dran: async ({ params, locals }) => {
		await dran(await zugriff(params.id, locals.benutzer!), locals.benutzer!);
		return {};
	},
	lesen: async ({ params, locals }) => {
		const id = await zugriff(params.id, locals.benutzer!);
		const ging = await neu_lesen(id);
		if (!ging) return fail(502, { fehler: 'Das Lesen ging gerade nicht. Bitte später erneut versuchen.' });
		const d = await eines(id, locals.benutzer!);
		try {
			if (d) await bon_neu_lesen(d, false);
			return {};
		} catch (f) {
			console.error(`[bon] ${id} nicht noch einmal gelesen:`, (f as Error).message);
			return fail(502, { fehler: 'Die Artikel ließen sich gerade nicht lesen. Es bleibt bei dem, was da steht.' });
		}
	},
	/** „Artikel lesen“: Kvit hat nicht erkannt, dass das ein Kassenbon ist. */
	artikel: async ({ params, locals }) => {
		const d = await eines(await zugriff(params.id, locals.benutzer!), locals.benutzer!);
		if (!d) return fail(404, { fehler: 'Ältere Dokumente liest Kvit nicht.' });
		return am_bon(async () => {
			await bon_neu_lesen(d, true).catch((f) => {
				if (f instanceof EingabeFehler) throw f;
				console.error(`[bon] ${d.id} nicht gelesen:`, (f as Error).message);
				throw new EingabeFehler('Das Lesen ging gerade nicht. Bitte später erneut versuchen.', 503);
			});
			return {};
		});
	},
	einraeumen: async ({ params, locals }) => {
		const id = await zugriff(params.id, locals.benutzer!);
		return am_bon(() => einraeumen(id, locals.benutzer!));
	},
	/** Mit `zeilen` nur, was ein Tipp getan hat („Rückgängig“), sonst alles. */
	ausraeumen: async ({ params, locals, request }) => {
		const id = await zugriff(params.id, locals.benutzer!);
		const f = await request.formData();
		const getan = f.has('zeilen') ? { zeilen: String(f.get('zeilen')).split(',').filter(Boolean).map(Number), neu: f.get('neu') === 'ja' } : null;
		return am_bon(async () => (await ausraeumen(id, getan, locals.benutzer!), {}));
	},
	zuordnen: async ({ params, locals, request }) => {
		const id = await zugriff(params.id, locals.benutzer!);
		const f = await request.formData();
		const text = (n: string) => String(f.get(n) ?? '').trim() || null;
		const lebensmittel = f.get('nie') === 'ja' ? null : text('lebensmittel');
		if (lebensmittel === null && f.get('nie') !== 'ja') return fail(400, { fehler: 'Bitte ein Lebensmittel angeben.' });
		return am_bon(async () => (await zuordnen(id, { nr: Number(f.get('nr')), text: text('text') }, { lebensmittel, menge: text('menge'), ort: text('ort') }, locals.benutzer!), {}));
	},
	vergessen: async ({ params, locals, request }) => {
		const id = await zugriff(params.id, locals.benutzer!);
		const f = await request.formData();
		return am_bon(async () => (await vergessen(id, { nr: Number(f.get('nr')), text: String(f.get('text') ?? '') }), {}));
	},
	aendern: async ({ params, locals, request }) => {
		const id = await zugriff(params.id, locals.benutzer!);
		const f = await request.formData();
		const text = (n: string) => (f.has(n) ? String(f.get(n) ?? '').trim() : undefined);
		const tag = (n: string) => {
			const w = text(n);
			if (!w) return w === undefined ? undefined : null;
			const [j, m, t] = w.split('-').map(Number);
			return tag_gueltig(j, m, t) ?? undefined;
		};
		const roh = text('betrag');
		const betrag = roh === undefined ? undefined : roh === '' ? null : betrag_eingabe(roh);
		if (roh && betrag === null) return fail(400, { fehler: 'Diesen Betrag versteht Kvit nicht. Beispiel: 53,13' });
		if (text('absender') === '') return fail(400, { fehler: 'Der Absender fehlt.' });
		if (text('titel') === '') return fail(400, { fehler: 'Der Titel fehlt.' });
		if (text('datum') === '') return fail(400, { fehler: 'Das Datum fehlt.' });
		if (['datum', 'faellig'].some((n) => text(n) && !tag(n))) return fail(400, { fehler: 'Dieses Datum versteht Kvit nicht.' });
		return versuchen(async () => {
			const ok = await berichtigen(id, { titel: text('titel')?.slice(0, 128), absender: text('absender'), art: text('art'), datum: tag('datum') ?? undefined, betrag, faellig: tag('faellig') }, locals.benutzer!);
			if (!ok) throw new EingabeFehler('Dieses Dokument gibt es nicht mehr.', 404);
			return {};
		});
	}
};
