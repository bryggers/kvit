<script lang="ts">
	/**
	 * Was sich mit den ausgewählten Dokumenten tun lässt. Am iPhone steht das
	 * dort, wo sonst die Bereiche sind, wie in „Fotos“ und „Dateien“.
	 */
	import { auswahl } from '#lib/auswahl.svelte';
	import { teilen } from '#lib/teilen';
	import { papierkorb } from '#lib/papierkorb';
	import Aktionsblatt from './Aktionsblatt.svelte';
	import Symbol from './Symbol.svelte';
	import ThemenBlatt from './ThemenBlatt.svelte';

	let { nur_lesen }: { nur_lesen: boolean } = $props();
	const n = $derived(auswahl.zahl);
	const ruht = $derived(n === 0);
	let frage = $state(false);
	let themen = $state(false);
	let teilt = $state(false);

	async function jetzt_teilen() {
		if (ruht || teilt) return;
		teilt = true;
		const ging = await teilen([...auswahl.dokumente.values()]);
		teilt = false;
		if (ging) auswahl.beenden();
	}
	let laeuft = false;
	async function weg() {
		const l = [...auswahl.dokumente.values()];
		frage = false;
		if (laeuft) return;
		laeuft = true;
		// Ging es nicht, etwa weil eins davon noch offen ist, bleibt die Auswahl stehen.
		if (await papierkorb(l)) auswahl.beenden();
		laeuft = false;
	}
</script>

<div class="leiste glas" role="toolbar" aria-label="Mit der Auswahl">
	<button type="button" aria-disabled={ruht || teilt} aria-label="Teilen" onclick={() => void jetzt_teilen()}><Symbol name="teilen" groesse="25px" /></button>
	{#if !nur_lesen}
		<button type="button" aria-disabled={ruht} aria-label="Themen" onclick={() => ruht || (themen = true)}><Symbol name="thema" groesse="25px" /></button>
	{/if}
	<p role="status">{ruht ? 'Tippe an, was du meinst' : n === 1 ? '1 ausgewählt' : `${n} ausgewählt`}</p>
	{#if !nur_lesen}
		<button type="button" class="papierkorb" aria-disabled={ruht} aria-label="In den Papierkorb" onclick={() => ruht || (frage = true)}><Symbol name="papierkorb" groesse="25px" /></button>
	{/if}
</div>

<ThemenBlatt offen={themen} dokumente={[...auswahl.dokumente.values()]} onschliessen={() => (themen = false)} ongesichert={() => auswahl.beenden()} />
<Aktionsblatt
	offen={frage}
	nachricht="{n === 1 ? 'Das Dokument kommt' : `${n} Dokumente kommen`} in den Papierkorb von Paperless. Dort {n === 1 ? 'lässt es' : 'lassen sie'} sich noch eine Weile zurückholen."
	aktionen={[{ text: n === 1 ? 'In den Papierkorb' : `${n} in den Papierkorb`, zerstoerend: true, tun: weg }]}
	onabbrechen={() => (frage = false)}
/>

<style>
	.leiste {
		position: fixed;
		z-index: 21;
		left: 0;
		right: 0;
		bottom: var(--kapsel-unten);
		margin-inline: auto;
		display: flex;
		align-items: center;
		justify-content: space-between;
		width: min(calc(100vw - 2 * var(--seitenrand)), 366px);
		height: var(--kapsel-hoehe);
		padding: 4px;
		box-sizing: border-box;
		border-radius: var(--radius-rund);
		--glas-grund: var(--glas-dick);
	}
	button {
		display: grid;
		place-items: center;
		width: 60px;
		height: 100%;
		padding: 0;
		border: 0;
		border-radius: var(--radius-rund);
		background: none;
		color: var(--akzent);
		cursor: pointer;
		-webkit-tap-highlight-color: transparent;
	}
	.papierkorb {
		color: var(--schwere-kritisch);
	}
	button[aria-disabled='true'] {
		color: var(--text-zweit);
		cursor: default;
	}
	p {
		flex: 1;
		min-width: 0;
		text-align: center;
		/* Leisten wachsen kaum mit (app.css, „Große Schrift“). */
		font-size: min(var(--unterzeile), 17px);
		font-weight: 600;
		line-height: 1.2;
	}
	@media (min-width: 768px) and (min-height: 500px) {
		.leiste {
			left: var(--seitenleiste-platz, 0px);
			bottom: var(--raum-5);
			width: 366px;
		}
	}
	@media (prefers-reduced-motion: no-preference) {
		.leiste {
			animation: herein 0.2s ease-out;
		}
	}
	@keyframes herein {
		from {
			opacity: 0;
			transform: scale(0.96);
		}
	}
</style>
