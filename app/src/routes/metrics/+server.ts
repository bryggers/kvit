import { createHash, timingSafeEqual } from 'node:crypto';
import { error } from '@sveltejs/kit';
import { METRIK_SCHLUESSEL } from '$app/env/private';
import type { RequestHandler } from './$types';
import { metriken_text } from '#lib/server/metriken';

const summe = (s: string) => createHash('sha256').update(s).digest();

/** Zahlen über Kvit für Prometheus. Ohne METRIK_SCHLUESSEL gibt es diese Adresse nicht. */
export const GET: RequestHandler = async ({ request }) => {
	if (!METRIK_SCHLUESSEL) error(404, 'Diese Seite gibt es nicht.');
	if (!timingSafeEqual(summe(request.headers.get('authorization') ?? ''), summe(`Bearer ${METRIK_SCHLUESSEL}`))) {
		return new Response('Schlüssel fehlt oder stimmt nicht (Authorization: Bearer …).\n', { status: 401, headers: { 'www-authenticate': 'Bearer' } });
	}
	return new Response(await metriken_text(), { headers: { 'content-type': 'text/plain; version=0.0.4; charset=utf-8', 'cache-control': 'no-store' } });
};
