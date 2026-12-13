<script lang="ts">
  /** Chooses what the plus button records. */
  let { kind, onswitch }: { kind: 'expense' | 'payment'; onswitch: () => void } = $props();
</script>

<div role="group" aria-label="What to add">
  {#each [['expense', 'Expense'], ['payment', 'Payment']] as [key, label] (key)}
    <button type="button" aria-pressed={kind === key} onclick={() => kind !== key && onswitch()}>{label}</button>
  {/each}
</div>

<style>
  div { display: flex; margin-left: -14px; }
  button { min-height: 44px; padding: 0 14px; border-radius: 22px; font-size: 18px; font-weight: 700; color: var(--dim); }
  [aria-pressed='true'] { background: var(--fill); color: var(--ink); }
</style>
