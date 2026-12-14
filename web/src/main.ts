import './lib/install.svelte';
import '@fontsource-variable/figtree/wght.css';
import { mount } from 'svelte';
import App from './App.svelte';
import './app.css';

mount(App, { target: document.getElementById('app')! });

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  // Without it the app still works, but only online.
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}
