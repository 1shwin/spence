<script lang="ts">
  import type { Snippet } from 'svelte';

  /** A heading that opens to show what is under it. The contents stay in place, so nothing typed is lost. */
  let { title, open = $bindable(false), children }: { title: string; open?: boolean; children: Snippet } = $props();
  const id = $props.id();
</script>

<section>
  <h2><button type="button" aria-expanded={open} aria-controls={id} onclick={() => (open = !open)}>{title}<i class="chevron"></i></button></h2>
  <div {id} class="clip" class:open inert={!open}><div class="inner"><div class="content">{@render children()}</div></div></div>
</section>

<style>
  section { border-top: 1px solid var(--line); }
  h2 { font-size: inherit; letter-spacing: 0; }
  button { width: 100%; min-height: 54px; display: flex; align-items: center; justify-content: space-between; font-weight: 600; text-align: left; }
  .clip { display: grid; grid-template-rows: 0fr; visibility: hidden; transition: grid-template-rows var(--normal) var(--out), visibility var(--normal); }
  .clip.open { grid-template-rows: 1fr; visibility: visible; }
  /* Wider than its contents, so that focus outlines are not cut off. */
  .inner { overflow: hidden; margin: 0 -6px; }
  .content { display: grid; gap: 14px; padding: 4px 6px 24px; }
</style>
