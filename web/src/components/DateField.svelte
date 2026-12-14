<script lang="ts">
  /** A button that opens the device's own calendar. */
  let { label, value, text, required = false, onpick }: {
    label: string;
    value: string;
    /** What the button says. */
    text: string;
    required?: boolean;
    /** Gets an empty date if it was cleared, unless one is required. */
    onpick: (date: string) => void;
  } = $props();

  function show(event: MouseEvent & { currentTarget: HTMLInputElement }) {
    try {
      event.currentTarget.showPicker();
    } catch {
      // Older browsers open it themselves.
    }
  }
</script>

<label class="chip">
  {text}
  <input type="date" {required} aria-label={label} {value} onclick={show}
    onchange={(event) => (event.currentTarget.value || !required) && onpick(event.currentTarget.value)} />
</label>

<style>
  label { position: relative; display: flex; align-items: center; justify-content: center; overflow: hidden; white-space: nowrap; }
  label:focus-within { outline: 3px solid #4b63ff; outline-offset: 2px; }
  input { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; }
</style>
