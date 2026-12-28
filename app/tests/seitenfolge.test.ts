/** Fotos, die in die Ablage sollen (lib/hinzufuegen.svelte.ts): Die Seiten stehen in der Folge da, in der sie dazukamen. */
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

/** Je Foto der Handgriff, mit dem es fertig verkleinert ist. */
let fertig: Map<string, () => void>;
let frei: string[];
let m: typeof import('#lib/hinzufuegen.svelte').hinzufuegen;
beforeEach(async () => {
	[fertig, frei] = [new Map(), []];
	vi.resetModules();
	vi.stubGlobal('$state', Object.assign(<T>(w: T) => w, { raw: <T>(w: T) => w }));
	vi.stubGlobal('createImageBitmap', (d: File) => new Promise((r) => fertig.set(d.name, () => r({ width: 10, height: 14, close: () => {} }))));
	vi.stubGlobal('document', { createElement: () => ({ getContext: () => ({ fillRect: () => {}, drawImage: () => {} }), toBlob: (r: (b: Blob) => void) => r(new Blob(['x'])) }) });
	vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x');
	vi.spyOn(URL, 'revokeObjectURL').mockImplementation((u) => void frei.push(u));
	m = (await import('#lib/hinzufuegen.svelte')).hinzufuegen;
});
afterEach(() => (vi.restoreAllMocks(), vi.unstubAllGlobals()));

const foto = (name: string) => new File(['x'], name, { type: 'image/jpeg' });
const pdf = new File(['%PDF'], 'c.pdf', { type: 'application/pdf' });
const atmen = () => new Promise((r) => setImmediate(r));
const namen = () => m.blaetter.map((b) => b.name);
async function machen(...welche: string[]) {
	for (const n of welche) {
		await vi.waitFor(() => expect(fertig.has(n)).toBe(true));
		fertig.get(n)!();
		await atmen();
	}
}

test('was dazukommt, während noch verkleinert wird, steht dahinter', async () => {
	m.beginnen([foto('a.jpg'), foto('b.jpg')]);
	const danach = m.dazu([pdf, foto('d.jpg')]);
	expect(m.laedt).toBe(4);
	await atmen();
	expect(namen()).toEqual([]);
	await machen('a.jpg', 'b.jpg', 'd.jpg');
	await danach;
	expect([namen(), m.laedt]).toEqual([['a.jpg', 'b.jpg', 'c.pdf', 'd.jpg'], 0]);
});

test('wer alles verwirft, bekommt nichts mehr davon, auch nicht, was noch anstand', async () => {
	m.beginnen([foto('a.jpg')]);
	const anstehend = m.dazu([foto('b.jpg'), pdf]);
	await vi.waitFor(() => expect(fertig.has('a.jpg')).toBe(true));
	m.leeren();
	const neu = m.dazu([foto('z.jpg')]);
	await machen('a.jpg', 'z.jpg');
	await Promise.all([anstehend, neu]);
	expect([namen(), m.laedt, frei, fertig.has('b.jpg')]).toEqual([['z.jpg'], 0, ['blob:x'], false]);
});
