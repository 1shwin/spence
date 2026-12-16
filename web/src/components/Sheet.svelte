<script lang="ts">
  import { onMount, type Snippet } from 'svelte';
  import { fade, fly } from 'svelte/transition';
  import { cubicInOut } from 'svelte/easing';
  import { speed } from '../lib/motion';
  import { panelOrigin } from '../lib/origin';
  import { wide } from '../lib/screen';

  /**
   * A full-screen panel that grows out of the button that opened it. On a wide screen
   * it slides in at the side instead, so that the graph stays in view.
   */
  let { title, tint, instant = false, heading, unsaved = false, onclose, children }: {
    title: string;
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
  // svelte-ignore state_referenced_locally
  const origin = panelOrigin(instant);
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

  const duration = () => (instant ? 0 : speed('panel'));
  /** Pressing the page beside the panel closes it. */
  function beside(event: PointerEvent) {
    if (event.target === dialog && event.clientX < dialog.getBoundingClientRect().left) close();
  }

  const between = (t: number, from: number, to: number) => Math.min(1, Math.max(0, (t - from) / (to - from)));

  /** A circle of colour grows from the button, then turns into the panel. */
  function reveal(_: Element) {
    const easing = cubicInOut;
    if (wide.current) return { duration: duration() * 0.7, easing, css: (t: number) => `translate: ${(1 - t) * 100}%; --shade: ${t}` };
    return {
      duration: duration(),
      easing,
      css: (t: number) =>
        `clip-path: circle(${between(t, 0, 0.75) * 150}% at ${origin.x}px ${origin.y}px); background-color: color-mix(in srgb, var(--bg) ${between(t, 0.55, 1) * 100}%, ${start})`,
    };
  }

  function arrive(_: Element) {
    if (wide.current) return { duration: 0 };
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
  onpointerdown={beside}
  oncancel={(event) => { event.preventDefault(); close(); }}
>
  <div class="inner" transition:arrive>
    <header>{#if heading}{@render heading()}{:else}<h2>{title}</h2>{/if}<button class="chip" onclick={close}>Close</button></header>
    {@render children()}
  </div>
  {#if asking && unsaved}
    <div class="scrim" transition:fade={{ duration: speed('quick') }}>
      <div class="ask" transition:fly={{ y: 320, opacity: 1, duration: speed('normal') }} role="alertdialog" aria-modal="true" aria-labelledby="ask-title" aria-describedby="ask-text">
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
    scroll-padding: 20px 0 100px;
  }
  dialog::backdrop { background: none; }
  .inner {
    background: inherit;
    max-width: 480px; min-height: 100%; margin: auto; display: flex; flex-direction: column; gap: 16px;
    padding: calc(16px + env(safe-area-inset-top)) 20px calc(20px + env(safe-area-inset-bottom));
  }
  .scrim { position: fixed; inset: 0; z-index: 2; display: grid; align-items: end; background: rgb(0 0 0 / 0.5); }
  .ask {
    width: 100%; max-width: 480px; margin: auto auto 0; display: grid; gap: 10px; border-radius: var(--sheet) var(--sheet) 0 0; background: var(--raised);
    padding: 24px 20px calc(20px + env(safe-area-inset-bottom));
  }
  .ask button { min-height: 54px; border-radius: var(--pill); font-weight: 700; }
  .keep { margin-top: 8px; background: var(--ink); color: var(--bg); }
  .discard { background: color-mix(in srgb, var(--bad) 12%, transparent); color: var(--bad); }
  header { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
  @media (min-width: 900px) {
    dialog { inset: 0 0 0 auto; width: 460px; box-shadow: 0 0 40px rgb(0 0 0 / 0.12); }
    dialog::backdrop { background: rgb(0 0 0 / calc(var(--shade, 1) * 0.18)); }
    .scrim { align-items: center; }
    .ask { max-width: 400px; margin: auto; border-radius: var(--sheet); }
  }
</style>
