<script lang="ts">
  import { slide } from 'svelte/transition';
  import { prefersReducedMotion } from 'svelte/motion';
  import { editPayment } from '../lib/form/payment';
  import { failureText } from '../lib/party/api';
  import type { Activity, Entry, Settings } from '../lib/party/codec';
  import { dayName, differencesBetween, expenseFields, paymentFields } from '../lib/party/describe';
  import type { Party } from '../lib/party/party.svelte';
  import Marble from './Marble.svelte';
  import Sheet from './Sheet.svelte';

  let { party, record, tint, onclose }: {
    party: Party;
    /** Shows only changes to this expense or payment. */
    record?: string | undefined;
    tint: string;
    onclose: () => void;
  } = $props();

  let open = $state('');
  let limit = $state(50);
  let busy = $state(false);
  let message = $state('');

  const activity = $derived(
    record ? party.activity.filter(({ action }) => 'record' in action && action.record === record) : party.activity,
  );
  const moving = $derived({ duration: prefersReducedMotion.current ? 0 : 220 });
  const name = (id: string, start = false) => (id === party.me ? (start ? 'You' : 'you') : party.member(id).name);
  const nameOf = (id: string) => name(id, true);

  const fields = (entry: Entry): Record<string, string> =>
    entry.type === 'expense' ? expenseFields(entry.expense, party.info, nameOf)
      : entry.settlement.payment?.amountPaid ? paymentFields(editPayment(entry.settlement, party.info.currency), nameOf) : {};
  const title = (entry: Entry) =>
    entry.type === 'expense' ? entry.expense.title || 'an expense'
      : !entry.settlement.payment ? 'debts in a circle'
        : `a payment from ${name(entry.settlement.payment.from)} to ${name(entry.settlement.payment.to)}`;

  /** What the record became with this change: what the next change replaced, or what it is now. */
  function after({ id, action }: Activity): Entry | undefined {
    if (!('record' in action)) return undefined;
    const changes = party.activity.filter((other) => 'record' in other.action && other.action.record === action.record);
    const later = changes.slice(0, changes.findIndex((other) => other.id === id)).reverse();
    for (const { action } of later) if ('before' in action && action.before) return action.before as Entry;
    return party.entry(action.record)?.entry;
  }

  function settingFields(settings: Partial<Settings>): Record<string, string> {
    const roundings = { off: 'Exact', 'suggested-payments': 'Round payments', 'per-expense': 'Round each share' };
    return {
      'Party name': settings.name ?? '',
      Currency: settings.currency?.code ?? '',
      Rounding: settings.rounding ? roundings[settings.rounding] : '',
      'Exchange rates': Object.entries(settings.rates ?? {}).map(([code, rate]) => `1 ${code} is ${rate}`).join(', ') || 'None',
      'Kept for': settings.retentionDays ? `${settings.retentionDays} days` : '',
    };
  }

  function text(change: Activity): string {
    const { action } = change;
    const who = name(change.by, true);
    switch (action.type) {
      case 'add': case 'edit': case 'delete': case 'restore': {
        const entry = after(change);
        const verb = { add: 'added', edit: 'changed', delete: 'deleted', restore: 'restored' }[action.type];
        return `${who} ${verb} ${entry ? title(entry) : 'something that is no longer kept'}`;
      }
      case 'member-add': return action.member === change.by ? `${who} joined` : `${who} added ${name(action.member)}`;
      case 'member-remove': return `${who} removed ${name(action.member)}`;
      case 'member-return': return `${who} added ${name(action.member)} back`;
      case 'member-rename': return `${who} renamed ${action.before} to ${action.after}`;
      case 'settings': return `${who} changed the settings`;
      case 'reset': return `${who} reset the link`;
    }
  }

  function changes(change: Activity): string[][] {
    const { action } = change;
    if (action.type === 'settings') return differencesBetween(settingFields(action.before), settingFields(action.after));
    const now = after(change);
    return 'record' in action && action.before && now ? differencesBetween(fields(action.before), fields(now)) : [];
  }

  const time = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const dateOf = (at: number) => {
    const day = new Date(at);
    return [day.getFullYear(), day.getMonth() + 1, day.getDate()].map((part) => String(part).padStart(2, '0')).join('-');
  };

  async function restore(id: string, entry: Entry) {
    if (busy) return;
    busy = true;
    try {
      await party.restoreVersion(id, entry);
      message = 'Earlier version restored.';
      open = '';
    } catch (error) {
      message = failureText(error);
    } finally {
      busy = false;
    }
  }
</script>

<Sheet title="Activity" from="top" {tint} {onclose}>
  {#if message}<p role="status"><b>{message}</b></p>{/if}
  <div>
    {#each activity.slice(0, limit) as change, i (change.id)}
      {@const day = dateOf(change.at)}
      {@const details = changes(change)}
      {@const action = change.action}
      {#if day !== (i ? dateOf(activity[i - 1]!.at) : '')}<h3>{dayName(day)}</h3>{/if}
      <svelte:element this={details.length ? 'button' : 'div'} class="row" role={details.length ? 'button' : undefined}
        aria-expanded={details.length ? open === change.id : undefined}
        onclick={details.length ? () => (open = open === change.id ? '' : change.id) : undefined}>
        <Marble name={party.member(change.by).name} colour={party.member(change.by).colour} />
        <span>{text(change)}<small>{time(change.at)}</small></span>
        {#if details.length}<i class="chevron" class:open={open === change.id}></i>{/if}
      </svelte:element>
      {#if open === change.id}
        <div class="details" transition:slide={moving}>
          {#each details as [label, before, now] (label)}
            <p><b>{label}</b><span>Before: {before}</span><span>After: {now}</span></p>
          {/each}
          {#if 'record' in action && action.before}
            {@const earlier = action.before}
            <button class="chip" disabled={busy || party.offline} onclick={() => restore(action.record, earlier)}>Restore the version before this</button>
          {/if}
        </div>
      {/if}
    {:else}
      <p class="dim">Nothing yet.</p>
    {/each}
  </div>
  {#if activity.length > limit}<button class="chip" onclick={() => (limit += 100)}>Show older</button>{/if}
</Sheet>

<style>
  h3 { margin: 16px 0 4px; font-size: 15px; font-weight: 600; color: var(--dim); }
  .row {
    width: 100%; min-height: 56px; display: flex; align-items: center; gap: 12px; padding: 6px 0;
    text-align: left; overflow-wrap: anywhere;
  }
  .row > span { flex: 1; line-height: 1.35; }
  small { display: block; color: var(--dim); font-size: 14px; }
  .chevron { width: 8px; height: 8px; margin: 0 6px; border: solid var(--dim); border-width: 0 2px 2px 0; rotate: 45deg; transition: rotate 0.2s; }
  .chevron.open { rotate: -135deg; }
  .details { display: grid; gap: 10px; padding: 4px 0 16px 40px; font-size: 15px; justify-items: start; }
  .details p { display: grid; overflow-wrap: anywhere; }
</style>
