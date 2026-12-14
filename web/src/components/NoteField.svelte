<script lang="ts">
  import type { Snippet } from 'svelte';
  import { slide } from 'svelte/transition';
  import { speed } from '../lib/motion';

  /** The note, if there is one, and the buttons that add what is optional. */
  let { notes, onnotes, more }: {
    notes: string;
    onnotes: (notes: string) => void;
    /** Another button for the row. */
    more?: Snippet | undefined;
  } = $props();

  // svelte-ignore state_referenced_locally
  let shown = $state(Boolean(notes));
  /** Comes back if the note was removed by mistake. */
  let removed = '';
  let added = false;

  function add() {
    added = shown = true;
    if (removed) onnotes(removed);
  }
  function remove() {
    removed = notes;
    shown = false;
    onnotes('');
  }
</script>

{#if shown}
  <div transition:slide={{ duration: speed('normal') }}>
    <div class="heading"><span>Note</span><button type="button" class="chip" aria-label="Remove note" onclick={remove}>Remove</button></div>
    <textarea rows="2" maxlength="500" placeholder="Anything worth remembering" aria-label="Note" value={notes} oninput={(event) => onnotes(event.currentTarget.value)}
      {@attach (box) => { if (added) box.focus(); }}></textarea>
  </div>
{/if}
{#if more || !shown}
  <div class="choices">
    {@render more?.()}
    {#if !shown}<button type="button" class="chip" onclick={add}>+ Note</button>{/if}
  </div>
{/if}

<style>
  textarea { display: block; width: 100%; margin-top: 8px; padding: 8px 0; border-bottom: 1.5px solid; resize: none; }
</style>
