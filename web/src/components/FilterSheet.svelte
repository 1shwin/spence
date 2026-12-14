<script lang="ts">
  import { shortDay } from '../lib/party/describe';
  import { anyOf, daysText, everything, partsOf, setDay, sharedText, type Filter } from '../lib/party/filter';
  import type { Party } from '../lib/party/party.svelte';
  import DateField from './DateField.svelte';
  import PeoplePicker from './PeoplePicker.svelte';
  import Segments from './Segments.svelte';
  import Sheet from './Sheet.svelte';

  /** Chooses what the history shows. The list behind it follows at once. */
  let { party, filter, count, tint, onfilter, onclose }: {
    party: Party;
    filter: Filter;
    /** How many entries are left. */
    count: number;
    tint: string;
    onfilter: (filter: Filter) => void;
    onclose: () => void;
  } = $props();

  const kinds = [['all', 'Everything'], ['expense', 'Expenses'], ['payment', 'Payments']] as const;
  // Also those removed from the party, as they are still in what is past.
  const people = $derived([...party.members, ...party.removed].sort((a, b) => Number(b.id === party.me) - Number(a.id === party.me)));
  const name = (id: string) => (id === party.me ? 'you' : party.member(id).name);
  const change = (part: Partial<Filter>) => onfilter({ ...filter, ...part });
  /** Keeps them in the order they are shown in. */
  const toggle = (ids: string[], id: string) =>
    people.map((person) => person.id).filter((other) => ids.includes(other) !== (other === id));
</script>

{#snippet heading(text: string, what: string, used: boolean, clear: Partial<Filter>)}
  <div class="heading">
    <span>{text}</span>
    {#if used}<button type="button" class="chip" aria-label="Clear {what}" onclick={() => change(clear)}>Clear</button>{/if}
  </div>
{/snippet}

<Sheet title="Filter" {tint} {onclose}>
  <div class="entry">
    <Segments options={kinds} value={filter.kind} label="What to show" onchoose={(kind) => change({ kind })} />

    {@render heading(daysText(filter), 'dates', Boolean(filter.from || filter.to), { from: '', to: '' })}
    <div class="choices">
      <DateField label="From" value={filter.from} text="From {filter.from ? shortDay(filter.from) : 'any day'}" onpick={(day) => onfilter(setDay(filter, 'from', day))} />
      <DateField label="Until" value={filter.to} text="Until {filter.to ? shortDay(filter.to) : 'any day'}" onpick={(day) => onfilter(setDay(filter, 'to', day))} />
    </div>

    {@render heading(`Paid by ${anyOf(filter.paidBy, name)}`, 'who paid', filter.paidBy.length > 0, { paidBy: [] })}
    <PeoplePicker members={people} me={party.me} label="Paid by" multiple selected={filter.paidBy}
      ontoggle={(id) => change({ paidBy: toggle(filter.paidBy, id) })} />

    {@render heading(`${sharedText(filter)} ${anyOf(filter.sharedBy, name)}`, 'who shared', filter.sharedBy.length > 0, { sharedBy: [] })}
    <PeoplePicker members={people} me={party.me} label={sharedText(filter)} multiple selected={filter.sharedBy}
      ontoggle={(id) => change({ sharedBy: toggle(filter.sharedBy, id) })} />

    <div class="end">
      {#if partsOf(filter, name).length > 1}<button type="button" class="chip" onclick={() => onfilter(everything)}>Clear all filters</button>{/if}
    </div>
    <div class="dock" aria-live="polite">
      <button class="save" onclick={onclose}>{count ? `Show ${count} ${count === 1 ? 'entry' : 'entries'}` : 'Nothing found'}</button>
    </div>
  </div>
</Sheet>
