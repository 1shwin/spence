<script lang="ts">
  import { prefersReducedMotion } from 'svelte/motion';
  import { Graph, ROW, type Scene } from '../lib/graph/graph';
  import type { PlannedPayment } from '../lib/money';
  import { colourOf, css, textOn, type RGB } from '../lib/party/colours';
  import type { Member } from '../lib/party/party.svelte';

  let { people, scene, focus, scrolled, onfocus }: {
    people: Member[];
    scene: Omit<Scene, 'people'>;
    focus: string | null;
    /** How far the list has scrolled, which shrinks the graph by as much. */
    scrolled: number;
    onfocus: (id: string) => void;
  } = $props();

  let canvas: HTMLCanvasElement;
  let box: HTMLDivElement;
  let stage: HTMLDivElement;
  let graph = $state.raw<Graph>();

  const radius = $derived(26 * Math.sqrt(4 / Math.max(4, people.length)));

  export const pay = (payment: PlannedPayment) => graph?.pay(payment);
  export const glide = () => graph?.glide();
  export const bump = (id: string) => graph?.bump(id);

  $effect(() => {
    const created = new Graph(canvas, () => box.querySelectorAll<HTMLElement>('.marble'));
    const resize = () => created.resize(box.clientWidth, box.clientHeight, stage.clientHeight);
    const observer = new ResizeObserver(resize);
    const dark = matchMedia('(prefers-color-scheme: dark)');
    const theme = () => {
      created.quiet = (dark.matches ? [57, 53, 61] : [222, 219, 225]) as RGB;
      created.bump('');
    };
    theme();
    resize();
    observer.observe(box);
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
    graph.show({ ...scene, people: people.map(({ id, colour }) => ({ id, colour: colourOf(colour) })) });
  });
</script>

<div class="stage" bind:this={stage} style:--row="{ROW}px">
<div class="graph" bind:this={box} style:height="calc(100% - {Math.max(0, scrolled)}px)">
  <canvas bind:this={canvas} aria-hidden="true"></canvas>
  {#each people as person, i (person.id)}
    {@const rgb = colourOf(person.colour)}
    <button
      class="marble"
      data-id={person.id}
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
  /* Scrolls away with the list until only a row is left. The graph inside shrinks to
     fit what can still be seen, so the list itself never jumps. */
  .stage { --full: clamp(180px, 36vh, 262px); position: sticky; z-index: 2; top: calc(var(--row) - var(--full)); height: var(--full); margin: 0 -8px; pointer-events: none; }
  .graph { position: absolute; inset: auto 0 0; min-height: var(--row); background: var(--bg); pointer-events: auto; }
  canvas { position: absolute; inset: 0; width: 100%; height: 100%; }
  .marble {
    position: absolute; top: 0; left: 0; display: grid; place-items: center; border-radius: 50%;
    font-weight: 600; will-change: transform;
  }
  .marble::after { content: ''; position: absolute; inset: -7px; border-radius: 50%; }
</style>
