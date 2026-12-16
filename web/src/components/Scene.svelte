<script lang="ts">
  /** A small picture for a screen with little else on it. */
  let { kind }: { kind: 'join' | 'lost' } = $props();
</script>

{#if kind === 'join'}
  <!-- A circle of people, with one on the way to the empty place. -->
  <svg viewBox="0 0 200 110" aria-hidden="true">
    <circle cx="70" cy="20" r="14" fill="#ff6f91" /><circle cx="35" cy="55" r="14" fill="#ffc93c" /><circle cx="70" cy="90" r="14" fill="#1fc2ae" />
    <circle class="place" cx="105" cy="55" r="14" />
    <path class="way" d="M151 55H131" /><circle cx="175" cy="55" r="14" fill="#4b63ff" />
  </svg>
{:else}
  <!-- An arrow that does not arrive. -->
  <svg viewBox="0 0 200 60" aria-hidden="true">
    <circle cx="35" cy="30" r="16" fill="#4b63ff" /><path class="line" d="M61 30h22" /><path class="line" d="M117 30h22" />
    <path class="line" d="M94 20l-5 20M111 20l-5 20" /><circle class="place" cx="165" cy="30" r="16" />
  </svg>
{/if}

<style>
  svg { display: block; width: 200px; margin: 12px auto; }
  .place, .way, .line { fill: none; stroke: var(--dim); stroke-width: 2.5; stroke-linecap: round; }
  .place { stroke-dasharray: 5 6.7; }
  .way { stroke-dasharray: 1 7; }
</style>
