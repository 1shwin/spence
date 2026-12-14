<script lang="ts">
  import { onMount } from 'svelte';
  import Segments from './Segments.svelte';

  type Kind = 'expense' | 'payment';

  /** Chooses what the plus button records. */
  let { kind, arriving, onswitch }: {
    kind: Kind;
    /** True when this form has just replaced the other one, so that the marker slides over. */
    arriving: boolean;
    onswitch: () => void;
  } = $props();

  // svelte-ignore state_referenced_locally
  let shown = $state<Kind>(arriving ? (kind === 'expense' ? 'payment' : 'expense') : kind);
  onMount(() => {
    const frame = requestAnimationFrame(() => (shown = kind));
    return () => cancelAnimationFrame(frame);
  });
</script>

<Segments options={[['expense', 'Expense'], ['payment', 'Payment']]} value={shown} label="What to add" onchoose={onswitch} />
