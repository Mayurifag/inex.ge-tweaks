import { defineConfig } from 'vite';
import monkey from 'vite-plugin-monkey';
import { stripUserStyle } from './scripts/userstyle-css.mjs';

const ICON =
  'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCA2NCA2NCI+PHBhdGggZD0iTTMyIDQgTDU4IDE3IFY0NyBMMzIgNjAgTDYgNDcgVjE3IFogTTYgMTcgTDMyIDMwIEw1OCAxNyBNMzIgMzAgVjYwIiBmaWxsPSJub25lIiBzdHJva2U9IiMwMDY2Y2MiIHN0cm9rZS13aWR0aD0iMyIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPjwvc3ZnPg==';
const USERSCRIPT_URL =
  'https://github.com/Mayurifag/inex.ge-tweaks/raw/refs/heads/dist/inex.ge-tweaks.user.js';

export default defineConfig({
  plugins: [
    {
      name: 'strip-userstyle-raw',
      enforce: 'pre',
      transform(code, id) {
        if (!id.includes('/src/dark.user.css?raw')) return null;
        return { code: `export default ${JSON.stringify(stripUserStyle(code))};`, map: null };
      },
    },
    monkey({
      entry: 'src/main.js',
      userscript: {
        name: 'inex.ge tweaks',
        namespace: 'https://github.com/Mayurifag/inex.ge-tweaks',
        description: 'Userscript tweaks for inex.ge.',
        match: ['https://inex.ge/*'],
        updateURL: USERSCRIPT_URL,
        downloadURL: USERSCRIPT_URL,
        'run-at': 'document-start',
        noframes: true,
        icon: ICON,
      },
      build: {
        fileName: 'inex.ge-tweaks.user.js',
      },
      server: {
        open: false,
      },
    }),
  ],
  build: {
    minify: 'oxc',
    cssMinify: false,
  },
  server: {
    fs: { allow: ['src', 'node_modules'] },
    port: 53173,
    strictPort: true,
  },
  optimizeDeps: {
    exclude: ['vite-plugin-monkey/dist/client'],
  },
});
