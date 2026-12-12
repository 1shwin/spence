<script lang="ts">
  import Home from './components/Home.svelte';
  import PartyPage from './components/PartyPage.svelte';
  import { knownParties, partyPath } from './lib/party/device';

  function read() {
    const id = /^\/p\/([\w-]{16,64})$/.exec(location.pathname)?.[1];
    if (!id) return null;
    // The app may have been opened without the secret, for example from history.
    const secret = location.hash.slice(1) || knownParties().find((party) => party.id === id)?.secret || '';
    return { id, secret };
  }

  let route = $state.raw(read());

  function open(party: { id: string; secret: string } | null) {
    history.pushState(null, '', party ? partyPath(party) : '/');
    route = read();
  }
</script>

<svelte:window onpopstate={() => (route = read())} onhashchange={() => (route = read())} />

{#if route}
  {#key route.id + route.secret}<PartyPage id={route.id} secret={route.secret} onhome={() => open(null)} />{/key}
{:else}
  <Home onopen={open} />
{/if}
