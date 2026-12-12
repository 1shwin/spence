<script lang="ts">
  import { prefersReducedMotion } from 'svelte/motion';
  import { Graph, type Scene } from '../lib/graph/graph';
  import type { PlannedPayment } from '../lib/money';
  import { colourOf, css, textOn, type RGB } from '../lib/party/colours';
  import type { Member } from '../lib/party/party.svelte';

  let { people, scene, focus, onfocus }: {
    people: Member[];
    scene: Omit<Scene, 'people'>;
    focus: string | null;
    onfocus: (id: string) => void;
  } = $props();

  let canvas: HTMLCanvasElement;
  let box: HTMLDivElement;
  let graph = $state.raw<Graph>();

  const radius = $derived(26 * Math.sqrt(4 / Math.max(4, people.length)));

  export const pay = (payment: PlannedPayment) => graph?.pay(payment);
  export const bump = (id: string) => graph?.bump(id);

  $effect(() => {
    const created = new Graph(canvas, () => box.querySelectorAll<HTMLElement>('.marble'));
    const observer = new ResizeObserver(() => created.resize(box.clientWidth, box.clientHeight));
    const dark = matchMedia('(prefers-color-scheme: dark)');
    const theme = () => {
      created.quiet = (dark.matches ? [57, 53, 61] : [222, 219, 225]) as RGB;
      created.bump('');
    };
    theme();
    created.resize(box.clientWidth, box.clientHeight);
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

<div class="graph" bind:this={box}>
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

<style>
  .graph { position: relative; flex: none; height: clamp(180px, 36vh, 262px); margin: 0 -8px; }
  canvas { position: absolute; inset: 0; width: 100%; height: 100%; }
  .marble {
    position: absolute; top: 0; left: 0; display: grid; place-items: center; border-radius: 50%;
    font-weight: 600; will-change: transform;
  }
  .marble::after { content: ''; position: absolute; inset: -7px; border-radius: 50%; }
</style>
