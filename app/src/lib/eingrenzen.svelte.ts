/**
 * Was jemand zum Eingrenzen gewählt hat. Es gilt sofort und steht gleich als
 * Kapsel da, auch wenn die Liste dazu noch unterwegs ist. Sonst rechnete der
 * nächste Tipp mit den alten Filtern, und der erste wäre weg.
 */
import { goto } from '$app/navigation';
import { OHNE_FILTER, type Filter, type Gewaehlt, type Merkmal, type Wahl } from './ablage';
import { auswahl } from './auswahl.svelte';

type Stand = { filter: Filter; gewaehlt: Gewaehlt };

export class Eingrenzen {
	#voraus = $state.raw<Stand | null>(null);
	#da: () => Stand;
	#adresse: (f: Filter) => string;

	/** `da`: was die Seite gerade zeigt. */
	constructor(da: () => Stand, adresse: (f: Filter) => string) {
		[this.#da, this.#adresse] = [da, adresse];
	}
	get filter(): Filter {
		return (this.#voraus ?? this.#da()).filter;
	}
	get gewaehlt(): Gewaehlt {
		return (this.#voraus ?? this.#da()).gewaehlt;
	}
	/** Die Liste zeigt noch etwas anderes, als gewählt ist. */
	get unterwegs(): boolean {
		return this.#voraus !== null;
	}

	/** `null` nimmt den Filter weg. Liefert `false`, wenn inzwischen ein anderer Tipp gilt. */
	waehlen(m: Merkmal, w: Pick<Wahl, 'wert' | 'name'> | null): Promise<boolean> {
		const wert = w && (m === 'absender' || m === 'thema' ? Number(w.wert) : w.wert);
		return this.#hin({ filter: { ...this.filter, [m]: wert }, gewaehlt: { ...this.gewaehlt, [m]: w?.name } });
	}
	/** Dasselbe noch einmal, etwa mit einem anderen Suchwort. `ohne`: ohne Filter. */
	neu(ohne = false): Promise<boolean> {
		return this.#hin(ohne ? { filter: OHNE_FILTER, gewaehlt: {} } : { filter: this.filter, gewaehlt: this.gewaehlt });
	}

	async #hin(s: Stand): Promise<boolean> {
		this.#voraus = s;
		auswahl.dokumente.clear();
		auswahl.ruhen(true);
		// Klappt es nicht, sagt das der Rahmen der App (lib/seitenwechsel.ts).
		await goto(this.#adresse(s.filter), { replace: true, reset: false }).catch(() => undefined);
		if (this.#voraus !== s) return false;
		// Kam keine Antwort, steht jetzt wieder da, was wirklich zu sehen ist.
		this.#voraus = null;
		auswahl.ruhen(false);
		return true;
	}
}
