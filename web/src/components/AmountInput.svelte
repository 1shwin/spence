<script lang="ts">
  import type { HTMLInputAttributes } from 'svelte/elements';
  import { symbolOf, tidyTyping } from '../lib/form/amount';
  import type { Currency } from '../lib/money';

  type Props = Omit<HTMLInputAttributes, 'value' | 'oninput' | 'placeholder'> & {
    value: string;
    currency: Currency;
    placeholder: string;
    /** Whether to show the currency symbol next to the number. */
    symbol?: boolean;
    onvalue: (text: string) => void;
  };
  let { value, currency, placeholder, symbol = true, onvalue, ...rest }: Props = $props();

  function type(event: Event & { currentTarget: HTMLInputElement }) {
    const input = event.currentTarget;
    const { inputType, data } = event as unknown as InputEvent;
    // Leave pasted text alone: its separators decide what it means.
    if (inputType === 'insertText' || inputType?.startsWith('deleteContent')) {
      const tidy = tidyTyping(input.value, data, input.selectionStart ?? input.value.length, currency);
      input.value = tidy.text;
      input.setSelectionRange(tidy.caret, tidy.caret);
    }
    onvalue(input.value);
  }
</script>

<!-- The field is as wide as its number, so that the symbol stays beside it. -->
<label class="money">
  {#if symbol && /\d/.test(value || placeholder)}<span class:soft={!value} aria-hidden="true">{symbolOf(currency)}</span>{/if}
  <input inputmode="decimal" autocomplete="off" maxlength="18" {value} {placeholder} oninput={type}
    style:width="calc({Math.max(1, (value || placeholder).length)}ch + 4px)" {...rest} />
</label>

<style>
  label { display: flex; align-items: center; justify-content: flex-end; max-width: 100%; cursor: text; }
  input { padding: 0; outline: 0; }
  label:focus-within { outline: 3px solid #4b63ff; outline-offset: 2px; border-radius: 4px; }
  span { flex: none; white-space: pre; }
  .soft { color: var(--dim); }
</style>
