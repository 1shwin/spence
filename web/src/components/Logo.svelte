<script lang="ts">
  /** Three people, as on the app icon. */
  let { size = 34 }: { size?: number } = $props();
</script>

<svg viewBox="0 0 100 100" width={size} height={size} aria-hidden="true">
  <circle cx="50" cy="26" r="20" fill="#ffc93c" /><circle cx="20" cy="76" r="20" fill="#ff6f91" /><circle cx="80" cy="76" r="20" fill="#4b63ff" />
</svg>

<style>
  svg { flex: none; }
</style>
