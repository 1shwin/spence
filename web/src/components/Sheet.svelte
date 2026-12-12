<script lang="ts">
  import type { Snippet } from 'svelte';
  import { cubicInOut } from 'svelte/easing';
  import { prefersReducedMotion } from 'svelte/motion';

  /** A full-screen panel that grows out of a point near the bottom or top. */
  let { title, from = 'bottom', tint, instant = false, heading, onclose, children }: {
    title: string;
    from?: 'bottom' | 'top';
    /** Colour the panel starts as, so that it seems to be the button growing. */
    tint: string;
    /** Skips the animation, for when one panel replaces another. */
    instant?: boolean;
    /** Shown in place of the title. */
    heading?: Snippet | undefined;
    onclose: () => void;
    children: Snippet;
  } = $props();

  // Read once: the parent's values may be gone while the panel is closing.
  // svelte-ignore state_referenced_locally
  const start = tint;
  let dialog: HTMLDialogElement;

  $effect(() => {
    dialog.showModal();
    // Opening a dialog focuses its first button, so move on to the main field.
    dialog.querySelector<HTMLElement>('[data-focus]')?.focus();
  });

  function reveal(_: Element) {
    const centre = from === 'bottom' ? '50% calc(100% - 51px - env(safe-area-inset-bottom))' : 'calc(100% - 42px) 40px';
    return {
      duration: instant || prefersReducedMotion.current ? 0 : 380,
      easing: cubicInOut,
      css: (t: number) =>
        `clip-path: circle(${t * 130}% at ${centre}); background-color: color-mix(in srgb, var(--ink) ${Math.min(100, t * 160)}%, ${start})`,
    };
  }
</script>

<dialog
  bind:this={dialog}
  transition:reveal
  aria-label={title}
  oncancel={(event) => { event.preventDefault(); onclose(); }}
>
  <div class="inner">
    <header>{#if heading}{@render heading()}{:else}<h2>{title}</h2>{/if}<button class="link" onclick={onclose}>Close</button></header>
    {@render children()}
  </div>
</dialog>

<style>
  dialog {
    position: fixed; inset: 0; width: 100%; height: 100%; max-width: none; max-height: none; margin: 0; padding: 0;
    border: 0; background: var(--ink); color: var(--bg); overflow-y: auto; overscroll-behavior: contain;
  }
  dialog::backdrop { background: none; }
  .inner {
    max-width: 480px; min-height: 100%; margin: auto; display: flex; flex-direction: column; gap: 16px;
    padding: calc(16px + env(safe-area-inset-top)) 20px calc(20px + env(safe-area-inset-bottom));
  }
  header { display: flex; justify-content: space-between; align-items: center; }
</style>
