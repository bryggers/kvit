/**
 * Mehrere Dokumente auf einmal: teilen, einem Thema zuordnen, in den Papierkorb
 * legen. Solange ausgewählt wird, trägt jede Zeile einen Kreis, und unten steht
 * statt der Bereiche, was sich damit tun lässt (components/Auswahlleiste.svelte).
 */
import { SvelteMap } from 'svelte/reactivity';

export type Gewaehltes = { id: number; name: string; unter: string };

class Auswahl {
	an = $state(false);
	/** Die Liste wechselt gerade (eingrenzen.svelte.ts). Was jetzt noch dasteht, ist gleich vielleicht weg, und niemand soll wegwerfen, was er nicht sieht. */
	ruht = $state(false);
	#danach: (() => void)[] = [];
	/** In der Reihenfolge, in der getippt wurde. */
	dokumente = new SvelteMap<number, Gewaehltes>();

	beginnen() {
		this.dokumente.clear();
		this.an = true;
	}
	beenden() {
		this.an = false;
		this.dokumente.clear();
	}
	ruhen(an: boolean) {
		this.ruht = an;
		if (!an) for (const weiter of this.#danach.splice(0)) weiter();
	}
	/** Sobald die Liste dasteht, die gilt. */
	bereit(): Promise<void> {
		return this.ruht ? new Promise((weiter) => this.#danach.push(weiter)) : Promise.resolve();
	}
	umschalten(d: Gewaehltes) {
		if (this.ruht) return;
		if (!this.dokumente.delete(d.id)) this.dokumente.set(d.id, { id: d.id, name: d.name, unter: d.unter });
	}
	/** Alles, was in der Liste steht, oder nichts mehr, wenn es das schon ist. */
	alle(l: Gewaehltes[]) {
		const schon = l.length > 0 && l.every((d) => this.dokumente.has(d.id));
		this.dokumente.clear();
		if (!schon) for (const d of l) this.dokumente.set(d.id, { id: d.id, name: d.name, unter: d.unter });
	}
	get zahl() {
		return this.dokumente.size;
	}
}
/** Eine für die ganze App: Es gibt immer nur eine Liste, aus der man wählt. */
export const auswahl = new Auswahl();
