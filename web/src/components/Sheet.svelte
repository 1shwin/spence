<script lang="ts">
  import { onMount, type Snippet } from 'svelte';
  import { fade } from 'svelte/transition';
  import { cubicInOut } from 'svelte/easing';
  import { prefersReducedMotion } from 'svelte/motion';

  /** A full-screen panel that grows out of a point near the bottom or top. */
  let { title, from = 'bottom', tint, instant = false, heading, unsaved = false, onclose, children }: {
    title: string;
    from?: 'bottom' | 'top';
    /** Colour the panel starts as, so that it seems to be the button growing. */
    tint: string;
    /** Skips the animation, for when one panel replaces another. */
    instant?: boolean;
    /** Shown in place of the title. */
    heading?: Snippet | undefined;
    /** Asks before closing, as something typed would be lost. */
    unsaved?: boolean;
    onclose: () => void;
    children: Snippet;
  } = $props();

  // Read once: the parent's values may be gone while the panel is closing.
  // svelte-ignore state_referenced_locally
  const start = tint;
  let dialog: HTMLDialogElement;
  let asking = $state(false);

  const close = () => (unsaved ? (asking = !asking) : onclose());

  onMount(() => {
    dialog.showModal();
    // Without an animation there is no end of one to wait for.
    if (!duration()) focusField();
  });

  /** Opens the keyboard only once the panel is still, unless another field was already chosen. */
  function focusField() {
    if (!dialog.querySelector('input:focus, textarea:focus, select:focus')) {
      dialog.querySelector<HTMLElement>('[data-focus]')?.focus();
    }
  }

  const duration = () => (instant || prefersReducedMotion.current ? 0 : 520);
  const between = (t: number, from: number, to: number) => Math.min(1, Math.max(0, (t - from) / (to - from)));

  /** A circle of colour grows from the button, then turns into the panel. */
  function reveal(_: Element) {
    const x = 'calc(50% + min(50%, 240px)';
    const centre = from === 'bottom' ? `${x} - 53px) calc(100% - 39px - env(safe-area-inset-bottom))` : `${x} - 60px) 40px`;
    return {
      duration: duration(),
      easing: cubicInOut,
      css: (t: number) =>
        `clip-path: circle(${between(t, 0, 0.75) * 150}% at ${centre}); background-color: color-mix(in srgb, var(--bg) ${between(t, 0.55, 1) * 100}%, ${start})`,
    };
  }

  function arrive(_: Element) {
    return {
      duration: duration(),
      easing: cubicInOut,
      css: (t: number) => `opacity: ${between(t, 0.6, 1)}; transform: translateY(${(1 - between(t, 0.5, 1)) * 24}px)`,
    };
  }
</script>

<dialog
  bind:this={dialog}
  transition:reveal
  onintroend={(event) => event.target === dialog && focusField()}
  aria-label={title}
  oncancel={(event) => { event.preventDefault(); close(); }}
>
  <div class="inner" transition:arrive>
    <header>{#if heading}{@render heading()}{:else}<h2>{title}</h2>{/if}<button class="chip" onclick={close}>Close</button></header>
    {@render children()}
  </div>
  {#if asking && unsaved}
    <div class="scrim" transition:fade={{ duration: prefersReducedMotion.current ? 0 : 150 }}>
      <div class="ask" role="alertdialog" aria-modal="true" aria-labelledby="ask-title" aria-describedby="ask-text">
        <h2 id="ask-title">Close without saving?</h2>
        <p id="ask-text">What you entered will be lost.</p>
        <button class="keep" {@attach (button) => button.focus()} onclick={() => (asking = false)}>Keep editing</button>
        <button class="discard" onclick={onclose}>Discard</button>
      </div>
    </div>
  {/if}
</dialog>

<style>
  dialog {
    position: fixed; inset: 0; width: 100%; height: 100%; max-width: none; max-height: none; margin: 0; padding: 0;
    border: 0; background: var(--bg); color: var(--ink); overflow-y: auto; overscroll-behavior: contain;
  }
  dialog::backdrop { background: none; }
  .inner {
    max-width: 480px; min-height: 100%; margin: auto; display: flex; flex-direction: column; gap: 16px;
    padding: calc(16px + env(safe-area-inset-top)) 20px calc(20px + env(safe-area-inset-bottom));
  }
  .scrim { position: fixed; inset: 0; z-index: 2; display: grid; align-items: end; background: rgb(0 0 0 / 0.5); }
  .ask {
    width: 100%; max-width: 480px; margin: auto auto 0; display: grid; gap: 10px; border-radius: 28px 28px 0 0; background: var(--raised);
    padding: 24px 20px calc(20px + env(safe-area-inset-bottom));
  }
  .ask button { min-height: 54px; border-radius: 27px; font-weight: 700; }
  .keep { margin-top: 8px; background: var(--ink); color: var(--bg); }
  .discard { background: color-mix(in srgb, var(--bad) 12%, transparent); color: var(--bad); }
  header { display: flex; justify-content: space-between; align-items: center; }
</style>
