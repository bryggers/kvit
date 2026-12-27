/**
 * Kommt ein Seitenbild nicht, etwa weil Paperless gerade neu startet, holt
 * es sich selbst noch einmal, erst bald, dann jede Minute. Sonst bliebe die
 * Stelle leer, bis man den Beleg neu öffnet.
 *
 * Kommt es erst, wenn die Seite schon steht, blendet es ein, statt aufzuspringen.
 */
import { ruhig } from './lauf';

const NOCHMAL_MS = [2000, 5000, 10_000, 30_000, 60_000];
/** So schnell da, dass niemand die leere Stelle sah. */
const GLEICH_MS = 60;

/** Als Svelte-Action auf einem `<img>`. */
export function nachholen(bild: HTMLImageElement) {
	let versuche = 0;
	let warte: ReturnType<typeof setTimeout> | undefined;
	const seit = performance.now();
	const zeigen = () => bild.style.removeProperty('opacity');
	if (!bild.complete) bild.style.opacity = '0';
	const gescheitert = () => {
		clearTimeout(warte);
		zeigen();
		warte = setTimeout(() => bild.setAttribute('src', bild.getAttribute('src')!), NOCHMAL_MS[Math.min(versuche++, NOCHMAL_MS.length - 1)]);
	};
	const da = () => {
		clearTimeout(warte);
		versuche = 0;
		if (!bild.style.opacity) return;
		// Erst gelesen ist es auch zu sehen. Und wer gerade hineinfährt (lib/fahrt.ts), bringt sein Bild schon mit.
		const spaet = performance.now() - seit > GLEICH_MS && !ruhig() && !document.documentElement.dataset.fahrt;
		void bild.decode().catch(() => undefined).then(() => {
			zeigen();
			if (spaet) bild.animate([{ opacity: 0 }, {}], { duration: 200, easing: 'ease-out' });
		});
	};
	bild.addEventListener('error', gescheitert);
	bild.addEventListener('load', da);
	// Auf der fertigen Seite vom Server kann es schon gescheitert sein, bevor hier jemand zuhört.
	if (bild.complete && bild.naturalWidth === 0) gescheitert();
	return {
		destroy() {
			clearTimeout(warte);
			bild.removeEventListener('error', gescheitert);
			bild.removeEventListener('load', da);
		}
	};
}
