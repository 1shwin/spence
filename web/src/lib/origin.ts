export interface Origin { x: number; y: number }

let last: Origin | null = null;
let panel: Origin | null = null;

// Panels open in answer to a press, so the last button pressed is where they come from.
if (typeof window !== 'undefined') {
  window.addEventListener('click', (event) => {
    const button = event.target instanceof Element ? event.target.closest('button') : null;
    if (!button) return;
    const { left, top, width, height } = button.getBoundingClientRect();
    last = { x: left + width / 2, y: top + height / 2 };
  }, { capture: true });
}

/** Where a panel should grow from. One that replaces another keeps the first one's place. */
export function panelOrigin(replaces: boolean): Origin {
  if (!replaces || !panel) panel = last ?? { x: innerWidth / 2, y: innerHeight };
  return panel;
}
