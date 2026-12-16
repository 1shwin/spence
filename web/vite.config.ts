import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig, type Plugin } from 'vite';

/** Never needed by the app itself, so not kept for offline use. */
const ONLINE_ONLY = ['preview.png', 'licenses.txt'];

/** Writes sw.js with the list of files to keep for offline use. */
function serviceWorker(): Plugin {
  return {
    name: 'service-worker',
    apply: 'build',
    enforce: 'post',
    generateBundle(_, bundle) {
      const hash = createHash('sha256');
      const source = readFileSync('src/sw.js', 'utf8');
      const files = ['/'];
      hash.update(source);
      for (const [name, file] of Object.entries(bundle).sort(([a], [b]) => (a < b ? -1 : 1))) {
        hash.update(name).update(file.type === 'chunk' ? file.code : file.source);
        if (name !== 'index.html') files.push(`/${name}`);
      }
      for (const name of readdirSync('public').filter((name) => !name.startsWith('.') && !ONLINE_ONLY.includes(name)).sort()) {
        hash.update(name).update(readFileSync(`public/${name}`));
        files.push(`/${name}`);
      }
      this.emitFile({
        type: 'asset', fileName: 'sw.js',
        source: source
          .replace('self.__FILES__', JSON.stringify(files))
          .replace('self.__VERSION__', JSON.stringify(hash.digest('hex').slice(0, 16))),
      });
    },
  };
}

export default defineConfig({
  plugins: [svelte(), serviceWorker()],
  // The server's security policy does not allow data: URLs.
  build: { assetsInlineLimit: 0 },
  server: { proxy: { '/api': 'http://127.0.0.1:8080' } },
});
