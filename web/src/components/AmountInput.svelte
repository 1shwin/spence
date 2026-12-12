<script lang="ts">
  import type { HTMLInputAttributes } from 'svelte/elements';
  import { tidyTyping } from '../lib/form/amount';
  import type { Currency } from '../lib/money';

  type Props = Omit<HTMLInputAttributes, 'value' | 'oninput'> & {
    value: string;
    currency: Currency;
    onvalue: (text: string) => void;
  };
  let { value, currency, onvalue, ...rest }: Props = $props();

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

<input inputmode="decimal" autocomplete="off" maxlength="18" {value} oninput={type} {...rest} />
