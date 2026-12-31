import { ANTHROPIC_API_KEY, ANTHROPIC_BASE_URL, BONERKENNUNG, KI_ADRESSE, KI_ANBIETER, KI_MODELL, KI_NUR_BONS, KI_SCHLUESSEL } from '$app/env/private';

type Werte = Partial<Record<'KI_ANBIETER' | 'KI_ADRESSE' | 'KI_MODELL' | 'KI_SCHLUESSEL' | 'ANTHROPIC_API_KEY' | 'ANTHROPIC_BASE_URL', string>>;
export type Lesekonfig = {
	anbieter: 'claude' | 'openai' | 'kompatibel';
	modell: string;
	adresse?: string;
	schluessel?: string;
};

const standard = { claude: 'claude-haiku-5-5', openai: 'gpt-6.1-terra', kompatibel: 'qwen3-vl:8b' };

/** Ungültige Adressen nicht in die Fehlermeldung übernehmen. Darin könnte ein Schlüssel stehen. */
function adresse(wert: string): string {
	const url = URL.parse(wert);
	if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash)
		throw new Error('KI_ADRESSE muss eine HTTP- oder HTTPS-Adresse ohne Zugangsdaten, Suchteil oder Sprungmarke sein.');
	return url.origin + (url.pathname === '/' ? '/v1' : url.pathname.replace(/\/+$/, ''));
}

/** Ohne die neuen Angaben gilt genau die bisherige Einrichtung, auch für die Probewelt. */
export function ki_bilden(w: Werte): Lesekonfig | null {
	if (w.KI_ANBIETER === 'aus') return null;
	if (!w.KI_ANBIETER && (w.KI_SCHLUESSEL || w.KI_ADRESSE)) throw new Error('KI_ANBIETER fehlt. claude, openai, kompatibel oder aus eintragen.');
	const anbieter = w.KI_ANBIETER || (w.ANTHROPIC_API_KEY ? 'claude' : null);
	if (!anbieter) return null;
	if (anbieter !== 'claude' && anbieter !== 'openai' && anbieter !== 'kompatibel') throw new Error('Für KI_ANBIETER gilt claude, openai, kompatibel oder aus.');
	const modell = w.KI_MODELL || standard[anbieter];
	if (anbieter === 'kompatibel') {
		if (!w.KI_ADRESSE) throw new Error('KI_ANBIETER=kompatibel braucht KI_ADRESSE, etwa http://ollama:11434/v1.');
		return { anbieter, modell, adresse: adresse(w.KI_ADRESSE), schluessel: w.KI_SCHLUESSEL };
	}
	if (w.KI_ADRESSE) throw new Error('KI_ADRESSE gilt nur bei KI_ANBIETER=kompatibel.');
	const schluessel = w.KI_SCHLUESSEL || (anbieter === 'claude' ? w.ANTHROPIC_API_KEY : undefined);
	if (!schluessel) throw new Error(`KI_ANBIETER=${anbieter} braucht KI_SCHLUESSEL.`);
	return { anbieter, modell, schluessel, adresse: anbieter === 'claude' ? w.ANTHROPIC_BASE_URL : 'https://api.openai.com/v1' };
}

/** Die Freigabe für Bonbilder gilt nie für den Text eines Dokuments. */
export function ki_konfig(wofuer: 'bon' | 'dokument' = KI_NUR_BONS ? 'bon' : 'dokument') {
	if (KI_NUR_BONS && wofuer === 'dokument') return null;
	if (wofuer === 'bon' && BONERKENNUNG !== 'auto') return null;
	return ki_bilden({ KI_ANBIETER, KI_ADRESSE, KI_MODELL, KI_SCHLUESSEL, ANTHROPIC_API_KEY, ANTHROPIC_BASE_URL });
}
export const ki_bereit = (wofuer: 'bon' | 'dokument' = 'bon') => ki_konfig(wofuer) !== null;

export function bonquelle() {
	if (BONERKENNUNG === 'aus') return 'Aus';
	return empfaenger(ki_konfig('bon')) ?? 'Paperless';
}

/** Nur die Anzeige geht an den Browser. Keine Schlüssel, Modellnamen oder internen Adressen. */
export function empfaenger(k = ki_konfig()) {
	if (!k) return null;
	if (k.anbieter === 'openai') return 'OpenAI';
	if (k.anbieter === 'kompatibel' || (k.adresse && new URL(k.adresse).hostname !== 'api.anthropic.com')) return 'Eigener Server';
	return 'Claude';
}
