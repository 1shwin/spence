<script lang="ts">
  import type { Snippet } from 'svelte';
  import { shortDay } from '../lib/party/describe';

  let { date, notes, ondate, onnotes, children }: {
    date: string;
    notes: string;
    ondate: (date: string) => void;
    onnotes: (notes: string) => void;
    /** More buttons for the row. */
    children?: Snippet;
  } = $props();

  // svelte-ignore state_referenced_locally
  let shown = $state(Boolean(notes));

  function pick(event: MouseEvent & { currentTarget: HTMLInputElement }) {
    try {
      event.currentTarget.showPicker();
    } catch {
      // Older browsers open it themselves.
    }
  }
</script>

<div class="extra">
  <label class="chip">
    {shortDay(date)}
    <input type="date" required aria-label="Date" value={date} onclick={pick}
      onchange={(event) => event.currentTarget.value && ondate(event.currentTarget.value)} />
  </label>
  {@render children?.()}
  {#if !shown}<button type="button" class="chip" onclick={() => (shown = true)}>+ Note</button>{/if}
</div>
{#if shown}
  <textarea rows="2" maxlength="500" placeholder="Note" aria-label="Note" value={notes} oninput={(event) => onnotes(event.currentTarget.value)}></textarea>
{/if}

<style>
  .extra { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; margin-top: 8px; }
  .extra :global(.chip) { padding: 0 14px; white-space: nowrap; }
  label { position: relative; display: flex; align-items: center; overflow: hidden; }
  label:focus-within { outline: 3px solid #4b63ff; outline-offset: 2px; }
  input { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; }
  textarea { width: 100%; padding: 8px 0; border-bottom: 1.5px solid; resize: none; flex: none; }
</style>
