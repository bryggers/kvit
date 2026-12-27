import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const hier = (p: string) => fileURLToPath(new URL(p, import.meta.url));

/** Läuft als Vitest-Lauf, weil der die Aliasse von SvelteKit kennt. Aufruf in lauf.ts. */
export default defineConfig({
	oxc: { tsconfig: false } as never,
	resolve: {
		alias: {
			'#lib': hier('../../src/lib'),
			'$app/env/private': hier('./umgebung.ts'),
			'$app/env/public': hier('./umgebung.ts')
		}
	},
	test: { include: [hier('./lauf.ts')], testTimeout: 900_000 }
});
