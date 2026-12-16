<script lang="ts">
  import type { Snippet } from 'svelte';
  import { prefersReducedMotion } from 'svelte/motion';
  import { FOLDED, Graph, type Scene } from '../lib/graph/graph';
  import type { PlannedPayment } from '../lib/money';
  import { colourOf, css, textOn, type RGB } from '../lib/party/colours';
  import type { Member } from '../lib/party/party.svelte';
  import { wide } from '../lib/screen';

  let { people, scene, focus, folded = false, onfocus, onfold, decorative = false, children }: {
    people: Member[];
    scene: Omit<Scene, 'people'>;
    focus: string | null;
    /** Keeps only a small circle of marbles, beside what is above the graph. */
    folded?: boolean;
    onfocus: (id: string) => void;
    /** Only there to look at, so the keyboard skips it. */
    decorative?: boolean;
    /** Without it, the graph cannot be hidden. */
    onfold?: (() => void) | undefined;
    /** What goes above the graph. */
    children?: Snippet;
  } = $props();

  let canvas: HTMLCanvasElement;
  let box: HTMLDivElement;
  let top: HTMLDivElement;
  let high = $state(0);
  let graph = $state.raw<Graph>();

  const base = $derived(wide.current ? 36 : 26);
  const radius = $derived(base * Math.sqrt(4 / Math.max(4, people.length)));

  export const pay = (payment: PlannedPayment) => graph?.pay(payment);
  export const bump = (id: string) => graph?.bump(id);

  $effect(() => {
    const created = new Graph(canvas, () => box.querySelectorAll<HTMLElement>('.marble'));
    const resize = () => created.resize(box.clientWidth, box.clientHeight, top.offsetHeight);
    const observer = new ResizeObserver(resize);
    const dark = matchMedia('(prefers-color-scheme: dark)');
    const theme = () => {
      created.quiet = (dark.matches ? [57, 53, 61] : [222, 219, 225]) as RGB;
      created.bump('');
    };
    theme();
    resize();
    observer.observe(box);
    observer.observe(top);
    dark.addEventListener('change', theme);
    graph = created;
    return () => {
      observer.disconnect();
      dark.removeEventListener('change', theme);
      created.destroy();
    };
  });

  $effect(() => {
    if (!graph) return;
    graph.reducedMotion = prefersReducedMotion.current;
    graph.base = base;
    graph.fold(folded);
    graph.show({ ...scene, people: people.map(({ id, colour }) => ({ id, colour: colourOf(colour) })) });
  });
</script>

<div class="around" style:--fold="{FOLDED}px" style:--top="{high}px" style:--least="{people.length > 8 ? 200 : 150}px">
<div class="top" bind:this={top} bind:offsetHeight={high}>
  <div>{@render children?.()}</div>
  {#if onfold}<button class="fold" class:folded aria-expanded={!folded} aria-label={folded ? 'Show the graph' : 'Hide the graph'} onclick={onfold}><i class="chevron"></i></button>{/if}
</div>
<div class="stage" class:folded>
  {#if people.length === 1}
    <!-- Places for the people who have not been invited yet. -->
    <svg viewBox="0 0 160 160">{#each { length: 4 } as _, i (i)}<circle cx="80" cy="26" r="17" transform="rotate({i * 90} 80 80)" />{/each}</svg>
  {/if}
</div>
<div class="graph" class:folded inert={folded} bind:this={box}>
  <canvas bind:this={canvas} aria-hidden="true"></canvas>
  {#each people as person, i (person.id)}
    {@const rgb = colourOf(person.colour)}
    <button
      class="marble"
      data-id={person.id}
      tabindex={decorative ? -1 : undefined}
      aria-label="Show {i ? person.name : 'you'}"
      aria-pressed={focus === person.id}
      style:width="{radius * 2}px"
      style:height="{radius * 2}px"
      style:font-size="{Math.max(10, radius * 0.6)}px"
      style:background={css(rgb)}
      style:color={textOn(rgb)}
      onclick={() => onfocus(person.id)}>{i || radius < 18 ? [...person.name][0]?.toUpperCase() : 'You'}</button
    >
  {/each}
</div>
</div>

<style>
  .around { flex: none; position: relative; --full: clamp(var(--least), 62vh - 262px, 262px); }
  .top { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  /* Everyone gathers on this button, so that it turns from a way to hide them into them. */
  .fold { flex: none; width: var(--fold); height: var(--fold); display: grid; place-items: center; border-radius: 50%; background: var(--fill); }
  .fold .chevron { width: 10px; height: 10px; margin: 5px 0 0; rotate: 225deg; transition: opacity var(--quick); }
  .fold.folded .chevron { opacity: 0; }
  .stage { height: var(--full); transition: height calc(var(--normal) * 1.6) var(--out); }
  .stage.folded { height: 0; }
  .stage { display: grid; place-items: center; overflow: hidden; }
  svg { height: min(100%, 180px); transition: opacity var(--quick); }
  .folded svg { opacity: 0; }
  circle { fill: none; stroke: var(--line); stroke-width: 2; stroke-dasharray: 5 5.7; }
  @media (min-width: 900px) { .around { --full: clamp(260px, 60vh, 520px); } svg { height: 250px; } }
  /* Covers what is above it too, so that the marbles can move there. It never changes size. */
  .graph { position: absolute; z-index: 2; inset: 0 -8px auto; height: calc(var(--top) + var(--full)); pointer-events: none; }
  canvas { position: absolute; inset: 0; width: 100%; height: 100%; }
  .marble {
    position: absolute; top: 0; left: 0; display: grid; place-items: center; border-radius: 50%;
    font-weight: 600; will-change: transform; pointer-events: auto; transition: color var(--quick);
  }
  .folded .marble { color: transparent !important; pointer-events: none; }
  .marble::after { content: ''; position: absolute; inset: -7px; border-radius: 50%; }
</style>
