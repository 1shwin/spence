<script lang="ts" module>
  export interface Message { text: string; action?: string; run?: () => unknown }
</script>

<script lang="ts">
  import { fly } from 'svelte/transition';
  import { speed } from '../lib/motion';

  /** A short message at the bottom of the screen, sometimes with one thing to do about it. */
  let { message, onact }: { message: Message | null; onact: () => void } = $props();
</script>

<div class="place" role="status">
  {#if message}
    <div class="toast" transition:fly={{ y: 24, duration: speed('normal') }}>
      <span>{message.text}</span>{#if message.action}<button type="button" onclick={onact}>{message.action}</button>{/if}
    </div>
  {/if}
</div>

<style>
  .place { display: grid; justify-items: center; pointer-events: none; }
  .toast {
    grid-area: 1 / 1; pointer-events: auto; display: flex; align-items: center; gap: 8px; min-height: 48px; padding: 0 20px;
    border-radius: 24px; background: var(--ink); color: var(--bg); font-size: 15px; font-weight: 500;
  }
  span { padding: 8px 0; line-height: 1.35; }
  button { min-height: 48px; padding: 0 4px 0 12px; font-weight: 700; text-decoration: underline; text-underline-offset: 3px; }
</style>
