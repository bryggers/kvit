/** GET /api/v1/info – mit dem Schlüssel vom Anklopfen: Ja, hier klopft gerade Kvit (lib/server/klopfen.ts). Einen anderen gibt es nicht. */
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { VERSION } from '#lib/fassung';
import { klopft_bei } from '#lib/server/klopfen';
import { im_browser } from '#lib/server/styr';

export const GET: RequestHandler = ({ locals }) => json({ app: 'kvit', version: VERSION, instanz_id: null, link: im_browser(), bereich: 'klopfen', klopft_bei: klopft_bei(locals.klopft!.id) });
