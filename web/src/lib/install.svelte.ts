interface InstallEvent extends Event { prompt(): Promise<{ outcome: string }> }

/** Android and desktop browsers offer this once the page can be installed. */
let offered = $state.raw<InstallEvent | null>(null);

window.addEventListener('beforeinstallprompt', (event) => {
  // Otherwise some browsers show their own banner over the page.
  event.preventDefault();
  offered = event as InstallEvent;
});
window.addEventListener('appinstalled', () => (offered = null));

export const install = {
  /** Whether Spence was opened from the home screen already. */
  done: matchMedia('(display-mode: standalone)').matches || ('standalone' in navigator && navigator.standalone === true),
  /** iPads say they are Macs, but no Mac has a touch screen. */
  apple: /iPhone|iPad/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1),
  /** Whether the browser can do it from a button. */
  get ready() { return offered !== null; },
  async ask(): Promise<void> {
    const event = offered;
    offered = null; // each one works only once
    await event?.prompt();
  },
};
