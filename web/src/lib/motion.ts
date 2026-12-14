import { prefersReducedMotion } from 'svelte/motion';

/** The same three speeds as --quick, --normal and --panel in app.css. */
const speeds = { quick: 150, normal: 240, panel: 480 };

/** How long a movement takes, which is no time at all with reduced motion. */
export const speed = (name: keyof typeof speeds) => (prefersReducedMotion.current ? 0 : speeds[name]);
