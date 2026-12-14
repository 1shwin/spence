<script lang="ts">
  import { install } from '../lib/install.svelte';
  import Fold from './Fold.svelte';
</script>

{#if !install.done}
  <Fold title="Put Spence on your home screen">
    {#if install.ready}
      <button type="button" class="chip" onclick={() => install.ask()}>Install Spence</button>
    {:else if install.apple}
      <p>In Safari, tap the Share button, then “Add to Home Screen”.</p>
      <p>The app may start without your parties, as it can keep its own data apart from Safari. If so, copy a party’s link here, then choose “Join a party” there and paste it.</p>
    {:else}
      <p>Open your browser’s menu and choose “Install app” or “Add to Home screen”.</p>
    {/if}
  </Fold>
{/if}
