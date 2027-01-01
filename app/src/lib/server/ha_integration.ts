import { eq } from 'drizzle-orm';
import { db } from './db';
import { benutzer } from './db/schema';
import { EingabeFehler } from './fehler';
import { kopplung } from './ha_kopplung';
import { ha_aendern, ha_rechte, ha_stand } from './homeassistant';

export const integration = kopplung('kvit', async (von, betraege) => {
	const stand = ha_stand();
	const [person] = await db.select().from(benutzer).where(eq(benutzer.id, von));
	if (!person) return null;
	try {
		await ha_rechte(person, true);
		return (await ha_aendern('anlegen', '', betraege, stand)).schluessel ?? null;
	} catch (e) {
		if (e instanceof EingabeFehler) return null;
		throw e;
	}
}, ha_stand);
