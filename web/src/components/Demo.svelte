<script lang="ts">
  import { onMount } from 'svelte';
  import { suggestPlan, type Debt, type PlannedPayment } from '../lib/money';
  import Graph from './Graph.svelte';

  /** The real graph with made-up debts, to try out. Nothing moves until a button is pressed. */
  const people = [['You', 0], ['Ben', 1], ['Ana', 3], ['Chi', 2]].map(([name, colour]) =>
    ({ id: name as string, name: name as string, colour: colour as number, version: 0 }));
  const owed: Debt[] = [
    { from: 'You', to: 'Ana', amount: 2000 }, { from: 'You', to: 'Chi', amount: 1000 }, { from: 'Ana', to: 'Ben', amount: 5000 },
    { from: 'Ben', to: 'Chi', amount: 2000 }, { from: 'Ana', to: 'Chi', amount: 1500 },
  ];
  const plan = suggestPlan(owed, { code: 'USD', decimals: 2 }, 'off');

  let step = $state<'debts' | 'plan' | 'paying' | 'settled'>('debts');
  let left = $state.raw<PlannedPayment[]>(plan.payments);
  let graph = $state<Graph>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  onMount(() => () => clearTimeout(timer));

  const scene = $derived({
    debts: left.length ? owed : [], plan: { ...plan, payments: left }, showPlan: step !== 'debts', typical: 3000, highlight: null,
  });

  function pay() {
    const [next, ...rest] = left;
    if (!next) return;
    graph?.pay(next);
    left = rest;
    step = rest.length ? 'paying' : 'settled';
    if (rest.length) timer = setTimeout(pay, 900);
  }

  function again() {
    left = plan.payments;
    step = 'debts';
  }
</script>

<div class="demo">
  <div class="picture" aria-hidden="true">
    <Graph bind:this={graph} {people} {scene} decorative focus={null} onfocus={(id) => graph?.bump(id)} />
  </div>
  <p aria-live="polite">
    {step === 'debts' ? 'Four friends, five debts.' : step === 'settled' ? 'All settled. Still friends.' : 'Two payments settle it all.'}
  </p>
  <button class="chip" disabled={step === 'paying'} onclick={() => (step === 'debts' ? (step = 'plan') : step === 'settled' ? again() : pay())}>
    {step === 'debts' ? 'Untangle it' : step === 'settled' ? 'Make a mess again' : 'Pay up'}
  </button>
</div>

<style>
  .demo { display: grid; justify-items: center; gap: 12px; }
  .picture { width: 100%; }
  p { font-weight: 600; text-align: center; }
  .chip { min-width: 190px; }
</style>
