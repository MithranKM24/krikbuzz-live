import react from '@vitejs/plugin-react';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

/** Writes sw.js into the finished build: the code of web/sw.js, after a list of every file that is really there. */
const serviceWorker: Plugin = {
  name: 'service-worker',
  apply: 'build',
  writeBundle({ dir }) {
    const code = readFileSync('web/sw.js', 'utf8');
    const hash = createHash('sha256').update(code);
    const files = readdirSync(dir!, { recursive: true, withFileTypes: true })
      .filter((f) => f.isFile() && !f.name.startsWith('.')) // the server does not send hidden files
      .map((f) => relative(dir!, join(f.parentPath, f.name))).sort();
    for (const file of files) hash.update(file).update(readFileSync(join(dir!, file)));
    const paths = files.map((file) => (file === 'index.html' ? '/' : `/${file.split(sep).join('/')}`));
    writeFileSync(join(dir!, 'sw.js'), `const FILES = ${JSON.stringify(paths)};\nconst VERSION = '${hash.digest('hex').slice(0, 12)}';\n${code}`);
  },
};

export default defineConfig({
  root: 'web',
  plugins: [react(), serviceWorker],
  server: { proxy: { '/api': 'http://localhost:3000', '/ws': { target: 'ws://localhost:3000', ws: true } } },
});
