<script lang="ts">
	/**
	 * Überschrift einer Gruppe mit der Zahl daneben (`.kopf` in app.css).
	 *
	 * iOS gibt die Teile einer Überschrift einzeln frei, und VoiceOver läse „Heute, Überschrift“
	 * und dann „6, Überschrift“. Trägt sie dagegen selbst einen Namen und sind die Teile still,
	 * ist sie ein Halt: „Heute, 6 Dokumente“.
	 */
	let { titel, zahl }: { titel: string; zahl: number } = $props();
</script>

<h2 class="kopf" aria-label="{titel}, {zahl} {zahl === 1 ? 'Dokument' : 'Dokumente'}">
	<span aria-hidden="true">{titel}</span><span class="anzahl" aria-hidden="true">{zahl}</span>
</h2>

<style>
	/* Fürs Layout nur Text: Als eigener Kasten bräche ein langer Titel bei großer Schrift anders um. */
	span:not(.anzahl) {
		display: contents;
	}
</style>
