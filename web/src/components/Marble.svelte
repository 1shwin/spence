<script lang="ts">
  import { colourOf, css, textOn } from '../lib/party/colours';

  let { name, colour, size = 26 }: { name: string; colour: number; size?: number } = $props();
  const rgb = $derived(colourOf(colour));
</script>

<span
  aria-hidden="true"
  style:width="{size}px"
  style:height="{size}px"
  style:background={css(rgb)}
  style:color={textOn(rgb)}
  style:font-size="{size * 0.45}px">{[...name][0]?.toUpperCase()}</span
>

<style>
  span { display: grid; place-items: center; flex: none; border-radius: 50%; font-weight: 600; }
</style>
