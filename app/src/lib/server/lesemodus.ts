import { PAPERLESS_NUR_LESEN } from '$app/env/private';

let einstellung = false;
export function lesemodus_setzen(an: boolean) {
	einstellung = an;
}

/** Nur ein ausdrücklich gesetztes „aus“ hebt die Wahl beim ersten Start auf. */
export const nur_lesen = () => PAPERLESS_NUR_LESEN || (einstellung && process.env.PAPERLESS_NUR_LESEN?.trim().toLowerCase() !== 'aus');
