<script lang="ts">
  let { what, differences, onmine, ontheirs }: {
    what: string;
    /** Label, your version and their version. */
    differences: string[][];
    onmine: () => void;
    ontheirs: () => void;
  } = $props();
</script>

<p>Someone changed this {what} while you were editing it. Nothing has been saved yet.</p>
{#each differences as [label, mine, theirs] (label)}
  <div><b>{label}</b><span>Yours: {mine}</span><span>Theirs: {theirs}</span></div>
{/each}
<button class="save" onclick={onmine}>Save my version</button>
<button class="link" onclick={ontheirs}>Keep theirs</button>

<style>
  div { display: grid; overflow-wrap: anywhere; }
</style>
