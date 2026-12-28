/**
 * Der Schlüssel, den Kvit beim Anklopfen mitgibt (klopfen.ts): Er taugt nur
 * dazu, sich zu verbinden (hooks.server.ts), und endet nach fünf Minuten.
 *
 * Nur im Speicher. Wer klopft, steht auch nur dort: Nach einem Neustart
 * wüsste niemand mehr etwas mit ihm anzufangen. Einen, der länger gilt,
 * stellt Kvit niemandem aus.
 */
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { Partner } from '#lib/klopfen';
import { KLOPFEN_MS } from '#lib/nachbar';

export type Klopfschluessel = { id: string; fuer: Partner; /** Wer auf „Verbinden“ getippt hat. */ von: string };

const abdruck = (klartext: string) => createHash('sha256').update(klartext).digest();
const da = new Map<string, Klopfschluessel & { hash: Buffer; am: number }>();

export function klopfschluessel_anlegen(fuer: Partner, von: string): { id: string; klartext: string } {
	const [id, klartext] = [randomUUID(), `kvit_${randomBytes(24).toString('base64url')}`];
	da.set(id, { id, fuer, von, hash: abdruck(klartext), am: Date.now() });
	return { id, klartext };
}

export function klopfschluessel_aufloesen(klartext: string): Klopfschluessel | null {
	const hash = abdruck(klartext);
	for (const k of da.values()) if (Date.now() - k.am < KLOPFEN_MS && timingSafeEqual(k.hash, hash)) return { id: k.id, fuer: k.fuer, von: k.von };
	return null;
}

export const klopfschluessel_verwerfen = (id: string) => void da.delete(id);

/** Nur für die Tests: alle weg, oder um so viele Millisekunden zurückgestellt. */
export function klopfschluessel_altern(ms = Infinity) {
	for (const k of da.values()) if (ms === Infinity) da.delete(k.id); else k.am = Date.now() - ms;
}
export const klopfschluessel_zahl = () => da.size;
